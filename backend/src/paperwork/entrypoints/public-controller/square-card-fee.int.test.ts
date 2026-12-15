/**
 * REQ-1282 — Raphael, 2026-12-15: "square still does not have the config for the adding of the
 * merchant credit card charge."
 *
 * Through the booted app on the in-process fake Square (a fake token; real Square is never
 * called): the owner's card-fee setting on Square (saved, validated, the account's own, the
 * application id found from the token or pasted), the public config (the card form only while
 * the fee is on; Square's hosted checkout refused then, untouched otherwise), the customer's
 * quote for THEIR card (the card is authorized, not charged; credit → balance + fee; debit,
 * prepaid, unknown → no fee), the confirmed capture (exactly the confirmed total; the invoice
 * credited the invoice money only, the fee kept apart on the payment), a card whose amount
 * Square will not raise (released, then authorized again for the total), "use a different
 * card", a balance that moved, a declined card, and what the next page load repairs (a capture
 * this app never recorded; an authorization nobody confirmed).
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
  FAKE_SQUARE_CARDS,
  fakeSquareWorld,
  squareEnv,
  SquareGateway,
} from "@core/data/square-gateway/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { SquareCardAuthStore } from "@paperwork/domain/data/square-card-auth-store/mod.ts";

// off the real deploy for the Square seam only — never by flipping the process-wide
// DENO_DEPLOY, which parallel test files share (see square-gateway's `squareEnv`)
squareEnv.reader = {
  get: (k) => (k.startsWith("DENO_DEPLOY") ? undefined : Deno.env.get(k)),
};

@Module({ imports: [UsersModule, PaperworkModule, AnalyticsModule] })
class TestApp {}

const PORT = 9582;
const J = { "content-type": "application/json" };
const H = (sid: string) => ({ ...J, "x-session-id": sid });
const url = (p: string) => `http://localhost:${PORT}${p}`;
const emails: SendEmailInput[] = [];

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
  await resetKv();
  fakeSquareWorld().reset();
  emails.length = 0;
  const realSms = SmsService.prototype.send;
  const realEmail = EmailService.prototype.send;
  SmsService.prototype.send = (_input: SendSmsInput) =>
    Promise.resolve({ ok: true });
  EmailService.prototype.send = (input: SendEmailInput) => {
    emails.push(input);
    return Promise.resolve({ ok: true, reason: "test_capture" });
  };
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn(await login("+15125551282"));
  } finally {
    await server.stop();
    SmsService.prototype.send = realSms;
    EmailService.prototype.send = realEmail;
    await resetKv();
  }
}

async function connect(sid: string, token = "EAAAfake_acme") {
  await call("PUT", "/me", {
    name: "Alex Owner",
    email: "alex@example.com",
    language: "en",
  }, H(sid));
  await call("PUT", "/profile/identity", {
    businessName: "A2Z Landscape",
    acceptedPaymentMethods: {
      venmo: { enabled: true, handle: "@a2z-landscape" },
      check: { enabled: true },
    },
  }, H(sid));
  const r = await call("PUT", "/me/square", { accessToken: token }, H(sid));
  assertEquals(r.status, 200, JSON.stringify(r.body));
}

async function feeOn(sid: string, percent?: number) {
  const r = await call("PUT", "/me/square/fee", {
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

const CREDIT = "4242424242424242";
/** the card the customer typed, as Square's form would hand it over: a single-use token */
const nonce = (number: string, account = "acme") =>
  fakeSquareWorld().cardNonce(account, number);
const quote = (invoiceId: string, number: string) =>
  call("POST", `/invoices/${invoiceId}/square/card/quote`, {
    sourceId: nonce(number),
    payerName: "Ana Torres",
  });
const confirm = (
  invoiceId: string,
  body: Record<string, unknown>,
) => call("POST", `/invoices/${invoiceId}/square/card`, body);

/** every fake Square payment as [status, amount, captured] */
const squarePayments = () =>
  [...fakeSquareWorld().payments.values()].map((p) => [
    p.status,
    p.amount_money?.amount,
    p.captured,
  ]);
const captured = () =>
  [...fakeSquareWorld().payments.values()].filter((p) => p.captured);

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
    processor?: string;
    surchargeCents?: number;
    surchargePercentTenths?: number;
  }>;
}
const invoiceOf = async (sid: string, id: string) =>
  (await call("GET", `/invoices/${id}`, undefined, H(sid))).body as {
    status: string;
    paidCents?: number;
  };

