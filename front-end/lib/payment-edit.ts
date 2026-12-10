/**
 * REQ-1215 — the Edit payment form, pure: its first values and the checks
 * Save runs before PUT /payments/:id. The checks are the Record a payment
 * form's own (REQ-322 method → amount → date, REQ-551 the balance), run
 * against the invoice the payment will sit on, with the payment's own amount
 * taken out of what that invoice already has, so it is never counted twice.
 */
import type { PaymentMethod } from "../clients/payments.ts";
import {
  type PaymentReceivedResult,
  validatePaymentReceived,
} from "./payment-received.ts";
import { paymentEditRules } from "../../shared/documents/payment-edit.ts";

export interface EditablePayment {
  invoiceId: string;
  /** INTEGER CENTS */
  amount: number;
  method: PaymentMethod;
  receivedAt: string;
  reference?: string;
  processor?: string;
  reversedAt?: string;
}

export interface PaymentEditForm {
  /** dollars, as typed */
  dollars: string;
  /** YYYY-MM-DD, local */
  date: string;
  method: PaymentMethod;
  reference: string;
  invoiceId: string;
}

export interface PaymentPatch {
  amount?: number;
  method?: PaymentMethod;
  receivedAt?: string;
  reference?: string;
  invoiceId?: string;
  override?: true;
}

/** the local calendar day of an instant, YYYY-MM-DD ("" when unreadable) */
export function localDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function paymentEditInitial(p: EditablePayment): PaymentEditForm {
  return {
    dollars: String(p.amount / 100),
    date: localDay(p.receivedAt),
    method: p.method,
    reference: p.reference ?? "",
    invoiceId: p.invoiceId,
  };
}

export type PaymentEditResult =
  | Extract<PaymentReceivedResult, { ok: false }>
  | { ok: true; patch: PaymentPatch };

export function validatePaymentEdit(
  { original, form, target, confirmedOver }: {
    original: EditablePayment;
    form: PaymentEditForm;
    /** the invoice the payment will sit on: total and received, INTEGER CENTS */
    target: { amountCents?: number; paidCents?: number };
    confirmedOver?: boolean;
  },
): PaymentEditResult {
  const reference = form.reference.trim();
  const rules = paymentEditRules(original);
  if (rules.lockAmount) return { ok: true, patch: { reference } };

  const moving = form.invoiceId !== original.invoiceId;
  // what the target already has, without this payment
  const paidCents = moving
    ? target.paidCents
    : Math.max(0, (target.paidCents ?? 0) - original.amount);
  const v = validatePaymentReceived({
    method: form.method,
    dollars: form.dollars,
    date: form.date,
    amountCents: target.amountCents,
    paidCents,
    confirmedOver,
  });
  if (!v.ok) return v;
  return {
    ok: true,
    patch: {
      amount: v.cents,
      method: v.method,
      // an unchanged day keeps the stored instant (no shift to noon)
      receivedAt: form.date === localDay(original.receivedAt)
        ? original.receivedAt
        : v.receivedAt,
      reference,
      ...(moving ? { invoiceId: form.invoiceId } : {}),
      ...(v.override ? { override: true as const } : {}),
    },
  };
}
