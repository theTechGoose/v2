/**
 * REQ-1228 — the client's issue sheet, 12/2/2026: "Add the 3% they got charged. charge it to the
 * customer. with CC payments."
 *
 * The pure rules of the card fee (a surcharge the business adds on top of the invoice when the
 * customer pays by CREDIT card on the business's own Stripe). Shared by the backend (the quote
 * and the charge) and the front end (Settings, the pay page).
 *
 *   - The fee is `round half up(balance × percent)` in cents, computed in integers:
 *     `floor((balanceCents × tenths + 500) / 1000)` — tenths of a percent, so 3% = 30.
 *   - Only a CREDIT card carries it. US card-network rules forbid a surcharge on debit and
 *     prepaid cards; a card whose funding Stripe cannot tell (`unknown`) is treated as no fee.
 *   - The setting is off by default; turned on it starts at 3%. Allowed: 0.1%–3% in tenths
 *     (3% is the card networks' US cap).
 */

export type CardFunding = "credit" | "debit" | "prepaid" | "unknown";

export interface CardFeeSetting {
  enabled: boolean;
  /** tenths of a percent: 30 = 3%, 25 = 2.5%, 1 = 0.1% */
  percentTenths: number;
}

export const CARD_FEE_MIN_TENTHS = 1;
export const CARD_FEE_MAX_TENTHS = 30;
export const CARD_FEE_DEFAULT: CardFeeSetting = {
  enabled: false,
  percentTenths: CARD_FEE_MAX_TENTHS,
};

/** the fee in cents for a balance at a percent (tenths); never negative */
export function cardFeeCents(
  balanceCents: number,
  percentTenths: number,
): number {
  const b = Math.round(balanceCents);
  const p = Math.round(percentTenths);
  if (!(b > 0) || !(p > 0)) return 0;
  return Math.floor((b * p + 500) / 1000);
}

/** Stripe's `card.funding`, read strictly */
export function cardFundingOf(raw: unknown): CardFunding {
  return raw === "credit" || raw === "debit" || raw === "prepaid"
    ? raw
    : "unknown";
}

/** only a credit card carries the fee */
export function feeAppliesTo(funding: CardFunding): boolean {
  return funding === "credit";
}

export interface CardFeeQuote {
  funding: CardFunding;
  /** the percent applied (tenths); 0 when the setting is off */
  percentTenths: number;
  balanceCents: number;
  feeCents: number;
  totalCents: number;
}

/** what this card will be charged for this balance under this setting */
export function cardFeeQuote(
  balanceCents: number,
  setting: CardFeeSetting | null | undefined,
  funding: CardFunding,
): CardFeeQuote {
  const balance = Math.max(0, Math.round(balanceCents));
  const on = setting?.enabled === true;
  const percentTenths = on ? setting!.percentTenths : 0;
  const feeCents = on && feeAppliesTo(funding)
    ? cardFeeCents(balance, percentTenths)
    : 0;
  return {
    funding,
    percentTenths,
    balanceCents: balance,
    feeCents,
    totalCents: balance + feeCents,
  };
}

/** "3" / "2.5" / "0.1" */
export function percentLabel(percentTenths: number): string {
  const t = Math.round(percentTenths);
  return t % 10 === 0 ? String(t / 10) : (t / 10).toFixed(1);
}

/** a typed percent ("2.5", "2,5", 3) → tenths, or null when it is not a number */
export function percentTenthsOf(raw: unknown): number | null {
  const s = typeof raw === "number"
    ? String(raw)
    : typeof raw === "string"
    ? raw.trim().replace(",", ".")
    : "";
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const tenths = n * 10;
  const rounded = Math.round(tenths);
  // a finer step than a tenth is reported by the caller (NaN marker)
  return Math.abs(tenths - rounded) > 1e-9 ? Number.NaN : rounded;
}

export type CardFeeSettingParse =
  | { ok: true; setting: CardFeeSetting }
  | { ok: false; reason: "invalid" | "too_low" | "too_high" | "not_tenth" };

/** the owner's PUT body `{ enabled, percent? }` → the stored setting, or why not */
export function parseCardFeeSetting(input: unknown): CardFeeSettingParse {
  if (!input || typeof input !== "object") {
    return { ok: false, reason: "invalid" };
  }
  const b = input as Record<string, unknown>;
  if (typeof b.enabled !== "boolean") return { ok: false, reason: "invalid" };
  if (b.percent === undefined || b.percent === null || b.percent === "") {
    return {
      ok: true,
      setting: {
        enabled: b.enabled,
        percentTenths: CARD_FEE_DEFAULT.percentTenths,
      },
    };
  }
  const tenths = percentTenthsOf(b.percent);
  if (tenths === null) return { ok: false, reason: "invalid" };
  if (Number.isNaN(tenths)) return { ok: false, reason: "not_tenth" };
  if (tenths > CARD_FEE_MAX_TENTHS) return { ok: false, reason: "too_high" };
  if (tenths < CARD_FEE_MIN_TENTHS) return { ok: false, reason: "too_low" };
  return { ok: true, setting: { enabled: b.enabled, percentTenths: tenths } };
}
