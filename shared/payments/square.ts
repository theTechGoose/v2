/**
 * REQ-803 — the pure rules for a business's OWN Square account: what an access token looks
 * like (and the in-process fake's `EAAAfake_<name>`), how it is shown (never whole), which
 * Square host an environment talks to, the checkout's name and the way back to the invoice,
 * and when a Square order counts as paid. Shared by the backend (the connect endpoint, the
 * checkout, the return) and the front-end (the settings card's own checks).
 *
 * The money never touches DocuMonster: every call runs on the business's own token, so the
 * payment settles in the business's Square balance — no OAuth platform app, no fee.
 *
 * REQ-1282 — the card fee on Square: how Square's card reads as a funding, what an authorized
 * payment tells the charge, the card form's script and the application id it is opened with.
 */
import type { CardFunding } from "./card-fee.ts";
export const SQUARE_PRODUCTION_API = "https://connect.squareup.com";
export const SQUARE_SANDBOX_API = "https://connect.squareupsandbox.com";
/** the Square-Version header every call sends */
export const SQUARE_VERSION = "2025-01-23";
/** the in-process fake's checkout page, through the app's /api proxy (off the real deploy) */
export const FAKE_SQUARE_CHECKOUT = "/api/dev/square/checkout";
/** REQ-1282 — Square's Web Payments SDK: the card form that runs in the customer's browser */
export const SQUARE_WEB_SDK = "https://web.squarecdn.com/v1/square.js";
export const SQUARE_SANDBOX_WEB_SDK =
  "https://sandbox.web.squarecdn.com/v1/square.js";
/** REQ-1282 — the fake's stand-in for that form's tokenize(), through the /api proxy */
export const FAKE_SQUARE_CARD_NONCE = "/api/dev/square/card-nonce";
/** REQ-1282 — a dev-only stand-in for Square's script itself (same surface: payments → card →
 *  attach / tokenize / destroy), so the pay page's real-token code runs in a browser story */
export const FAKE_SQUARE_WEB_SDK = "/api/dev/square/web-sdk.js";
/** REQ-1282 — a FAKE seller named `sdk…` (token `EAAAfake_sdk…`) is served that stand-in
 *  script; every other fake keeps the plain test fields. Read off its fake location id. */
export function fakeSquareSdkMode(locationId: string | undefined): boolean {
  return /^LFAKE_sdk/.test(locationId ?? "");
}

export type SquareEnvironment = "production" | "sandbox";

export function squareApiBase(env: SquareEnvironment): string {
  return env === "sandbox" ? SQUARE_SANDBOX_API : SQUARE_PRODUCTION_API;
}

/** REQ-1282 — the script the card form loads for the token's environment */
export function squareWebSdkUrl(env: SquareEnvironment): string {
  return env === "sandbox" ? SQUARE_SANDBOX_WEB_SDK : SQUARE_WEB_SDK;
}

const APP_ID_RE = /^(?:sandbox-sq0idb|sq0idp)-[A-Za-z0-9_-]{8,}$/;
/** REQ-1282 — a Square APPLICATION id (public; the card form is opened with it): production
 *  `sq0idp-…`, sandbox `sandbox-sq0idb-…`. An access token or an application secret is not. */
export function squareApplicationIdOk(raw: string | undefined | null): boolean {
  return APP_ID_RE.test((raw ?? "").trim());
}

const FAKE_RE = /^EAAAfake_[A-Za-z0-9_-]+$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,}$/;

export type SquareTokenProblem = "token_invalid" | "app_id_not_token";

/** A personal access token (production `EAAA…` / legacy `sq0atp-…`, or a sandbox one), or the
 *  fake. An application id (`sq0idp-`) or application secret (`sq0csp-`) is not a token. */
