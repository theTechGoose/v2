import type { Invoice } from "@paperwork/dto/invoice.ts";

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
