/**
 * REQ-1228 — the client's issue sheet, 12/2/2026: "Add the 3% they got charged. charge it to the
 * customer. with CC payments."
 *
 * The pure rules: the card fee in cents (round half up on the balance × the percent), the funding
 * rule (credit only — never debit, prepaid or unknown), the owner's setting (off by default, 3%
 * when turned on, 0.1%–3% in tenths), the quote the customer confirms, and the wiring of the pay
 * page, the public invoice's card button, Settings and the owner's payment rows.
 */
import * as fs from "fs";
import * as path from "path";
import {
  CARD_FEE_DEFAULT,
  cardFeeCents,
  cardFeeQuote,
  cardFundingOf,
  feeAppliesTo,
  parseCardFeeSetting,
  percentLabel,
  percentTenthsOf,
} from "../../shared/payments/card-fee";
import { cardPayDecision } from "../../shared/payments/card-entry";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1228 the card fee in cents", () => {
  test("REQ-1228 fee = round half up of balance × percent: 3% of $65.00 is $1.95", () => {
    expect(cardFeeCents(6500, 30)).toBe(195);
  });
  test("REQ-1228 one cent: 3% of 1¢ is 0.03¢ → 0; 17¢ at 3% is 0.51¢ → 1¢", () => {
    expect(cardFeeCents(1, 30)).toBe(0);
    expect(cardFeeCents(17, 30)).toBe(1);
  });
  test("REQ-1228 where rounding matters: exactly half a cent rounds up, just under rounds down", () => {
    // 2.5% of 1234¢ = 30.85¢ → 31¢
    expect(cardFeeCents(1234, 25)).toBe(31);
    // 3% of 50¢ = 1.5¢ → 2¢ (half up)
    expect(cardFeeCents(50, 30)).toBe(2);
    // 3% of 49¢ = 1.47¢ → 1¢
    expect(cardFeeCents(49, 30)).toBe(1);
    // 0.1% of 123456¢ = 123.456¢ → 123¢
    expect(cardFeeCents(123456, 1)).toBe(123);
    // integer arithmetic: no float drift on a big balance (2.9% of $10,000.35)
    expect(cardFeeCents(1000035, 29)).toBe(29001);
  });
  test("REQ-1228 nothing to charge, nothing added", () => {
    expect(cardFeeCents(0, 30)).toBe(0);
    expect(cardFeeCents(-500, 30)).toBe(0);
    expect(cardFeeCents(6500, 0)).toBe(0);
  });
});

describe("REQ-1228 the funding rule", () => {
  test("REQ-1228 only a credit card carries the fee; debit, prepaid and unknown never do", () => {
    expect(feeAppliesTo("credit")).toBe(true);
    expect(feeAppliesTo("debit")).toBe(false);
    expect(feeAppliesTo("prepaid")).toBe(false);
    expect(feeAppliesTo("unknown")).toBe(false);
  });
  test("REQ-1228 Stripe's card.funding is read strictly; anything else is unknown", () => {
    expect(cardFundingOf("credit")).toBe("credit");
    expect(cardFundingOf("debit")).toBe("debit");
    expect(cardFundingOf("prepaid")).toBe("prepaid");
    expect(cardFundingOf("CREDIT")).toBe("unknown");
    expect(cardFundingOf(undefined)).toBe("unknown");
    expect(cardFundingOf(42)).toBe("unknown");
  });
});

describe("REQ-1228 the quote the customer confirms", () => {
  const on = { enabled: true, percentTenths: 30 };
  test("REQ-1228 credit, setting on: balance + fee", () => {
    expect(cardFeeQuote(6500, on, "credit")).toEqual({
      funding: "credit",
      percentTenths: 30,
      balanceCents: 6500,
      feeCents: 195,
      totalCents: 6695,
    });
  });
  test("REQ-1228 debit, prepaid and unknown: no fee, the total is the balance", () => {
    for (const f of ["debit", "prepaid", "unknown"] as const) {
      expect(cardFeeQuote(6500, on, f)).toEqual({
        funding: f,
        percentTenths: 30,
        balanceCents: 6500,
        feeCents: 0,
        totalCents: 6500,
      });
    }
  });
  test("REQ-1228 setting off: no fee for any card", () => {
    expect(
      cardFeeQuote(6500, { enabled: false, percentTenths: 30 }, "credit"),
    ).toEqual({
      funding: "credit",
      percentTenths: 0,
      balanceCents: 6500,
      feeCents: 0,
      totalCents: 6500,
    });
  });
  test("REQ-1228 a partial balance after an earlier payment: the fee is on what is left", () => {
    // $100 invoice, $40 already paid → $60 left; 3% = $1.80
    expect(cardFeeQuote(6000, on, "credit").feeCents).toBe(180);
    expect(cardFeeQuote(6000, on, "credit").totalCents).toBe(6180);
  });
});

describe("REQ-1228 the charge's answer", () => {
  test("REQ-1228 a 409 stale_total carries the server's quote for this card, to confirm again", () => {
    expect(
      cardPayDecision(409, {
        ok: false,
        reason: "stale_total",
        quote: {
          funding: "credit",
          percentTenths: 30,
          balanceCents: 6500,
          feeCents: 195,
          totalCents: 6695,
          last4: "4242",
          brand: "visa",
        },
        version: 3,
      }),
    ).toEqual({
      kind: "stale_total",
      quote: {
        funding: "credit",
        percentTenths: 30,
        balanceCents: 6500,
        feeCents: 195,
        totalCents: 6695,
      },
      version: 3,
    });
  });
  test("REQ-1228 a paid charge with a fee says what the card was charged", () => {
    expect(
      cardPayDecision(200, {
        ok: true,
        status: "succeeded",
        paymentIntentId: "pi_1",
        balanceCents: 0,
        chargedCents: 6695,
        feeCents: 195,
      }),
    ).toEqual({
      kind: "paid",
      paymentIntentId: "pi_1",
      balanceCents: 0,
      chargedCents: 6695,
      feeCents: 195,
    });
  });
});

