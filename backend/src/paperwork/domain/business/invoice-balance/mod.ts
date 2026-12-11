import type { Invoice } from "@paperwork/dto/invoice.ts";
import { invoiceBalance } from "#documents/versions.ts";

export function balanceDue(
  invoice: Pick<Invoice, "amount">,
  paymentsTotal: number,
): number {
  const total = invoice.amount ?? 0;
  return Math.max(0, total - paymentsTotal);
}

/**
 * REQ-1215: the status of an invoice its payments no longer cover. Part-paid
 * is "pending" (what a recorded partial payment has always set; every list
 * reads it as an open, sent receivable — `invoiceCardChipKey`, money-bar's
 * OPEN_INVOICE). With nothing paid on it, a paid or part-paid invoice goes
 * back to "sent", the canonical issued-and-open status (`InvoiceStatus`);
 * any other status (draft, scheduled, sent, viewed, claimed) is left as it
 * is. A void invoice stays void.
 */
export function openInvoiceStatus(
  current: string | undefined,
  paidCents: number,
): string {
  if (current === "void") return "void";
  if (paidCents > 0) return "pending";
  if (!current || current === "paid" || current === "pending") return "sent";
  return current;
}

/**
 * REQ-1236: what a published revision does to the bill's state. The money
 * received is never touched. An overpayment is flagged (REQ-202), never
 * hidden. A PAID invoice corrected to a total its payments no longer cover is
 * open again for the difference: part-paid ("pending"), with no paid day and
 * no paid-how. One marked paid with no payment on record was closed by hand:
 * it stays paid. Any other status is the revision's own business.
 */
export function settleRevised<
  T extends {
    status?: string;
    amount?: number;
    paidCents?: number | null;
    overpaidCents?: number | null;
    paidAt?: string | null;
    paidMethods?: string[] | null;
  },
>(next: T): T {
  const paid = next.paidCents ?? 0;
  const { balanceCents, overpaidCents } = invoiceBalance(next.amount, paid);
  const out = { ...next };
  if (overpaidCents > 0) out.overpaidCents = overpaidCents;
  else delete out.overpaidCents;
  if (out.status === "paid" && paid > 0 && balanceCents > 0) {
    out.status = openInvoiceStatus(out.status, paid);
    delete out.paidAt;
    delete out.paidMethods;
  }
  return out;
}
