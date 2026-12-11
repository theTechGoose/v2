/**
 * REQ-1259 — Raphael, 2026-12-11, on production (the A2Z account): "my friend
 * paid 30 on venmo with reference number 56 and the payment reciept i got via
 * email says nothing about the payment method or reference number".
 *
 * Reproduced on a real backend, both ways a payment reaches a customer's inbox:
 *   A. the owner records it (the "Payment received" form → POST /payments —
 *      what /invoices?open=<id>&pay=1 opens): ONE email, "Paid — Invoice …",
 *      with no reference anywhere;
 *   B. the customer says "I paid" and the owner confirms (confirm-payment):
 *      that email plus "Receipt for …", which had "(ref 56)" and no method.
 * Every one of those emails now carries Payment details: the payment method,
 * the reference number, the amount and the day it was received.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [AnalyticsModule] })
class TestApp {}

const PORT = 9259;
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
  const raw = await r.text();
  let parsed: unknown = raw;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

/** an email's words as a reader sees them */
function words(m: SendEmailInput): string {
  return (m.htmlBody ?? "").replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ")
    .trim();
}

/** every email the server sends, captured at the seam (never a real send) */
const mails: SendEmailInput[] = [];
async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  const email = EmailService.prototype.send;
  const sms = SmsService.prototype.send;
  EmailService.prototype.send = function (m: SendEmailInput) {
    mails.push(m);
    return Promise.resolve({ ok: true } as never);
  };
  SmsService.prototype.send = function () {
    return Promise.resolve({ ok: true } as never);
  };
  mails.length = 0;
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    await resetKv();
    EmailService.prototype.send = email;
    SmsService.prototype.send = sms;
  }
}

async function login(phone: string): Promise<string> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const sid = v.body.sessionId as string;
  await call("PUT", "/me", { name: "A2Z Owner", language: "en" }, sid);
  return sid;
}

async function customer(
  sid: string,
  extra: Record<string, unknown> = {},
): Promise<string> {
  const c = await call("POST", "/customers", {
    name: "Frank Friend",
    email: "frank@example.com",
    ...extra,
  }, sid);
  assert(c.body?.id, JSON.stringify(c.body));
  return c.body.id;
}

async function invoice(sid: string, customerId: string): Promise<string> {
  const r = await call("POST", "/invoices", {
    status: "sent",
    customerId,
    jobName: "Mowing",
    billTo: { name: "Frank Friend" },
    lineItems: [{
      description: "Mowing",
      quantity: 1,
      unit: "job",
      price: 3000,
    }],
    subtotalCents: 3000,
    amount: 3000,
    dueDate: "2026-12-30",
  }, sid);
  assert(r.body?.id, JSON.stringify(r.body));
  return r.body.id;
}

const paidMail = () => mails.filter((m) => /^(Paid|Pagada) — /.test(m.subject));
const receiptMail = () =>
  mails.filter((m) => /^(Receipt for|Recibo de) /.test(m.subject));

Deno.test("REQ-1259 the owner records $30 by Venmo, reference 56 (the Payment received form): the one email the customer gets says the payment method and the reference number", async () => {
  await withServer(async () => {
    const sid = await login("+15125591259");
    const inv = await invoice(sid, await customer(sid));
    mails.length = 0;
    const p = await call("POST", "/payments", {
      invoiceId: inv,
      amount: 3000,
      method: "venmo",
      receivedAt: "2026-12-11T21:32:00.000Z",
      reference: "56",
    }, sid);
    assertEquals(p.status, 200, JSON.stringify(p.body));

    assertEquals(
      mails.map((m) => m.subject),
      ["Paid — Invoice INV-001 from A2Z Owner"],
      "the paid invoice is the one email of a payment the owner records",
    );
    const w = words(mails[0]);
    assert(w.includes("Payment details"), w);
    assert(w.includes("Payment method Venmo"), w);
    assert(w.includes("Reference number 56"), w);
    assert(w.includes("Amount $30.00"), w);
    assert(w.includes("Date received December 11, 2026"), w);
  });
});

