/**
 * REQ-1242 — "i want to be able to see the events in customer view -> invoices". Through the
 * booted app: GET /customers/:id/workspace gives each of the customer's invoices its `activity`,
 * and it is the very list GET /invoices/:id/activity (REQ-1230) answers for that invoice — sent,
 * opened by the customer, payment. A draft nothing happened on has none; another customer's
 * invoice is not on the page.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { UsersModule } from "@users/mod-root.ts";
import { CrmModule } from "@crm/mod-root.ts";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { fakeStripeWorld } from "@core/data/stripe-gateway/mod.ts";
import { EmailService, type SendEmailInput } from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [UsersModule, CrmModule, PaperworkModule, CommunicationModule, AnalyticsModule] })
class TestApp {}

const PORT = 9242;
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
  return v.body.sessionId as string;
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

Deno.test("REQ-1242 the customer's page carries each invoice's events: the same list the invoice's own activity answers — sent, opened, payment; a draft has none; another customer's invoice is not there", async () => {
  await withServer(async () => {
    const sid = await login("+15125556421");
    await call("PUT", "/me", { name: "Alex Owner", email: "alex@example.com", language: "en" }, H(sid));
    await call("PUT", "/profile/identity", { businessName: "A2Z Landscape" }, H(sid));
    const ana = (await call("POST", "/customers", { name: "Ana Torres", email: "ana@example.com" }, H(sid))).body;
    const bob = (await call("POST", "/customers", { name: "Bob Reyes", email: "bob@example.com" }, H(sid))).body;
    const invoice = (customerId: string, status: string, jobName: string) =>
      call("POST", "/invoices", { customerId, status, jobName, amount: 6500, issuedDate: "2026-12-01", dueDate: "2026-12-31" }, H(sid))
        .then((r) => r.body as { id: string });

    const paid = await invoice(ana.id, "sent", "Lawn care");
    const waiting = await invoice(ana.id, "sent", "Hedge trim");
    const draft = await invoice(ana.id, "draft", "Not sent yet");
    const bobs = await invoice(bob.id, "sent", "Somebody else's");

    // the first one: emailed, opened by the customer (no session), then paid
    assertEquals((await call("POST", `/invoices/${paid.id}/email`, {}, H(sid))).status < 300, true);
    assertEquals((await call("POST", `/invoices/${paid.id}/opened`, {})).body.counted, true);
    // recorded the way the Record-payment form does: "received on" is a day, with no time
    const today = new Date().toISOString().slice(0, 10);
    const pay = await call("POST", "/payments", { invoiceId: paid.id, amount: 6500, method: "zelle", receivedAt: today }, H(sid));
    assertEquals(pay.status < 300, true, JSON.stringify(pay.body));
    // the second: emailed, never opened
    assertEquals((await call("POST", `/invoices/${waiting.id}/email`, {}, H(sid))).status < 300, true);
    // Bob's is emailed too: his events must not leak onto Ana's page
    assertEquals((await call("POST", `/invoices/${bobs.id}/email`, {}, H(sid))).status < 300, true);

    const ws = await call("GET", `/customers/${ana.id}/workspace`, undefined, H(sid));
    assertEquals(ws.status, 200, JSON.stringify(ws.body).slice(0, 300));
    // deno-lint-ignore no-explicit-any
    const row = (id: string) => (ws.body.invoices as any[]).find((i) => i.id === id);
    const kinds = (id: string) => (row(id).activity as { kind: string }[]).map((e) => e.kind);

    // REQ-1230 REVISION 2: the payment dated with today's day comes after today's send and open
    // (recording the payment emails her a receipt: the last line)
    assertEquals(kinds(paid.id), ["sent", "opened", "payment", "receipt"]);
    assertEquals(kinds(waiting.id), ["sent", "not_opened"]);
    assertEquals(row(draft.id).activity, [], "a draft nothing happened on has no events");
    assertEquals(row(bobs.id), undefined, "another customer's invoice is not on her page");

    // the very list the invoice's own activity answers
    for (const id of [paid.id, waiting.id, draft.id]) {
      const own = await call("GET", `/invoices/${id}/activity`, undefined, H(sid));
      assertEquals(own.status, 200);
      assertEquals(row(id).activity, own.body.events, `the page's list is the invoice's own list (${id})`);
    }
    const sent = row(paid.id).activity[0];
    assertEquals([sent.channel, sent.to], ["email", "ana@example.com"]);
    const opened = row(paid.id).activity[1];
    assert(opened.count === 1 && Date.now() - Date.parse(opened.at) < 10_000, "opened once, just now");
  });
});
