/**
 * REQ-1283 — Raphael (2026-12-15): "can you make it so that if a reference number is entered twice
 * for a payment it rejects and shows a pop up that that payment already exists".
 *
 * The rule, pure, shared by the server (which decides) and the screens (which read its refusal):
 * within one account a reference number names ONE payment. Two references are the same number
 * when they match once letter case, spaces and punctuation are set aside. A reference that is
 * blank or has no digit in it ("cash", "in person") is a note, not a number, and repeats nothing.
 * Two DIFFERENT customers' checks may carry the same number — a check number is its writer's own.
 */

/** the reason a refused payment answers with (HTTP 409) */
export const DUPLICATE_REFERENCE = "duplicate_reference";

/**
 * The reference as it is compared: its letters and digits, lower case. Null when it is not a
 * reference number at all — not text, blank, or without a digit.
 */
export function referenceKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.normalize("NFKC").toLowerCase().replace(
    /[^\p{L}\p{N}]+/gu,
    "",
  );
  return /\p{N}/u.test(key) ? key : null;
}

/** what the rule needs to know of a payment */
export interface ReferencedPayment {
  id: string;
  reference?: string;
  /** how it was paid ("check", "zelle", …) */
  method: string;
  /** the customer of the invoice it sits on, when that invoice has one */
  customerId?: string;
}

/** the payment being entered (no `id`) or corrected (its `id`, so it is not its own duplicate) */
export type ReferenceCandidate = Omit<ReferencedPayment, "id"> & {
  id?: string;
};

/** a check number is the payer's own: two different customers may each write check 1042 */
function twoCustomersChecks(
  a: ReferenceCandidate,
  b: ReferencedPayment,
): boolean {
  return a.method === "check" && b.method === "check" &&
    !!a.customerId && !!b.customerId && a.customerId !== b.customerId;
}

/**
 * The payment that already carries the candidate's reference number — the first such in `existing`
 * (hand them oldest first) — or null when the entry repeats nothing.
 */
export function findDuplicateReference<T extends ReferencedPayment>(
  candidate: ReferenceCandidate,
  existing: readonly T[],
): T | null {
  const key = referenceKey(candidate.reference);
  if (!key) return null;
  for (const p of existing) {
    if (p.id === candidate.id) continue;
    if (referenceKey(p.reference) !== key) continue;
    if (twoCustomersChecks(candidate, p)) continue;
    return p;
  }
  return null;
}

/** what a refusal tells the screen about the payment that already has the number */
export interface DuplicatePayment {
  paymentId: string;
  invoiceId: string;
  invoiceNumber?: string;
  customerName?: string;
  /** INTEGER CENTS */
  amountCents: number;
  method: string;
  /** the day or instant it was received, as stored */
  receivedAt: string;
  /** the reference as that payment has it */
  reference: string;
  /** REQ-926: it was charged back — kept, counts toward nothing */
  reversed?: boolean;
}

/** the 409 body of a refused entry */
export function duplicateReferenceBody(existing: DuplicatePayment) {
  return {
    ok: false as const,
    error: DUPLICATE_REFERENCE,
    reason: DUPLICATE_REFERENCE,
    existing,
    message: "A payment with this reference number already exists.",
  };
}

const text = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** the existing payment out of a refusal's body; null when the body is some other answer */
export function duplicateFromBody(body: unknown): DuplicatePayment | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { reason?: unknown; error?: unknown; existing?: unknown };
  if (b.reason !== DUPLICATE_REFERENCE && b.error !== DUPLICATE_REFERENCE) {
    return null;
  }
  const e = b.existing as Record<string, unknown> | null | undefined;
  if (!e || typeof e !== "object") return null;
  if (
    !text(e.paymentId) || !text(e.invoiceId) || !text(e.method) ||
    !text(e.receivedAt) ||
    !text(e.reference) || typeof e.amountCents !== "number"
  ) return null;
  return {
    paymentId: e.paymentId,
    invoiceId: e.invoiceId,
    ...(text(e.invoiceNumber) ? { invoiceNumber: e.invoiceNumber } : {}),
    ...(text(e.customerName) ? { customerName: e.customerName } : {}),
    amountCents: e.amountCents,
    method: e.method,
    receivedAt: e.receivedAt,
    reference: e.reference,
    ...(e.reversed === true ? { reversed: true } : {}),
  };
}
