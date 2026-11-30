/**
 * REQ-1180 — a demo account's mail never leaves. Every send now says whose message it is
 * (`account`); this proves three real coordinators thread the document owner's id all the way
 * down to EmailService: with the owner marked as a demo the Postmark recorder sees NO request
 * while the coordinator still reports the mail delivered; an ordinary owner's mail does reach it.
 */
import { assert, assertEquals } from "#std/assert";
import { resetKv } from "@core/data/kv/mod.ts";
import { putDemoMark } from "@core/data/demo-account/mod.ts";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { ShortLinkStore } from "@paperwork/domain/data/shortlink-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { EventBus } from "@core/business/events/mod.ts";
import { LogPaperworkMessage } from "@communication/domain/coordinators/log-paperwork-message/mod.ts";
import { ConversationStore } from "@communication/domain/data/conversation-store/mod.ts";
import { MessageStore } from "@communication/domain/data/message-store/mod.ts";
import { SendPaymentReminder } from "./send-payment-reminder/mod.ts";
import { SendAcceptedAlert } from "./send-accepted-alert/mod.ts";
import { ConfirmPayment } from "./confirm-payment/mod.ts";
import { RenderReceiptPdf } from "./render-receipt-pdf/mod.ts";
import { MarkInvoicePaid } from "./mark-invoice-paid/mod.ts";
import { ComputeInvoiceBalance } from "./compute-invoice-balance/mod.ts";
import type { SendPaperworkEmail } from "./send-paperwork-email/mod.ts";

/** an EmailService whose real dispatch WOULD reach Postmark — here a recorder */
function recordingEmail() {
  const email = new EmailService();
  const requests: { url: string; body: string }[] = [];
  email.apiKeyOverride = "key";
  email.fetchOverride = ((url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), body: String(init?.body ?? "") });
    return Promise.resolve(
      new Response(JSON.stringify({ MessageID: "pm-1180" }), { status: 200 }),
    );
  }) as typeof fetch;
  return { email, requests };
}

/** an SmsService with no provider credentials: dev mode, never a request */
function quietSms() {
  return new SmsService();
}

function commsLogRecorder() {
  const log = new LogPaperworkMessage(
    new ConversationStore(),
    new MessageStore(),
  );
  const outbox: Parameters<LogPaperworkMessage["outbox"]>[0][] = [];
  const trail: Parameters<LogPaperworkMessage["run"]>[0][] = [];
  log.run = (row) => {
    trail.push(row);
    return Promise.resolve(undefined);
  };
  log.outbox = (row) => {
    outbox.push(row);
    return Promise.resolve(undefined);
  };
  return { log, outbox, trail };
}

async function freshKv() {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
}

function markDemo(userId: string) {
  return putDemoMark({
    userId,
    email: "hello@documonster.com",
    createdAt: "x",
    seededAt: "x",
    seeds: 1,
  });
}

// ── SendPaymentReminder ──────────────────────────────────────────────────

async function runReminder(demo: boolean) {
  await freshKv();
  const { email, requests } = recordingEmail();
  const users = new UserStore();
  const customers = new CustomerStore();
  const invoices = new InvoiceStore();
  const reminders = new SendPaymentReminder(
    invoices,
    customers,
    users,
    new BusinessIdentityStore(),
    email,
    quietSms(),
    new ShortLinkStore(),
    new EventBus(),
  );
  const owner = await users.create({ phoneNumber: "+15125551180" });
  if (demo) await markDemo(owner.id);
  const customer = await customers.create(owner.id, {
    name: "Dana Demo",
    email: "dana@example.com",
  });
  await invoices.create(owner.id, {
    customerId: customer.id,
    amount: 480_00,
    dueDate: "2026-05-01",
    status: "sent",
  } as never);
  const out = await reminders.runAll(
    owner.id,
    new Date("2026-05-06T12:00:00Z"),
  );
  return { out, requests };
}

Deno.test("REQ-1180 SendPaymentReminder: a demo owner's reminder is reported sent and never reaches Postmark", async () => {
  const { out, requests } = await runReminder(true);
  assertEquals(
    out.map((r) => r.channels),
    [["email"]],
    "the reminder reports the email sent",
  );
  assertEquals(
    requests.length,
    0,
    "Postmark was asked for a demo account's reminder",
  );
});

Deno.test("REQ-1180 SendPaymentReminder: an ordinary owner's reminder does reach Postmark", async () => {
  const { out, requests } = await runReminder(false);
  assertEquals(out.map((r) => r.channels), [["email"]]);
  assertEquals(requests.length, 1);
  assert(requests[0].url.endsWith("/email"));
});

