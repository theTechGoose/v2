/**
 * REQ-1214 — the Statement dialog's periods, pure. A period is `from`..`to`
 * (YYYY-MM-DD, inclusive); All time has no `from` (the backend starts it at
 * the customer's first charge or payment).
 */

export const STATEMENT_PRESETS = [
  "thisMonth",
  "lastMonth",
  "thisYear",
  "allTime",
] as const;
export type StatementPreset = typeof STATEMENT_PRESETS[number];

export interface StatementPeriod {
  from?: string;
  to: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** the last day of a month (month 1..12) */
const lastDay = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 0)).getUTCDate();

export function presetPeriod(
  preset: StatementPreset,
  today: string,
): StatementPeriod {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  switch (preset) {
    case "thisMonth":
      return { from: `${y}-${pad(m)}-01`, to: today };
    case "lastMonth": {
      const py = m === 1 ? y - 1 : y;
      const pm = m === 1 ? 12 : m - 1;
      return {
        from: `${py}-${pad(pm)}-01`,
        to: `${py}-${pad(pm)}-${pad(lastDay(py, pm))}`,
      };
    }
    case "thisYear":
      return { from: `${y}-01-01`, to: today };
    case "allTime":
      return { to: today };
  }
}

/**
 * The preset the dialog opens on: All time when something the customer still
 * owes was billed before this year (a statement from January would hide where
 * the balance came from), otherwise This year.
 */
export function defaultPreset(
  oldestOpenDate: string | undefined,
  today: string,
): StatementPreset {
  return oldestOpenDate && oldestOpenDate < `${today.slice(0, 4)}-01-01`
    ? "allTime"
    : "thisYear";
}

export function statementQuery(p: StatementPeriod): string {
  const q = new URLSearchParams();
  if (p.from) q.set("from", p.from);
  q.set("to", p.to);
  return q.toString();
}

/** The PDF, through the app's own /api proxy (the session cookie rides along). */
export function statementPdfUrl(
  customerId: string,
  p: StatementPeriod,
): string {
  return `/api/customers/${encodeURIComponent(customerId)}/statement/pdf?${
    statementQuery(p)
  }`;
}

/** Today in the browser's own calendar, YYYY-MM-DD. */
export function localToday(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
