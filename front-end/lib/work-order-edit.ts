/**
 * REQ-1266 (part of REQ-1243, "need to be able to edit any object in this
 * application") — a work order's Edit form, its pure half: the form from a
 * work order (every field the create form sets, plus the completion date and
 * the status), its check (the create form's words), a customer change (the
 * old customer's quote / invoice drop off, a blank address takes the new
 * customer's), the PUT body (every field; a blank clears it) and the words
 * for the server's "not your record" refusal.
 */
import type { WorkOrder, WorkOrderStatus } from "../clients/work-orders.ts";

export interface WorkOrderEditForm {
  description: string;
  /** "" = no customer */
  customerId: string;
  /** "" = no quote */
  quoteId: string;
  /** "" = no invoice */
  invoiceId: string;
  serviceAddress: string;
  /** yyyy-mm-dd or "" */
  scheduledFor: string;
  /** yyyy-mm-dd or "" */
  completedOn: string;
  assignee: string;
  notes: string;
  status: WorkOrderStatus;
}

/** the PUT /work-orders/:id body — every field; "" clears an optional one */
export type WorkOrderEditBody = WorkOrderEditForm;

export function workOrderEditForm(
  wo: Pick<
    WorkOrder,
    | "description"
    | "customerId"
    | "quoteId"
    | "invoiceId"
    | "serviceAddress"
    | "scheduledFor"
    | "completedOn"
    | "assignee"
    | "notes"
    | "status"
  >,
): WorkOrderEditForm {
  return {
    description: wo.description ?? "",
    customerId: wo.customerId ?? "",
    quoteId: wo.quoteId ?? "",
    invoiceId: wo.invoiceId ?? "",
    serviceAddress: wo.serviceAddress ?? "",
    scheduledFor: (wo.scheduledFor ?? "").slice(0, 10),
    completedOn: (wo.completedOn ?? "").slice(0, 10),
    assignee: wo.assignee ?? "",
    notes: wo.notes ?? "",
    status: wo.status ?? "open",
  };
}

/** what is wrong, box by box (dictionary keys) */
export function workOrderEditProblems(
  f: WorkOrderEditForm,
): Partial<Record<keyof WorkOrderEditForm, string>> {
  return f.description.trim()
    ? {}
    : { description: "workOrders.modal.errDescription" };
}

export function workOrderEditPayload(f: WorkOrderEditForm): WorkOrderEditBody {
  return {
    description: f.description.trim(),
    customerId: f.customerId,
    quoteId: f.quoteId,
    invoiceId: f.invoiceId,
    serviceAddress: f.serviceAddress.trim(),
    scheduledFor: f.scheduledFor,
    completedOn: f.completedOn,
    assignee: f.assignee.trim(),
    notes: f.notes.trim(),
    status: f.status,
  };
}

/** a new customer: a quote / invoice of another customer drops off; a blank
 *  address takes the new customer's (the create form's rule) */
export function workOrderEditPickCustomer(
  f: WorkOrderEditForm,
  customerId: string,
  lists: {
    quotes: { id: string; customerId?: string }[];
    invoices: { id: string; customerId?: string }[];
    customers: { id: string; address?: string }[];
  },
): WorkOrderEditForm {
  if (customerId === f.customerId) return f;
  const keeps = (
    id: string,
    rows: { id: string; customerId?: string }[],
  ) => !customerId || rows.find((r) => r.id === id)?.customerId === customerId;
  const address = lists.customers.find((c) => c.id === customerId)?.address;
  return {
    ...f,
    customerId,
    quoteId: f.quoteId && keeps(f.quoteId, lists.quotes) ? f.quoteId : "",
    invoiceId: f.invoiceId && keeps(f.invoiceId, lists.invoices)
      ? f.invoiceId
      : "",
    serviceAddress: !f.serviceAddress.trim() && address
      ? address
      : f.serviceAddress,
  };
}

/** the server refused a customer / quote / invoice that is not the account's */
export function workOrderEditRefusalKey(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { reason?: unknown; field?: unknown };
  if (
    b.reason === "not_found" &&
    (b.field === "customerId" || b.field === "quoteId" ||
      b.field === "invoiceId")
  ) {
    return `workOrders.edit.err.${b.field}`;
  }
  return null;
}
