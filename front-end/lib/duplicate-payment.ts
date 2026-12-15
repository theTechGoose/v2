/**
 * REQ-1283 — Raphael (2026-12-15): "if a reference number is entered twice for a payment it
 * rejects and shows a pop up that that payment already exists". The screens' side: read the
 * server's refusal (409 `duplicate_reference`) out of an API error or a fetch answer, and the
 * words the pop-up (components/DuplicatePaymentDialog.tsx) shows for the payment that has the number.
 */
import { ApiError } from "./api.ts";
import { fmtMoneyExact } from "./format.ts";
import { type Lang, tFor } from "./i18n.ts";
import { formatLongDate } from "../../shared/quote-flow/format-helpers.ts";
import {
  duplicateFromBody,
  type DuplicatePayment,
} from "../../shared/documents/payment-reference.ts";

export type { DuplicatePayment };

/** the existing payment, when a thrown API error is the duplicate refusal; null for any other */
export function duplicateFromError(e: unknown): DuplicatePayment | null {
  return e instanceof ApiError ? duplicateFromBody(e.body) : null;
}

/**
 * The existing payment, when a fetch answer is the duplicate refusal; null for any other answer.
 * Reads the body of a failed answer (cancels a successful one's), so call it once per answer.
 */
export async function duplicateFromResponse(
  r: Response,
): Promise<DuplicatePayment | null> {
  if (r.ok) {
    await r.body?.cancel();
    return null;
  }
  return duplicateFromBody(await r.json().catch(() => null));
}

const METHOD_KEY: Record<string, string> = {
  cash: "paymentMethod.cash",
  check: "paymentMethod.check",
  ach: "paymentsPage.method.ach",
  card: "paymentsPage.method.card",
  venmo: "paymentMethod.venmo",
  zelle: "paymentMethod.zelle",
  cashapp: "paymentMethod.cashApp",
  paypal: "paymentMethod.paypal",
  other: "paymentMethod.other",
};

/** "December 11, 2026" — a stored day as it is, a stored instant as the viewer's own day */
function receivedDay(at: string, lang: Lang): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(at)) return formatLongDate(at, lang);
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  const pad = (n: number) => String(n).padStart(2, "0");
  return formatLongDate(
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    lang,
  );
}

/** the pop-up's rows for the payment that already has the number: label and value, in order */
export function duplicateRows(
  lang: Lang,
  d: DuplicatePayment,
): Array<{ key: string; label: string; value: string }> {
  const row = (key: string, value: string | undefined) =>
    value ? [{ key, label: tFor(lang, `duplicatePayment.${key}`), value }] : [];
  return [
    ...row("amount", fmtMoneyExact(d.amountCents)),
    ...row("method", tFor(lang, METHOD_KEY[d.method] ?? METHOD_KEY.other)),
    ...row("received", receivedDay(d.receivedAt, lang)),
    ...row("invoice", d.invoiceNumber),
    ...row("customer", d.customerName),
  ];
}
