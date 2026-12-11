/**
 * REQ-1264 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — the small rules of a
 * change order's edit form in the invoice detail: what it starts from, what
 * stops a save, what is sent (PUT /invoices/:id/change-orders/:coId — the
 * server sends an edited change order back to the customer for approval, and
 * refuses one the customer already approved).
 */

export interface CoEditForm {
  description: string;
  /** dollars as typed; a minus is a credit */
  dollars: string;
}

interface EditableChangeOrder {
  description: string;
  /** INTEGER CENTS, signed */
  deltaAmountCents: number;
}

const centsOf = (dollars: string): number => Math.round(Number(dollars) * 100);

/** The form, filled in from the change order. */
export function coEditStart(co: EditableChangeOrder): CoEditForm {
  return {
    description: co.description,
    dollars: (co.deltaAmountCents / 100).toFixed(2),
  };
}

/** The lang key of what stops a save, or null. */
export function coEditProblem(form: CoEditForm): string | null {
  const cents = centsOf(form.dollars);
  if (!form.description.trim() || !form.dollars.trim() || !cents) {
    return "invoicesPage.adjust.errCoFields";
  }
  return null;
}

/** What the PUT carries. */
export function coEditBody(form: CoEditForm): EditableChangeOrder {
  return {
    description: form.description.trim(),
    deltaAmountCents: centsOf(form.dollars),
  };
}

/** Did the form change anything? (an untouched Save asks the customer nothing) */
export function coEditChanged(
  co: EditableChangeOrder,
  form: CoEditForm,
): boolean {
  const next = coEditBody(form);
  return next.description !== co.description.trim() ||
    next.deltaAmountCents !== co.deltaAmountCents;
}