Deno.test("REQ-1282 the Square card-fee setting: off by default, needs Square connected, 3% when turned on, the application id read from the token, 0.1%–3% in tenths, and the account's own", async () => {
  await withServer(async (sid) => {
    assertEquals((await call("GET", "/me/square/fee")).status, 401);
    assertEquals(
      (await call("PUT", "/me/square/fee", { enabled: true })).status,
      401,
    );
    const first = await call("GET", "/me/square/fee", undefined, H(sid));
    assertEquals(first.body, {
      enabled: false,
      percentTenths: 30,
      percent: 3,
      applicationId: null,
    });
    const early = await call(
      "PUT",
      "/me/square/fee",
      { enabled: true },
      H(sid),
    );
    assertEquals([early.status, early.body.error], [409, "not_connected"]);

    await connect(sid);
    const on = await call("PUT", "/me/square/fee", { enabled: true }, H(sid));
    assertEquals(on.status, 200, JSON.stringify(on.body));
    assertEquals(
      [on.body.enabled, on.body.percentTenths, on.body.percent],
      [true, 30, 3],
    );
    assert(
      /^sandbox-sq0idb-/.test(on.body.applicationId),
      "the application id came from the token",
    );

    const high = await call("PUT", "/me/square/fee", {
      enabled: true,
      percent: 3.5,
    }, H(sid));
    assertEquals([high.status, high.body.error], [422, "too_high"]);
    assert(/3%/.test(high.body.message), high.body.message);
    const fine = await call("PUT", "/me/square/fee", {
      enabled: true,
      percent: 2.55,
    }, H(sid));
    assertEquals([fine.status, fine.body.error], [422, "not_tenth"]);
    const low = await call("PUT", "/me/square/fee", {
      enabled: true,
      percent: 0,
    }, H(sid));
    assertEquals([low.status, low.body.error], [422, "too_low"]);
    assertEquals(
      (await call("GET", "/me/square/fee", undefined, H(sid))).body
        .percentTenths,
      30,
      "a refused change changes nothing",
    );
    const two = await call("PUT", "/me/square/fee", {
      enabled: true,
      percent: 2.5,
    }, H(sid));
    assertEquals([two.body.percentTenths, two.body.percent], [25, 2.5]);

    // it is this account's: another account neither sees nor changes it, nor Stripe's fee
    const other = await login("+15125559282");
    assertEquals(
      (await call("GET", "/me/square/fee", undefined, H(other))).body.enabled,
      false,
    );
    assertEquals(
      (await call("GET", "/me/stripe/fee", undefined, H(sid))).body.enabled,
      false,
      "Stripe's own setting is a separate record",
    );

    // it survives a Square disconnect + reconnect (the business's choice, not the token's)
    await call("DELETE", "/me/square", undefined, H(sid));
    await connect(sid);
    const back = await call("GET", "/me/square/fee", undefined, H(sid));
    assertEquals([back.body.enabled, back.body.percentTenths], [true, 25]);
    assert(/^sandbox-sq0idb-/.test(back.body.applicationId));
    // off is always allowed
    const off = await call("PUT", "/me/square/fee", { enabled: false }, H(sid));
    assertEquals([off.status, off.body.enabled, off.body.percentTenths], [
      200,
      false,
      25,
    ]);
  });
});

Deno.test("REQ-1282 a token that will not say its application: turning the fee on asks for the application id, refuses one that is not an id, and keeps a real one", async () => {
  await withServer(async (sid) => {
    await connect(sid, "EAAAfake_noapp");
    const ask = await call("PUT", "/me/square/fee", { enabled: true }, H(sid));
    assertEquals([ask.status, ask.body.error], [422, "application_id_needed"]);
    assertEquals(
      (await call("GET", "/me/square/fee", undefined, H(sid))).body.enabled,
      false,
      "nothing was turned on",
    );
    const bad = await call("PUT", "/me/square/fee", {
      enabled: true,
      applicationId: "sq0csp-thisIsTheSecretNotTheId00",
    }, H(sid));
    assertEquals([bad.status, bad.body.error], [
      422,
      "application_id_invalid",
    ]);
    const ok = await call("PUT", "/me/square/fee", {
      enabled: true,
      applicationId: " sandbox-sq0idb-RT3u-HhCpNdbMiGg5aXuVg ",
    }, H(sid));
    assertEquals(ok.status, 200, JSON.stringify(ok.body));
    assertEquals(
      ok.body.applicationId,
      "sandbox-sq0idb-RT3u-HhCpNdbMiGg5aXuVg",
    );
    const inv = await invoice(sid);
    const cfg = await call("GET", `/invoices/${inv.id}/square`);
    assertEquals(
      [cfg.body.applicationId, cfg.body.cardFee],
      ["sandbox-sq0idb-RT3u-HhCpNdbMiGg5aXuVg", { percentTenths: 30 }],
    );
  });
});

