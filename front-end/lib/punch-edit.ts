/**
 * REQ-1247 (part of REQ-1243, "need to be able to edit any object in this application") —
 * Timesheet → Edit, its pure half: a punch's draft (time, type, worker, note), the PUT body (only
 * what changed, plus the reason), the order a shift's two punches are saved in, the last edit.
 */
import type { Punch, PunchEdit, PunchType } from "../clients/timeclock.ts";

export interface PunchDraft {
  id: string;
  workerId: string;
  type: PunchType;
  /** a datetime-local value */
  at: string;
  /** the datetime-local value the punch had when the form opened */
  origAt: string;
  note: string;
}

export interface PunchEditBody {
  workerId?: string;
  type?: PunchType;
  at?: string;
  note?: string;
  reason: string;
}

/** the draft, from the punch; `toLocal` makes the datetime-local value */
export function punchDraft(
  p: Punch,
  toLocal: (iso: string) => string,
): PunchDraft {
  const at = toLocal(p.at);
  return {
    id: p.id,
    workerId: p.workerId,
    type: p.type,
    at,
    origAt: at,
    note: p.reason ?? "",
  };
}

/** the PUT /timeclock/punches/:id body — what changed and why; null when nothing changed */
export function punchEditBody(
  d: PunchDraft,
  p: Punch,
  reason: string,
): PunchEditBody | null {
  const out: PunchEditBody = { reason: reason.trim() };
  let changed = false;
  if (d.workerId !== p.workerId) {
    out.workerId = d.workerId;
    changed = true;
  }
  if (d.type !== p.type) {
    out.type = d.type;
    changed = true;
  }
  if (d.at !== d.origAt) {
    const t = new Date(d.at);
    if (!Number.isNaN(t.getTime())) {
      out.at = t.toISOString();
      changed = true;
    }
  }
  if (d.note.trim() !== (p.reason ?? "")) {
    out.note = d.note.trim();
    changed = true;
  }
  return changed ? out : null;
}

/**
 * a shift's two punches, saved one by one: when the out moves later the out goes first (the in
 * would otherwise land after the old out), else the in goes first — so every step alternates
 */
export function shiftSaveOrder(
  inDraft: PunchDraft,
  outDraft: PunchDraft,
  outPunch: Punch,
): string[] {
  const end = new Date(outDraft.at).getTime();
  return end > new Date(outPunch.at).getTime()
    ? [outDraft.id, inDraft.id]
    : [inDraft.id, outDraft.id];
}

/** the punch's last edit, or null */
export function lastEdit(p: Punch): PunchEdit | null {
  return p.edits?.at(-1) ?? null;
}
