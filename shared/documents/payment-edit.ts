/**
 * REQ-1215 — "Ability to edit all information on payments because if mistake
 * is made there is no way to correct it." (a client's issue sheet, 12/2/2026)
 *
 * One rule for the Edit payment form and for PUT / DELETE /payments/:id:
 *
 *  - a payment the owner recorded by hand: amount, method, date, reference
 *    and invoice may all change, and it may be deleted;
 *  - a card payment a processor moved (Stripe, Square — charged on the
 *    business's own keys): the amount is what the card paid, so amount,
 *    method and invoice stay; the reference may change; it is never deleted
 *    (a chargeback is the path for those);
 *  - a charged-back payment (REQ-926): nothing until the chargeback is undone.
 */

export type PaymentProcessor = "stripe" | "square";

export interface PaymentLike {
  invoiceId?: string;
  amount?: number;
  method?: string;
  reference?: string;
  /** stamped on a processor's payment when it is recorded (REQ-1215) */
  processor?: string;
  reversedAt?: string;
}

/** A Stripe PaymentIntent id — what RecordCardPayment wrote as the reference
 *  of every Stripe charge before payments carried a `processor` stamp. */
const STRIPE_INTENT = /^pi_[A-Za-z0-9]+$/;

/** Which processor moved this payment; null when the owner recorded it. */
export function paymentProcessor(p: PaymentLike): PaymentProcessor | null {
  if (p.processor === "stripe" || p.processor === "square") return p.processor;
  if (p.method === "card" && STRIPE_INTENT.test((p.reference ?? "").trim())) {
    return "stripe";
  }
  return null;
}

export interface PaymentEditRules {
  canEdit: boolean;
  canDelete: boolean;
  lockAmount: boolean;
  lockMethod: boolean;
  lockInvoice: boolean;
  /** why something is locked */
  why: "reversed" | "processor" | null;
  processor: PaymentProcessor | null;
}

export function paymentEditRules(
  p: PaymentLike,
  processorKnown?: PaymentProcessor | null,
): PaymentEditRules {
  const processor = processorKnown ?? paymentProcessor(p);
  if (p.reversedAt) {
    return {
      canEdit: false,
      canDelete: false,
      lockAmount: true,
      lockMethod: true,
      lockInvoice: true,
      why: "reversed",
      processor,
    };
  }
  const locked = processor !== null;
  return {
    canEdit: true,
    canDelete: !locked,
    lockAmount: locked,
    lockMethod: locked,
    lockInvoice: locked,
    why: locked ? "processor" : null,
    processor,
  };
}

export type PaymentChangeRefusal = "reversed" | "processor_locked";

/** The server's check on a PUT: null when the change may go through. A value
 *  resent unchanged is not a change. */
export function refusePaymentChange(
  p: PaymentLike,
  change: {
    amount?: number;
    method?: string;
    invoiceId?: string;
    reference?: string;
    receivedAt?: string;
  },
  processorKnown?: PaymentProcessor | null,
): PaymentChangeRefusal | null {
  const r = paymentEditRules(p, processorKnown);
  if (!r.canEdit) return "reversed";
  const differs = <T>(next: T | undefined, now: T | undefined) =>
    next !== undefined && next !== now;
  if (
    (r.lockAmount && differs(change.amount, p.amount)) ||
    (r.lockMethod && differs(change.method, p.method)) ||
    (r.lockInvoice && differs(change.invoiceId, p.invoiceId))
  ) {
    return "processor_locked";
  }
  return null;
}

/** The server's check on a DELETE: null when the payment may be removed. */
export function refusePaymentDelete(
  p: PaymentLike,
  processorKnown?: PaymentProcessor | null,
): PaymentChangeRefusal | null {
  const r = paymentEditRules(p, processorKnown);
  if (r.why === "reversed") return "reversed";
  return r.canDelete ? null : "processor_locked";
}