Deno.test("REQ-1282 the public config: with the fee off it is what it was and Square's checkout page is used; with it on, the card form's needs and the checkout page is refused", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    const inv = await invoice(sid);
    const before = await call("GET", `/invoices/${inv.id}/square`);
    assertEquals(
      Object.keys(before.body).sort(),
      [
        "amountCents",
        "available",
        "currency",
        "environment",
        "fake",
        "merchantName",
        "provider",
        "version",
      ],
      "no card-fee keys — the config is what it was",
    );
    // the card form's endpoints are not there to use while the fee is off
    const noQuote = await quote(inv.id, CREDIT);
    assertEquals([noQuote.status, noQuote.body.reason], [
      404,
      "card_unavailable",
    ]);
    assertEquals(fakeSquareWorld().payments.size, 0, "nothing was authorized");

    await feeOn(sid);
    const cfg = await call("GET", `/invoices/${inv.id}/square`);
    assertEquals(cfg.body.cardFee, { percentTenths: 30 });
    assert(/^sandbox-sq0idb-/.test(cfg.body.applicationId));
    assertEquals(cfg.body.locationId, "LFAKE_acme_main");
    assertEquals(cfg.body.nonceUrl, "/api/dev/square/card-nonce");
    assertEquals(cfg.body.sdkUrl, undefined, "the fake loads no Square script");
    assert(!JSON.stringify(cfg.body).includes("EAAAfake"), "never the token");

    const hosted = await call("POST", `/invoices/${inv.id}/square/checkout`, {
      amountCents: 6500,
      version: cfg.body.version,
    });
    assertEquals([hosted.status, hosted.body.reason], [409, "card_form"]);
    assertEquals(hosted.body.href, `/i/${inv.id}/pay`);
    assertEquals(fakeSquareWorld().links.size, 0, "no checkout link was made");

    await call("PUT", "/me/square/fee", { enabled: false }, H(sid));
    const again = await call("POST", `/invoices/${inv.id}/square/checkout`, {
      amountCents: 6500,
      version: cfg.body.version,
    });
    assertEquals(again.status, 200, JSON.stringify(again.body));
  });
});

Deno.test("REQ-1282 a fake seller named sdk…: the public config names the stand-in for Square's script (the pay page runs the same code as with a real token), and the dev endpoints serve it and its card token", async () => {
  await withServer(async (sid) => {
    await connect(sid, "EAAAfake_sdkshop");
    await feeOn(sid);
    const inv = await invoice(sid);
    const cfg = await call("GET", `/invoices/${inv.id}/square`);
    assertEquals(
      [cfg.body.sdkUrl, cfg.body.nonceUrl, cfg.body.locationId, cfg.body.fake],
      ["/api/dev/square/web-sdk.js", undefined, "LFAKE_sdkshop_main", true],
    );
    assert(/^sandbox-sq0idb-/.test(cfg.body.applicationId));

    const js = await fetch(`http://localhost:${PORT}/dev/square/web-sdk.js`);
    assertEquals(js.status, 200);
    assert((js.headers.get("content-type") ?? "").includes("javascript"));
    assert((await js.text()).includes("tokenize"));

    const nonce = await call("POST", "/dev/square/card-nonce", {
      locationId: "LFAKE_sdkshop_main",
      number: CREDIT,
    });
    assertEquals(nonce.status, 200, JSON.stringify(nonce.body));
    const q = await call("POST", `/invoices/${inv.id}/square/card/quote`, {
      sourceId: nonce.body.token,
    });
    assertEquals([q.status, q.body.funding, q.body.totalCents], [
      200,
      "credit",
      6695,
    ]);
  });
});

