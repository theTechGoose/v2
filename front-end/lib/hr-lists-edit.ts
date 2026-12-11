/**
 * REQ-1256 — editing the HR lists (pure): which system cards carry Edit (a custom system; a
 * built-in one keeps its fixed name), the system form pre-filled, the add form's checks, and the
 * PUT /hr/systems/:id body.
 */
import type { SystemKind } from "../clients/hr.ts";

export interface SystemForm {
  name: string;
  desc: string;
  kind: SystemKind;
}

/** only a system the owner added has words to edit */
export function canEditSystem(s: { key: string }): boolean {
  return s.key === "custom";
}

export function systemForm(
  s: { name: string; desc: string; kind: SystemKind },
): SystemForm {
  return { name: s.name, desc: s.desc, kind: s.kind };
}

/** a name, not another attached system's (any case) */
export function systemProblems(
  f: SystemForm,
  selfId: string,
  others: { id: string; name: string }[],
): { name?: string } {
  const name = f.name.trim();
  if (!name) return { name: "hr.systems.err.name_required" };
  if (
    others.some((o) =>
      o.id !== selfId && o.name.toLowerCase() === name.toLowerCase()
    )
  ) {
    return { name: "hr.systems.err.system_exists" };
  }
  return {};
}

export function systemPayload(f: SystemForm): SystemForm {
  return { name: f.name.trim(), desc: f.desc.trim(), kind: f.kind };
}
