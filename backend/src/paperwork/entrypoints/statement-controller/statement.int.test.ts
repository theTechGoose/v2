/**
 * REQ-1214 — "Access to print account statements for their clients." Over
 * HTTP, app booted: GET /customers/:id/statement (the rows and totals for a
 * period, JSON) and GET /customers/:id/statement/pdf (the same statement as a
 * print-ready PDF the browser shows inline). Owner-scoped: another account's
 * customer id is 404.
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

async function ok(method: string, path: string, body: unknown, sid: string) {
  const r = await call(method, path, body, sid);
  assert(
    r.status < 300,
    `${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`,
  );
  return r.body;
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

async function login(phone: string, name: string): Promise<string> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const sid = v.body.sessionId as string;
  await call("PUT", "/me", { name, language: "en" }, sid);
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

/** Rosa: one invoice before March, two in March, a draft and a void one; three payments, one charged back. */
async function seedRosa(sid: string) {
  const rosa = await ok("POST", "/customers", {
    name: "Rosa Diaz",
    address: "725 Frederick Rd, Myrtle Beach, SC 29577",
  }, sid);
  const mk = (b: Record<string, unknown>) =>
    ok("POST", "/invoices", {
      customerId: rosa.id,
      billTo: { name: "Rosa Diaz" },
      ...b,
    }, sid);
  const old = await mk({
    amount: 400_00,
    jobName: "Fence repair",
    status: "sent",
    issuedDate: "2026-02-10",
    dueDate: "2026-02-24",
  });
  const march = await mk({
    amount: 250_75,
    jobName: "Gutter clean",
    status: "sent",
    issuedDate: "2026-03-05",
    dueDate: "2026-03-19",
  });
  const late = await mk({
    amount: 120_00,
    jobName: "Window wash",
    status: "sent",
    issuedDate: "2026-03-20",
    dueDate: "2026-04-19",
  });
  await mk({ amount: 999_00, jobName: "Draft job", status: "draft" });
  const voided = await mk({
    amount: 555_00,
    jobName: "Wrong job",
    status: "sent",
    issuedDate: "2026-03-07",
    dueDate: "2026-03-21",
  });
  await ok("POST", `/invoices/${voided.id}/void`, { reason: "Wrong job" }, sid);
  // REQ-1214 AMENDMENT (REQ-1283): a reference number is recorded once per
  // account, so each of these payments carries its own.
  let paid = 0;
  const pay = (
    invoiceId: string,
    amount: number,
    receivedAt: string,
    method = "check",
  ) =>
    ok("POST", "/payments", {
      invoiceId,
      amount,
      method,
      receivedAt,
      reference: `CHK-${++paid}`,
    }, sid);
  await pay(old.id, 100_00, "2026-02-20"); // before March → in the opening balance
  await pay(old.id, 150_00, "2026-03-10", "zelle"); // a March credit on a February invoice
  const bounced = await pay(march.id, 50_00, "2026-03-12", "card");
  await ok("POST", `/payments/${bounced.id}/chargeback`, {}, sid);
  return { rosa, old, march, late };
}

Deno.test("REQ-1214 GET /customers/:id/statement: the period's rows and totals to the cent; drafts, voids and a charged-back payment left out; another account's customer is 404", async () => {
  await withServer(async () => {
    const sid = await login("+15125551214", "Statement Owner");
    const { rosa, old, march, late } = await seedRosa(sid);

    const r = await call(
      "GET",
      `/customers/${rosa.id}/statement?from=2026-03-01&to=2026-03-31`,
      undefined,
      sid,
    );
    assertEquals(r.status, 200, JSON.stringify(r.body));
    const s = r.body;
    assertEquals([s.from, s.to], ["2026-03-01", "2026-03-31"]);
    assertEquals(s.customer.name, "Rosa Diaz");
    assertEquals(
      s.openingCents,
      300_00,
      "Fence repair $400 − $100 paid in February",
    );
    assertEquals(s.chargesCents, 370_75, "$250.75 + $120.00");
    assertEquals(
      s.paymentsCents,
      150_00,
      "the Zelle payment; the charged-back card payment is no credit",
    );
    assertEquals(s.closingCents, 520_75);
    assertEquals(
      s.rows.map((
        x: {
          date: string;
          kind: string;
          invoiceNumber: string;
          amountCents: number;
          balanceCents: number;
        },
      ) => [x.date, x.kind, x.invoiceNumber, x.amountCents, x.balanceCents]),
      [
        ["2026-03-05", "charge", march.number, 250_75, 550_75],
        ["2026-03-10", "credit", old.number, 150_00, 400_75],
        ["2026-03-20", "charge", late.number, 120_00, 520_75],
      ],
    );
    // aging as of Mar 31: Fence $150 open, 35 days past due; Gutter $250.75, 12 days; Window, not due
    assertEquals(s.aging, {
      currentCents: 120_00,
      days1to30Cents: 250_75,
      days31to60Cents: 150_00,
      days61to90Cents: 0,
      days90plusCents: 0,
    });

    // all time (no from): from the first charge
    const all =
      (await call(
        "GET",
        `/customers/${rosa.id}/statement?to=2026-03-31`,
        undefined,
        sid,
      )).body;
    assertEquals([all.from, all.openingCents, all.closingCents], [
      "2026-02-10",
      0,
      520_75,
    ]);

    // a bad period is 400
    assertEquals(
      (await call(
        "GET",
        `/customers/${rosa.id}/statement?from=2026-04-01&to=2026-03-01`,
        undefined,
        sid,
      )).status,
      400,
    );
    assertEquals(
      (await call(
        "GET",
        `/customers/${rosa.id}/statement?to=March`,
        undefined,
        sid,
      )).status,
      400,
    );

    // another account: 404 on both, no session: 401
    const other = await login("+15125551215", "Someone Else");
    assertEquals(
      (await call(
        "GET",
        `/customers/${rosa.id}/statement?to=2026-03-31`,
        undefined,
        other,
      )).status,
      404,
    );
    const pdfOther = await fetch(
      `${BASE}/customers/${rosa.id}/statement/pdf?to=2026-03-31`,
      { headers: { "x-session-id": other } },
    );
    assertEquals(pdfOther.status, 404);
    await pdfOther.body?.cancel();
    assertEquals(
      (await call("GET", `/customers/${rosa.id}/statement?to=2026-03-31`))
        .status,
      401,
    );
  });
});