export function squareTokenInfo(
  raw: string | undefined | null,
): { ok: true; fake: boolean } | { ok: false; reason: SquareTokenProblem } {
  const t = (raw ?? "").trim();
  if (FAKE_RE.test(t)) return { ok: true, fake: true };
  if (/^sq0(?:idp|csp|idb|csb)-/.test(t)) {
    return { ok: false, reason: "app_id_not_token" };
  }
  if (t.startsWith("EAAAfake_") || !TOKEN_RE.test(t)) {
    return { ok: false, reason: "token_invalid" };
  }
  return { ok: true, fake: false };
}

/** `EAAAl0ng…WXYZ` → `EAAA••••WXYZ`: which token, never the token. */
export function maskSquareToken(raw: string | undefined | null): string {
  const t = (raw ?? "").trim();
  if (!t) return "";
  return `${t.slice(0, 4)}••••${t.slice(-4)}`;
}

/** What the customer reads on Square's checkout: "Invoice INV-001 · Acme Roofing". */
export function squareCheckoutName(
  number: string | undefined,
  business: string | undefined,
): string {
  const head = number?.trim() ? `Invoice ${number.trim()}` : "Invoice";
  return business?.trim() ? `${head} · ${business.trim()}` : head;
}

/** Where Square sends the customer back: the invoice, flagged so the page checks the order. */
export function squareReturnUrl(origin: string, invoiceId: string): string {
  return `${origin.replace(/\/+$/, "")}/i/${
    encodeURIComponent(invoiceId)
  }?square=return`;
}

interface Money {
  amount?: number;
  currency?: string;
}
/** The slice of Square's Order (GET /v2/orders/{id}) this app reads. */
export interface SquareOrderLike {
  id?: string;
  state?: string;
  total_money?: Money;
  total_tip_money?: Money;
  net_amount_due_money?: Money;
  tenders?: Array<{
    id?: string;
    type?: string;
    payment_id?: string;
    amount_money?: Money;
    tip_money?: Money;
  }>;
}

export type SquareOrderPayment =
  | { paid: true; paymentId: string; amountCents: number }
  | { paid: false; reason: "open" | "canceled" | "no_tender" };

/**
 * A Square order is paid when it is COMPLETED with a tender, or when its tenders cover it
 * (nothing left due — a payment-link order can stay OPEN after it is paid). The reference is
 * the first tender's payment id (the tender id when Square leaves `payment_id` out). The
 * amount is the order's total WITHOUT any tip: a tip is the business's, not the invoice's.
 */
export function squareOrderPayment(
  order: SquareOrderLike | undefined | null,
): SquareOrderPayment {
  if (!order) return { paid: false, reason: "open" };
  if (order.state === "CANCELED") return { paid: false, reason: "canceled" };
  const tenders = (order.tenders ?? []).filter((t) => t.payment_id || t.id);
  const total = Math.round(order.total_money?.amount ?? 0);
  const tip = Math.round(order.total_tip_money?.amount ?? 0);
  const tendered = tenders.reduce(
    (s, t) => s + Math.round(t.amount_money?.amount ?? 0),
    0,
  );
  const due = order.net_amount_due_money?.amount;
  const covered = tenders.length > 0 &&
    (due === 0 || (typeof due !== "number" && tendered >= total));
  if (order.state === "COMPLETED" || covered) {
    if (!tenders.length) return { paid: false, reason: "no_tender" };
    const first = tenders[0];
    return {
      paid: true,
      paymentId: String(first.payment_id || first.id),
      amountCents: Math.max(0, total - tip),
    };
  }
  return { paid: false, reason: "open" };
}

// ---------------------------------------------------------------- REQ-1282: the card fee

/** The slice of Square's Card (a payment's `card_details.card`) this app reads. */
export interface SquareCardLike {
  card_brand?: string;
  last_4?: string;
  /** CREDIT | DEBIT | UNKNOWN_CARD_TYPE */
  card_type?: string;
  /** PREPAID | NOT_PREPAID | UNKNOWN_PREPAID_TYPE */
  prepaid_type?: string;
  fingerprint?: string;
}

/**
 * How Square's card reads as a funding. Only a card Square calls CREDIT **and** NOT_PREPAID is
 * a credit card: a prepaid card carries no fee whatever its type says, and a card Square
 * cannot place (an unknown or missing type, or a credit card it cannot rule out as prepaid) is
 * `unknown` — never surcharged (REQ-1228's rule for a card the processor cannot classify).
 */
