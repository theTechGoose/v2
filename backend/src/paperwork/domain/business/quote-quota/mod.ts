import { PRICING_PLANS } from "#quote-flow/pricing-plans.ts";
import { isSampleQuote } from "#quote-flow/pipeline-stats.ts";

/** where an account stands against its plan's monthly quote cap */
export interface QuoteQuota {
  limit: number;
  used: number;
  reached: boolean;
}

/** the parts of the account's plan record the cap reads */
export interface QuotaPlan {
  planId: string;
  status?: string;
  /** REQ-129 — a downgrade keeps the paid month: unlimited through this day */
  paidThrough?: string;
}

/** the part of the account record the cap reads */
export interface QuotaAccount {
  phoneNumber?: string;
}

/**
 * REQ-1170 (Raphael, 2026-11-24: "change it so email accounts dont have limit"): an email account
 * is one with no phone number on record — the email sign-in's account (REQ-050), whose
 * `phoneNumber` is "". Only a record that says its phone is blank counts: no record, or one that
 * does not carry the field, is not an email account.
 */
export function isEmailAccount(
  account: QuotaAccount | null | undefined,
): boolean {
  return typeof account?.phoneNumber === "string" &&
    account.phoneNumber.trim() === "";
}

/**
 * REQ-766 (demo-loop cycle 5v2, issue m17): Monster Free is "Up to five quotes and contracts a
 * month" and the paid plans are "Unlimited" — the plan's `limits.quotesPerMonth` is the cap the
 * app holds. Counted: the quotes created in the current calendar month (UTC), the onboarding sample
 * (REQ-241) aside. null when the plan has no cap: a paid plan, a downgrade still inside its paid
 * month, or no plan on record yet (the wizard's plan step picks it before any quote).
 * REQ-1170: null too for an email account (`account` with no phone on record), on any plan.
 */
export function quoteQuota(
  plan: QuotaPlan | null | undefined,
  quotes: ReadonlyArray<
    { createdAt?: string; isSample?: boolean; summary?: string | null }
  >,
  now: Date,
  account?: QuotaAccount | null,
): QuoteQuota | null {
  if (!plan) return null;
  if (isEmailAccount(account)) return null;
  const limit = PRICING_PLANS.find((p) => p.id === plan.planId)?.limits
    ?.quotesPerMonth;
  if (limit === undefined) return null;
  const today = now.toISOString().slice(0, 10);
  if (plan.paidThrough && plan.paidThrough.slice(0, 10) >= today) return null;
  const month = today.slice(0, 7);
  const used =
    quotes.filter((q) =>
      !isSampleQuote(q) && q.createdAt?.slice(0, 7) === month
    ).length;
  return { limit, used, reached: used >= limit };
}
