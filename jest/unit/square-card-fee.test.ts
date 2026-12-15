/**
 * REQ-1282 — Raphael, 2026-12-15: "square still does not have the config for the adding of the
 * merchant credit card charge."
 *
 * The pure rules of the card fee on a business's OWN Square: how Square's card (`card_type`,
 * `prepaid_type`) reads as a funding (credit only when Square says CREDIT and NOT_PREPAID), what
 * an authorized Square payment tells the charge (its id, amount, card, and whether its amount
 * may still be raised), which script the card form loads, what an application id looks like —
 * and the wiring of Settings' Square tab, the pay page and the public invoice's card button.
 */
import * as fs from "fs";
import * as path from "path";
import {
  FAKE_SQUARE_WEB_SDK,
  fakeSquareSdkMode,
  SQUARE_SANDBOX_WEB_SDK,
  SQUARE_WEB_SDK,
  squareApplicationIdOk,
  squareCardAuthOf,
  squareCardFunding,
  squareDeclineKind,
  squareWebSdkUrl,
} from "../../shared/payments/square";
import { cardFeeQuote } from "../../shared/payments/card-fee";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1282 how Square's card reads as a funding", () => {
  test("REQ-1282 only CREDIT + NOT_PREPAID is a credit card", () => {
    expect(
      squareCardFunding({ card_type: "CREDIT", prepaid_type: "NOT_PREPAID" }),
    ).toBe("credit");
  });
  test("REQ-1282 a debit card is debit, whatever its prepaid flag says short of PREPAID", () => {
    expect(
      squareCardFunding({ card_type: "DEBIT", prepaid_type: "NOT_PREPAID" }),
    ).toBe("debit");
    expect(squareCardFunding({ card_type: "DEBIT" })).toBe("debit");
  });
  test("REQ-1282 PREPAID wins over the card type: a prepaid 'credit' card carries no fee", () => {
    expect(
      squareCardFunding({ card_type: "CREDIT", prepaid_type: "PREPAID" }),
    ).toBe("prepaid");
    expect(
      squareCardFunding({ card_type: "DEBIT", prepaid_type: "PREPAID" }),
    ).toBe("prepaid");
  });
  test("REQ-1282 anything Square cannot tell is unknown — never surcharged", () => {
    expect(squareCardFunding({ card_type: "UNKNOWN_CARD_TYPE" })).toBe(
      "unknown",
    );
    // a credit card Square cannot rule out as prepaid is not surcharged either
    expect(
      squareCardFunding({
        card_type: "CREDIT",
        prepaid_type: "UNKNOWN_PREPAID_TYPE",
      }),
    ).toBe("unknown");
    expect(squareCardFunding({ card_type: "CREDIT" })).toBe("unknown");
    expect(squareCardFunding({})).toBe("unknown");
    expect(squareCardFunding(undefined)).toBe("unknown");
    for (const f of ["debit", "prepaid", "unknown"] as const) {
      expect(cardFeeQuote(6500, { enabled: true, percentTenths: 30 }, f))
        .toMatchObject({ feeCents: 0, totalCents: 6500 });
    }
  });
});

describe("REQ-1282 what an authorized Square payment tells the charge", () => {
  const approved = {
    id: "sqpay_1",
    status: "APPROVED",
    amount_money: { amount: 6500, currency: "USD" },
    total_money: { amount: 6500, currency: "USD" },
    version_token: "vt1",
    capabilities: ["EDIT_AMOUNT_UP", "EDIT_AMOUNT_DOWN"],
    card_details: {
      status: "AUTHORIZED",
      card: {
        card_brand: "VISA",
        last_4: "4242",
        card_type: "CREDIT",
        prepaid_type: "NOT_PREPAID",
        fingerprint: "fp_1",
      },
    },
  };
  test("REQ-1282 an APPROVED card payment: its id, amount, card and that the amount may go up", () => {
    expect(squareCardAuthOf(approved)).toEqual({
      paymentId: "sqpay_1",
      status: "APPROVED",
      amountCents: 6500,
      funding: "credit",
      brand: "visa",
      last4: "4242",
      fingerprint: "fp_1",
      canIncrease: true,
      versionToken: "vt1",
    });
  });
  test("REQ-1282 without EDIT_AMOUNT_UP the amount may not be raised", () => {
    expect(
      squareCardAuthOf({ ...approved, capabilities: ["EDIT_AMOUNT_DOWN"] })
        ?.canIncrease,
    ).toBe(false);
    expect(
      squareCardAuthOf({ ...approved, capabilities: undefined })?.canIncrease,
    ).toBe(false);
  });
  test("REQ-1282 a payment with no id is nothing to charge", () => {
    expect(squareCardAuthOf({ status: "APPROVED" })).toBe(null);
    expect(squareCardAuthOf(null)).toBe(null);
  });
});

