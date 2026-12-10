/**
 * REQ-1228 — the client's issue sheet, 12/2/2026: "Add the 3% they got charged. charge it to the
 * customer. with CC payments."
 *
 * Through the booted app on the in-process fake Stripe (fake keys; real Stripe is never called):
 * the owner's card-fee setting (saved, validated, the account's own), the customer's quote for
 * THEIR card (credit → balance + fee; debit, prepaid, unknown → no fee), the confirmed charge
 * (balance + fee on the business's own account; a mismatched total refused before any charge),
 * the payment (the invoice credited only the invoice money, the fee kept apart on the payment),
 * the receipt's fee line, a partial balance, 3-D Secure, a chargeback, and the setting off
 * leaving today's card flow as it was. Email and SMS are captured on their prototypes.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import {
  fakeStripeWorld,
  StripeGateway,
} from "@core/data/stripe-gateway/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { pdfFacts } from "@paperwork/domain/business/pdf-logo/inspect.ts";

@Module({ imports: [UsersModule, PaperworkModule, AnalyticsModule] })
class TestApp {}

const PORT = 9528;
const J = { "content-type": "application/json" };
const H = (sid: string) => ({ ...J, "x-session-id": sid });
const url = (p: string) => `http://localhost:${PORT}${p}`;
const emails: SendEmailInput[] = [];
const texts: SendSmsInput[] = [];

async function call(
  method: string,
  path: string,
  body?: unknown,
  headers: HeadersInit = J,
  // deno-lint-ignore no-explicit-any
): Promise<{ status: number; body: any }> {
  const r = await fetch(url(path), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string): Promise<string> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  return v.body.sessionId;
}

async function withServer(fn: (sid: string) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("DENO_DEPLOY");
  Deno.env.delete("DENO_DEPLOYMENT_ID");
  await resetKv();
  fakeStripeWorld().reset();
  emails.length = 0;
  texts.length = 0;
  const realSms = SmsService.prototype.send;
  const realEmail = EmailService.prototype.send;
  SmsService.prototype.send = (input: SendSmsInput) => {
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
    await fn(await login("+15125551228"));
  } finally {
    await server.stop();
    SmsService.prototype.send = realSms;
    EmailService.prototype.send = realEmail;
    await resetKv();
  }
}

async function connect(sid: string) {
  await call("PUT", "/me", {
    name: "Alex Owner",
    email: "alex@example.com",
    language: "en",
  }, H(sid));
  await call("PUT", "/profile/identity", {
    businessName: "A2Z Landscape",
    acceptedPaymentMethods: {
      venmo: { enabled: true, handle: "@a2z-landscape" },
      zelle: { enabled: true, handle: "alex@example.com" },
      check: { enabled: true },
    },
  }, H(sid));
  const r = await call("PUT", "/me/stripe", {
    publishableKey: "pk_test_fake_acme",
    secretKey: "sk_test_fake_acme",
  }, H(sid));
  assertEquals(r.status, 200, JSON.stringify(r.body));
}

async function feeOn(sid: string, percent?: number) {
  const r = await call("PUT", "/me/stripe/fee", {
    enabled: true,
    ...(percent === undefined ? {} : { percent }),
  }, H(sid));
  assertEquals(r.status, 200, JSON.stringify(r.body));
}

async function invoice(sid: string, amount = 6500) {
  const customer = await call("POST", "/customers", {
    name: "Ana Torres",
    email: "ana@example.com",
  }, H(sid));
  const inv = await call("POST", "/invoices", {
    customerId: customer.body.id,
    status: "sent",
    jobName: "Lawn care",
    amount,
    issuedDate: "2026-12-01",
    dueDate: "2026-12-31",
  }, H(sid));
  return inv.body as { id: string; number: string };
}

async function tokenize(number: string) {
  const f = new URLSearchParams({
    type: "card",
    "card[number]": number,
    "card[exp_month]": "12",
    "card[exp_year]": "2034",
    "card[cvc]": "123",
    "billing_details[name]": "Ana Torres",
  });
  return (await new StripeGateway().createPaymentMethod("pk_test_fake_acme", f))
    .id;
}

const CREDIT = "4242424242424242";
const DEBIT = "4000056655665556";
const PREPAID = "5105105105105100";
const UNKNOWN = "4000000000000077";

async function paymentsOf(sid: string, invoiceId: string) {
  const r = await call(
    "GET",
    `/payments?invoiceId=${invoiceId}`,
    undefined,
    H(sid),
  );
  return r.body as Array<{
    amount: number;
    method: string;
    reference?: string;
    surchargeCents?: number;
    surchargePercentTenths?: number;
    id: string;
  }>;
}

Deno.test("REQ-1228 the card-fee setting: off by default, 3% when turned on, 0.1%–3% in tenths, refused above 3% with a clear message, and the account's own", async () => {
  await withServer(async (sid) => {
    assertEquals(
      (await call("GET", "/me/stripe/fee")).status,
      401,
      "signed out",
    );
    const first = await call("GET", "/me/stripe/fee", undefined, H(sid));
    assertEquals(first.body, { enabled: false, percentTenths: 30, percent: 3 });

    const on = await call("PUT", "/me/stripe/fee", { enabled: true }, H(sid));
    assertEquals(on.body, { enabled: true, percentTenths: 30, percent: 3 });

    const high = await call("PUT", "/me/stripe/fee", {
      enabled: true,
      percent: 3.5,
    }, H(sid));
    assertEquals(high.status, 422);
    assertEquals(high.body.error, "too_high");
    assert(/3%/.test(high.body.message), high.body.message);
    const fine = await call("PUT", "/me/stripe/fee", {
      enabled: true,
      percent: 2.55,
    }, H(sid));
    assertEquals([fine.status, fine.body.error], [422, "not_tenth"]);
    const low = await call("PUT", "/me/stripe/fee", {
      enabled: true,
      percent: 0,
    }, H(sid));
    assertEquals([low.status, low.body.error], [422, "too_low"]);
    assertEquals(
      (await call("GET", "/me/stripe/fee", undefined, H(sid))).body,
      { enabled: true, percentTenths: 30, percent: 3 },
      "a refused change changes nothing",
    );
    const two = await call("PUT", "/me/stripe/fee", {
      enabled: true,
      percent: 2.5,
    }, H(sid));
    assertEquals(two.body, { enabled: true, percentTenths: 25, percent: 2.5 });

    // another account neither sees nor changes it
    const other = await login("+15125559228");
    assertEquals(
      (await call("GET", "/me/stripe/fee", undefined, H(other))).body,
      { enabled: false, percentTenths: 30, percent: 3 },
    );
    await call(
      "PUT",
      "/me/stripe/fee",
      { enabled: false, percent: 1 },
      H(other),
    );
    assertEquals(
      (await call("GET", "/me/stripe/fee", undefined, H(sid))).body,
      { enabled: true, percentTenths: 25, percent: 2.5 },
      "the first account's setting is untouched",
    );

    // it survives a Stripe disconnect + reconnect (it is the business's choice, not the keys')
    await connect(sid);
    await call("DELETE", "/me/stripe", undefined, H(sid));
    await connect(sid);
    assertEquals(
      (await call("GET", "/me/stripe/fee", undefined, H(sid))).body
        .percentTenths,
      25,
    );
  });
});

Deno.test("REQ-1228 a credit card: the quote shows balance, fee and total; the confirmed charge is balance + fee on the business's own Stripe; the invoice is credited the invoice money only and the fee is kept apart on the payment", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);

    const cfg = await call("GET", `/invoices/${inv.id}/card`);
    assertEquals(cfg.body.amountCents, 6500);
    assertEquals(
      cfg.body.cardFee,
      { percentTenths: 30 },
      "the page knows a fee may apply",
    );

    const pm = await tokenize(CREDIT);
    const q = await call("POST", `/invoices/${inv.id}/card/quote`, {
      paymentMethodId: pm,
    });
    assertEquals(q.status, 200, JSON.stringify(q.body));
    assertEquals(
      [
        q.body.funding,
        q.body.balanceCents,
        q.body.feeCents,
        q.body.totalCents,
        q.body.percentTenths,
        q.body.last4,
      ],
      ["credit", 6500, 195, 6695, 30, "4242"],
    );

    const res = await call("POST", `/invoices/${inv.id}/card`, {
      paymentMethodId: pm,
      amountCents: 6500,
      totalCents: 6695,
      version: q.body.version,
      payerName: "Ana Torres",
    });
    assertEquals(res.status, 200, JSON.stringify(res.body));
    assertEquals([res.body.ok, res.body.status, res.body.balanceCents], [
      true,
      "succeeded",
      0,
    ]);
    assertEquals([res.body.chargedCents, res.body.feeCents], [6695, 195]);
    const intent = fakeStripeWorld().intents.get(res.body.paymentIntentId)!;
    assertEquals(
      [
        intent.amount,
        intent.account,
        intent.metadata.surchargeCents,
        intent.metadata.invoiceCents,
      ],
      [6695, "acct_fake_acme", "195", "6500"],
      "one charge of balance + fee, on the business's own account",
    );

    const after = await call("GET", `/invoices/${inv.id}`, undefined, H(sid));
    assertEquals(
      [after.body.status, after.body.paidCents],
      ["paid", 6500],
      "paid in full, not over",
    );
    const rows = await paymentsOf(sid, inv.id);
    assertEquals(rows.length, 1);
    assertEquals(
      [
        rows[0].amount,
        rows[0].surchargeCents,
        rows[0].surchargePercentTenths,
        rows[0].method,
      ],
      [6500, 195, 30, "card"],
    );

    // the fee is not invoice money: REQ-1216 Collected counts the invoice's 6500 only
    const sales = await call(
      "GET",
      "/analytics/sales-by-month?year=2026",
      undefined,
      H(sid),
    );
    assertEquals(sales.status, 200, JSON.stringify(sales.body));
    assertEquals(sales.body.totals.collectedCents, 6500);
    assertEquals(sales.body.totals.invoicedCents, 6500);

    // the receipt: its own fee line and the amount actually charged
    const receipt = emails.find((e) =>
      e.to === "ana@example.com" && /Receipt/.test(e.subject)
    );
    assert(
      receipt,
      `a receipt email (${emails.map((e) => e.subject).join(" | ")})`,
    );
    assert(/Card fee \(3%\)/.test(receipt!.htmlBody ?? ""), receipt!.htmlBody);
    assert(/\$1\.95/.test(receipt!.htmlBody ?? ""));
    assert(
      /\$66\.95/.test(receipt!.htmlBody ?? ""),
      "the amount charged to the card",
    );
    const pdf = receipt!.attachments?.find((a) =>
      a.contentType === "application/pdf"
    );
    assert(pdf, "the receipt PDF");
    const facts = await pdfFacts(pdf!.content as Uint8Array);
    assert(/Card fee \(3%\): \$1\.95/.test(facts.text), facts.text);
    assert(/Charged to card: \$66\.95/.test(facts.text), facts.text);
  });
});

Deno.test("REQ-1228 debit, prepaid and unknown cards carry no fee: the quote's total is the balance and the charge is the balance", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    for (
      const [number, funding] of [[DEBIT, "debit"], [PREPAID, "prepaid"], [
        UNKNOWN,
        "unknown",
      ]]
    ) {
      const inv = await invoice(sid);
      const pm = await tokenize(number);
      const q = await call("POST", `/invoices/${inv.id}/card/quote`, {
        paymentMethodId: pm,
      });
      assertEquals(
        [q.body.funding, q.body.feeCents, q.body.totalCents],
        [funding, 0, 6500],
        number,
      );
      const res = await call("POST", `/invoices/${inv.id}/card`, {
        paymentMethodId: pm,
        amountCents: 6500,
        totalCents: 6500,
        version: q.body.version,
      });
      assertEquals(res.status, 200, JSON.stringify(res.body));
      const intent = fakeStripeWorld().intents.get(res.body.paymentIntentId)!;
      assertEquals(intent.amount, 6500, number);
      const rows = await paymentsOf(sid, inv.id);
      assertEquals(
        [rows[0].amount, rows[0].surchargeCents],
        [6500, undefined],
        number,
      );
    }
  });
});

Deno.test("REQ-1228 a total the customer did not see is refused before any charge: the fee left out, a fee on a debit card, or no total at all on a credit card", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);
    const credit = await tokenize(CREDIT);
    const debit = await tokenize(DEBIT);
    const before = fakeStripeWorld().intents.size;
    for (
      const [pm, body, label] of [
        [credit, { totalCents: 6500 }, "credit without the fee"],
        [credit, {}, "credit with no confirmed total"],
        [debit, { totalCents: 6695 }, "debit with a fee"],
      ] as const
    ) {
      const r = await call("POST", `/invoices/${inv.id}/card`, {
        paymentMethodId: pm,
        amountCents: 6500,
        ...body,
      });
      assertEquals(r.status, 409, label);
      assertEquals(r.body.reason, "stale_total", label);
      assertEquals(typeof r.body.quote?.totalCents, "number", label);
    }
    assertEquals(fakeStripeWorld().intents.size, before, "nothing was charged");
    const still = await call("GET", `/invoices/${inv.id}`, undefined, H(sid));
    assertEquals(still.body.status, "sent");
    // a stale balance is still REQ-203's stale_balance
    const stale = await call("POST", `/invoices/${inv.id}/card`, {
      paymentMethodId: credit,
      amountCents: 6000,
      totalCents: 6180,
    });
    assertEquals([stale.status, stale.body.reason], [409, "stale_balance"]);
  });
});

Deno.test("REQ-1228 setting off: the card config is as before, no quote is needed, the balance is charged and the payment carries no fee", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    const inv = await invoice(sid);
    const cfg = await call("GET", `/invoices/${inv.id}/card`);
    assertEquals(
      Object.keys(cfg.body).sort(),
      [
        "amountCents",
        "apiBase",
        "available",
        "currency",
        "fake",
        "logoUrl",
        "merchantName",
        "mode",
        "provider",
        "publishableKey",
        "version",
      ],
      "no cardFee key — the config is byte-for-byte what it was",
    );
    const pm = await tokenize(CREDIT);
    const res = await call("POST", `/invoices/${inv.id}/card`, {
      paymentMethodId: pm,
      amountCents: 6500,
      version: cfg.body.version,
    });
    assertEquals(res.status, 200, JSON.stringify(res.body));
    assertEquals(
      fakeStripeWorld().intents.get(res.body.paymentIntentId)!.amount,
      6500,
    );
    assertEquals(
      fakeStripeWorld().intents.get(res.body.paymentIntentId)!.metadata
        .surchargeCents,
      undefined,
    );
    const rows = await paymentsOf(sid, inv.id);
    assertEquals([rows[0].amount, rows[0].surchargeCents], [6500, undefined]);
    const receipt = emails.find((e) =>
      e.to === "ana@example.com" && /Receipt/.test(e.subject)
    );
    assert(
      receipt && !/Card fee/.test(receipt.htmlBody ?? ""),
      "no fee line on a receipt without a fee",
    );
    // turned on then off again: a credit card is charged the balance
    await feeOn(sid);
    await call("PUT", "/me/stripe/fee", { enabled: false }, H(sid));
    const inv2 = await invoice(sid);
    assertEquals(
      (await call("GET", `/invoices/${inv2.id}/card`)).body.cardFee,
      undefined,
    );
    const q = await call("POST", `/invoices/${inv2.id}/card/quote`, {
      paymentMethodId: await tokenize(CREDIT),
    });
    assertEquals([q.body.feeCents, q.body.totalCents], [0, 6500]);
  });
});

Deno.test("REQ-1228 a partial balance after an earlier payment: the fee is on what is left, and the invoice closes at its own total", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid, 10000);
    const cash = await call("POST", "/payments", {
      invoiceId: inv.id,
      amount: 4000,
      method: "cash",
      receivedAt: "2026-12-05T12:00:00.000Z",
    }, H(sid));
    assertEquals(cash.status, 200, JSON.stringify(cash.body));
    const pm = await tokenize(CREDIT);
    const q = await call("POST", `/invoices/${inv.id}/card/quote`, {
      paymentMethodId: pm,
    });
    assertEquals([q.body.balanceCents, q.body.feeCents, q.body.totalCents], [
      6000,
      180,
      6180,
    ]);
    const res = await call("POST", `/invoices/${inv.id}/card`, {
      paymentMethodId: pm,
      amountCents: 6000,
      totalCents: 6180,
      version: q.body.version,
    });
    assertEquals(res.status, 200, JSON.stringify(res.body));
    const after = await call("GET", `/invoices/${inv.id}`, undefined, H(sid));
    assertEquals([after.body.status, after.body.paidCents], ["paid", 10000]);
    const card = (await paymentsOf(sid, inv.id)).find((p) =>
      p.method === "card"
    )!;
    assertEquals([card.amount, card.surchargeCents], [6000, 180]);
    // the overpayment guard sees a settled invoice, not one paid 180 over
    const extra = await call("POST", "/payments", {
      invoiceId: inv.id,
      amount: 100,
      method: "cash",
      receivedAt: "2026-12-06T12:00:00.000Z",
    }, H(sid));
    assertEquals(extra.status, 409, JSON.stringify(extra.body));
  });
});

Deno.test("REQ-1228 a 3-D Secure credit card: the fee rides the intent and is recorded apart when the challenge completes", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);
    const pm = await tokenize("4000002500003155");
    const q = await call("POST", `/invoices/${inv.id}/card/quote`, {
      paymentMethodId: pm,
    });
    assertEquals([q.body.funding, q.body.totalCents], ["credit", 6695]);
    const res = await call("POST", `/invoices/${inv.id}/card`, {
      paymentMethodId: pm,
      amountCents: 6500,
      totalCents: 6695,
    });
    assertEquals(res.body.status, "requires_action");
    fakeStripeWorld().settle(res.body.paymentIntentId);
    const done = await call("POST", `/invoices/${inv.id}/card/complete`, {
      paymentIntentId: res.body.paymentIntentId,
    });
    assertEquals([
      done.body.status,
      done.body.balanceCents,
      done.body.chargedCents,
    ], ["succeeded", 0, 6695]);
    const rows = await paymentsOf(sid, inv.id);
    assertEquals([rows[0].amount, rows[0].surchargeCents], [6500, 195]);
  });
});

Deno.test("REQ-1228 a chargeback on a payment with a card fee reopens the invoice by the invoice money only; undo closes it again", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);
    const pm = await tokenize(CREDIT);
    const res = await call("POST", `/invoices/${inv.id}/card`, {
      paymentMethodId: pm,
      amountCents: 6500,
      totalCents: 6695,
    });
    assertEquals(res.status, 200, JSON.stringify(res.body));
    const [p] = await paymentsOf(sid, inv.id);
    const cb = await call("POST", `/payments/${p.id}/chargeback`, {
      feeCents: 0,
    }, H(sid));
    assertEquals(cb.status, 200, JSON.stringify(cb.body));
    assertEquals(
      [cb.body.surchargeCents, cb.body.amount],
      [195, 6500],
      "the payment keeps its record",
    );
    const open = await call("GET", `/invoices/${inv.id}/card`);
    assertEquals(
      open.body.amountCents,
      6500,
      "the invoice owes its own 6500 again, not 6695",
    );
    const undo = await call(
      "POST",
      `/payments/${p.id}/chargeback/undo`,
      undefined,
      H(sid),
    );
    assertEquals(undo.status, 200);
    const after = await call("GET", `/invoices/${inv.id}`, undefined, H(sid));
    assertEquals([after.body.status, after.body.paidCents], ["paid", 6500]);
  });
});

Deno.test("REQ-1228 the owner cannot write a card fee onto a payment they record by hand", async () => {
  await withServer(async (sid) => {
    const inv = await invoice(sid);
    const r = await call("POST", "/payments", {
      invoiceId: inv.id,
      amount: 6500,
      method: "cash",
      receivedAt: "2026-12-05T12:00:00.000Z",
      surchargeCents: 999,
      surchargePercentTenths: 30,
    }, H(sid));
    assertEquals(r.status, 200, JSON.stringify(r.body));
    assertEquals([r.body.surchargeCents, r.body.surchargePercentTenths], [
      undefined,
      undefined,
    ]);
  });
});
