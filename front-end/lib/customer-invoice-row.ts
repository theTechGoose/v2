/**
 * REQ-1281 — Raphael, 2026-12-15: "on the customer view for invoices the open
 * button should be 'edit' the link should open it".
 *
 * Where an invoice row on a customer's page leads. Its number opens the
 * invoice in the app (it used to open /i/<id>, the page the customer sees);
 * its button reads Edit and opens the invoice's edit form (REQ-1244's
 * `…&edit=1` link). A cancelled invoice is never edited, so it has no Edit.
 *
 * Pure logic, no side effects.
 */

export interface InvoiceRowLinks {
  /** the invoice's number: the invoice itself, in the app */
  open: string;
  /** the row's Edit: its edit form — null when it cannot be edited */
  edit: string | null;
}

export function invoiceRowLinks(
  inv: { id: string; state?: string; status?: string },
): InvoiceRowLinks {
  const open = `/invoices?${new URLSearchParams({ open: inv.id })}`;
  const cancelled = inv.state === "void" || inv.status === "void";
  return {
    open,
    edit: cancelled
      ? null
      : `/invoices?${new URLSearchParams({ open: inv.id, edit: "1" })}`,
  };
}
