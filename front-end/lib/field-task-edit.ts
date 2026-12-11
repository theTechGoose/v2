/**
 * REQ-1248 — the task card's "Edit" form (/field/tasks): filled from the task with everything it was
 * made with (customer, service, address, day(s), price, worker, crew, office note), checked box by
 * box, and turned into the PUT /field/tasks/:id body — only what changed, so an untouched field is
 * never re-sent. A task on an invoice is not edited here: its card links to the invoice's edit form.
 * Pure.
 */
import { centsOf } from "./field.ts";
import { endDateToSend, jobSpanProblem } from "./field-job.ts";

/** what the form edits (strings as the boxes hold them) */
export interface TaskEditForm {
  customerId: string;
  typeName: string;
  address: string;
  date: string;
  /** a one-off's last day ("" = one day); a repeat visit's occurrence is one day */
  endDate: string;
  price: string;
  workerId: string;
  crewIds: string[];
  adminNote: string;
}

/** the task as the card has it */
export interface EditableTask {
  customerId: string;
  taskTypeName: string;
  address?: string;
  date: string;
  endDate?: string;
  priceCents: number;
  workerId: string;
  crewIds?: string[];
  adminNote?: string;
  oneOff?: true;
  invoiceId?: string;
}

/** the PUT body: only the fields that changed */
export interface TaskEditBody {
  customerId?: string;
  taskTypeName?: string;
  address?: string;
  date?: string;
  endDate?: string | null;
  priceCents?: number;
  workerId?: string;
  crewIds?: string[];
  adminNote?: string;
}

export type TaskEditField =
  | "customer"
  | "type"
  | "price"
  | "date"
  | "end"
  | "worker";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** the form, filled from the task */
export function taskEditForm(t: EditableTask): TaskEditForm {
  return {
    customerId: t.customerId,
    typeName: t.taskTypeName,
    address: t.address ?? "",
    date: t.date,
    endDate: t.oneOff ? t.endDate ?? "" : "",
    price: (t.priceCents / 100).toFixed(2),
    workerId: t.workerId,
    crewIds: (t.crewIds ?? []).filter((id) => id !== t.workerId),
    adminNote: t.adminNote ?? "",
  };
}

/** the first box that cannot be sent, with its message key; null when the form can be saved */
export function taskEditProblem(
  f: TaskEditForm,
  oneOff: boolean,
): { field: TaskEditField; key: string; vars?: Record<string, string> } | null {
  if (!f.customerId) return { field: "customer", key: "field.tk.needCustomer" };
  if (!f.typeName.trim()) return { field: "type", key: "field.tk.needType" };
  if (centsOf(f.price) === null) {
    return { field: "price", key: "field.tk.badPrice" };
  }
  if (!ISO.test(f.date)) return { field: "date", key: "field.tk.badDay" };
  if (!f.workerId) return { field: "worker", key: "field.tk.needWorker" };
  if (oneOff) {
    const span = jobSpanProblem(f.date, f.endDate);
    if (span) {
      return {
        field: "end",
        key: span.key,
        ...("vars" in span ? { vars: span.vars } : {}),
      };
    }
  }
  return null;
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/** the PUT body for a valid form: what changed, and nothing else ({} when nothing did) */
export function taskEditPayload(
  f: TaskEditForm,
  t: EditableTask,
): TaskEditBody {
  const out: TaskEditBody = {};
  if (f.customerId !== t.customerId) out.customerId = f.customerId;
  const type = f.typeName.trim();
  if (type !== t.taskTypeName) out.taskTypeName = type;
  const address = f.address.trim();
  if (address !== (t.address ?? "")) out.address = address;
  if (t.oneOff) {
    // a one-off's days go together: a new first day re-reads the last one
    const end = endDateToSend(f.date, f.endDate) ?? null;
    if (f.date !== t.date || end !== (t.endDate ?? null)) {
      out.date = f.date;
      out.endDate = end;
    }
  } else if (f.date !== t.date) out.date = f.date;
  const cents = centsOf(f.price);
  if (cents !== null && cents !== t.priceCents) out.priceCents = cents;
  if (f.workerId !== t.workerId) out.workerId = f.workerId;
  const crew = f.crewIds.filter((id) => id !== f.workerId);
  const was = (t.crewIds ?? []).filter((id) => id !== t.workerId);
  if (!sameSet(crew, was) || (out.workerId && was.includes(out.workerId))) {
    out.crewIds = crew;
  }
  const note = f.adminNote.trim();
  if (note !== (t.adminNote ?? "")) out.adminNote = note;
  return out;
}

/** REQ-1248 — a locked task's way out: the owner's own invoice, opened in its edit form (REQ-1244) */
export function invoiceEditHref(invoiceId: string): string {
  return `/invoices?open=${encodeURIComponent(invoiceId)}&edit=1`;
}
