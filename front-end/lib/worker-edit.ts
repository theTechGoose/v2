/**
 * REQ-1245 (part of REQ-1243, "need to be able to edit any object in this application") — the
 * worker card's Edit form, its pure half: the form from a worker (every field the add form set;
 * the PIN blank — blank keeps the current one), its checks (the add form's words), its PUT body.
 */
import type { FieldWorker } from "../clients/field.ts";
import { type AddFormField, addFormProblems } from "./field-worker-errors.ts";

export interface WorkerEditForm {
  name: string;
  /** digits only, at most 10 */
  phone: string;
  /** digits only, at most 4; "" keeps the current PIN */
  pin: string;
  foreman: boolean;
  language: "en" | "es";
  email: string;
  /** "" = no crew */
  crewId: string;
}

export interface WorkerEditBody {
  name: string;
  phoneNumber: string;
  pin?: string;
  role: "worker" | "foreman";
  language: "en" | "es";
  email: string;
  crewId: string | null;
}

/** the form, filled from the worker (REQ-155: a worker from before languages is Spanish) */
export function workerEditForm(
  w: Pick<
    FieldWorker,
    "name" | "phoneNumber" | "role" | "language" | "email" | "crewId"
  >,
): WorkerEditForm {
  return {
    name: w.name,
    phone: w.phoneNumber,
    pin: "",
    foreman: w.role === "foreman",
    language: w.language === "en" ? "en" : "es",
    email: w.email ?? "",
    crewId: w.crewId ?? "",
  };
}

/** what is wrong, box by box — the add form's checks, except that a blank PIN is fine */
export function workerEditProblems(
  f: WorkerEditForm,
): Partial<Record<AddFormField, string>> {
  const out = addFormProblems({ ...f, pin: f.pin || "0000" });
  return out;
}

/** the PUT /field/workers/:id body: every field; the PIN only when one was typed */
export function workerEditPayload(f: WorkerEditForm): WorkerEditBody {
  return {
    name: f.name.trim(),
    phoneNumber: f.phone,
    ...(f.pin ? { pin: f.pin } : {}),
    role: f.foreman ? "foreman" : "worker",
    language: f.language,
    email: f.email.trim(),
    crewId: f.crewId || null,
  };
}