Deno.test("REQ-1282 a credit card on Square: authorized for the balance and quoted before anything is charged; confirmed, exactly balance + fee is captured on the business's own Square; the invoice is credited the invoice money only and the fee is kept apart", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);

    const q = await quote(inv.id, CREDIT);
    assertEquals(q.status, 200, JSON.stringify(q.body));
    assertEquals(
      [
        q.body.funding,
        q.body.balanceCents,
        q.body.feeCents,
        q.body.totalCents,
        q.body.percentTenths,
        q.body.last4,
        q.body.needsCard,
      ],
      ["credit", 6500, 195, 6695, 30, "4242", false],
    );
    assertEquals(
      squarePayments(),
      [["APPROVED", 6500, false]],
      "authorized for the balance — nothing captured",
    );
    assertEquals((await invoiceOf(sid, inv.id)).status, "sent");
    assertEquals((await paymentsOf(sid, inv.id)).length, 0);

    const res = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6695,
    });
    assertEquals(res.status, 200, JSON.stringify(res.body));
    assertEquals(
      [
        res.body.ok,
        res.body.status,
        res.body.balanceCents,
        res.body.chargedCents,
        res.body.feeCents,
      ],
      [true, "succeeded", 0, 6695, 195],
    );
    assertEquals(
      squarePayments(),
      [["COMPLETED", 6695, true]],
      "one capture of balance + fee",
    );
    const sq = captured()[0];
    assertEquals(
      [sq.account, sq.location_id, sq.reference_id],
      ["acme", "LFAKE_acme_main", inv.id],
      "on the business's own Square, tied to the invoice",
    );

    const after = await invoiceOf(sid, inv.id);
    assertEquals([after.status, after.paidCents], ["paid", 6500]);
    const rows = await paymentsOf(sid, inv.id);
    assertEquals(rows.length, 1);
    assertEquals(
      [
        rows[0].amount,
        rows[0].surchargeCents,
        rows[0].surchargePercentTenths,
        rows[0].method,
        rows[0].processor,
        rows[0].reference,
      ],
      [6500, 195, 30, "card", "square", sq.id],
    );
    // the fee is not invoice money
    const sales = await call(
      "GET",
      "/analytics/sales-by-month?year=2026",
      undefined,
      H(sid),
    );
    assertEquals(sales.body.totals.collectedCents, 6500);
    // the receipt says what the card was charged, and why
    const receipt = emails.find((e) =>
      e.to === "ana@example.com" && /Receipt/.test(e.subject)
    );
    assert(receipt, emails.map((e) => e.subject).join(" | "));
    assert(/Card fee \(3%\)/.test(receipt!.htmlBody ?? ""), receipt!.htmlBody);
    assert(/\$66\.95/.test(receipt!.htmlBody ?? ""));

    // confirming twice charges once
    const twice = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6695,
    });
    assertEquals([twice.status, twice.body.ok], [200, true]);
    assertEquals(captured().length, 1);
    assertEquals((await paymentsOf(sid, inv.id)).length, 1);
  });
});

Deno.test("REQ-1282 debit, prepaid and unknown cards on Square carry no fee: the quote's total is the balance and the balance is what is captured", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    for (
      const [number, funding] of [
        [FAKE_SQUARE_CARDS.debit, "debit"],
        [FAKE_SQUARE_CARDS.prepaid, "prepaid"],
        [FAKE_SQUARE_CARDS.unknown, "unknown"],
      ]
    ) {
      fakeSquareWorld().payments.clear();
      const inv = await invoice(sid);
      const q = await quote(inv.id, number);
      assertEquals(
        [q.body.funding, q.body.feeCents, q.body.totalCents],
        [funding, 0, 6500],
        number,
      );
      // a fee on a card that carries none is refused before anything is captured
      const pad = await confirm(inv.id, {
        authId: q.body.authId,
        totalCents: 6695,
      });
      assertEquals([pad.status, pad.body.reason], [409, "stale_total"]);
      assertEquals(pad.body.quote.totalCents, 6500);
      assertEquals(captured().length, 0);
      const res = await confirm(inv.id, {
        authId: q.body.authId,
        totalCents: 6500,
      });
      assertEquals(res.status, 200, JSON.stringify(res.body));
      assertEquals(squarePayments(), [["COMPLETED", 6500, true]]);
      const rows = await paymentsOf(sid, inv.id);
      assertEquals(
        [rows[0].amount, rows[0].surchargeCents, rows[0].processor],
        [6500, undefined, "square"],
      );
    }
  });
});

