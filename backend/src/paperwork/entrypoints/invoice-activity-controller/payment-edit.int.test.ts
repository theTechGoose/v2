/**
 * REQ-1263 (part of REQ-1243: "need to be able to edit any object in this application, payment,
 * invoice, customer etc...") — a payment listed on an invoice is edited from there. Through the
 * booted app: the invoice's activity (GET /invoices/:id/activity) names each payment — its id, the
 * day on its record, its reference — so the row can open the payment's edit form; after the edit
 * (PUT /payments/:id) the same row shows the new amount and method and the invoice is paid; a
 * deleted payment leaves the list; another account can neither read the list nor change the payment.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { fakeStripeWorld } from "@core/data/stripe-gateway/mod.ts";
import { EmailService, type SendEmailInput } from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [UsersModule, PaperworkModule, CommunicationModule] })
class TestApp {}

const PORT = 9263;
const J = { "content-type": "application/json" };
const H = (sid: string) => ({ ...J, "x-session-id": sid });

async function call(method: string, path: string, body?: unknown, headers: HeadersInit = J) {
  const r = await fetch(`http://localhost:${PORT}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  // deno-lint-ignore no-explicit-any
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", { phoneNumber: phone, code: stored!.code });
  return { sid: v.body.sessionId as string, userId: (v.body.user?.id ?? v.body.userId) as string };
}

async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  fakeStripeWorld().reset();
  const realSms = SmsService.prototype.send;
  const realEmail = EmailService.prototype.send;
  SmsService.prototype.send = (_i: SendSmsInput) => Promise.resolve({ ok: true });
  EmailService.prototype.send = (_i: SendEmailInput) => Promise.resolve({ ok: true, reason: "test_capture" });
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    SmsService.prototype.send = realSms;
    EmailService.prototype.send = realEmail;
    await resetKv();
  }
}

async function sentInvoice(sid: string) {
  await call("PUT", "/me", { name: "Alex Owner", email: "alex@example.com", language: "en" }, H(sid));
  await call("PUT", "/profile/identity", {
    businessName: "A2Z Landscape",
    acceptedPaymentMethods: { venmo: { enabled: true, handle: "@a2z-landscape" } },
  }, H(sid));
  const customer = await call("POST", "/customers", { name: "Ana Torres", email: "ana@example.com" }, H(sid));
  const inv = await call("POST", "/invoices", {
    customerId: customer.body.id,
    status: "sent",
    jobName: "Lawn care",
    amount: 6500,
    issuedDate: "2026-12-01",
    dueDate: "2026-12-31",
  }, H(sid));
  return inv.body as { id: string; number: string };
}

// deno-lint-ignore no-explicit-any
const payments = (r: { body: any }) => (r.body.events as Record<string, unknown>[]).filter((e) => e.kind === "payment");

Deno.test("REQ-1263 the invoice's activity names each payment (id, day, reference); an edit of that payment shows on the same row; a delete removes it; another account gets neither", async () => {
  await withServer(async () => {
    const alex = await login("+15125556311");
    const blair = await login("+15125556312");
    const inv = await sentInvoice(alex.sid);
    const made = await call("POST", "/payments", {
      invoiceId: inv.id,
      amount: 4000,
      method: "check",
      receivedAt: "2026-12-05",
      reference: "Check 1042",
    }, H(alex.sid));
    assertEquals(made.status < 300, true, JSON.stringify(made.body));
    const payId = (made.body.payment?.id ?? made.body.id) as string;
    assertEquals(typeof payId, "string", JSON.stringify(made.body));

    let list = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(list.status, 200, JSON.stringify(list.body));
    let [row] = payments(list);
    assertEquals(
      [row.paymentId, row.receivedAt, row.reference, row.amountCents, row.method],
      [payId, "2026-12-05", "Check 1042", 4000, "check"],
      JSON.stringify(row),
    );
    assertEquals("reversedAt" in row, false);

    // the edit the row opens: the full amount, in cash, another day, another reference
    const put = await call("PUT", `/payments/${payId}`, {
      amount: 6500,
      method: "cash",
      receivedAt: "2026-12-06",
      reference: "Envelope",
    }, H(alex.sid));
    assertEquals(put.status, 200, JSON.stringify(put.body));
    list = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(payments(list).length, 1, "still one payment");
    [row] = payments(list);
    assertEquals(
      [row.paymentId, row.receivedAt, row.reference, row.amountCents, row.method],
      [payId, "2026-12-06", "Envelope", 6500, "cash"],
      JSON.stringify(row),
    );
    const paid = await call("GET", `/invoices/${inv.id}`, undefined, H(alex.sid));
    assertEquals([paid.body.status, paid.body.paidCents], ["paid", 6500], JSON.stringify(paid.body));

    // another account: not the list, not the payment
    assertEquals((await call("GET", `/invoices/${inv.id}/activity`, undefined, H(blair.sid))).status, 404);
    const foreign = await call("PUT", `/payments/${payId}`, { amount: 1 }, H(blair.sid));
    assertEquals([403, 404].includes(foreign.status), true, `another account's edit: ${foreign.status}`);
    const same = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(payments(same)[0].amountCents, 6500, "untouched by the other account");

    // deleted: it leaves the list and the invoice is open again
    assertEquals((await call("DELETE", `/payments/${payId}`, undefined, H(alex.sid))).status < 300, true);
    list = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(payments(list).length, 0);
  });
});
