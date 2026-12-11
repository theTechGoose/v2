/**
 * REQ-1251 — a zone's "Edit" form on /field/assignments: its name and colour, filled from the zone,
 * checked (a name, under 80 characters, no other zone's in any case), and the PUT /field/regions/:id
 * body — only what changed. `zoneName` shows a zone's name: the server's own "Zona B" reads "Zone B"
 * in English, a name the owner typed is shown exactly as typed. Pure.
 */

/** the colours a zone can take — the server's palette (REQ-140) */
export const ZONE_COLORS = [
  "#519843",
  "#ff6b6b",
  "#2d737c",
  "#e8a33d",
  "#8b7dbf",
  "#644536",
  "#56969e",
  "#c92a2a",
];

const MAX_NAME = 80;

export interface ZoneEditForm {
  name: string;
  color: string;
}

/** "Zona B" / "Zona 3" → "Zone B" / "Zone 3" in English (the server names zones in Spanish); an owner's name stays as typed */
export function zoneName(name: string, lang: "en" | "es"): string {
  return lang === "en" && /^Zona ([A-Z]\d*|\d+)$/.test(name)
    ? name.replace(/^Zona /, "Zone ")
    : name;
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(
    /\s+/g,
    " ",
  )
    .trim();

/** the form, filled from the zone */
export function zoneEditForm(r: { name: string; color: string }): ZoneEditForm {
  return { name: r.name, color: r.color };
}

/** the first problem with the form, as a message key; null when it can be saved */
export function zoneEditProblem(
  f: ZoneEditForm,
  self: string,
  zones: { id: string; name: string }[],
):
  | "field.asg.zoneNameNeeded"
  | "field.asg.zoneNameLong"
  | "field.asg.zoneNameTaken"
  | null {
  const name = f.name.trim().replace(/\s+/g, " ");
  if (!name) return "field.asg.zoneNameNeeded";
  if (name.length > MAX_NAME) return "field.asg.zoneNameLong";
  if (zones.some((z) => z.id !== self && fold(z.name) === fold(name))) {
    return "field.asg.zoneNameTaken";
  }
  return null;
}

/** the PUT body: the name and colour that changed ({} when nothing did) */
export function zoneEditPayload(
  f: ZoneEditForm,
  r: { name: string; color: string },
): { name?: string; color?: string } {
  const name = f.name.trim().replace(/\s+/g, " ");
  return {
    ...(name !== r.name ? { name } : {}),
    ...(f.color.toLowerCase() !== r.color.toLowerCase()
      ? { color: f.color.toLowerCase() }
      : {}),
  };
}
