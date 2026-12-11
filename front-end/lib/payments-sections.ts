/**
 * REQ-1275 — which landed payments the Payments page lists where.
 *
 * "Just landed" is this month's; everything received before this month is
 * "Earlier" — listed, never dropped (until REQ-1275 the page showed only this
 * month's, so an older payment could not be found or edited there). A
 * charged-back payment belongs to neither: it has its own section.
 */

export interface LandedInput {
  status: string;
  receivedAt: string;
}

/** how many Earlier rows show before "Show more" */
export const EARLIER_PAGE = 50;

const pad = (n: number) => String(n).padStart(2, "0");
const localMonth = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

/** "YYYY-MM" of the day a payment was received; null when unreadable. A bare
 *  day ("2026-12-01") is that day in every zone; a timestamp is read on the
 *  local calendar. */
function monthOf(receivedAt: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(receivedAt)) return receivedAt.slice(0, 7);
  const d = new Date(receivedAt);
  return Number.isNaN(d.getTime()) ? null : localMonth(d);
}

/** Split the landed payments, keeping their order: this month's (and any
 *  dated later) vs every earlier one. An unreadable day is Earlier — still
 *  listed. */
export function landedByMonth<T extends LandedInput>(
  payments: readonly T[],
  now: Date,
): { month: T[]; earlier: T[] } {
  const thisMonth = localMonth(now);
  const month: T[] = [];
  const earlier: T[] = [];
  for (const p of payments) {
    if (p.status !== "landed") continue;
    const m = monthOf(p.receivedAt);
    (m !== null && m >= thisMonth ? month : earlier).push(p);
  }
  return { month, earlier };
}

/** The Earlier rows on screen and how many more there are. */
export function earlierPage<T>(
  earlier: readonly T[],
  shown: number,
): { rows: T[]; more: number } {
  const rows = earlier.slice(0, Math.max(0, shown));
  return { rows, more: earlier.length - rows.length };
}
