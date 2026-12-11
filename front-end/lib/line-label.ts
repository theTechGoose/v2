/**
 * REQ-1258 — the owner names their phone line ("Office", "Mike's truck"). The name lives on our
 * line record only (PUT /communications/lines/:id); the phone company never sees it. Pure rules.
 */
export const LINE_LABEL_MAX = 40;

/** the row's title: the line's name, else the page's own words ("Your line") */
export function lineTitle(
  line: { label?: string } | null | undefined,
  fallback: string,
): string {
  return (line?.label ?? "").trim() || fallback;
}

/** the name box's error key, or null; blank is fine (it clears the name) */
export function lineLabelError(typed: string): string | null {
  return typed.trim().length > LINE_LABEL_MAX ? "comms.line.nameTooLong" : null;
}
