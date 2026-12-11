/**
 * REQ-1237 — deleting a batch. A draft of the batch goes with it (its visits
 * can be billed again); an invoice already issued (sent, part-paid, paid,
 * void) is a real invoice: it stays in Invoices, its visits stay billed.
 */
export function splitBatchForDelete<T extends { status?: string }>(
  invoices: T[],
): { drafts: T[]; kept: T[] } {
  return {
    drafts: invoices.filter((i) => i.status === "draft"),
    kept: invoices.filter((i) => i.status !== "draft"),
  };
}
