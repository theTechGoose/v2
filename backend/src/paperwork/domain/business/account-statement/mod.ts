/**
 * REQ-1214 — "Access to print account statements for their clients." One
 * customer's account statement for a period, pure (no store, no clock):
 *
 *   • the period is `from`..`to`, both YYYY-MM-DD, inclusive; no `from` is
 *     "all time" (the period starts at the first charge or credit)
 *   • the opening balance: invoices issued before `from` minus the credits
 *     received before it
 *   • every invoice issued in the period is a charge (date, number, job name
 *     or first line, amount) and every payment received in it a credit
 *     (date, method, reference, the invoice it paid, amount), in date order,
 *     each row with the running balance; the closing balance is the amount due
 *   • drafts, scheduled (not yet issued) and voided invoices are not
 *     receivables and are left out, with any payment against them; a reversed
 *     (charged-back) payment is no credit
 *   • an invoice marked paid with no payment recorded is credited on the day
 *     it was paid (method `marked_paid`), so the amount due agrees with what
 *     the customer page says they owe
 *   • the aging of what is still open as of `to`: current (not yet past
 *     due), 1–30, 31–60, 61–90 and 90+ days past due
 *
 * Money is integer cents.
 */

export interface StatementInvoice {
  id: string;
  number?: string;
  status?: string;
  amount?: number;
  issuedDate?: string;
  sentAt?: string;
  createdAt: string;
  updatedAt?: string;
  dueDate?: string;
  paidAt?: string;
  jobName?: string;
  description?: string;
}

export interface StatementPayment {
  id: string;
  invoiceId: string;
  amount: number;
  method: string;
  receivedAt: string;
  reference?: string;
  reversedAt?: string;
}

export interface StatementRow {
  kind: "charge" | "credit";
  /** YYYY-MM-DD */
  date: string;
  invoiceId: string;
  invoiceNumber: string;
  /** a charge: the job name, or the first line of the description */
  description?: string;
  /** a credit: how it was paid (a payment method, or `marked_paid`) */
  method?: string;
  reference?: string;
  amountCents: number;
  /** the balance after this row */
  balanceCents: number;
}

export interface StatementAging {
  currentCents: number;
  days1to30Cents: number;
  days31to60Cents: number;
  days61to90Cents: number;
  days90plusCents: number;
}

export interface AccountStatement {
  from: string;
  to: string;
  openingCents: number;
  chargesCents: number;
  paymentsCents: number;
  /** the amount due at the end of the period */
  closingCents: number;
  rows: StatementRow[];
  aging: StatementAging;
  /** the issue date of the oldest invoice still open as of `to` */
  oldestOpenDate?: string;
  /** any issued invoice at all, in any period */
  everInvoiced: boolean;
}

/** Not receivables: never on a statement. A missing status is a draft. */
const NOT_ISSUED = new Set(["draft", "scheduled", "void"]);

const DAY_MS = 86_400_000;
const ymd = (iso: string | undefined) => (iso ?? "").slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / DAY_MS,
  );
const cents = (n: number | undefined) =>
  typeof n === "number" && Number.isFinite(n) ? Math.round(n) : 0;

/** The day an issued invoice counts from: its issue date, else when it was sent, else made. */
export function statementDateOf(inv: StatementInvoice): string {
  return ymd(inv.issuedDate) || ymd(inv.sentAt) || ymd(inv.createdAt);
}

/** Is the invoice a receivable on a statement? */
export function isOnStatement(inv: Pick<StatementInvoice, "status">): boolean {
  return !!inv.status && !NOT_ISSUED.has(inv.status);
}

