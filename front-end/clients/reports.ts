/**
 * REQ-1216 — HTTP client for /reports' "Sales by month".
 * Backend: analytics/.../reports-controller/mod.ts (GET /analytics/sales-by-month).
 * Money is INTEGER CENTS.
 */
import { api, type ApiOptions } from "../lib/api.ts";

export interface SalesMonthTotals {
  invoicedCents: number;
  invoiceCount: number;
  collectedCents: number;
  paymentCount: number;
}
export interface SalesMonth extends SalesMonthTotals {
  /** "YYYY-MM" */
  month: string;
}
export interface SalesByMonth {
  year: number;
  months: SalesMonth[];
  totals: SalesMonthTotals;
  /** newest first */
  years: number[];
  latestMonth: string | null;
  timeZone: string;
}

export const reportsClient = {
  salesByMonth: (year?: number, opts: ApiOptions = {}) =>
    api.get<SalesByMonth>("/analytics/sales-by-month", {
      ...opts,
      query: { year },
    }),
};

/** a valid "YYYY-MM" (month 01–12) or null */
export function parseMonthParam(v: string | null | undefined): string | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const mo = Number(m[2]);
  return mo >= 1 && mo <= 12 ? `${m[1]}-${m[2]}` : null;
}

/** the month to highlight in a loaded year: the asked one if it is in the
 *  year, else the account's latest sales month if it is, else the year's last
 *  month with a sale, else its last month with a payment, else December */
export function pickMonth(data: SalesByMonth, wanted: string | null): string {
  const inYear = (m: string | null) =>
    !!m && m.startsWith(`${data.year}-`) ? m : null;
  return inYear(wanted) ?? inYear(data.latestMonth) ??
    [...data.months].reverse().find((m) => m.invoiceCount > 0)?.month ??
    [...data.months].reverse().find((m) => m.paymentCount > 0)?.month ??
    `${data.year}-12`;
}
