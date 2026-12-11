/**
 * REQ-1246 (part of REQ-1243, "need to be able to edit any object in this application") — the
 * Away form, its pure half, shared by Mark out and Edit: the form from an absence, its check, and
 * the body both POST /field/absences and PUT /field/absences/:id take.
 */
import type {
  AbsenceDisposition,
  AbsenceInput,
  AbsenceView,
} from "../clients/field.ts";

export interface AwayValues {
  workerId?: string;
  crewId?: string;
  /** who is out */
  name: string;
  from: string;
  to: string;
  disposition: AbsenceDisposition;
  /** "crew:<id>" | "worker:<id>" | "" */
  cover: string;
  note: string;
}

/** the form, filled from the absence */
export function awayFormFrom(a: AbsenceView): AwayValues {
  return {
    ...(a.workerId ? { workerId: a.workerId } : { crewId: a.crewId }),
    name: a.name,
    from: a.from,
    to: a.to,
    disposition: a.disposition,
    cover: a.coverCrewId
      ? `crew:${a.coverCrewId}`
      : a.coverWorkerId
      ? `worker:${a.coverWorkerId}`
      : "",
    note: a.note ?? "",
  };
}

/** the form's problem as a dictionary key, or null */
export function awayProblem(f: AwayValues): string | null {
  if (!f.from || !f.to || f.to < f.from) return "field.away.badDates";
  if (f.disposition === "cover" && !f.cover) return "field.away.coverRequired";
  return null;
}

/** the body: who covers only when covered; a blank note left out */
export function awayPayload(f: AwayValues): AbsenceInput {
  const body: AbsenceInput = {
    ...(f.workerId ? { workerId: f.workerId } : { crewId: f.crewId }),
    from: f.from,
    to: f.to,
    disposition: f.disposition,
  };
  if (f.disposition === "cover") {
    const [kind, id] = f.cover.split(":");
    if (kind === "crew") body.coverCrewId = id;
    else body.coverWorkerId = id;
  }
  const note = f.note.trim();
  if (note) body.note = note;
  return body;
}