describe("REQ-1228 the owner's setting", () => {
  test("REQ-1228 default off; turned on it starts at 3%", () => {
    expect(CARD_FEE_DEFAULT).toEqual({ enabled: false, percentTenths: 30 });
  });
  test("REQ-1228 0.1%–3% in tenths is accepted", () => {
    expect(parseCardFeeSetting({ enabled: true, percent: 3 })).toEqual({
      ok: true,
      setting: { enabled: true, percentTenths: 30 },
    });
    expect(parseCardFeeSetting({ enabled: true, percent: 2.5 })).toEqual({
      ok: true,
      setting: { enabled: true, percentTenths: 25 },
    });
    expect(parseCardFeeSetting({ enabled: true, percent: 0.1 })).toEqual({
      ok: true,
      setting: { enabled: true, percentTenths: 1 },
    });
    expect(parseCardFeeSetting({ enabled: true, percent: "2.9" })).toEqual({
      ok: true,
      setting: { enabled: true, percentTenths: 29 },
    });
  });
  test("REQ-1228 turning it on without a percent takes 3%; turning it off keeps the percent", () => {
    expect(parseCardFeeSetting({ enabled: true })).toEqual({
      ok: true,
      setting: { enabled: true, percentTenths: 30 },
    });
    expect(parseCardFeeSetting({ enabled: false, percent: 2 })).toEqual({
      ok: true,
      setting: { enabled: false, percentTenths: 20 },
    });
  });
  test("REQ-1228 more than 3% is refused (the card networks' US cap), so is less than 0.1% or a finer step", () => {
    expect(parseCardFeeSetting({ enabled: true, percent: 3.1 })).toEqual({
      ok: false,
      reason: "too_high",
    });
    expect(parseCardFeeSetting({ enabled: true, percent: 4 })).toEqual({
      ok: false,
      reason: "too_high",
    });
    expect(parseCardFeeSetting({ enabled: true, percent: 0 })).toEqual({
      ok: false,
      reason: "too_low",
    });
    expect(parseCardFeeSetting({ enabled: true, percent: -1 })).toEqual({
      ok: false,
      reason: "too_low",
    });
    expect(parseCardFeeSetting({ enabled: true, percent: 2.55 })).toEqual({
      ok: false,
      reason: "not_tenth",
    });
    expect(parseCardFeeSetting({ enabled: true, percent: "abc" })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(parseCardFeeSetting({ percent: 3 })).toEqual({
      ok: false,
      reason: "invalid",
    });
    expect(parseCardFeeSetting(null)).toEqual({ ok: false, reason: "invalid" });
  });
  test("REQ-1228 the percent reads back as people write it", () => {
    expect(percentLabel(30)).toBe("3");
    expect(percentLabel(25)).toBe("2.5");
    expect(percentLabel(1)).toBe("0.1");
    expect(percentTenthsOf("2,5")).toBe(25);
    expect(percentTenthsOf(" 3 ")).toBe(30);
    expect(percentTenthsOf("")).toBe(null);
  });
});

describe("REQ-1228 wiring", () => {
  test("REQ-1228 the pay page quotes the card before charging and shows balance, fee and total", () => {
    const island = read("front-end/islands/PublicCardPay.tsx");
    expect(island).toMatch(/\/card\/quote/);
    expect(island).toMatch(/data-cy="card-fee-breakdown"/);
    expect(island).toMatch(/data-cy="card-fee-line"/);
    expect(island).toMatch(/data-cy="card-fee-total"/);
    expect(island).toMatch(/data-cy="card-fee-confirm"/);
    expect(island).toMatch(/totalCents/);
  });
  test("REQ-1228 the public invoice's card button never promises the lower amount while the fee is on", () => {
    const btn = read("front-end/components/PayByCard.tsx");
    expect(btn).toMatch(/cardFeeTenths/);
    expect(btn).toMatch(/payByCard\.feeNote/);
  });
  test("REQ-1228 Settings: the switch, the percent and the honest note", () => {
    const s = read("front-end/islands/SettingsPage.tsx");
    expect(s).toMatch(/data-cy="card-fee-toggle"/);
    expect(s).toMatch(/data-cy="card-fee-percent"/);
    expect(s).toMatch(/settings\.cardFee\.note/);
  });
  test("REQ-1228 the owner's payment shows its fee as its own line", () => {
    const p = read("front-end/islands/PaymentsPage.tsx");
    expect(p).toMatch(/data-cy="pay-card-fee"/);
    expect(p).toMatch(/surchargeCents/);
  });
  test("REQ-1228 every new string is in both languages", () => {
    const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
    const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
    const keys = Object.keys(en).filter((k) =>
      k.startsWith("settings.cardFee.") || k.startsWith("publicCardPay.fee") ||
      k === "payByCard.feeNote" || k.startsWith("paymentsPage.cardFee") ||
      k.startsWith("confirmPayment.fee") || k.startsWith("receiptPdf.fee")
    );
    expect(keys.length).toBeGreaterThan(10);
    for (const k of keys) expect(typeof es[k]).toBe("string");
  });
});
