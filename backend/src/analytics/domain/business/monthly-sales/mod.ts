/**
 * REQ-1216 — "how much he sold on November, automatically in total". Pure:
 * invoices + payments + a year + the business's zone in, the twelve months
 * of that year out (GET /analytics/sales-by-month).
 *
 * - Sold ("invoiced") = the invoices ISSUED in the month — the CSV export's
 *   date rule, `issuedDate ?? createdAt` (shared/documents/exports.ts) —
 *   leaving out drafts, scheduled milestones (not issued yet) and voided ones.
 * - Collected = the payments RECEIVED in the month (`receivedAt`), leaving out
 *   charged-back ones (`reversedAt`, REQ-926).
 * - A plain "YYYY-MM-DD" is its own calendar month, never shifted; a full
 *   timestamp falls in the month it is in the business's time zone.
 */
import type { Invoice } from "@paperwork/dto/invoice.ts";
import type { Payment } from "@paperwork/dto/payment.ts";
import type {
  SalesByMonth,
  SalesMonth,
  SalesMonthTotals,
} from "@analytics/dto/sales-by-month.ts";

const DATE_ONLY = /^(\d{4})-(\d{2})-\d{2}$/;
const fmtCache = new Map<string, Intl.DateTimeFormat>();

function monthFormat(timeZone: string): Intl.DateTimeFormat {
  let f = fmtCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    });
    fmtCache.set(timeZone, f);
  }
  return f;
}

/** "YYYY-MM" of a date or timestamp in `timeZone`; null when it is not one */
export function monthKeyOf(
  value: string | null | undefined,
  timeZone: string,
): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const v = value.trim();
  const plain = DATE_ONLY.exec(v);
  if (plain) return `${plain[1]}-${plain[2]}`;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  const parts = monthFormat(timeZone).formatToParts(new Date(t));
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return y && m ? `${y}-${m}` : null;
}

/** an invoice that was issued and still stands: not a draft, not scheduled, not void */
export function isSold(inv: Invoice): boolean {
  const s = inv.status;
  if (!s || s === "draft" || s === "scheduled" || s === "void") return false;
  return !inv.voidedAt;
}

const zero = (): SalesMonthTotals => ({
  invoicedCents: 0,
  invoiceCount: 0,
  collectedCents: 0,
  paymentCount: 0,
});

const cents = (n: unknown): number =>
  typeof n === "number" && Number.isFinite(n) ? Math.round(n) : 0;

export function monthlySales(
  invoices: readonly Invoice[],
  payments: readonly Payment[],
  opts: { year?: number; timeZone: string; now?: Date },
): SalesByMonth {
  const { timeZone } = opts;
  const byMonth = new Map<string, SalesMonthTotals>();
  const slot = (key: string) => {
    let s = byMonth.get(key);
    if (!s) byMonth.set(key, s = zero());
    return s;
  };

  for (const inv of invoices) {
    if (!isSold(inv)) continue;
    const key = monthKeyOf(inv.issuedDate || inv.createdAt, timeZone);
    if (!key) continue;
    const s = slot(key);
    s.invoicedCents += cents(inv.amount);
    s.invoiceCount += 1;
  }
  for (const p of payments) {
    if (p.reversedAt) continue;
    const key = monthKeyOf(p.receivedAt || p.createdAt, timeZone);
    if (!key) continue;
    const s = slot(key);
    s.collectedCents += cents(p.amount);
    s.paymentCount += 1;
  }

  const keys = [...byMonth.keys()].sort();
  const sold = keys.filter((k) => byMonth.get(k)!.invoiceCount > 0);
  const latestMonth = sold.at(-1) ?? keys.at(-1) ?? null;
  const years = [...new Set(keys.map((k) => Number(k.slice(0, 4))))]
    .sort((a, b) => b - a);
  const nowYear = Number(
    (monthKeyOf((opts.now ?? new Date()).toISOString(), timeZone) ??
      String(new Date().getUTCFullYear())).slice(0, 4),
  );
  const year = opts.year ??
    (latestMonth ? Number(latestMonth.slice(0, 4)) : nowYear);

  const totals = zero();
  const months: SalesMonth[] = Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const s = byMonth.get(month) ?? zero();
    totals.invoicedCents += s.invoicedCents;
    totals.invoiceCount += s.invoiceCount;
    totals.collectedCents += s.collectedCents;
    totals.paymentCount += s.paymentCount;
    return { month, ...s };
  });

  return { year, months, totals, years, latestMonth, timeZone };
}
