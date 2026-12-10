/**
 * REQ-1221 — the client's issue sheet, 12/2/2026: "add description of the
 * service, but when its printed is not showing." / "Add a service and with
 * its own description, add another service and its own description. Each
 * service should have their own description."
 *
 * Over HTTP, app booted, in-memory KV. Each invoice line carries its own
 * optional description (`details`). Two services → two descriptions, stored
 * and returned per line, on the customer's projection, drawn in the print
 * PDF and the customer's PDF and written into the e-mail. Changing a line's
 * description on an invoice never changes the catalogue. A draft's change is
 * live; a sent invoice's waits for publish. Past 1,000 characters → 422.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { decodePDFRawStream, PDFDocument, PDFRawStream } from "#pdf-lib";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { FieldModule } from "@field/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [AnalyticsModule, FieldModule] })
class TestApp {}

const PORT = 40000 + Math.floor(Math.random() * 20000);
const BASE = `http://localhost:${PORT}`;

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
async function call(
  method: string,
  path: string,
  body?: unknown,
  sid?: string,
): Promise<Res> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(sid ? { "x-session-id": sid } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function pdf(
  method: string,
  path: string,
  sid?: string,
  body?: unknown,
): Promise<Uint8Array> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(sid ? { "x-session-id": sid } : {}),
    },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  const bytes = new Uint8Array(await r.arrayBuffer());
  assertEquals(r.status, 200, `${method} ${path}`);
  assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-", path);
  return bytes;
}

/** Everything the PDF's content streams draw, inflated. */
async function drawnText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  let drawn = "";
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      try {
        drawn += new TextDecoder("latin1").decode(
          decodePDFRawStream(obj).decode(),
        );
      } catch { /* an image or font stream */ }
    }
  }
  return drawn;
}
/** pdf-lib writes each drawn line as a hex string. */
function draws(drawn: string, word: string): boolean {
  const hex = [...word].map((c) =>
    c.charCodeAt(0).toString(16).padStart(2, "0")
  ).join("").toUpperCase();
  return drawn.includes(word) || drawn.toUpperCase().includes(hex);
}

async function login(phone: string): Promise<string> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const sid = v.body.sessionId as string;
  await call("PUT", "/me", { name: "Dana Reyes", language: "en" }, sid);
  return sid;
}

async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("POSTMARK_API_KEY");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    await resetKv();
  }
}

const MOW = "Mowdesc front and back, clippings bagged.";
const EDGE = "Edgedesc walks and the driveway.";

/** two catalogue services, each with its own description, and an invoice billing both as the form sends it */
async function twoServiceInvoice(
  sid: string,
  extra: Record<string, unknown> = {},
) {
  const mow = await call("POST", "/field/task-types", {
    name: "Lawn mowing",
    description: MOW,
  }, sid);
  assertEquals(mow.status, 201, JSON.stringify(mow.body));
  const edge = await call("POST", "/field/task-types", {
    name: "Edging",
    description: EDGE,
  }, sid);
  assertEquals(edge.status, 201, JSON.stringify(edge.body));
  const inv = await call("POST", "/invoices", {
    status: "sent",
    jobName: "Lawn mowing, Edging",
    amount: 9000,
    subtotalCents: 9000,
    lineItems: [
      {
        description: "Lawn mowing",
        details: `  ${MOW}  `,
        quantity: 1,
        price: 6000,
      },
      { description: "Edging", details: EDGE, quantity: 1, price: 3000 },
    ],
    billTo: { name: "Rosa Diaz", email: "rosa@example.com" },
    ...extra,
  }, sid);
  assert(inv.status < 300, JSON.stringify(inv.body));
  return { inv: inv.body, mow: mow.body, edge: edge.body };
}

const detailsOf = (items: Array<{ details?: string }> | undefined) =>
  (items ?? []).map((li) => li.details);

Deno.test("REQ-1221 an invoice with two services stores and returns two descriptions, one per line, and the customer's projection carries them", async () => {
  await withServer(async () => {
    const sid = await login("+15125551221");
    const { inv } = await twoServiceInvoice(sid);
    assertEquals(detailsOf(inv.lineItems), [MOW, EDGE], "trimmed, one each");
    const got = await call("GET", `/invoices/${inv.id}`, undefined, sid);
    assertEquals(detailsOf(got.body.lineItems), [MOW, EDGE]);
    const pub = await call("GET", `/invoices/${inv.id}/public`);
    assertEquals(pub.status, 200);
    assertEquals(
      pub.body.jobDetails.lineItems.map((
        li: { description: string; details?: string },
      ) => [li.description, li.details]),
      [["Lawn mowing", MOW], ["Edging", EDGE]],
    );
  });
});

