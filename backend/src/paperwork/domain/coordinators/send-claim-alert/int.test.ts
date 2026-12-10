/**
 * REQ-1227 — "Venmo, Zelle, or Check, they want confirmation if they paid." When a customer
 * says they paid (the "I sent it" on the invoice link), the OWNER gets one text and one email,
 * in the owner's language, naming the customer, the amount, the method and the invoice, with a
 * link that opens that invoice to confirm it. The coordinator against real stores (in-memory
 * KV); the two senders are captured, never real.
 */
import { assert, assertEquals, assertStringIncludes } from "#std/assert";
import { SendClaimAlert } from "./mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { EmailService, type SendEmailInput } from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import type { LogPaperworkMessage } from "@communication/domain/coordinators/log-paperwork-message/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

function fresh(opts: { smsThrows?: boolean } = {}) {
  const invoices = new InvoiceStore();
  const customers = new CustomerStore();
  const users = new UserStore();
  const email = new EmailService();
  const emails: SendEmailInput[] = [];
  email.send = (input: SendEmailInput) => {
    emails.push(input);
    return Promise.resolve({ ok: true, reason: "test_capture" });
  };
  const sms = new SmsService();
  const texts: SendSmsInput[] = [];
  sms.send = (input: SendSmsInput) => {
    if (opts.smsThrows) return Promise.reject(new Error("provider down"));
    texts.push(input);
    return Promise.resolve({ ok: true });
  };
  const logged: { channel: string; content: string; toAddress?: string }[] = [];
  const commsLog = {
    run: (m: { channel: string; content: string; toAddress?: string }) => {
      logged.push(m);
      return Promise.resolve(undefined);
    },
  } as unknown as LogPaperworkMessage;
  const alert = new SendClaimAlert(invoices, customers, users, email, sms, commsLog);
  return { invoices, customers, users, alert, emails, texts, logged };
}

async function seed(
  ctx: ReturnType<typeof fresh>,
  o: { phone: string; email?: string; lang: "en" | "es"; method: string; reference?: string; amount?: number },
) {
  const owner = await ctx.users.create({ phoneNumber: o.phone });
  await ctx.users.update(owner.id, { ...(o.email ? { email: o.email } : {}), language: o.lang });
  const customer = await ctx.customers.create(owner.id, { name: "Ana Torres", email: "ana@example.com" });
  const created = await ctx.invoices.create(owner.id, {
    customerId: customer.id,
    status: "sent",
    jobName: "Lawn care",
    amount: o.amount ?? 6500,
    dueDate: "2026-12-31",
  });
  const invoice = await ctx.invoices.update(created.id, owner.id, {
    status: "claimed",
    paymentIntent: {
      method: o.method,
      amount: o.amount ?? 6500,
      ...(o.reference ? { reference: o.reference } : {}),
      claimedAt: new Date().toISOString(),
    },
    // deno-lint-ignore no-explicit-any
  } as any);
  return { owner, customer, invoice };
}

Deno.test("REQ-1227 en: the owner gets one text and one email — who, how much, how, which invoice, the reference, and the link that opens it", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const ctx = fresh();
  const { owner, invoice } = await seed(ctx, {
    phone: "+15125556271",
    email: "alex@example.com",
    lang: "en",
    method: "venmo",
    reference: "@ana-t",
  });

  const res = await ctx.alert.run(invoice.id);
  assertEquals(res.ok, true, JSON.stringify(res));
  assertEquals([ctx.texts.length, ctx.emails.length], [1, 1]);
  const text = ctx.texts[0];
  assertEquals([text.to, text.account], ["+15125556271", owner.id]);
  for (const part of ["Ana Torres", "$65.00", "Venmo", invoice.number!, "@ana-t", `/invoices?open=${invoice.id}`]) {
    assertStringIncludes(text.body, part);
  }
  assert(/says they paid/i.test(text.body), text.body);
  const mail = ctx.emails[0];
  assertEquals([mail.to, mail.account], ["alex@example.com", owner.id]);
  for (const part of ["Ana Torres", "$65.00", "Venmo", invoice.number!]) {
    assertStringIncludes(mail.subject, part);
  }
  const html = mail.htmlBody ?? "";
  for (const part of ["Ana Torres", "$65.00", "Venmo", invoice.number!, "@ana-t", `/invoices?open=${invoice.id}`]) {
    assertStringIncludes(html, part);
  }
  assert(/can(&#39;|')t see your Venmo/i.test(html), "the email says why the owner has to check: we cannot see the money");
  assertEquals(ctx.logged.map((l) => l.channel).sort(), ["email", "text"], "both are in the account's message trail");
});

Deno.test("REQ-1227 es: the alert is in the owner's language, and a check reads as a check", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const ctx = fresh();
  const { invoice } = await seed(ctx, {
    phone: "+15125556272",
    email: "alex@example.com",
    lang: "es",
    method: "check",
    amount: 123450,
  });
  await ctx.alert.run(invoice.id);
  const text = ctx.texts[0].body;
  assert(/dice que pagó/i.test(text), text);
  assertStringIncludes(text, "$1,234.50");
  assert(/cheque/i.test(text), text);
  assert(!/says they paid/i.test(text + ctx.emails[0].htmlBody), "no English in a Spanish alert");
  assert(/Factura/.test(ctx.emails[0].htmlBody ?? ""), "the invoice is named in Spanish");
});

Deno.test("REQ-1227 an owner with no email gets the text alone; an invoice nobody claimed sends nothing; a sender that throws never throws out of the alert", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const ctx = fresh();
  const { invoice, owner } = await seed(ctx, { phone: "+15125556273", lang: "en", method: "zelle" });
  assertEquals((await ctx.alert.run(invoice.id)).ok, true);
  assertEquals([ctx.texts.length, ctx.emails.length], [1, 0]);
  assert(/Zelle/.test(ctx.texts[0].body));

  await ctx.invoices.update(invoice.id, owner.id, { status: "sent", paymentIntent: null });
  const none = await ctx.alert.run(invoice.id);
  assertEquals([none.ok, none.reason], [false, "not_claimed"]);
  assertEquals(ctx.texts.length, 1, "nothing more was sent");

  const down = fresh({ smsThrows: true });
  const seeded = await seed(down, { phone: "+15125556274", lang: "en", method: "venmo" });
  const out = await down.alert.run(seeded.invoice.id);
  assertEquals(out.ok, false, "nothing went, and nothing threw");
});