describe("REQ-1282 the card form's script and the application id", () => {
  test("REQ-1282 production and sandbox load Square's own script", () => {
    expect(squareWebSdkUrl("production")).toBe(SQUARE_WEB_SDK);
    expect(squareWebSdkUrl("sandbox")).toBe(SQUARE_SANDBOX_WEB_SDK);
    expect(SQUARE_WEB_SDK).toBe("https://web.squarecdn.com/v1/square.js");
    expect(SQUARE_SANDBOX_WEB_SDK).toBe(
      "https://sandbox.web.squarecdn.com/v1/square.js",
    );
  });
  test("REQ-1282 an application id is sq0idp-… or sandbox-sq0idb-…; a token or a secret is not", () => {
    expect(squareApplicationIdOk("sq0idp-wGVapF8sNt9PLrdj5znuKA")).toBe(true);
    expect(squareApplicationIdOk("sandbox-sq0idb-RT3u-HhCpNdbMiGg5aXuVg"))
      .toBe(true);
    expect(squareApplicationIdOk("  sq0idp-wGVapF8sNt9PLrdj5znuKA ")).toBe(
      true,
    );
    expect(squareApplicationIdOk("sq0csp-secretsecretsecretsecret")).toBe(
      false,
    );
    expect(squareApplicationIdOk("EAAAl0ngAccessTokenValue12345")).toBe(false);
    expect(squareApplicationIdOk("")).toBe(false);
    expect(squareApplicationIdOk(undefined)).toBe(false);
  });
  test("REQ-1282 Square's refusals of a card read as what the customer should check", () => {
    expect(squareDeclineKind("CVV_FAILURE")).toBe("cvc");
    expect(squareDeclineKind("ADDRESS_VERIFICATION_FAILURE")).toBe("postal");
    expect(squareDeclineKind("INVALID_EXPIRATION")).toBe("expiry");
    expect(squareDeclineKind("CARD_EXPIRED")).toBe("expiry");
    expect(squareDeclineKind("GENERIC_DECLINE")).toBe("declined");
    expect(squareDeclineKind("INSUFFICIENT_FUNDS")).toBe("declined");
    expect(squareDeclineKind(undefined)).toBe("declined");
  });
});

