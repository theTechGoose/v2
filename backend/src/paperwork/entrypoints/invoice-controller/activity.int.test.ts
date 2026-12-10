/**
 * REQ-1230 — "add invoice activity, they want to know if their customer viewed their email
 * (invoice)". Through the booted app: the customer's page reports an open
 * (POST /invoices/:id/opened, no session); the business's own session is not the customer; a
 * reload inside a minute is not a second open; the owner reads the invoice's activity
 * (GET /invoices/:id/activity) — sent, opened, says they paid, payment; another account gets
 * 404; the first open rings the bell once.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { fakeStripeWorld } from "@core/data/stripe-gateway/mod.ts";
import { InvoiceOpensStore } from "@paperwork/domain/data/invoice-opens-store/mod.ts";
import { EmailService, type SendEmailInput } from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [UsersModule, PaperworkModule, CommunicationModule] })
class TestApp {}

const PORT = 9230;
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
  Deno.env.delete("DENO_DEPLOY");
  Deno.env.delete("DENO_DEPLOYMENT_ID");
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
const kinds = (r: { body: any }) => (r.body.events as { kind: string }[]).map((e) => e.kind);

Deno.test("REQ-1230 the customer opens the invoice: the owner's activity says so, with when and how often; a reload is not a second open; the owner looking at their own link is not the customer", async () => {
  await withServer(async () => {
    const alex = await login("+15125556301");
    const inv = await sentInvoice(alex.sid);
    const sent = await call("POST", `/invoices/${inv.id}/email`, {}, H(alex.sid));
    assertEquals(sent.status < 300, true, JSON.stringify(sent.body));

    const before = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(before.status, 200, JSON.stringify(before.body));
    assertEquals(kinds(before), ["sent", "not_opened"]);
    assertEquals([before.body.events[0].channel, before.body.events[0].to], ["email", "ana@example.com"]);

    // the owner previews their own link: not an open
    const own = await call("POST", `/invoices/${inv.id}/opened`, {}, H(alex.sid));
    assertEquals([own.status, own.body.counted], [200, false], JSON.stringify(own.body));
    assertEquals(await new InvoiceOpensStore().get(inv.id), null);

    // the customer: no session
    const first = await call("POST", `/invoices/${inv.id}/opened`, {});
    assertEquals([first.status, first.body.counted], [200, true], JSON.stringify(first.body));
    const again = await call("POST", `/invoices/${inv.id}/opened`, {});
    assertEquals([again.status, again.body.counted], [200, false], "a reload inside a minute");
    const rec = await new InvoiceOpensStore().get(inv.id);
    assertEquals([rec?.count, rec?.userId, rec?.invoiceId], [1, alex.userId, inv.id]);

    const after = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(kinds(after), ["sent", "opened"]);
    const opened = after.body.events[1];
    assertEquals(opened.count, 1);
    assert(Date.now() - Date.parse(opened.at) < 10_000, "opened just now");

    // the bell rang once, naming the customer and the invoice
    const bell = await call("GET", "/notifications?limit=20", undefined, H(alex.sid));
    const rows = (Array.isArray(bell.body) ? bell.body : bell.body.items ?? bell.body.notifications) as {
      titleKey?: string;
      title: string;
    }[];
    const opens = rows.filter((n) => n.titleKey === "notify.invoice.opened");
    assertEquals(opens.length, 1, JSON.stringify(rows.map((n) => n.titleKey)));
    assert(opens[0].title.includes("Ana Torres") && opens[0].title.includes(inv.number), opens[0].title);
  });
});

Deno.test("REQ-1230 the list goes on: says they paid, then the payment; a draft counts no open; another account gets 404; an unknown invoice is a 404", async () => {
  await withServer(async () => {
    const alex = await login("+15125556302");
    const blair = await login("+15125556303");
    const inv = await sentInvoice(alex.sid);
    await call("POST", `/invoices/${inv.id}/opened`, {});
    assertEquals((await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "venmo" })).status, 200);
    let list = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(kinds(list), ["opened", "claimed"]);
    assertEquals([list.body.events[1].method, list.body.events[1].amountCents], ["venmo", 6500]);

    assertEquals((await call("POST", `/invoices/${inv.id}/confirm-payment`, {}, H(alex.sid))).status < 300, true);
    list = await call("GET", `/invoices/${inv.id}/activity`, undefined, H(alex.sid));
    assertEquals(kinds(list).filter((k) => k === "payment").length, 1, JSON.stringify(kinds(list)));
    assertEquals(kinds(list).includes("claimed"), false, "a confirmed claim is the payment, not a second line");

    assertEquals((await call("GET", `/invoices/${inv.id}/activity`, undefined, H(blair.sid))).status, 404);
    assertEquals((await call("GET", `/invoices/${inv.id}/activity`)).status, 401);

    const customer = await call("POST", "/customers", { name: "Draft Person" }, H(alex.sid));
    const draft = await call("POST", "/invoices", { customerId: customer.body.id, status: "draft", jobName: "Later", amount: 1000 }, H(alex.sid));
    const d = await call("POST", `/invoices/${draft.body.id}/opened`, {});
    assertEquals([d.status, d.body.counted], [200, false], "a draft is not the customer's yet");
    assertEquals((await call("POST", "/invoices/nope/opened", {})).status, 404);
  });
});
