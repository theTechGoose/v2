/**
 * REQ-1262 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — the rest of an invoice's
 * fields in Edit invoice: who it bills (customer + bill-to), where and when
 * the work was (service address, from, to), the money rules (discount and
 * its reason, tax rate), the dates (issue date, terms, due date), how to pay
 * (payment instructions) and a scheduled invoice's send date.
 *
 * Pure: the form's values from an invoice, the patch a save sends (only what
 * changed — `PUT /invoices/:id` already takes every one of these, as content
 * that waits as a pending revision on an issued invoice), the totals, and
 * what stops a save.
 */
import {
  type BillTo,
  billToFromCustomer,
  bpToPercent,
  centsToDollars,
  computeTotals,
  dollarsToCents,
  dueDateFrom,
  EMPTY_BILL_TO,
  type FormLine,
  isPresetNetDays,
  percentToBp,
} from "../../shared/documents/invoice-form.ts";
import { isValidCustomerEmail } from "../../shared/quote-flow/customer-contact.ts";

export interface InvoiceEditMore {
  customerId: string;
  billTo: BillTo;
  serviceAddress: string;
  serviceFrom: string;
  serviceTo: string;
  /** dollars, as typed ("" = none) */
  discount: string;
  discountReason: string;
  /** percent, as typed ("0" = none) */
  taxRate: string;
  issuedDate: string;
  netDays: number;
  /** "Custom due date": the due date is typed, not counted from the terms */
  customTerms: boolean;
  dueDate: string;
  paymentInstructions: string;
  scheduledFor: string;
}

