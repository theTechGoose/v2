/**
 * REQ-1249 — a DRAFT batch invoice's line, edited in place on /field/batches: the "Edit" form is
 * filled from the line (what it bills — on a structured line its service — and its price), checked,
 * and turned into the PUT /field/batches/:id/invoices/:invoiceId/lines/:index body; `key` is the
 * row as the page showed it, so a stale page is refused rather than the wrong line changed. An
 * invoice already sent is read-only here: its "Open invoice" goes to the owner's own invoice in
 * its edit form, never the customer's public page. Pure.
 */
import { centsOf } from "./field.ts";
import { lineKey } from "./field-batches.ts";

export interface EditableLine {
  description: string;
  price: number;
  service?: string;
  taskId?: string;
}

export interface LineEditForm {
  text: string;
  price: string;
}

/** the form, filled from the line */
export function lineEditForm(l: EditableLine): LineEditForm {
  return {
    text: l.service ?? l.description,
    price: (l.price / 100).toFixed(2),
  };
}

/** the first box that cannot be sent; null when the line can be saved */
export function lineEditProblem(
  f: LineEditForm,
): { field: "text" | "price"; key: string } | null {
  if (!f.text.trim()) return { field: "text", key: "field.lt.lineNeedText" };
  if (centsOf(f.price) === null) {
    return { field: "price", key: "field.tk.badPrice" };
  }
  return null;
}

/** the PUT body of a valid form */
export function lineEditPayload(
  f: LineEditForm,
  l: EditableLine,
): { key: string; description: string; priceCents: number } {
  return {
    key: lineKey(l),
    description: f.text.trim(),
    priceCents: centsOf(f.price) ?? l.price,
  };
}

/** where a batch card's "Open invoice" goes: a draft — the customer's preview (REQ-790); sent or later — the owner's editable invoice */
export function batchInvoiceHref(inv: { id: string; status: string }): string {
  return inv.status === "draft"
    ? `/i/${inv.id}`
    : `/invoices?open=${encodeURIComponent(inv.id)}&edit=1`;
}