export function squareCardFunding(
  card: SquareCardLike | undefined | null,
): CardFunding {
  if (!card) return "unknown";
  if (card.prepaid_type === "PREPAID") return "prepaid";
  if (card.card_type === "DEBIT") return "debit";
  if (card.card_type === "CREDIT" && card.prepaid_type === "NOT_PREPAID") {
    return "credit";
  }
  return "unknown";
}

/** The slice of Square's Payment (POST/GET/PUT /v2/payments…) this app reads. */
export interface SquarePaymentLike {
  id?: string;
  /** APPROVED | PENDING | COMPLETED | CANCELED | FAILED */
  status?: string;
  amount_money?: Money;
  total_money?: Money;
  approved_money?: Money;
  /** EDIT_AMOUNT_UP | EDIT_AMOUNT_DOWN | … — what may still be done to an APPROVED payment */
  capabilities?: string[];
  version_token?: string;
  location_id?: string;
  reference_id?: string;
  note?: string;
  card_details?: { status?: string; card?: SquareCardLike };
}

/** What an authorized (not yet captured) Square card payment tells the charge. */
export interface SquareCardAuthView {
  paymentId: string;
  status: string;
  /** INTEGER CENTS — the amount the payment stands at */
  amountCents: number;
  funding: CardFunding;
  /** lower case, as the pay page shows it: "visa" */
  brand: string;
  last4: string;
  fingerprint?: string;
  /** Square lets this payment's amount be raised before it is captured (EDIT_AMOUNT_UP) */
  canIncrease: boolean;
  versionToken?: string;
}

export function squareCardAuthOf(
  p: SquarePaymentLike | undefined | null,
): SquareCardAuthView | null {
  if (!p || typeof p.id !== "string" || !p.id) return null;
  const card = p.card_details?.card;
  return {
    paymentId: p.id,
    status: String(p.status ?? ""),
    amountCents: Math.round(p.amount_money?.amount ?? 0),
    funding: squareCardFunding(card),
    brand: String(card?.card_brand ?? "").toLowerCase(),
    last4: String(card?.last_4 ?? ""),
    ...(card?.fingerprint ? { fingerprint: card.fingerprint } : {}),
    canIncrease: Array.isArray(p.capabilities) &&
      p.capabilities.includes("EDIT_AMOUNT_UP"),
    ...(p.version_token ? { versionToken: p.version_token } : {}),
  };
}

/** What the customer should check when Square refuses their card. */
export type SquareDeclineKind = "declined" | "cvc" | "postal" | "expiry";
export function squareDeclineKind(code: string | undefined): SquareDeclineKind {
  switch (code) {
    case "CVV_FAILURE":
      return "cvc";
    case "ADDRESS_VERIFICATION_FAILURE":
      return "postal";
    case "INVALID_EXPIRATION":
    case "CARD_EXPIRED":
      return "expiry";
    default:
      return "declined";
  }
}

/** GET /invoices/:id/square — what the public invoice needs to offer the Square checkout. */
export interface SquareConfig {
  available: boolean;
  provider?: "square";
  environment?: SquareEnvironment;
  fake?: boolean;
  merchantName?: string;
  /** INTEGER CENTS — the balance the checkout will be asked for */
  amountCents?: number;
  currency?: string;
  version?: number;
  /** REQ-1282 — the business adds a card fee to CREDIT cards: the card is entered on the pay
   *  page (Square's own card form) so it can be told apart before it is charged. Absent: no
   *  fee, Square's hosted checkout as before. */
  cardFee?: { percentTenths: number };
  /** REQ-1282 — what Square's card form is opened with (public ids, never the token) */
  applicationId?: string;
  locationId?: string;
  /** Square's script for this environment (absent for the fake) */
  sdkUrl?: string;
  /** the fake's stand-in for the form's tokenize() (absent for a real token) */
  nonceUrl?: string;
}
