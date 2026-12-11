/**
 * REQ-1253 — editing an HR hire (pure): the form pre-filled from the hire, the create form's
 * checks, the PUT /hr/hires/:id body, and the note a department change shows — the API's rule:
 * until the packet is complete the documents follow the new department (signed ones stay
 * signed); once it is complete, or the hire was offboarded, only the department label changes.
 */
import { fmtCell } from "./field.ts";

export interface HireForm {
  first: string;
  last: string;
  phone: string;
  email: string;
  departmentId: string;
  /** YYYY-MM-DD, or "" */
  startDate: string;
}

export interface HireLike {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  departmentId: string;
  startDate: string;
  status: string;
}

export type HireProblems = Partial<Record<keyof HireForm | "contact", string>>;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SETTLED = ["signed", "provisioning", "active", "offboarded"];

export function hireForm(h: HireLike): HireForm {
  return {
    first: h.firstName,
    last: h.lastName,
    phone: h.phone ? fmtCell(h.phone) : "",
    email: h.email,
    departmentId: h.departmentId,
    startDate: h.startDate,
  };
}

/** a textable US cell: ten digits, an optional leading 1 */
function phoneOk(raw: string): boolean {
  const d = raw.replace(/\D/g, "");
  return d.length === 10 || (d.length === 11 && d.startsWith("1"));
}

/** what is wrong, box by box, as dictionary keys (the create form's words) */
export function hireProblems(f: HireForm): HireProblems {
  const out: HireProblems = {};
  const phone = f.phone.trim(), email = f.email.trim();
  if (!f.first.trim()) out.first = "hr.new.err.name_required";
  if (phone && !phoneOk(phone)) out.phone = "hr.new.err.phone_invalid";
  if (email && !EMAIL.test(email)) out.email = "hr.new.err.email_invalid";
  if (!phone && !email) out.contact = "hr.new.err.contact_required";
  if (f.startDate.trim() && !DATE.test(f.startDate.trim())) {
    out.startDate = "hr.new.err.date_invalid";
  }
  if (!f.departmentId) out.departmentId = "hr.new.err.department_required";
  return out;
}

/** the PUT body: every field, trimmed */
export function hirePayload(f: HireForm) {
  return {
    firstName: f.first.trim(),
    lastName: f.last.trim(),
    phone: f.phone.trim(),
    email: f.email.trim(),
    departmentId: f.departmentId,
    startDate: f.startDate.trim(),
  };
}

/** the note under the department box once another department is picked; null when unchanged */
export function deptChangeNote(
  h: Pick<HireLike, "departmentId" | "status">,
  departmentId: string,
): string | null {
  if (departmentId === h.departmentId) return null;
  return SETTLED.includes(h.status)
    ? "hr.edit.deptSettled"
    : "hr.edit.deptOpen";
}