Deno.test("REQ-1282 a total the customer did not see is refused before anything is captured: the fee left out, or no total at all", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);
    const q = await quote(inv.id, CREDIT);
    const low = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6500,
    });
    assertEquals([low.status, low.body.reason], [409, "stale_total"]);
    assertEquals(
      [low.body.quote.feeCents, low.body.quote.totalCents],
      [195, 6695],
    );
    const none = await confirm(inv.id, { authId: q.body.authId });
    assertEquals([none.status, none.body.reason], [400, "invalid_body"]);
    assertEquals(squarePayments(), [["APPROVED", 6500, false]]);
    assertEquals((await paymentsOf(sid, inv.id)).length, 0);
    // an authorization of ANOTHER invoice is not this invoice's
    const inv2 = await invoice(sid);
    const wrong = await confirm(inv2.id, {
      authId: q.body.authId,
      totalCents: 6695,
    });
    assertEquals([wrong.status, wrong.body.reason], [409, "stale_card"]);
    assertEquals(captured().length, 0);
    // the confirmed total goes through
    const ok = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6695,
    });
    assertEquals(ok.status, 200, JSON.stringify(ok.body));
  });
});

Deno.test("REQ-1282 'use a different card' releases the authorization; so does quoting another card; a released one can no longer be confirmed", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);
    const a = await quote(inv.id, CREDIT);
    const gone = await call(
      "POST",
      `/invoices/${inv.id}/square/card/cancel`,
      { authId: a.body.authId },
    );
    assertEquals([gone.status, gone.body.ok], [200, true]);
    assertEquals(squarePayments(), [["CANCELED", 6500, false]]);
    const late = await confirm(inv.id, {
      authId: a.body.authId,
      totalCents: 6695,
    });
    assertEquals([late.status, late.body.reason], [409, "stale_card"]);

    const b = await quote(inv.id, CREDIT);
    const c = await quote(inv.id, FAKE_SQUARE_CARDS.debit);
    assertEquals(
      squarePayments(),
      [
        ["CANCELED", 6500, false],
        ["CANCELED", 6500, false],
        ["APPROVED", 6500, false],
      ],
      "only the last card stays authorized",
    );
    const old = await confirm(inv.id, {
      authId: b.body.authId,
      totalCents: 6695,
    });
    assertEquals([old.status, old.body.reason], [409, "stale_card"]);
    const ok = await confirm(inv.id, {
      authId: c.body.authId,
      totalCents: 6500,
    });
    assertEquals(ok.status, 200, JSON.stringify(ok.body));
    assertEquals(captured().map((p) => p.amount_money?.amount), [6500]);
  });
});

Deno.test("REQ-1282 a credit card whose amount Square will not raise: the first authorization is released and the card is authorized again for the confirmed total — one capture, never two", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);

    // (a) Square says up front the amount cannot go up: released at the quote
    const inv = await invoice(sid);
    const q = await quote(inv.id, FAKE_SQUARE_CARDS.creditNoIncrease);
    assertEquals(
      [q.body.funding, q.body.feeCents, q.body.totalCents, q.body.needsCard],
      ["credit", 195, 6695, true],
    );
    assertEquals(squarePayments(), [["CANCELED", 6500, false]]);
    const bare = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6695,
    });
    assertEquals([bare.status, bare.body.reason], [409, "card_again"]);
    const res = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6695,
      sourceId: nonce(FAKE_SQUARE_CARDS.creditNoIncrease),
    });
    assertEquals(res.status, 200, JSON.stringify(res.body));
    assertEquals(
      squarePayments(),
      [["CANCELED", 6500, false], ["COMPLETED", 6695, true]],
    );
    const rows = await paymentsOf(sid, inv.id);
    assertEquals(
      [rows.length, rows[0].amount, rows[0].surchargeCents],
      [1, 6500, 195],
    );

    // (b) Square refuses the raise when asked: released then, authorized again
    fakeSquareWorld().payments.clear();
    const inv2 = await invoice(sid);
    const q2 = await quote(inv2.id, FAKE_SQUARE_CARDS.creditIncreaseRefused);
    assertEquals(q2.body.needsCard, false);
    const first = await confirm(inv2.id, {
      authId: q2.body.authId,
      totalCents: 6695,
    });
    assertEquals([first.status, first.body.reason], [409, "card_again"]);
    assertEquals(squarePayments(), [["CANCELED", 6500, false]]);
    assertEquals((await paymentsOf(sid, inv2.id)).length, 0);
    const second = await confirm(inv2.id, {
      authId: q2.body.authId,
      totalCents: 6695,
      sourceId: nonce(FAKE_SQUARE_CARDS.creditIncreaseRefused),
    });
    assertEquals(second.status, 200, JSON.stringify(second.body));
    assertEquals(captured().map((p) => p.amount_money?.amount), [6695]);

    // (c) the card handed over the second time is NOT the quoted one: nothing is captured
    fakeSquareWorld().payments.clear();
    const inv3 = await invoice(sid);
    const q3 = await quote(inv3.id, FAKE_SQUARE_CARDS.creditNoIncrease);
    const swapped = await confirm(inv3.id, {
      authId: q3.body.authId,
      totalCents: 6695,
      sourceId: nonce(FAKE_SQUARE_CARDS.debit),
    });
    assertEquals([swapped.status, swapped.body.reason], [409, "stale_card"]);
    assertEquals(captured().length, 0);
    assert(
      squarePayments().every(([status]) => status === "CANCELED"),
      "every authorization was released",
    );
    assertEquals((await paymentsOf(sid, inv3.id)).length, 0);
  });
});

