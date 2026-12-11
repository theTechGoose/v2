/**
 * REQ-1263 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a payment listed on an
 * invoice is edited from there. The invoice's activity names each payment
 * (shared/documents/invoice-activity.ts); these are the three small rules
 * between that row and the payment's edit form (PaymentEditDialog, REQ-1215):
 * which rows show Edit, what the form starts from, and which invoices the
 * payment may be moved to.
 */
import type { ActivityEvent } from "../../shared/documents/invoice-activity.ts";
import type { PaymentMethod } from "../clients/payments.ts";
import type { EditablePayment } from "./payment-edit.ts";

/** Edit shows on a payment's row — not on a charged-back payment (a chargeback
 *  is its own record), nor on a row that names no payment. */
export function activityPaymentEditable(e: ActivityEvent): boolean {
  return e.kind === "payment" && !!e.paymentId && !e.reversedAt;
}

/** The payment the edit form starts from: as recorded, on this invoice. */
export function paymentOfActivity(
  e: ActivityEvent,
  invoiceId: string,
): (EditablePayment & { id: string }) | null {
  if (!activityPaymentEditable(e) || !e.paymentId) return null;
  return {
    id: e.paymentId,
    invoiceId,
    amount: e.amountCents ?? 0,
    method: (e.method ?? "other") as PaymentMethod,
    receivedAt: e.receivedAt ?? e.at ?? "",
    ...(e.reference ? { reference: e.reference } : {}),
    ...(e.processor ? { processor: e.processor } : {}),
  };
}

interface TargetInvoice {
  id: string;
  customerId?: string;
  number?: string;
  jobName?: string;
  /** INTEGER CENTS */
  amount?: number;
  paidCents?: number;
  status?: string;
}

/**
 * The invoices the payment may sit on (REQ-1215's rule, as on /payments): its
 * own, always; and the same customer's others that are not void. Another
 * customer's invoice is never offered.
 */
export function paymentEditTargets<T extends TargetInvoice>(
  invoiceId: string,
  invoices: T[],
  /** how the picker names an invoice (the page's own wording); default: number · job */
  label: (i: T) => string = (i) =>
    `${i.number ?? ""}${i.jobName ? ` · ${i.jobName}` : ""}`,
): { id: string; label: string; amountCents?: number; paidCents?: number }[] {
  const customerId = invoices.find((i) => i.id === invoiceId)?.customerId;
  return invoices
    .filter((i) =>
      i.id === invoiceId ||
      (!!customerId && i.customerId === customerId && i.status !== "void")
    )
    .map((i) => ({
      id: i.id,
      label: label(i),
      amountCents: i.amount,
      paidCents: i.paidCents,
    }));
}
