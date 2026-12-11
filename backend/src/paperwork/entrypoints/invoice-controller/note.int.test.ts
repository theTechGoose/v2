/**
 * REQ-1177 — Raphael, 2026-11-30: "in invoices, my clients want the ability to
 * put an optional description … allow me to add a description to any invoice
 * optionally."
 *
 * Over HTTP, app booted. The invoice's own description is its `note`: any
 * invoice takes one at creation and by edit (a standalone bill, one drawn
 * from a quote, a repeat-visit batch), the customer's projection carries it,
 * both PDFs and the e-mail draw it, and the usual edit rules hold (a draft
 * changes at once, a sent invoice's change waits for publish, and so does a
 * paid one's — REQ-1236).
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { decodePDFRawStream, PDFDocument, PDFRawStream } from "#pdf-lib";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [AnalyticsModule] })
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
): Promise<Uint8Array> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(sid ? { "x-session-id": sid } : {}),
    },
    body: method === "POST" ? "{}" : undefined,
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

const NOTE = "Back yard only.\nGatecode-1234 on the side gate.";
const LINES = [{ description: "Mowing", quantity: 1, price: 8000 }];
const VISITS = ["2026-11-01", "2026-11-08"].map((date) => ({
  description: `${date} — Mow — 12 Elm St`,
  quantity: 1,
  unit: "visit",
  price: 4500,
  date,
  service: "Mow",
  address: "12 Elm St",
}));

const standalone = (sid: string, body: Record<string, unknown> = {}) =>
  call("POST", "/invoices", {
    status: "sent",
    amount: 8000,
    jobName: "Mowing",
    lineItems: LINES,
    billTo: { name: "Rosa Diaz", email: "rosa@example.com" },
    ...body,
  }, sid);

async function quoteDrawn(sid: string, body: Record<string, unknown> = {}) {
  const quote = await call("POST", "/quotes", {
    summary: "Window replacement",
    jobName: "Window replacement",
    description: "Replace 3 windows\nHaul away the old frames",
    lineItems: [
      { description: "Windows", quantity: 3, unit: "each", price: 20000 },
    ],
    estimatedTotal: 60000,
  }, sid);
  assertEquals(typeof quote.body.id, "string", JSON.stringify(quote.body));
  const inv = await call("POST", "/invoices", {
    quoteId: quote.body.id,
    amount: 60000,
    status: "sent",
    billTo: { name: "Rosa Diaz", email: "rosa@example.com" },
    ...body,
  }, sid);
  return { quote: quote.body, inv };
}

const visitBatch = (sid: string, body: Record<string, unknown> = {}) =>
  call("POST", "/invoices", {
    status: "sent",
    amount: 9000,
    jobName: "Maintenance",
    description: VISITS.map((v) => v.description).join("\n"),
    lineItems: VISITS,
    billTo: { name: "Ann Lee", email: "ann@example.com" },
    ...body,
  }, sid);

const pub = (id: string) =>
  call("GET", `/invoices/${id}/public`).then((r) => r.body);

Deno.test("REQ-1177 create: a standalone invoice, one drawn from a quote and a visit batch each keep the description they were given — on the owner's record and on the customer's projection", async () => {
  await withServer(async () => {
    const sid = await login("+15125551177");

    const own = await standalone(sid, { note: `  ${NOTE}  ` });
    assert(own.status < 300, JSON.stringify(own.body));
    assertEquals(own.body.note, NOTE, "trimmed, line breaks kept");
    assertEquals((await pub(own.body.id)).note, NOTE);
    // the lines are untouched — the description is not a line
    assertEquals(
      (await pub(own.body.id)).jobDetails.lineItems.map((
        li: { description: string },
      ) => li.description),
      ["Mowing"],
    );

    const { inv: drawn } = await quoteDrawn(sid, {
      note: "Final payment. Thank you!",
    });
    assert(drawn.status < 300, JSON.stringify(drawn.body));
    assertEquals(drawn.body.note, "Final payment. Thank you!");
    const drawnPub = await pub(drawn.body.id);
    assertEquals(drawnPub.note, "Final payment. Thank you!");
    // in addition to the quote's job details, not instead of them
    assertEquals(
      drawnPub.jobDetails.description,
      "Replace 3 windows\nHaul away the old frames",
    );

    const batch = await visitBatch(sid, { note: "Thanks for a great season" });
    assert(batch.status < 300, JSON.stringify(batch.body));
    const batchPub = await pub(batch.body.id);
    assertEquals(batchPub.note, "Thanks for a great season");
    assertEquals(batchPub.visits?.length, 1, "the visits are still grouped");
  });
});

Deno.test("REQ-1177 optional: no description, or a blank one, leaves the invoice without one", async () => {
  await withServer(async () => {
    const sid = await login("+15125551178");
    for (const body of [{}, { note: "" }, { note: "   \n  " }]) {
      const inv = await standalone(sid, body);
      assert(inv.status < 300, JSON.stringify(inv.body));
      assertEquals("note" in inv.body, false, JSON.stringify(body));
      assertEquals((await pub(inv.body.id)).note, undefined);
    }
    // a quote-drawn invoice with none shows only the quote's details
    const { inv } = await quoteDrawn(sid);
    assertEquals("note" in inv.body, false);
    assertEquals((await pub(inv.body.id)).note, undefined);
  });
});

Deno.test("REQ-1177 edit: a draft's description is added, changed and removed at once — on every kind of invoice", async () => {
  await withServer(async () => {
    const sid = await login("+15125551179");
    const makers = [
      () => standalone(sid, { status: "draft" }),
      () => quoteDrawn(sid, { status: "draft" }).then((r) => r.inv),
      () => visitBatch(sid, { status: "draft" }),
    ];
    for (const [k, make] of makers.entries()) {
      const inv = (await make()).body;
      assert(inv.id, `maker ${k}: ${JSON.stringify(inv)}`);
      const before = inv.description;

      const added = await call("PUT", `/invoices/${inv.id}`, {
        note: "  Side gate is open  ",
      }, sid);
      assertEquals(added.status, 200, JSON.stringify(added.body));
      assertEquals(added.body.note, "Side gate is open", `maker ${k}`);
      assertEquals((await pub(inv.id)).note, "Side gate is open");

      const changed = await call("PUT", `/invoices/${inv.id}`, {
        note: "Side gate is locked — call first",
      }, sid);
      assertEquals(changed.body.note, "Side gate is locked — call first");

      const removed = await call("PUT", `/invoices/${inv.id}`, {
        note: "",
      }, sid);
      assertEquals(removed.status, 200, JSON.stringify(removed.body));
      assertEquals("note" in removed.body, false, `maker ${k}`);
      assertEquals((await pub(inv.id)).note, undefined);
      // what the invoice already carried is not touched by any of it
      assertEquals(removed.body.description, before, `maker ${k}`);
    }
  });
});

Deno.test("REQ-1177 edit: a sent invoice's description waits as a pending change until it is published; a paid invoice is locked", async () => {
  await withServer(async () => {
    const sid = await login("+15125551180");
    const inv = (await standalone(sid, { note: "Back yard only" })).body;

    const edit = await call("PUT", `/invoices/${inv.id}`, {
      note: "Back and front yard",
    }, sid);
    assertEquals(edit.status, 200, JSON.stringify(edit.body));
    assertEquals(edit.body.note, "Back yard only", "the published one stays");
    assertEquals(edit.body.pendingRevision?.note, "Back and front yard");
    assertEquals((await pub(inv.id)).note, "Back yard only");

    const published = await call(
      "POST",
      `/invoices/${inv.id}/publish`,
      {},
      sid,
    );
    assertEquals(published.status, 200, JSON.stringify(published.body));
    assertEquals(published.body.note, "Back and front yard");
    assertEquals((await pub(inv.id)).note, "Back and front yard");

    // removing it on a sent invoice is a pending change too
    await call("PUT", `/invoices/${inv.id}`, { note: "" }, sid);
    assertEquals((await pub(inv.id)).note, "Back and front yard");
    const cleared = await call("POST", `/invoices/${inv.id}/publish`, {}, sid);
    assertEquals(cleared.status, 200, JSON.stringify(cleared.body));
    assertEquals((await pub(inv.id)).note, undefined);

    const pay = await call("POST", "/payments", {
      invoiceId: inv.id,
      amount: 8000,
      method: "zelle",
      receivedAt: "2026-11-30T15:00:00.000Z",
    }, sid);
    assert(pay.status < 300, JSON.stringify(pay.body));
    // REQ-1236 (amends REQ-1177's "a paid one is locked"): a paid invoice's
    // description is corrected like a sent one's — it waits, then publishes
    const late = await call("PUT", `/invoices/${inv.id}`, {
      note: "Paid in full, thank you",
    }, sid);
    assertEquals(late.status, 200, JSON.stringify(late.body));
    assertEquals((await pub(inv.id)).note, undefined);
    const latePub = await call("POST", `/invoices/${inv.id}/publish`, {}, sid);
    assertEquals(latePub.status, 200, JSON.stringify(latePub.body));
    assertEquals(latePub.body.status, "paid");
    assertEquals((await pub(inv.id)).note, "Paid in full, thank you");
  });
});

Deno.test("REQ-1177 limit: 2,000 characters are accepted, one more is refused with a 422 — at creation and on edit", async () => {
  await withServer(async () => {
    const sid = await login("+15125551181");
    const max = "a".repeat(2000);
    const ok = await standalone(sid, { status: "draft", note: max });
    assert(ok.status < 300, JSON.stringify(ok.body));
    assertEquals(ok.body.note.length, 2000);

    const tooLong = await standalone(sid, { status: "draft", note: max + "a" });
    assertEquals(tooLong.status, 422, JSON.stringify(tooLong.body));
    assertEquals(tooLong.body.error, "invalid_invoice");

    const put = await call("PUT", `/invoices/${ok.body.id}`, {
      note: max + "a",
    }, sid);
    assertEquals(put.status, 422, JSON.stringify(put.body));
    assertEquals(put.body.error, "invalid_invoice");
    const still = await call("GET", `/invoices/${ok.body.id}`, undefined, sid);
    assertEquals(
      still.body.note.length,
      2000,
      "the refused edit changed nothing",
    );
  });
});

Deno.test("REQ-1177 void & duplicate: the corrected draft carries the description", async () => {
  await withServer(async () => {
    const sid = await login("+15125551182");
    const inv = (await standalone(sid, { note: NOTE })).body;
    const r = await call(
      "POST",
      `/invoices/${inv.id}/void-duplicate`,
      {},
      sid,
    );
    assertEquals(r.status, 200, JSON.stringify(r.body));
    assertEquals(r.body.draft.note, NOTE);
    assertEquals(r.body.draft.status, "draft");
  });
});

Deno.test("REQ-1177 documents: the downloaded PDF, the paper PDF and the e-mail draw the description — on a standalone, a quote-drawn and a visit invoice — and none of them when there is none", async () => {
  await withServer(async () => {
    const sid = await login("+15125551183");
    const note = "Gatecode-1234 on the side gate <b>";
    const cases: Array<[string, { id: string }]> = [
      ["standalone", (await standalone(sid, { note })).body],
      ["quote-drawn", (await quoteDrawn(sid, { note })).inv.body],
      ["visit batch", (await visitBatch(sid, { note })).body],
    ];
    for (const [kind, inv] of cases) {
      assert(inv.id, `${kind}: ${JSON.stringify(inv)}`);
      const web = await drawnText(await pdf("GET", `/invoices/${inv.id}/pdf`));
      assert(draws(web, "Gatecode-1234"), `${kind}: the downloaded PDF`);
      const paper = await drawnText(
        await pdf("POST", `/invoices/${inv.id}/paper`, sid),
      );
      assert(draws(paper, "Gatecode-1234"), `${kind}: the paper PDF`);
      const mail = await call(
        "GET",
        `/invoices/${inv.id}/send-preview?channel=email&lang=en`,
        undefined,
        sid,
      );
      assertEquals(mail.status, 200, JSON.stringify(mail.body));
      const html = mail.body.email?.html as string;
      assert(html, `${kind}: ${JSON.stringify(mail.body).slice(0, 200)}`);
      assert(
        html.includes("Gatecode-1234 on the side gate &lt;b&gt;"),
        `${kind}: the e-mail (escaped)`,
      );
      assert(html.includes("data-invoice-note"), `${kind}: the e-mail block`);
    }

    const bare = (await standalone(sid)).body;
    const web = await drawnText(await pdf("GET", `/invoices/${bare.id}/pdf`));
    assertEquals(draws(web, "Gatecode-1234"), false);
    const mail = await call(
      "GET",
      `/invoices/${bare.id}/send-preview?channel=email&lang=en`,
      undefined,
      sid,
    );
    assertEquals(
      (mail.body.email?.html as string).includes("data-invoice-note"),
      false,
      "no empty block on an invoice without a description",
    );
  });
});