Deno.test("REQ-1214 GET /customers/:id/statement/pdf: an inline PDF named statement-<customer number>-<to>.pdf, titled Statement, with her name, an invoice number and the amount due", async () => {
  await withServer(async () => {
    const sid = await login("+15125551216", "Statement Owner");
    const { rosa, march } = await seedRosa(sid);
    const res = await fetch(
      `${BASE}/customers/${rosa.id}/statement/pdf?from=2026-03-01&to=2026-03-31`,
      {
        headers: { "x-session-id": sid },
      },
    );
    assertEquals(res.status, 200);
    assertEquals(res.headers.get("content-type"), "application/pdf");
    assertEquals(
      res.headers.get("content-disposition"),
      `inline; filename="statement-${rosa.number}-2026-03-31.pdf"`,
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    assertEquals(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-");
    const doc = await PDFDocument.load(bytes);
    assertEquals(doc.getPageCount(), 1);
    const [w, h] = [doc.getPage(0).getWidth(), doc.getPage(0).getHeight()];
    assertEquals([w, h], [612, 792], "US Letter");
    const drawn = await drawnText(bytes);
    for (
      const word of [
        "Statement",
        "Rosa Diaz",
        "725 Frederick Rd",
        march.number,
        "$520.75",
        "Amount due",
        "Mar 1, 2026",
      ]
    ) {
      assert(draws(drawn, word), `the PDF draws "${word}"`);
    }
    assert(!draws(drawn, "Draft job"), "a draft is not on it");
    assert(!draws(drawn, "Wrong job"), "a void invoice is not on it");
  });
});

Deno.test("REQ-1214 statement PDF: in the customer's language (Estado de cuenta), and a 60+ row history runs over more than one page, numbered", async () => {
  await withServer(async () => {
    const sid = await login("+15125551217", "Statement Owner");
    const ana = await ok("POST", "/customers", {
      name: "Ana Long",
      language: "es",
    }, sid);
    let last = "";
    for (let i = 0; i < 35; i++) {
      const d = new Date(Date.UTC(2026, 0, 1 + i * 5)).toISOString().slice(
        0,
        10,
      );
      const inv = await ok("POST", "/invoices", {
        customerId: ana.id,
        billTo: { name: "Ana Long" },
        amount: 100_00 + i,
        jobName: `Visita ${i + 1}`,
        status: "sent",
        issuedDate: d,
        dueDate: d,
      }, sid);
      last = inv.number;
      if (i < 30) {
        await ok("POST", "/payments", {
          invoiceId: inv.id,
          amount: 100_00,
          method: "cash",
          receivedAt: d,
        }, sid);
      }
    }
    const s =
      (await call(
        "GET",
        `/customers/${ana.id}/statement?to=2026-12-31`,
        undefined,
        sid,
      )).body;
    assertEquals(s.rows.length, 65);
    assertEquals(s.lang, "es");
    const res = await fetch(
      `${BASE}/customers/${ana.id}/statement/pdf?to=2026-12-31`,
      { headers: { "x-session-id": sid } },
    );
    assertEquals(res.status, 200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const doc = await PDFDocument.load(bytes);
    assert(
      doc.getPageCount() > 1,
      `more than one page (${doc.getPageCount()})`,
    );
    const drawn = await drawnText(bytes);
    assert(draws(drawn, "Estado de cuenta"), "titled in Spanish");
    assert(draws(drawn, last), "the last invoice is drawn");
    assert(draws(drawn, `1 de ${doc.getPageCount()}`), "pages are numbered");
  });
});