Deno.test("REQ-1259 the customer says they paid by Venmo, reference 56, and the owner confirms: the receipt email and the paid invoice both say the payment method and the reference number", async () => {
  await withServer(async () => {
    const sid = await login("+15125591260");
    const inv = await invoice(sid, await customer(sid));
    const claim = await call("POST", `/invoices/${inv}/claim-payment`, {
      method: "venmo",
      reference: "56",
    });
    assertEquals(claim.status, 200, JSON.stringify(claim.body));
    mails.length = 0; // the owner's claim alert is not the customer's receipt
    const conf = await call(
      "POST",
      `/invoices/${inv}/confirm-payment`,
      { reference: "56" },
      sid,
    );
    assertEquals(conf.status, 200, JSON.stringify(conf.body));

    assertEquals(receiptMail().length, 1, "one receipt email");
    assertEquals(paidMail().length, 1, "one paid invoice");
    for (const m of [receiptMail()[0], paidMail()[0]]) {
      const w = words(m);
      assert(w.includes("Payment method Venmo"), `${m.subject}: ${w}`);
      assert(w.includes("Reference number 56"), `${m.subject}: ${w}`);
      assert(w.includes("Amount $30.00"), `${m.subject}: ${w}`);
    }
  });
});

Deno.test("REQ-1259 no reference typed: the email names the method and has no Reference number row", async () => {
  await withServer(async () => {
    const sid = await login("+15125591261");
    const inv = await invoice(sid, await customer(sid));
    mails.length = 0;
    const p = await call("POST", "/payments", {
      invoiceId: inv,
      amount: 3000,
      method: "cash",
      receivedAt: "2026-12-11T21:32:00.000Z",
    }, sid);
    assertEquals(p.status, 200, JSON.stringify(p.body));
    assertEquals(paidMail().length, 1);
    const w = words(paidMail()[0]);
    assert(w.includes("Payment method Cash"), w);
    assertEquals(w.includes("Reference number"), false, w);
  });
});

Deno.test("REQ-1259 a check for part and Venmo for the rest: the paid invoice lists both payments, each with its method and its reference", async () => {
  await withServer(async () => {
    const sid = await login("+15125591262");
    const inv = await invoice(sid, await customer(sid));
    mails.length = 0;
    const first = await call("POST", "/payments", {
      invoiceId: inv,
      amount: 1000,
      method: "check",
      receivedAt: "2026-12-01T17:00:00.000Z",
      reference: "1042",
    }, sid);
    assertEquals(first.status, 200, JSON.stringify(first.body));
    assertEquals(mails.length, 0, "a part payment mails nobody (as before)");
    const rest = await call("POST", "/payments", {
      invoiceId: inv,
      amount: 2000,
      method: "venmo",
      receivedAt: "2026-12-11T21:32:00.000Z",
      reference: "56",
    }, sid);
    assertEquals(rest.status, 200, JSON.stringify(rest.body));
    assertEquals(paidMail().length, 1);
    const w = words(paidMail()[0]);
    assert(w.includes("Payments received"), w);
    assert(
      w.includes(
        "Payment method Check Reference number 1042 Amount $10.00 Date received December 1, 2026",
      ),
      w,
    );
    assert(
      w.includes(
        "Payment method Venmo Reference number 56 Amount $20.00 Date received December 11, 2026",
      ),
      w,
    );
    assert(
      w.indexOf("1042") < w.indexOf("Reference number 56"),
      "oldest first",
    );
  });
});

Deno.test("REQ-1259 a Spanish-speaking customer reads Método de pago and Número de referencia", async () => {
  await withServer(async () => {
    const sid = await login("+15125591263");
    const inv = await invoice(sid, await customer(sid, { language: "es" }));
    mails.length = 0;
    const p = await call("POST", "/payments", {
      invoiceId: inv,
      amount: 3000,
      method: "check",
      receivedAt: "2026-12-11T21:32:00.000Z",
      reference: "56",
    }, sid);
    assertEquals(p.status, 200, JSON.stringify(p.body));
    assertEquals(paidMail().length, 1);
    const w = words(paidMail()[0]);
    assert(w.includes("Método de pago Cheque"), w);
    assert(w.includes("Número de referencia 56"), w);
  });
});