Deno.test("REQ-1282 a declined card is said so and nothing is recorded; a balance that moved, or a fee switched off, releases the authorization and asks for the card again", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);
    const no = await quote(inv.id, FAKE_SQUARE_CARDS.declined);
    assertEquals(
      [no.status, no.body.reason, no.body.kind],
      [402, "declined", "declined"],
    );
    assertEquals(fakeSquareWorld().payments.size, 0);

    // the owner records $20 by hand after the customer was quoted
    const q = await quote(inv.id, CREDIT);
    const hand = await call("POST", "/payments", {
      invoiceId: inv.id,
      amount: 2000,
      method: "cash",
      receivedAt: "2026-12-10T12:00:00.000Z",
    }, H(sid));
    assert(hand.status < 300, JSON.stringify(hand.body));
    const moved = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6695,
    });
    assertEquals(
      [moved.status, moved.body.reason, moved.body.balanceCents],
      [409, "stale_card", 4500],
    );
    assertEquals(squarePayments(), [["CANCELED", 6500, false]]);
    // quoted again: the fee is on what is left
    const q2 = await quote(inv.id, CREDIT);
    assertEquals(
      [q2.body.balanceCents, q2.body.feeCents, q2.body.totalCents],
      [4500, 135, 4635],
    );
    // the fee is switched off before the customer confirms
    await call("PUT", "/me/square/fee", { enabled: false }, H(sid));
    const off = await confirm(inv.id, {
      authId: q2.body.authId,
      totalCents: 4635,
    });
    assertEquals([off.status, off.body.reason], [409, "stale_card"]);
    assertEquals(captured().length, 0);
    assertEquals((await paymentsOf(sid, inv.id)).length, 1, "the cash only");
  });
});

Deno.test("REQ-1282 what the next load of the invoice repairs: a capture this app never recorded is recorded once, with its fee; an authorization nobody confirmed is released", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const gw = new SquareGateway();
    const store = new SquareCardAuthStore();

    // Square captured balance + fee, then this app died before writing the payment
    const inv = await invoice(sid);
    const q = await quote(inv.id, CREDIT);
    const rec = (await store.listByInvoice(inv.id))[0];
    assertEquals([rec.userId.length > 0, rec.status], [true, "authorized"]);
    await gw.updatePaymentAmount("EAAAfake_acme", "sandbox", rec.paymentId, {
      amountCents: 6695,
      currency: "USD",
      idempotencyKey: crypto.randomUUID(),
    });
    await gw.completePayment("EAAAfake_acme", "sandbox", rec.paymentId);
    await store.put({ ...rec, checkedAt: undefined });
    assertEquals((await paymentsOf(sid, inv.id)).length, 0);
    const page = await call("GET", `/invoices/${inv.id}/public`);
    assertEquals(page.body.status, "paid");
    await call("GET", `/invoices/${inv.id}/public`);
    const rows = await paymentsOf(sid, inv.id);
    assertEquals(
      rows.map((r) => [r.amount, r.surchargeCents, r.processor]),
      [[6500, 195, "square"]],
      "recorded once, the fee apart",
    );
    assertEquals(q.body.totalCents, 6695);

    // an authorization left alone: untouched while fresh, released once its hold has run out
    fakeSquareWorld().payments.clear();
    const inv2 = await invoice(sid);
    await quote(inv2.id, FAKE_SQUARE_CARDS.debit);
    await call("GET", `/invoices/${inv2.id}/public`);
    assertEquals(squarePayments(), [["APPROVED", 6500, false]]);
    const left = (await store.listByInvoice(inv2.id))[0];
    await store.put({
      ...left,
      createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
      checkedAt: undefined,
    });
    await call("GET", `/invoices/${inv2.id}/public`);
    assertEquals(squarePayments(), [["CANCELED", 6500, false]]);
    assertEquals((await store.listByInvoice(inv2.id))[0].status, "canceled");
    assertEquals((await invoiceOf(sid, inv2.id)).status, "sent");
  });
});

