/**
 * REQ-1219 — a business whose Venmo is a phone number (what the sign-up
 * wizard asks for: "@username, phone number or email"), through the booted
 * app: the public invoice projects the handle as saved, and the invoice
 * email's Venmo button pays through Venmo's router with
 * `recipients=<the ten digits>` — never `venmo.com/<digits>`, which Venmo
 * answers with 404.
 */
import "#reflect-metadata";
import { assert, assertEquals, assertStringIncludes } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { fakeStripeWorld } from "@core/data/stripe-gateway/mod.ts";
import { SendPaperworkEmail } from "@paperwork/domain/coordinators/send-paperwork-email/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { LogPaperworkMessage } from "@communication/domain/coordinators/log-paperwork-message/mod.ts";
import { ConversationStore } from "@communication/domain/data/conversation-store/mod.ts";
import { MessageStore } from "@communication/domain/data/message-store/mod.ts";
import { StripeSettingsStore } from "@users/domain/data/stripe-settings-store/mod.ts";

@Module({ imports: [UsersModule, PaperworkModule] })
class TestApp {}

const PORT = 9219;
const J = { "content-type": "application/json" };
const H = (sid: string) => ({ ...J, "x-session-id": sid });
const url = (p: string) => `http://localhost:${PORT}${p}`;

async function login(): Promise<{ sid: string; userId: string }> {
  const phone = "+15125556319";
  await (await fetch(url("/auth/send-otp"), {
    method: "POST",
    headers: J,
    body: JSON.stringify({ phoneNumber: phone }),
  })).body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(url("/auth/verify-otp"), {
    method: "POST",
    headers: J,
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  return { sid: v.sessionId, userId: v.user?.id ?? v.userId };
}

async function withServer(fn: (sid: string, userId: string) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("DENO_DEPLOY");
  Deno.env.delete("DENO_DEPLOYMENT_ID");
  await resetKv();
  fakeStripeWorld().reset();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const { sid, userId } = await login();
    await fn(sid, userId);
  } finally {
    await server.stop();
    await resetKv();
  }
}

Deno.test("REQ-1219 a Venmo saved as a phone number: the public invoice carries it, and the invoice email's Venmo button pays through account.venmo.com/?txn=pay&recipients=<digits>, not venmo.com/<digits>", async () => {
  await withServer(async (sid, userId) => {
    const put = await fetch(url("/profile/identity"), {
      method: "PUT",
      headers: H(sid),
      body: JSON.stringify({
        businessName: "Alex Lawn & Roof",
        acceptedPaymentMethods: {
          venmo: { enabled: true, handle: "512-555-0108" },
        },
      }),
    });
    assertEquals(put.status, 200, await put.text());
    await (await fetch(url("/me"), {
      method: "PUT",
      headers: H(sid),
      body: JSON.stringify({ name: "Alex Owner" }),
    })).body?.cancel();
    const customer = await fetch(url("/customers"), {
      method: "POST",
      headers: H(sid),
      body: JSON.stringify({
        name: "Ana Torres",
        email: "ana@blackhole.postmarkapp.com",
      }),
    }).then((r) => r.json());
    const inv = await fetch(url("/invoices"), {
      method: "POST",
      headers: H(sid),
      body: JSON.stringify({
        customerId: customer.id,
        status: "sent",
        jobName: "Lawn care",
        amount: 6500,
        issuedDate: "2026-12-01",
        dueDate: "2026-12-31",
      }),
    }).then((r) => r.json());

    const pub = await fetch(url(`/invoices/${inv.id}/public`)).then((r) =>
      r.json()
    );
    const venmo = (pub.acceptedMethods as Array<{ method: string; handle?: string }>)
      .find((m) => m.method === "venmo");
    assertEquals(venmo?.handle, "512-555-0108", "the page gets the handle as saved");

    const email = new EmailService();
    const sent: SendEmailInput[] = [];
    email.send = (input: SendEmailInput) => {
      sent.push(input);
      return Promise.resolve({ ok: true, reason: "test_capture" });
    };
    const emailer = new SendPaperworkEmail(
      new QuoteStore(),
      new InvoiceStore(),
      new CustomerStore(),
      new UserStore(),
      new BusinessIdentityStore(),
      email,
      new LogPaperworkMessage(new ConversationStore(), new MessageStore()),
      undefined,
      undefined,
      new StripeSettingsStore(),
    );
    const out = await emailer.run(userId, { kind: "invoice", resourceId: inv.id });
    assertEquals(out.ok, true, JSON.stringify(out));
    const html = sent[0].htmlBody ?? "";
    assertStringIncludes(html, `data-pay-way="venmo"`);
    assertStringIncludes(
      html,
      "https://account.venmo.com/?txn=pay&amp;recipients=5125550108&amp;amount=65.00",
    );
    assert(
      !/venmo\.com\/5125550108/.test(html) && !/venmo\.com\/512-555-0108/.test(html),
      "no link that reads the phone number as a username",
    );
  });
});
