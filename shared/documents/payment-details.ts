/**
 * REQ-1259 — "my friend paid 30 on venmo with reference number 56 and the
 * payment reciept i got via email says nothing about the payment method or
 * reference number".
 *
 * A payment as the customer's email states it — the method by its name, the
 * reference number when one was recorded, the amount to the cent, the day it
 * was received — and the "Payment details" block both payment emails print
 * (the receipt of a confirmed claim, and the invoice stamped PAID):
 *
 *   Payment details
 *   Payment method      Venmo
 *   Reference number    56
 *   Amount              $30.00
 *   Date received       December 11, 2026
 *
 * An invoice paid by several payments lists each one, oldest first, under
 * "Payments received". Pure: the caller passes its dictionary lookup.
 */
import { formatLongDate } from "../quote-flow/format-helpers.ts";
import type { Translate } from "./paid-how.ts";

export interface PaymentFact {
  method?: string | null;
  reference?: string | null;
  /** INTEGER CENTS — the invoice money (a card fee is not part of it). */
  amount?: number | null;
  receivedAt?: string | null;
}

export interface PaymentDetail {
  method: string;
  /** "" when no reference was recorded */
  reference: string;
  amount: string;
  /** "" when the day is not known */
  date: string;
}

/** i18n key of a method's name (the catalogue's spelling). */
const METHOD_KEY: Record<string, string> = {
  card: "paymentMethod.card",
  ach: "paymentMethod.ach",
  venmo: "paymentMethod.venmo",
  zelle: "paymentMethod.zelle",
  cashapp: "paymentMethod.cashApp",
  paypal: "paymentMethod.paypal",
  cash: "paymentMethod.cash",
  check: "paymentMethod.check",
  other: "paymentMethod.other",
};

/** "Venmo" · "Check" · "Credit card"; anything unrecognised is "Other". */
export function paymentMethodName(
  t: Translate,
  method: string | undefined | null,
): string {
  return t(METHOD_KEY[method ?? ""] ?? "paymentMethod.other");
}

/** Money to the cent: 3000 → "$30.00", 125050 → "$1,250.50". */
function cents(n: number | undefined | null): string {
  return `$${
    ((n ?? 0) / 100).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  }`;
}

export function paymentDetail(
  t: Translate,
  lang: "en" | "es",
  p: PaymentFact,
): PaymentDetail {
  return {
    method: paymentMethodName(t, p.method),
    reference: (p.reference ?? "").trim(),
    amount: cents(p.amount),
    date: formatLongDate(p.receivedAt ?? undefined, lang),
  };
}

function esc(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      c === "&"
        ? "&amp;"
        : c === "<"
        ? "&lt;"
        : c === ">"
        ? "&gt;"
        : c === '"'
        ? "&quot;"
        : "&#39;",
  );
}

const MUTED = "#6b7a7e";
const INK = "#1c2c30";
const LINE = "#e3e8e6";

function row(label: string, value: string, attr: string): string {
  return `<tr><td style="padding:5px 0;color:${MUTED};font-size:13px;vertical-align:top">${
    esc(label)
  }</td><td ${attr} style="padding:5px 0 5px 12px;text-align:right;color:${INK};font-size:14px;font-weight:700;word-break:break-word">${
    esc(value)
  }</td></tr>`;
}

/** One payment's rows; the reference and the date drop out when not known. */
function itemRows(t: Translate, d: PaymentDetail): string {
  return [
    row(t("paymentDetails.method"), d.method, "data-payment-method"),
    d.reference
      ? row(
        t("paymentDetails.reference"),
        d.reference,
        "data-payment-reference",
      )
      : "",
    row(t("paymentDetails.amount"), d.amount, "data-payment-amount"),
    d.date ? row(t("paymentDetails.date"), d.date, "data-payment-date") : "",
  ].join("");
}

/**
 * The email block. One payment → "Payment details"; several → "Payments
 * received", each payment its own group, oldest first. "" when there is no
 * payment to state.
 */
export function paymentDetailsEmailHtml(
  t: Translate,
  lang: "en" | "es",
  payments: readonly PaymentFact[],
): string {
  if (!payments.length) return "";
  const sorted = [...payments].sort((a, b) =>
    (a.receivedAt ?? "").localeCompare(b.receivedAt ?? "")
  );
  const heading = t(
    sorted.length > 1 ? "paymentDetails.headingMany" : "paymentDetails.heading",
  );
  const groups = sorted.map((p, i) =>
    `<table data-payment-item role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="border-collapse:collapse;${
      i > 0 ? `margin-top:8px;border-top:1px solid ${LINE};` : ""
    }">${itemRows(t, paymentDetail(t, lang, p))}</table>`
  ).join("");
  return `<div data-payment-details style="margin-top:16px;border:1px solid ${LINE};border-radius:12px;padding:14px 16px;text-align:left"><div style="font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:${MUTED};margin-bottom:6px">${
    esc(heading)
  }</div>${groups}</div>`;
}