/** the fields of an invoice this form reads (all optional on old records) */
export interface EditableInvoiceFields {
  customerId?: string;
  billTo?: Record<string, unknown> | null;
  serviceAddress?: string;
  serviceDateFrom?: string;
  serviceDateTo?: string;
  discountCents?: number;
  discountReason?: string;
  taxRateBp?: number;
  issuedDate?: string;
  netDays?: number;
  dueDate?: string;
  paymentInstructions?: string;
  scheduledFor?: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const day = (v: unknown): string => str(v).slice(0, 10);

/** the customer card an invoice with no bill-to of its own is billed from */
export interface EditCustomerCard {
  id: string;
  name?: string;
  businessName?: string;
  email?: string;
  phoneNumber?: string;
  address?: string;
}

/** The invoice's own bill-to snapshot; when it holds nothing, the linked
 *  customer's card (an invoice made from a customer alone carries none). */
function billToOf(
  snapshot: Record<string, unknown> | null | undefined,
  customer?: EditCustomerCard | null,
): BillTo {
  const own: BillTo = {
    name: str(snapshot?.name),
    businessName: str(snapshot?.businessName),
    email: str(snapshot?.email),
    phoneNumber: str(snapshot?.phoneNumber),
    address: str(snapshot?.address),
  };
  if (Object.values(own).some((v) => v.trim())) return own;
  return customer ? billToFromCustomer(customer) : { ...EMPTY_BILL_TO };
}

/** The form's values, read from the invoice as it stands (`customer`: its
 *  linked customer's card, the bill-to when the invoice has none). */
export function editMoreOf(
  inv: EditableInvoiceFields,
  customer?: EditCustomerCard | null,
): InvoiceEditMore {
  const discountCents = typeof inv.discountCents === "number"
    ? inv.discountCents
    : 0;
  const hasNet = typeof inv.netDays === "number";
  return {
    customerId: str(inv.customerId),
    billTo: billToOf(inv.billTo, customer),
    serviceAddress: str(inv.serviceAddress),
    serviceFrom: day(inv.serviceDateFrom),
    serviceTo: day(inv.serviceDateTo),
    discount: discountCents > 0 ? centsToDollars(discountCents) : "",
    discountReason: str(inv.discountReason),
    taxRate: bpToPercent(inv.taxRateBp),
    issuedDate: day(inv.issuedDate),
    netDays: hasNet ? inv.netDays as number : 0,
    customTerms: hasNet ? !isPresetNetDays(inv.netDays as number) : true,
    dueDate: day(inv.dueDate),
    paymentInstructions: str(inv.paymentInstructions),
    scheduledFor: day(inv.scheduledFor),
  };
}

/** Another customer picked: the invoice moves to them, bill-to from their card. */
export function pickEditCustomer(
  form: InvoiceEditMore,
  customer: EditCustomerCard,
): InvoiceEditMore {
  return {
    ...form,
    customerId: customer.id,
    billTo: billToFromCustomer(customer),
  };
}

/** The terms select: a preset counts the due date from the issue date;
 *  "custom" keeps the date as typed. */
export function setEditTerms(
  form: InvoiceEditMore,
  value: string,
): InvoiceEditMore {
  if (value === "custom") return { ...form, customTerms: true };
  const n = Math.max(0, Math.trunc(Number(value)) || 0);
  const from = form.issuedDate || new Date().toISOString().slice(0, 10);
  return {
    ...form,
    netDays: n,
    customTerms: false,
    dueDate: dueDateFrom(from, n),
  };
}

/** The issue date moved: preset terms carry the due date with it. */
export function setEditIssued(
  form: InvoiceEditMore,
  value: string,
): InvoiceEditMore {
  if (form.customTerms || !value) return { ...form, issuedDate: value };
  return {
    ...form,
    issuedDate: value,
    dueDate: dueDateFrom(value, form.netDays),
  };
}

/** Subtotal, discount, tax and total for the form as it stands. `baseCents`
 *  is the subtotal of an invoice that has no lines. */
export function editTotals(
  lines: FormLine[],
  form: Pick<InvoiceEditMore, "discount" | "taxRate">,
  baseCents: number,
) {
  return computeTotals({
    lineItems: lines,
    amountCents: baseCents,
    discountCents: dollarsToCents(form.discount),
    taxRateBp: percentToBp(form.taxRate),
  });
}

/** True when the discount or the tax rate differs from the invoice's. */
export function editMoneyChanged(
  inv: EditableInvoiceFields,
  form: Pick<InvoiceEditMore, "discount" | "taxRate">,
): boolean {
  const was = editMoreOf(inv);
  return dollarsToCents(form.discount) !== dollarsToCents(was.discount) ||
    percentToBp(form.taxRate) !== percentToBp(was.taxRate);
}

/**
 * What a save adds to the PUT body: only the fields that differ from the
 * invoice. A bill-to change sends the whole snapshot (the keys the form does
 * not show are kept; a new customer's id replaces the old one's).
 */
export function editMorePatch(
  inv: EditableInvoiceFields,
  form: InvoiceEditMore,
  opts: { scheduled: boolean; customer?: EditCustomerCard | null },
): Record<string, unknown> {
  const was = editMoreOf(inv, opts.customer);
  const out: Record<string, unknown> = {};
  const customerMoved = !!form.customerId && form.customerId !== was.customerId;
  if (customerMoved) out.customerId = form.customerId;

  const bill: BillTo = {
    name: form.billTo.name.trim(),
    businessName: form.billTo.businessName.trim(),
    email: form.billTo.email.trim(),
    phoneNumber: form.billTo.phoneNumber.trim(),
    address: form.billTo.address.trim(),
  };
  const billChanged = (Object.keys(bill) as (keyof BillTo)[]).some((k) =>
    bill[k] !== was.billTo[k].trim()
  );
  if (billChanged || customerMoved) {
    out.billTo = {
      ...(inv.billTo ?? {}),
      ...(customerMoved ? { id: form.customerId } : {}),
      ...bill,
    };
  }

  if (form.serviceAddress.trim() !== was.serviceAddress.trim()) {
    out.serviceAddress = form.serviceAddress.trim();
  }
  if (form.serviceFrom !== was.serviceFrom) {
    out.serviceDateFrom = form.serviceFrom;
  }
  if (form.serviceTo !== was.serviceTo) out.serviceDateTo = form.serviceTo;

  const discountCents = dollarsToCents(form.discount);
  if (
    discountCents !== dollarsToCents(was.discount) ||
    form.discountReason.trim() !== was.discountReason.trim()
  ) {
    out.discountCents = discountCents;
    out.discountReason = form.discountReason.trim();
  }
  if (percentToBp(form.taxRate) !== percentToBp(was.taxRate)) {
    out.taxRateBp = percentToBp(form.taxRate);
  }

  if (form.issuedDate && form.issuedDate !== was.issuedDate) {
    out.issuedDate = form.issuedDate;
  }
  if (
    !form.customTerms &&
    (form.netDays !== was.netDays || was.customTerms)
  ) {
    out.netDays = form.netDays;
  }
  if (form.dueDate && form.dueDate !== was.dueDate) out.dueDate = form.dueDate;

  if (form.paymentInstructions.trim() !== was.paymentInstructions.trim()) {
    out.paymentInstructions = form.paymentInstructions.trim();
  }
  if (
    opts.scheduled && form.scheduledFor &&
    form.scheduledFor !== was.scheduledFor
  ) {
    out.scheduledFor = form.scheduledFor;
  }
  return out;
}

/** The dictionary key of what stops a save, or null. `subtotalCents` is the
 *  form's subtotal (the discount cannot be more than it). */
export function editMoreProblem(
  form: InvoiceEditMore,
  subtotalCents: number,
): string | null {
  const email = form.billTo.email.trim();
  if (email && !isValidCustomerEmail(email)) return "customer.invalidEmail";
  if (form.issuedDate && form.dueDate && form.dueDate < form.issuedDate) {
    return "invoicesPage.detail.errDueBeforeIssued";
  }
  if (form.serviceFrom && form.serviceTo && form.serviceTo < form.serviceFrom) {
    return "invoicesPage.detail.errServiceDates";
  }
  if (dollarsToCents(form.discount) > Math.max(0, subtotalCents)) {
    return "invoicesPage.detail.errDiscountTooBig";
  }
  if (percentToBp(form.taxRate) > 10_000) {
    return "invoicesPage.detail.errTaxRate";
  }
  return null;
}
