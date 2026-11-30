/**
 * REQ-1178 — the demo account's dataset (Hans's brief of 2026-11-28, "Xavier's School for Gifted
 * Youngsters"), assembled, plus the pure money helpers the seeder and the tests share.
 */
import type {
  DemoDataset,
  DemoInvoice,
  DemoQuote,
} from "../../../dto/dataset.ts";
import { BUSINESS, CUSTOMERS } from "./customers.ts";
import { CREWS, SERVICES, WORKERS } from "./people.ts";
import {
  CHANGE_ORDERS,
  INVOICES,
  QUOTES,
  VISITS,
  WORK_ORDERS,
} from "./paperwork.ts";
import { DEPARTMENTS, HIRES, HR_DOCUMENTS } from "./hr.ts";

export const DEMO_DATASET: DemoDataset = {
  business: BUSINESS,
  customers: CUSTOMERS,
  services: SERVICES,
  workers: WORKERS,
  crews: CREWS,
  quotes: QUOTES,
  invoices: INVOICES,
  changeOrders: CHANGE_ORDERS,
  workOrders: WORK_ORDERS,
  visits: VISITS,
  hrDocuments: HR_DOCUMENTS,
  departments: DEPARTMENTS,
  hires: HIRES,
};

/** Σ quantity × priceCents over the quote's lines */
export function quoteTotalCents(q: DemoQuote): number {
  return q.lines.reduce(
    (sum, l) => sum + Math.round(l.quantity * l.priceCents),
    0,
  );
}

/** the sum of the APPROVED change orders on an invoice */
function approvedDeltaCents(inv: DemoInvoice, data: DemoDataset): number {
  return data.changeOrders
    .filter((c) => c.invoice === inv.key && c.status === "approved")
    .reduce((sum, c) => sum + c.deltaCents, 0);
}

/** what the invoice bills: its amount plus its approved change orders */
export function invoiceAmountCents(
  inv: DemoInvoice,
  data: DemoDataset,
): number {
  return inv.amountCents + approvedDeltaCents(inv, data);
}

export function invoicePaidCents(inv: DemoInvoice): number {
  return inv.payments.reduce((sum, p) => sum + p.amountCents, 0);
}

export function invoiceBalanceCents(
  inv: DemoInvoice,
  data: DemoDataset,
): number {
  return invoiceAmountCents(inv, data) - invoicePaidCents(inv);
}

/** the quote total plus the approved change orders on its invoices */
export function agreedTotalCents(q: DemoQuote, data: DemoDataset): number {
  return quoteTotalCents(q) + data.invoices
    .filter((i) => i.quote === q.key)
    .reduce((sum, i) => sum + approvedDeltaCents(i, data), 0);
}
