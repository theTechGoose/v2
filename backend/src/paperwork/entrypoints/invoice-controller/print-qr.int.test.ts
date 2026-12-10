/**
 * REQ-1222 — the client's issue sheet, 12/2/2026: "It takes a lot of of the
 * steps to get to the invoice with the QR code."
 *
 * Over HTTP, app booted, in-memory KV:
 *   GET /invoices/:id/print  — the print PDF (with its pay QR) shown INLINE,
 *     so a new tab opens it with the browser's print button one click away;
 *   GET /invoices/:id/pay-qr — the pay link and the QR matrix the print PDF
 *     draws, for the owner's detail to draw as inline SVG (no outside QR
 *     service). A draft, void or paid invoice has none (409 `no_qr`).
 * Both are the owner's: another account gets 404, nobody signed in 401.
 */
import "#reflect-metadata";
import { assert, assertEquals, assertMatch } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { decodePDFRawStream, PDFDocument, PDFRawStream } from "#pdf-lib";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { qrRows } from "@paperwork/domain/business/pay-qr/mod.ts";

@Module({ imports: [AnalyticsModule] })
class TestApp {}

const PORT = 40000 + Math.floor(Math.random() * 20000);
const BASE = `http://localhost:${PORT}`;

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any; headers: Headers };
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
  return { status: r.status, body: parsed, headers: r.headers };
}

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

const invoice = (sid: string, status = "sent") =>
  call("POST", "/invoices", {
    status,
    jobName: "Lawn mowing",
    amount: 6000,
    lineItems: [{ description: "Lawn mowing", quantity: 1, price: 6000 }],
    billTo: { name: "Rosa Diaz" },
  }, sid).then((r) => {
    assert(r.status < 300, JSON.stringify(r.body));
    return r.body as { id: string; number: string };
  });

Deno.test("REQ-1222 GET /invoices/:id/print answers the print PDF inline, with its pay QR; another account gets 404, nobody signed in 401", async () => {
  await withServer(async () => {
    const sid = await login("+15125551231");
    const inv = await invoice(sid);
    const r = await fetch(`${BASE}/invoices/${inv.id}/print`, {
      headers: { "x-session-id": sid },
    });
    const bytes = new Uint8Array(await r.arrayBuffer());
    assertEquals(r.status, 200);
    assertEquals(r.headers.get("content-type"), "application/pdf");
    assertMatch(
      r.headers.get("content-disposition") ?? "",
      /^inline; filename="INV-001\.pdf"$/,
    );
    assertEquals(r.headers.get("cache-control"), "no-store");
    assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
    const drawn = await drawnText(bytes);
    assert(draws(drawn, "Scan to pay"), "the pay QR's caption is on it");
    assert(draws(drawn, "Lawn mowing"));

    // printing is a view: a draft stays a draft
    const draft = await invoice(sid, "draft");
    const d = await fetch(`${BASE}/invoices/${draft.id}/print`, {
      headers: { "x-session-id": sid },
    });
    await d.body?.cancel();
    assertEquals(d.status, 200);
    const still = await call("GET", `/invoices/${draft.id}`, undefined, sid);
    assertEquals(still.body.status, "draft");

    const other = await login("+15125551232");
    const theirs = await fetch(`${BASE}/invoices/${inv.id}/print`, {
      headers: { "x-session-id": other },
    });
    await theirs.body?.cancel();
    assertEquals(theirs.status, 404);
    const nobody = await fetch(`${BASE}/invoices/${inv.id}/print`);
    await nobody.body?.cancel();
    assertEquals(nobody.status, 401);
  });
});

Deno.test("REQ-1222 GET /invoices/:id/pay-qr gives the pay link and the print PDF's own QR matrix; none for a draft, a void or a paid invoice; another account 404", async () => {
  await withServer(async () => {
    const sid = await login("+15125551233");
    const inv = await invoice(sid);
    const r = await call("GET", `/invoices/${inv.id}/pay-qr`, undefined, sid);
    assertEquals(r.status, 200, JSON.stringify(r.body));
    assertMatch(r.body.url, new RegExp(`/i/${inv.id}$`));
    assertEquals(r.body.rows, qrRows(r.body.url));
    assert(r.body.rows.length >= 21);

    const draft = await invoice(sid, "draft");
    const d = await call("GET", `/invoices/${draft.id}/pay-qr`, undefined, sid);
    assertEquals(d.status, 409);
    assertEquals(d.body.reason, "no_qr");

    const voided = await invoice(sid);
    const v = await call("POST", `/invoices/${voided.id}/void`, {
      reason: "dup",
    }, sid);
    assert(v.status < 300, JSON.stringify(v.body));
    assertEquals(
      (await call("GET", `/invoices/${voided.id}/pay-qr`, undefined, sid))
        .status,
      409,
    );

    const paid = await invoice(sid);
    const pay = await call("POST", "/payments", {
      invoiceId: paid.id,
      amount: 6000,
      method: "zelle",
      receivedAt: "2026-12-10T15:00:00.000Z",
    }, sid);
    assert(pay.status < 300, JSON.stringify(pay.body));
    assertEquals(
      (await call("GET", `/invoices/${paid.id}/pay-qr`, undefined, sid)).status,
      409,
    );

    const other = await login("+15125551234");
    assertEquals(
      (await call("GET", `/invoices/${inv.id}/pay-qr`, undefined, other))
        .status,
      404,
    );
  });
});
