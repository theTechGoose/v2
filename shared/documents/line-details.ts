/**
 * REQ-1221 — each service on an invoice has its own description.
 *
 * An invoice line's `description` is the service's NAME (REQ-921), so the
 * line's own description text lives in `details`: optional, as typed (trimmed,
 * line breaks kept), filled from the catalogue service's description when the
 * service is picked, and changed or cleared per invoice without touching the
 * catalogue. Lines saved before REQ-1221 have none and stay valid. Pure;
 * shared by the front end and the backend.
 */

/** The longest description one line takes (a catalogue description is ≤ 300). */
export const LINE_DETAILS_MAX = 1000;

/** A line's description, trimmed — undefined when it has none. */
export function lineDetailsOf(
  li: { details?: unknown } | null | undefined,
): string | undefined {
  const v = li?.details;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? t : undefined;
}

/**
 * The lines as stored: each `details` trimmed, a blank or non-text one
 * dropped, every other field untouched. "details_too_long" when any line's
 * text is past LINE_DETAILS_MAX (the caller answers 422).
 */
export function cleanLineDetails<T extends { details?: unknown }>(
  items: T[] | undefined | null,
): T[] | undefined | "details_too_long" {
  if (!Array.isArray(items)) return items ?? undefined;
  const out: T[] = [];
  for (const li of items) {
    if (!li || typeof li !== "object" || !("details" in li)) {
      out.push(li);
      continue;
    }
    const text = lineDetailsOf(li);
    if (text && text.length > LINE_DETAILS_MAX) return "details_too_long";
    const { details: _drop, ...rest } = li;
    out.push((text ? { ...rest, details: text } : rest) as T);
  }
  return out;
}