Deno.test("REQ-1221 both PDFs and the e-mail draw each service's own description", async () => {
  await withServer(async () => {
    const sid = await login("+15125551222");
    const { inv } = await twoServiceInvoice(sid);
    const print = await drawnText(
      await pdf("POST", "/invoices/pdf-batch", sid, { ids: [inv.id] }),
    );
    assert(
      draws(print, "Mowdesc"),
      "the print PDF draws the mowing description",
    );
    assert(
      draws(print, "Edgedesc"),
      "the print PDF draws the edging description",
    );
    const web = await drawnText(await pdf("GET", `/invoices/${inv.id}/pdf`));
    assert(
      draws(web, "Mowdesc"),
      "the customer PDF draws the mowing description",
    );
    assert(
      draws(web, "Edgedesc"),
      "the customer PDF draws the edging description",
    );
    const mail = await call(
      "GET",
      `/invoices/${inv.id}/send-preview?channel=email&lang=en`,
      undefined,
      sid,
    );
    assertEquals(mail.status, 200, JSON.stringify(mail.body));
    const html = mail.body.email?.html as string;
    assert(html, JSON.stringify(mail.body).slice(0, 300));
    assert(html.includes(MOW), "the e-mail has the mowing description");
    assert(html.includes(EDGE), "the e-mail has the edging description");
  });
});

Deno.test("REQ-1221 a line's description changed on the invoice leaves the catalogue as it was; a draft changes at once, a sent invoice on publish", async () => {
  await withServer(async () => {
    const sid = await login("+15125551223");
    const { inv, mow } = await twoServiceInvoice(sid);
    // sent: the change waits as a pending revision
    const edited = await call("PUT", `/invoices/${inv.id}`, {
      lineItems: [
        {
          description: "Lawn mowing",
          details: "Front yard only this week.",
          quantity: 1,
          price: 6000,
        },
        { description: "Edging", quantity: 1, price: 3000 },
      ],
    }, sid);
    assertEquals(edited.status, 200, JSON.stringify(edited.body));
    assertEquals(
      detailsOf(edited.body.lineItems),
      [MOW, EDGE],
      "published lines unchanged",
    );
    assertEquals(
      detailsOf(edited.body.pendingRevision?.lineItems),
      ["Front yard only this week.", undefined],
    );
    const before = await call("GET", `/invoices/${inv.id}/public`);
    assertEquals(detailsOf(before.body.jobDetails.lineItems), [MOW, EDGE]);
    const published = await call(
      "POST",
      `/invoices/${inv.id}/publish`,
      {},
      sid,
    );
    assertEquals(published.status, 200, JSON.stringify(published.body));
    const after = await call("GET", `/invoices/${inv.id}/public`);
    assertEquals(
      detailsOf(after.body.jobDetails.lineItems),
      ["Front yard only this week.", undefined],
      "the cleared one is gone",
    );
    // the catalogue is untouched
    const types = await call("GET", "/field/task-types", undefined, sid);
    const row = (types.body as Array<{ id: string; description?: string }>)
      .find((t) => t.id === mow.id);
    assertEquals(row?.description, MOW);

    // a draft: live
    const draft = (await call("POST", "/invoices", {
      status: "draft",
      amount: 6000,
      lineItems: [{
        description: "Lawn mowing",
        details: MOW,
        quantity: 1,
        price: 6000,
      }],
      billTo: { name: "Rosa Diaz" },
    }, sid)).body;
    const put = await call("PUT", `/invoices/${draft.id}`, {
      lineItems: [
        {
          description: "Lawn mowing",
          details: "Typed for this one.",
          quantity: 1,
          price: 6000,
        },
      ],
    }, sid);
    assertEquals(put.status, 200, JSON.stringify(put.body));
    assertEquals(detailsOf(put.body.lineItems), ["Typed for this one."]);
  });
});

Deno.test("REQ-1221 a typed-in line takes a description too; 1,000 characters are kept, one more is refused with a 422 at creation and on edit; old lines without one stay valid", async () => {
  await withServer(async () => {
    const sid = await login("+15125551224");
    const old = await call("POST", "/invoices", {
      status: "draft",
      amount: 5000,
      lineItems: [{ description: "Hauling", quantity: 1, price: 5000 }],
      billTo: { name: "Ann Lee" },
    }, sid);
    assert(old.status < 300, JSON.stringify(old.body));
    assertEquals("details" in old.body.lineItems[0], false);

    const max = "a".repeat(1000);
    const ok = await call("POST", "/invoices", {
      status: "draft",
      amount: 5000,
      lineItems: [{
        description: "Hauling",
        details: max,
        quantity: 1,
        price: 5000,
      }],
      billTo: { name: "Ann Lee" },
    }, sid);
    assert(ok.status < 300, JSON.stringify(ok.body));
    assertEquals(ok.body.lineItems[0].details.length, 1000);

    const tooLong = await call("POST", "/invoices", {
      status: "draft",
      amount: 5000,
      lineItems: [{
        description: "Hauling",
        details: max + "a",
        quantity: 1,
        price: 5000,
      }],
      billTo: { name: "Ann Lee" },
    }, sid);
    assertEquals(tooLong.status, 422, JSON.stringify(tooLong.body));
    assertEquals(tooLong.body.error, "invalid_invoice");

    const put = await call("PUT", `/invoices/${ok.body.id}`, {
      lineItems: [{
        description: "Hauling",
        details: max + "a",
        quantity: 1,
        price: 5000,
      }],
    }, sid);
    assertEquals(put.status, 422, JSON.stringify(put.body));
  });
});
