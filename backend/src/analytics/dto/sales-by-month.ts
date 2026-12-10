/**
 * REQ-1216 — GET /analytics/sales-by-month. Money is INTEGER CENTS.
 *
 * "Invoiced" (shown as Sold) = the invoices issued in the month (issued date,
 * else created), drafts / scheduled / void left out. "Collected" = the
 * payments received in the month, charged-back ones left out. Months follow
 * the business's own time zone (`timeZone`).
 */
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
  /** the year `months` covers */
  year: number;
  /** January … December of `year`, always twelve */
  months: SalesMonth[];
  /** the sum of the twelve months */
  totals: SalesMonthTotals;
  /** every year with a sold invoice or a collected payment, newest first */
  years: number[];
  /** the most recent month with a sold invoice (else with a payment), account-wide; null when none */
  latestMonth: string | null;
  /** the IANA zone the month boundaries follow */
  timeZone: string;
}