export function buildAccountStatement(input: {
  from?: string;
  to: string;
  invoices: StatementInvoice[];
  payments: StatementPayment[];
}): AccountStatement {
  const { to } = input;
  const issued = input.invoices.filter(isOnStatement);
  const byId = new Map(issued.map((i) => [i.id, i]));
  const numberOf = (i: StatementInvoice) => i.number || i.id;

  type Entry = Omit<StatementRow, "balanceCents">;
  const entries: Entry[] = [];
  for (const i of issued) {
    const first = (i.description ?? "").split("\n")[0].trim();
    entries.push({
      kind: "charge",
      date: statementDateOf(i),
      invoiceId: i.id,
      invoiceNumber: numberOf(i),
      description: i.jobName?.trim() || first,
      amountCents: cents(i.amount),
    });
  }
  const recorded = new Map<string, number>();
  for (const p of input.payments) {
    const i = byId.get(p.invoiceId);
    if (!i || p.reversedAt) continue;
    recorded.set(i.id, (recorded.get(i.id) ?? 0) + cents(p.amount));
    entries.push({
      kind: "credit",
      date: ymd(p.receivedAt),
      invoiceId: i.id,
      invoiceNumber: numberOf(i),
      method: p.method,
      ...(p.reference?.trim() ? { reference: p.reference.trim() } : {}),
      amountCents: cents(p.amount),
    });
  }
  // paid with no payment recorded for (all of) it: credit the rest when it was paid
  for (const i of issued) {
    if (i.status !== "paid") continue;
    const rest = cents(i.amount) - (recorded.get(i.id) ?? 0);
    if (rest <= 0) continue;
    entries.push({
      kind: "credit",
      date: ymd(i.paidAt) || ymd(i.updatedAt) || statementDateOf(i),
      invoiceId: i.id,
      invoiceNumber: numberOf(i),
      method: "marked_paid",
      amountCents: rest,
    });
  }

  const upToTo = entries.filter((e) => e.date <= to);
  // charges before credits on the same day; then by invoice number
  upToTo.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    (a.kind === b.kind ? 0 : a.kind === "charge" ? -1 : 1) ||
    a.invoiceNumber.localeCompare(b.invoiceNumber, "en", { numeric: true })
  );
  const from = input.from ?? (upToTo[0]?.date ?? to);
  const signed = (e: Entry) =>
    e.kind === "charge" ? e.amountCents : -e.amountCents;

  const openingCents = upToTo.filter((e) => e.date < from)
    .reduce((s, e) => s + signed(e), 0);
  let balance = openingCents;
  let chargesCents = 0;
  let paymentsCents = 0;
  const rows: StatementRow[] = [];
  for (const e of upToTo) {
    if (e.date < from) continue;
    balance += signed(e);
    if (e.kind === "charge") chargesCents += e.amountCents;
    else paymentsCents += e.amountCents;
    rows.push({ ...e, balanceCents: balance });
  }

  // aging as of `to`: each invoice issued by then, less its credits by then
  const aging: StatementAging = {
    currentCents: 0,
    days1to30Cents: 0,
    days31to60Cents: 0,
    days61to90Cents: 0,
    days90plusCents: 0,
  };
  let oldestOpenDate: string | undefined;
  for (const i of issued) {
    const issuedOn = statementDateOf(i);
    if (issuedOn > to) continue;
    const credited = upToTo
      .filter((e) => e.kind === "credit" && e.invoiceId === i.id)
      .reduce((s, e) => s + e.amountCents, 0);
    const open = cents(i.amount) - credited;
    if (open <= 0) continue;
    if (!oldestOpenDate || issuedOn < oldestOpenDate) oldestOpenDate = issuedOn;
    const late = i.dueDate ? daysBetween(ymd(i.dueDate), to) : 0;
    if (late <= 0) aging.currentCents += open;
    else if (late <= 30) aging.days1to30Cents += open;
    else if (late <= 60) aging.days31to60Cents += open;
    else if (late <= 90) aging.days61to90Cents += open;
    else aging.days90plusCents += open;
  }

  return {
    from,
    to,
    openingCents,
    chargesCents,
    paymentsCents,
    closingCents: balance,
    rows,
    aging,
    ...(oldestOpenDate ? { oldestOpenDate } : {}),
    everInvoiced: issued.length > 0,
  };
}

/** A YYYY-MM-DD that is a real calendar day. */
export function isIsoDay(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s;
}
