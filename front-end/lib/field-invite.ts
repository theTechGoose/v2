/**
 * REQ-1238 — "How to invite a worker to assign them tasks": the Add task
 * form's "Invite a worker" box. Its checks are the Workers page's own
 * (`addFormProblems`), kept pure here so they are tested without a browser.
 */
import { type AddFormField, addFormProblems } from "./field-worker-errors.ts";

/** the ten digits of a cell however it is typed ("+1 (843) 555-7177" → "8435557177") */
export function cellDigits(v: string): string {
  const d = v.replace(/\D+/g, "");
  return d.length > 10 ? d.slice(-10) : d;
}

/** a PIN to start from: four digits, never a leading zero (the owner can change it) */
export function suggestPin(rand: () => number = Math.random): string {
  return String(1000 + Math.min(8999, Math.floor(rand() * 9000)));
}

/** what the box still needs, by field → the `field.wk.err.*` key to show */
export function inviteProblems(
  f: { name: string; phone: string; pin: string },
): Partial<Record<AddFormField, string>> {
  return addFormProblems({ ...f, phone: cellDigits(f.phone) });
}
