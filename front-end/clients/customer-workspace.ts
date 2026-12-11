/**
 * REQ-924 — HTTP client for the customer page (/customers/<id>).
 *
 * Backend: analytics/entrypoints/clients-controller/mod.ts
 *   GET /customers/:id/workspace → CustomerWorkspace (mirrors analytics/dto/customer-workspace.ts)
 * Bill now: fieldClient.pull(from, to, opts, customerId) then fieldClient.send(batch, [her draft]).
 */
import { api, type ApiOptions } from "../lib/api.ts";
import type { CustomerCard } from "./clients.ts";
import { fieldClient, type SendResult } from "./field.ts";
import {
  type StatementPeriod,
  statementQuery,
} from "../lib/statement-period.ts"; // REQ-1214
import type { ActivityEvent } from "../../shared/documents/invoice-activity.ts"; // REQ-1242

export interface WorkspaceSummary {
  owedCents: number;
  overdueCents: number;
  billedCents: number;
  paidCents: number;
  lastPayment?: { amountCents: number; method: string; receivedAt: string };
  openQuotes: number;
  openQuotesCents: number;
  activeServices: number;
  recurringMonthlyCents: number;
  nextVisit?: string;
  unbilledVisits: number;
  unbilledCents: number;
}

export interface WorkspaceInvoice {
  id: string;
  number: string;
  title: string;
  status: string;
  state: string;
  issuedDate?: string;
  dueDate: string;
  amountCents: number;
  paidCents: number;
  balanceCents: number;
  overdueDays?: number;
  url: string;
  updatedAt: string;
  /** REQ-1242: what happened on it, oldest first — the list its own screen shows (REQ-1230) */
  activity: ActivityEvent[];
}

export interface WorkspaceQuote {
  id: string;
  number: string;
  title: string;
  state: string;
  amountCents: number;
  url: string;
  updatedAt: string;
}

export interface WorkspacePayment {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  amountCents: number;
  method: string;
  receivedAt: string;
  reference?: string;
  /** REQ-1215: when the owner last corrected it */
  editedAt?: string;
  /** REQ-1215: a processor's card payment — amount, method, invoice stay */
  processor?: "stripe" | "square";
}

export interface WorkspaceService {
  id: string;
  address: string;
  active: boolean;
  cadence: string;
  schedule: { en: string; es: string };
  /** REQ-699: a quote's billing term ("Monthly · $180/mo"), when the service came from one */
  billing?: { en: string; es: string };
  items: { taskTypeId: string; taskTypeName: string; priceCents: number }[];
  netDays?: number;
  quoteNumber?: string;
  startDate?: string;
  endDate?: string;
  perVisitCents: number;
  monthlyCents: number;
  nextVisits: string[];
  unbilledVisits: number;
  unbilledCents: number;
}

export interface WorkspaceVisit {
  id: string;
  subscriptionId: string;
  date: string;
  status: string;
  priceCents: number;
  taskTypeName: string;
  workerName: string;
  invoiceId?: string;
  invoiceNumber?: string;
  unbilled: boolean;
}

export interface WorkspaceWorkOrder {
  id: string;
  number: string;
  description: string;
  status: string;
  scheduledFor?: string;
  url: string;
  updatedAt: string;
}

export interface CustomerWorkspace {
  customer: CustomerCard;
  today: string;
  summary: WorkspaceSummary;
  invoices: WorkspaceInvoice[];
  quotes: WorkspaceQuote[];
  payments: WorkspacePayment[];
  services: WorkspaceService[];
  visits: WorkspaceVisit[];
  workOrders: WorkspaceWorkOrder[];
}

/** REQ-1214 — GET /customers/:id/statement (mirrors paperwork/domain/coordinators/account-statement). */
export interface StatementRow {
  kind: "charge" | "credit";
  date: string;
  invoiceId: string;
  invoiceNumber: string;
  description?: string;
  method?: string;
  reference?: string;
  amountCents: number;
  balanceCents: number;
}
export interface CustomerStatement {
  customer: { id: string; name: string; number?: string };
  lang: "en" | "es";
  from: string;
  to: string;
  openingCents: number;
  chargesCents: number;
  paymentsCents: number;
  closingCents: number;
  rows: StatementRow[];
  aging: {
    currentCents: number;
    days1to30Cents: number;
    days31to60Cents: number;
    days61to90Cents: number;
    days90plusCents: number;
  };
  oldestOpenDate?: string;
  everInvoiced: boolean;
}

export const customerWorkspaceClient = {
  get: (id: string, opts: ApiOptions = {}) =>
    api.get<CustomerWorkspace>(
      `/customers/${encodeURIComponent(id)}/workspace`,
      opts,
    ),

  /** REQ-1214: the account statement for a period (All time: no `from`). */
  statement: (id: string, period: StatementPeriod, opts: ApiOptions = {}) =>
    api.get<CustomerStatement>(
      `/customers/${encodeURIComponent(id)}/statement?${
        statementQuery(period)
      }`,
      opts,
    ),

  /** Bill now: draft only this customer's done visits (the last year up to today), then send her draft.
   *  Answers null when there was nothing to bill. */
  async billNow(customerId: string, today: string): Promise<SendResult | null> {
    const from = shiftIso(today, -365);
    const pulled = await fieldClient.pull(from, today, {}, customerId);
    const mine = pulled.invoices.filter((i) => i.customerId === customerId).map(
      (i) => i.id
    );
    if (!mine.length) return null;
    // $0 lines are refused (409) as on the Batches page — the page says so and links there
    return await fieldClient.send(pulled.id, mine, false);
  },
};

function shiftIso(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
