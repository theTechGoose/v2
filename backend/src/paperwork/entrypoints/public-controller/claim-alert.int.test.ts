/**
 * REQ-1227 — "Venmo, Zelle, or Check, they want confirmation if they paid." Through the booted
 * app: the customer's POST /invoices/:id/claim-payment sends the owner one text and one email;
 * a replay or a changed claim inside the quiet window sends none (the route is open to anyone
 * with the link); after the owner answers "Didn't get it" the next claim alerts again; a sender
 * that fails never fails the customer's claim. The two senders are captured on their prototypes
 * (this module's own isolate) — nothing real is sent and no provider env is touched.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { fakeStripeWorld } from "@core/data/stripe-gateway/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { EmailService, type SendEmailInput } from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [UsersModule, PaperworkModule] })
class TestApp {}

const PORT = 9227;
const PHONE = "+15125556327";
const J = { "content-type": "application/json" };
const H = (sid: string) => ({ ...J, "x-session-id": sid });
const url = (p: string) => `http://localhost:${PORT}${p}`;
const texts: SendSmsInput[] = [];
const emails: SendEmailInput[] = [];
let smsDown = false;

async function call(method: string, path: string, body?: unknown, headers: HeadersInit = J) {
  const r = await fetch(url(path), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  // deno-lint-ignore no-explicit-any
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function withServer(fn: (sid: string, userId: string) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("DENO_DEPLOY");
  Deno.env.delete("DENO_DEPLOYMENT_ID");
  await resetKv();
  fakeStripeWorld().reset();
  texts.length = 0;
  emails.length = 0;
  smsDown = false;
  const realSms = SmsService.prototype.send;
  const realEmail = EmailService.prototype.send;
  SmsService.prototype.send = (input: SendSmsInput) => {
    if (smsDown) return Promise.reject(new Error("provider down"));
    texts.push(input);
    return Promise.resolve({ ok: true });
  };
  EmailService.prototype.send = (input: SendEmailInput) => {
    emails.push(input);
    return Promise.resolve({ ok: true, reason: "test_capture" });
  };
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await call("POST", "/auth/send-otp", { phoneNumber: PHONE });
    const stored = await new OtpStore().get(PHONE);
    const v = await call("POST", "/auth/verify-otp", { phoneNumber: PHONE, code: stored!.code });
    texts.length = 0; // the sign-in code is not what this is about
    await fn(v.body.sessionId, v.body.user?.id ?? v.body.userId);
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
    acceptedPaymentMethods: {
      venmo: { enabled: true, handle: "@a2z-landscape" },
      zelle: { enabled: true, handle: "alex@example.com" },
      check: { enabled: true },
    },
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
  emails.length = 0;
  texts.length = 0;
  return inv.body as { id: string; number: string };
}

Deno.test("REQ-1227 the customer says they paid by Venmo: the owner gets one text and one email; the same claim again, or a changed one inside ten minutes, sends nothing more", async () => {
  await withServer(async (sid, userId) => {
    const inv = await sentInvoice(sid);
    const claim = await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "venmo", reference: "@ana-t" });
    assertEquals(claim.status, 200, JSON.stringify(claim.body));
    assertEquals([texts.length, emails.length], [1, 1], "one text and one email");
    assertEquals([texts[0].to, texts[0].account], [PHONE, userId]);
    assertEquals([emails[0].to, emails[0].account], ["alex@example.com", userId]);
    assertEquals(/Ana Torres says they paid \$65\.00 via Venmo/.test(texts[0].body), true, texts[0].body);
    assertEquals(texts[0].body.includes(`/invoices?open=${inv.id}`), true, texts[0].body);

    // a double tap
    assertEquals((await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "venmo", reference: "@ana-t" })).status, 200);
    // a changed claim, right away: recorded (the app shows it), the owner is not texted again
    assertEquals((await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "zelle" })).status, 200);
    assertEquals([texts.length, emails.length], [1, 1], "still one of each");
    const now = await call("GET", `/invoices/${inv.id}`, undefined, H(sid));
    assertEquals([now.body.status, now.body.paymentIntent.method], ["claimed", "zelle"]);

    // …but a change after the quiet window is told
    await new InvoiceStore().update(inv.id, userId, {
      claimAlertedAt: new Date(Date.now() - 11 * 60_000).toISOString(),
      // deno-lint-ignore no-explicit-any
    } as any);
    assertEquals((await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "check" })).status, 200);
    assertEquals([texts.length, emails.length], [2, 2]);
    assertEquals(/by check/.test(texts[1].body), true, texts[1].body);
  });
});

Deno.test("REQ-1227 after the owner answers \"Didn't get it\", the next claim alerts again at once; an invoice edit cannot clear the stamp", async () => {
  await withServer(async (sid) => {
    const inv = await sentInvoice(sid);
    await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "venmo" });
    assertEquals(texts.length, 1);
    const stamped = (await call("GET", `/invoices/${inv.id}`, undefined, H(sid))).body.claimAlertedAt;
    assertEquals(typeof stamped, "string");

    await call("PUT", `/invoices/${inv.id}`, { claimAlertedAt: null }, H(sid));
    assertEquals((await call("GET", `/invoices/${inv.id}`, undefined, H(sid))).body.claimAlertedAt, stamped, "the stamp is the server's");

    assertEquals((await call("POST", `/invoices/${inv.id}/reject-claim`, undefined, H(sid))).status, 200);
    assertEquals((await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "venmo" })).status, 200);
    assertEquals([texts.length, emails.length], [2, 2], "the second claim is news");

    const pub = await call("GET", `/invoices/${inv.id}/public`);
    assertEquals("claimAlertedAt" in pub.body, false, "the customer's page never carries the stamp");
  });
});

Deno.test("REQ-1227 a text provider that fails never fails the customer's claim", async () => {
  await withServer(async (sid) => {
    const inv = await sentInvoice(sid);
    smsDown = true;
    const claim = await call("POST", `/invoices/${inv.id}/claim-payment`, { method: "zelle" });
    assertEquals([claim.status, claim.body.ok], [200, true], JSON.stringify(claim.body));
    assertEquals(emails.length, 1, "the email still went");
    assertEquals((await call("GET", `/invoices/${inv.id}`, undefined, H(sid))).body.status, "claimed");
  });
});