// ── SendAcceptedAlert ────────────────────────────────────────────────────

async function runAccepted(demo: boolean) {
  await freshKv();
  const { email, requests } = recordingEmail();
  const users = new UserStore();
  const customers = new CustomerStore();
  const quotes = new QuoteStore();
  const { log, trail } = commsLogRecorder();
  const alert = new SendAcceptedAlert(
    quotes,
    customers,
    users,
    email,
    quietSms(),
    log,
  );
  const owner = await users.create({ phoneNumber: "+15125551181" });
  await users.update(owner.id, { email: "owner@example.com", language: "en" });
  if (demo) await markDemo(owner.id);
  const customer = await customers.create(owner.id, {
    name: "María Nguyen",
    email: "maria@example.com",
  });
  const quote = await quotes.create(owner.id, {
    customerId: customer.id,
    summary: "Backyard junk removal",
    jobName: "Backyard Junk Removal",
    lineItems: [],
  });
  const res = await alert.run(quote.id);
  // the alert logs its email to the trail only when the send answered ok
  const emailed = trail.some((r) => r.channel === "email");
  return { res, emailed, requests };
}

Deno.test("REQ-1180 SendAcceptedAlert: a demo owner's accepted alert is reported sent and never reaches Postmark", async () => {
  const { res, emailed, requests } = await runAccepted(true);
  assertEquals(res.ok, true, "the alert reports delivered");
  assertEquals(emailed, true, "the alert's email is reported sent");
  assertEquals(
    requests.length,
    0,
    "Postmark was asked for a demo account's alert",
  );
});

Deno.test("REQ-1180 SendAcceptedAlert: an ordinary owner's accepted alert does reach Postmark", async () => {
  const { res, emailed, requests } = await runAccepted(false);
  assertEquals(res.ok, true);
  assertEquals(emailed, true);
  assertEquals(requests.length, 1);
});

// ── ConfirmPayment (the receipt) ─────────────────────────────────────────

async function runReceipt(demo: boolean) {
  await freshKv();
  const { email, requests } = recordingEmail();
  const invoices = new InvoiceStore();
  const payments = new PaymentStore();
  const customers = new CustomerStore();
  const { log, outbox } = commsLogRecorder();
  const receiptPdf = new RenderReceiptPdf();
  receiptPdf.run = () => Promise.resolve(new Uint8Array([37, 80, 68, 70]));
  const markPaid = new MarkInvoicePaid({} as SendPaperworkEmail, invoices);
  markPaid.run = () => Promise.resolve();
  const flow = new ConfirmPayment(
    invoices,
    payments,
    customers,
    new UserStore(),
    new BusinessIdentityStore(),
    email,
    quietSms(),
    new ShortLinkStore(),
    receiptPdf,
    log,
    new EventBus(),
    markPaid,
    new ComputeInvoiceBalance(invoices, payments, markPaid),
  );
  const owner = "u-1180";
  if (demo) await markDemo(owner);
  const c = await customers.create(owner, {
    name: "Rita Receipt",
    email: "rita@example.com",
  });
  const inv = await invoices.create(
    owner,
    {
      customerId: c.id,
      status: "claimed",
      amount: 300_00,
      lineItems: [{ description: "Mowing", quantity: 1, price: 300_00 }],
      paymentIntent: {
        method: "zelle",
        amount: 300_00,
        reference: "ZL-1180",
        claimedAt: new Date().toISOString(),
      },
    } as unknown as Parameters<InvoiceStore["create"]>[1],
  );
  const out = await flow.run(owner, inv.id);
  const receipt = outbox.find((r) =>
    r.kind === "receipt" && r.channel === "email"
  );
  return { out, receipt, requests };
}

Deno.test("REQ-1180 ConfirmPayment: a demo owner's receipt is reported sent and never reaches Postmark", async () => {
  const { out, receipt, requests } = await runReceipt(true);
  assertEquals(out.ok, true);
  assertEquals(receipt?.ok, true, "the outbox lists the receipt as sent");
  assertEquals(
    requests.length,
    0,
    "Postmark was asked for a demo account's receipt",
  );
});

Deno.test("REQ-1180 ConfirmPayment: an ordinary owner's receipt does reach Postmark", async () => {
  const { out, receipt, requests } = await runReceipt(false);
  assertEquals(out.ok, true);
  assertEquals(receipt?.ok, true);
  assertEquals(requests.length, 1);
});