describe("REQ-1282 wiring", () => {
  test("REQ-1282 Settings: the Square tab carries the card-fee switch, saved to /me/square/fee", () => {
    const s = read("front-end/islands/SettingsPage.tsx");
    expect(s).toMatch(/<CardFeeSection[^>]*provider="square"/);
    expect(s).toMatch(/<CardFeeSection[^>]*provider="stripe"/);
    expect(s).toMatch(/data-cy="card-fee-app-id"/);
    const client = read("front-end/clients/square.ts");
    expect(client).toMatch(/\/me\/square\/fee/);
  });
  test("REQ-1282 Settings no longer says Square cannot carry the fee", () => {
    const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
    const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
    for (const d of [en, es]) {
      expect(d["settings.cardFee.stripeOnly"]).not.toMatch(/Square/);
      expect(typeof d["settings.cardFee.squareNote"]).toBe("string");
    }
  });
  test("REQ-1282 the pay page: with the fee on, Square's card form on this page; without, Square's checkout as before", () => {
    const pay = read("front-end/routes/i/[id]/pay.tsx");
    expect(pay).toMatch(/SquareCardPay/);
    expect(pay).toMatch(/square\.cardFee/);
    expect(pay).toMatch(/SquareCheckout/);
    const island = read("front-end/islands/SquareCardPay.tsx");
    expect(island).toMatch(/\/square\/card\/quote/);
    expect(island).toMatch(/data-cy="card-fee-breakdown"/);
    expect(island).toMatch(/data-cy="card-fee-confirm"/);
    expect(island).toMatch(/data-cy="card-fee-change"/);
    expect(island).toMatch(/totalCents/);
    // the card never passes through this app: Square's own form, or the dev-only fake
    expect(island).toMatch(/Square\.payments|\.payments\(/);
    expect(island).not.toMatch(/card\[number\]/);
  });
  test("REQ-1282 the public invoice's Square button never promises the lower amount while the fee is on", () => {
    const btn = read("front-end/components/PayByCard.tsx");
    expect(btn).toMatch(/way\.kind === "square"[^]*cardFeeTenths/);
    const page = read("front-end/routes/i/[id].tsx");
    expect(page).toMatch(/square\?\.cardFee\?\.percentTenths/);
  });
  test("REQ-1282 every new string is in both languages", () => {
    const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
    const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
    const keys = Object.keys(en).filter((k) =>
      k.startsWith("publicSquareCard.") || k.startsWith("settings.cardFee.")
    );
    expect(keys.filter((k) => k.startsWith("publicSquareCard.")).length)
      .toBeGreaterThan(8);
    for (const k of keys) {
      expect(typeof es[k]).toBe("string");
      expect(es[k].length).toBeGreaterThan(0);
    }
    // REQ-920: the dictionaries' tail stays the comms.a2p.* block
    expect(Object.keys(en).at(-1)!.startsWith("comms.a2p.")).toBe(true);
    expect(Object.keys(es).at(-1)!.startsWith("comms.a2p.")).toBe(true);
  });
});

describe("REQ-1282 the stand-in for Square's card-form script (fakes only)", () => {
  test("REQ-1282 a fake seller named sdk… is served the stand-in script; every other fake keeps the plain test fields", () => {
    expect(FAKE_SQUARE_WEB_SDK).toBe("/api/dev/square/web-sdk.js");
    expect(fakeSquareSdkMode("LFAKE_sdkshop_main")).toBe(true);
    expect(fakeSquareSdkMode("LFAKE_acme_main")).toBe(false);
    expect(fakeSquareSdkMode("L_REAL_SDK_1")).toBe(false);
    expect(fakeSquareSdkMode(undefined)).toBe(false);
  });
  test("REQ-1282 the pay page opens Square's form whenever a script is named — never by the token being fake", () => {
    const island = read("front-end/islands/SquareCardPay.tsx");
    expect(island).toMatch(/config\.sdkUrl/);
    expect(island).toMatch(/publicSquareCard\.cardAgain/);
    const en = JSON.parse(read("lang/en.json"));
    const es = JSON.parse(read("lang/es.json"));
    expect(en["publicSquareCard.cardAgain"]).toBeTruthy();
    expect(es["publicSquareCard.cardAgain"]).toBeTruthy();
  });
});

describe("REQ-1282 a customer is never left without a way to pay by card", () => {
  test("REQ-1282 when Square's form cannot be used the pay page offers Square's checkout page, saying no fee is added", () => {
    const island = read("front-end/islands/SquareCardPay.tsx");
    expect(island).toMatch(/data-cy="square-card-fallback"/);
    expect(island).toMatch(/<SquareCheckout[^>]*fallback/);
    expect(island).toMatch(/publicSquareCard\.fallback/);
    const checkout = read("front-end/islands/SquareCheckout.tsx");
    expect(checkout).toMatch(/fallback: true/);
    const en = JSON.parse(read("lang/en.json"));
    const es = JSON.parse(read("lang/es.json"));
    expect(en["publicSquareCard.fallback"]).toMatch(/no card fee/i);
    expect(es["publicSquareCard.fallback"]).toBeTruthy();
  });
});