Deno.test("REQ-1282 a capture whose answer was lost is never charged twice: read back and recorded at once when Square answers, or left for the next load when it does not", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const world = fakeSquareWorld();
    const store = new SquareCardAuthStore();

    // Square captured, the answer never arrived — Square can still be asked
    const inv = await invoice(sid);
    const q = await quote(inv.id, CREDIT);
    world.lostAnswer.add("complete");
    const c = await confirm(inv.id, {
      authId: q.body.authId,
      totalCents: 6695,
    });
    world.lostAnswer.clear();
    assertEquals(c.status, 200, JSON.stringify(c.body));
    assertEquals([c.body.chargedCents, c.body.feeCents], [6695, 195]);
    assertEquals(squarePayments(), [["COMPLETED", 6695, true]]);
    assertEquals(
      (await paymentsOf(sid, inv.id)).map((r) => [r.amount, r.surchargeCents]),
      [[6500, 195]],
    );

    // Square captured, the answer never arrived, and Square cannot be asked either: nothing
    // is authorized again, nothing is recorded yet — the next load of the invoice finds it
    world.payments.clear();
    const inv2 = await invoice(sid);
    const q2 = await quote(inv2.id, CREDIT);
    world.lostAnswer.add("complete");
    world.down.add("cancel");
    world.down.add("retrieve");
    const lost = await confirm(inv2.id, {
      authId: q2.body.authId,
      totalCents: 6695,
      sourceId: nonce(CREDIT),
    });
    assertEquals([lost.status, lost.body.reason], [502, "square_error"]);
    assertEquals(
      squarePayments(),
      [["COMPLETED", 6695, true]],
      "one capture; the fresh card token was not used for a second one",
    );
    assertEquals((await paymentsOf(sid, inv2.id)).length, 0);
    // a second try while Square is still unreadable: still nothing new
    const lost2 = await confirm(inv2.id, {
      authId: q2.body.authId,
      totalCents: 6695,
      sourceId: nonce(CREDIT),
    });
    assertEquals([lost2.status, lost2.body.reason], [502, "square_error"]);
    assertEquals(captured().length, 1, "never a second capture");
    world.lostAnswer.clear();
    world.down.clear();
    const rec = (await store.listByInvoice(inv2.id))[0];
    await store.put({ ...rec, checkedAt: undefined });
    const page = await call("GET", `/invoices/${inv2.id}/public`);
    assertEquals(page.body.status, "paid");
    assertEquals(
      (await paymentsOf(sid, inv2.id)).map((r) => [r.amount, r.surchargeCents]),
      [[6500, 195]],
      "recorded once, the fee apart",
    );
    const after = await confirm(inv2.id, {
      authId: q2.body.authId,
      totalCents: 6695,
    });
    assertEquals([after.status, after.body.ok], [200, true]);
    assertEquals(captured().length, 1);
    assertEquals((await paymentsOf(sid, inv2.id)).length, 1);
  });
});

Deno.test("REQ-1282 a hold whose release Square did not confirm is kept on file: the next card releases it, and one Square cannot be asked about for a day is given up on", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const world = fakeSquareWorld();
    const store = new SquareCardAuthStore();
    const inv = await invoice(sid);

    // a card Square will not raise is released at once — but the release cannot be confirmed
    world.down.add("cancel");
    world.down.add("retrieve");
    const q = await quote(inv.id, FAKE_SQUARE_CARDS.creditNoIncrease);
    assertEquals([q.status, q.body.reason], [502, "square_error"]);
    assertEquals(squarePayments(), [["APPROVED", 6500, false]]);
    const kept = await store.listByInvoice(inv.id);
    assertEquals(
      kept.map((
        r,
      ) => [r.status, r.paymentId === [...world.payments.keys()][0]]),
      [["authorized", true]],
      "the hold is on file, so it can still be released",
    );
    world.down.clear();
    // the next card: the earlier hold is released before this one is taken
    const q2 = await quote(inv.id, CREDIT);
    assertEquals(q2.status, 200, JSON.stringify(q2.body));
    assertEquals(squarePayments(), [
      ["CANCELED", 6500, false],
      ["APPROVED", 6500, false],
    ]);

    // the card comes again for the total, but it is another card and its release cannot be
    // confirmed: nothing is charged and the new hold is on file too
    world.payments.clear();
    const inv2 = await invoice(sid);
    const q3 = await quote(inv2.id, FAKE_SQUARE_CARDS.creditNoIncrease);
    assertEquals(q3.body.needsCard, true);
    world.down.add("cancel");
    world.down.add("retrieve");
    const other = await confirm(inv2.id, {
      authId: q3.body.authId,
      totalCents: 6695,
      sourceId: nonce(FAKE_SQUARE_CARDS.debit),
    });
    assertEquals([other.status, other.body.reason], [409, "stale_card"]);
    assertEquals(captured().length, 0);
    const open = (await store.listByInvoice(inv2.id)).filter((r) =>
      r.status === "releasing"
    );
    assertEquals(
      open.length,
      1,
      "the other card's hold is on file, as one that may only be released",
    );
    assertEquals(world.payments.get(open[0].paymentId)?.status, "APPROVED");
    // the same confirm sent again never captures the other card's hold
    const retry = await confirm(inv2.id, {
      authId: q3.body.authId,
      totalCents: 6695,
    });
    assertEquals([retry.status, retry.body.reason], [409, "stale_card"]);
    assertEquals(captured().length, 0, "a debit card is never charged the fee");

    // Square cannot be asked about it for more than a day: it is given up on (the hold ended
    // by itself after fifteen minutes) and the page stops asking
    await store.put({
      ...open[0],
      createdAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
      checkedAt: undefined,
    });
    world.down.delete("cancel");
    await call("GET", `/invoices/${inv2.id}/public`);
    assertEquals(
      (await store.get(inv2.id, open[0].id))?.status,
      "lost",
    );
    assertEquals((await invoiceOf(sid, inv2.id)).status, "sent");
    world.down.clear();
  });
});

Deno.test("REQ-1282 a public card form is a card tester's target: after ten cards tried on one invoice in ten minutes the next is refused before Square is asked", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const store = new SquareCardAuthStore();
    const inv = await invoice(sid);
    for (let i = 0; i < 10; i++) {
      const d = await quote(inv.id, FAKE_SQUARE_CARDS.declined);
      assertEquals(
        [d.status, d.body.reason],
        [402, "declined"],
        `try ${i + 1}`,
      );
    }
    const eleventh = await quote(inv.id, CREDIT);
    assertEquals([eleventh.status, eleventh.body.reason], [429, "too_many"]);
    assertEquals(fakeSquareWorld().payments.size, 0, "Square was not asked");
    // another invoice of the same business is not held back by it
    const other = await invoice(sid);
    assertEquals((await quote(other.id, CREDIT)).status, 200);
    // the ten minutes pass
    const tries = await store.tries(inv.id);
    assertEquals([tries?.count, (tries?.userId.length ?? 0) > 0], [11, true]);
    await store.putTries({
      ...tries!,
      windowStart: new Date(Date.now() - 11 * 60_000).toISOString(),
    });
    const later = await quote(inv.id, CREDIT);
    assertEquals(later.status, 200, JSON.stringify(later.body));
  });
});

Deno.test("REQ-1282 a customer is never left without a way to pay by card: when Square's card form cannot be used, the page may open Square's checkout page for the balance — no fee — and an open hold is released first", async () => {
  await withServer(async (sid) => {
    await connect(sid);
    await feeOn(sid);
    const inv = await invoice(sid);
    const cfg = await call("GET", `/invoices/${inv.id}/square`);
    // a card was being checked when the form gave out: its hold is on file
    await quote(inv.id, CREDIT);
    assertEquals(squarePayments(), [["APPROVED", 6500, false]]);

    const plain = await call("POST", `/invoices/${inv.id}/square/checkout`, {
      amountCents: 6500,
      version: cfg.body.version,
    });
    assertEquals([plain.status, plain.body.reason], [409, "card_form"]);

    const fallback = await call("POST", `/invoices/${inv.id}/square/checkout`, {
      amountCents: 6500,
      version: cfg.body.version,
      fallback: true,
    });
    assertEquals(fallback.status, 200, JSON.stringify(fallback.body));
    assert(String(fallback.body.url).includes("/dev/square/checkout/"));
    const links = [...fakeSquareWorld().links.values()];
    assertEquals(
      links.map((l) => l.amountCents),
      [6500],
      "the checkout is for the invoice balance: no fee is added there",
    );
    assertEquals(
      squarePayments(),
      [["CANCELED", 6500, false]],
      "the hold the form had taken is released before the customer pays elsewhere",
    );
    // `fallback` must be exactly true
    const odd = await call("POST", `/invoices/${inv.id}/square/checkout`, {
      amountCents: 6500,
      version: cfg.body.version,
      fallback: "yes",
    });
    assertEquals(odd.status, 400);
  });
});
