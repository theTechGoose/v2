/**
 * REQ-924 — BuildCustomerWorkspace: one customer's page — the card (BuildCustomerCards, so the balance
 * and documents read exactly as on the board and in the sidebar), the money summary, every invoice,
 * quote, payment and work order of hers, her repeat visits with their next visits by the schedule,
 * and her visits from the last year to two months ahead. A read coordinator; no persistence.
 */
import { Injectable } from "#danet/core";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { paymentProcessor } from "#documents/payment-edit.ts"; // REQ-1215
import { WorkOrderStore } from "@paperwork/domain/data/work-order-store/mod.ts";
import { FieldTaskStore, SubscriptionStore } from "@field/domain/data/field-stores/mod.ts";
import { FieldViews } from "@field/domain/coordinators/field-views/mod.ts";
import { fieldToday, shiftDate } from "@field/domain/business/schedule/mod.ts";
import { liveIds } from "@field/domain/business/live-invoices/mod.ts";
import { BuildCustomerCards } from "@analytics/domain/coordinators/build-customer-cards/mod.ts";
import {
  isUnbilled,
  monthlyVisits,
  nextVisits,
  perVisitCents,
  workspaceSummary,
} from "@analytics/domain/business/customer-workspace/mod.ts";
import { isOpenReceivable, receivableBalanceCents } from "@paperwork/domain/business/open-receivable/mod.ts";
import { InvoiceOpensStore } from "@paperwork/domain/data/invoice-opens-store/mod.ts"; // REQ-1242
import { OutboxStore } from "@communication/domain/data/outbox-store/mod.ts"; // REQ-1242
import { buildInvoiceActivity, type InvoiceOpens } from "#documents/invoice-activity.ts"; // REQ-1242
import { docNumberOf } from "#documents/numbering.ts";
import { invoiceState } from "#documents/versions.ts";
import type {
  CustomerWorkspace,
  WorkspaceInvoice,
  WorkspaceService,
  WorkspaceVisit,
} from "@analytics/dto/customer-workspace.ts";

const MS_PER_DAY = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / MS_PER_DAY);
const firstLine = (s?: string) => (s ?? "").split("\n")[0].trim();

export class CustomerNotFound extends Error {}

@Injectable()
export class BuildCustomerWorkspace {
  constructor(
    private customers: CustomerStore,
    private cards: BuildCustomerCards,
    private invoices: InvoiceStore,
    private quotes: QuoteStore,
    private payments: PaymentStore,
    private workOrders: WorkOrderStore,
    private subs: SubscriptionStore,
    private tasks: FieldTaskStore,
    private views: FieldViews,
    private outbox: OutboxStore, // REQ-1242
    private opens: InvoiceOpensStore, // REQ-1242
  ) {}

  async run(userId: string, customerId: string, today: string = fieldToday()): Promise<CustomerWorkspace> {
    const owned = await this.customers.getOwned(customerId, userId).catch(() => null);
    if (!owned || owned.deletedAt) throw new CustomerNotFound(customerId);

    const [cards, allInvoices, allQuotes, allPayments, allWorkOrders, allSubs, tasks, names] = await Promise.all([
      this.cards.run(userId),
      this.invoices.listByUser(userId),
      this.quotes.listByUser(userId),
      this.payments.listByUser(userId),
      this.workOrders.listByUser(userId),
      this.subs.listByUser(userId),
      this.tasks.listByRange(userId, shiftDate(today, -365), shiftDate(today, 60)),
      this.views.names(userId),
    ]);
    const customer = cards.find((c) => c.id === customerId);
    if (!customer) throw new CustomerNotFound(customerId);

    const live = liveIds(allInvoices);
    const invoiceNumber = new Map(allInvoices.map((i) => [i.id, docNumberOf(i)]));
    const mine = allInvoices.filter((i) => i.customerId === customerId);
    const mineIds = new Set(mine.map((i) => i.id));

    // REQ-1242 — "i want to be able to see the events in customer view -> invoices": each of her
    // invoices carries the list its own screen shows (REQ-1230's builder and sources). The
    // account's outbox is read once for the page (its newest 1000, the outbox's own cap) and the
    // open records in batched gets — never one read of either per invoice.
    const [messages, opensByInvoice] = await Promise.all([
      this.outbox.listByUser(userId, { limit: 1000 }).catch(() => []),
      this.opens.getMany(mine.map((i) => i.id)).catch(() => new Map<string, InvoiceOpens>()),
    ]);
    const messagesOf = new Map<string, typeof messages>();
    for (const m of messages) {
      if (!m.docId || !mineIds.has(m.docId)) continue;
      messagesOf.set(m.docId, [...(messagesOf.get(m.docId) ?? []), m]);
    }
    const paymentsOf = new Map<string, typeof allPayments>();
    for (const p of allPayments) {
      if (!mineIds.has(p.invoiceId)) continue;
      paymentsOf.set(p.invoiceId, [...(paymentsOf.get(p.invoiceId) ?? []), p]);
    }
    const activityOf = (i: (typeof mine)[number]) => {
      const opened = opensByInvoice.get(i.id);
      return buildInvoiceActivity({
        invoice: i,
        outbox: messagesOf.get(i.id) ?? [],
        // a record that is somehow not this account's is not shown
        opens: opened && opened.userId === userId ? opened : null,
        payments: paymentsOf.get(i.id) ?? [],
      });
    };

    const invoices: WorkspaceInvoice[] = mine
      .map((i) => {
        const open = isOpenReceivable(i);
        const balanceCents = open ? receivableBalanceCents(i) : 0;
        const overdue = open && i.dueDate < today ? daysBetween(i.dueDate, today) : 0;
        return {
          id: i.id,
          number: docNumberOf(i),
          title: i.jobName?.trim() || firstLine(i.description),
          status: i.status ?? "draft",
          state: invoiceState(i),
          ...(i.issuedDate ? { issuedDate: i.issuedDate } : {}),
          dueDate: i.dueDate,
          amountCents: i.amount ?? 0,
          paidCents: i.status === "paid" ? i.amount ?? 0 : Math.max(0, i.paidCents ?? 0),
          balanceCents,
          ...(overdue > 0 ? { overdueDays: overdue } : {}),
          url: `/i/${i.id}`,
          updatedAt: i.updatedAt,
          activity: activityOf(i),
        };
      })
      .sort((a, b) => (b.issuedDate ?? b.updatedAt).localeCompare(a.issuedDate ?? a.updatedAt));

    const myQuotes = allQuotes.filter((q) => q.customerId === customerId && !q.isSample);
    const quoteTitle = new Map(myQuotes.map((q) => [q.id, q.jobName?.trim() ?? ""]));
    const quotes = customer.documents
      .filter((d) => d.kind === "quote")
      .map((d) => ({ id: d.id, number: d.number, title: quoteTitle.get(d.id) ?? "", state: d.state, amountCents: d.amountCents, url: d.url, updatedAt: d.updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const payments = allPayments
      .filter((p) => mineIds.has(p.invoiceId))
      .map((p) => ({
        id: p.id,
        invoiceId: p.invoiceId,
        invoiceNumber: invoiceNumber.get(p.invoiceId) ?? "",
        amountCents: p.amount,
        method: p.method,
        receivedAt: p.receivedAt,
        ...(p.reference ? { reference: p.reference } : {}),
        // REQ-1215: "Edited <date>", and a processor's payment stays as charged
        ...(p.editedAt ? { editedAt: p.editedAt } : {}),
        ...(paymentProcessor(p) ? { processor: paymentProcessor(p)! } : {}),
      }))
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

    const myTasks = tasks.filter((t) => t.customerId === customerId && !t.deleted);
    const visits: WorkspaceVisit[] = myTasks
      .map((t) => ({
        id: t.id,
        subscriptionId: t.subscriptionId,
        date: t.date,
        status: t.status,
        priceCents: t.priceCents,
        taskTypeName: names.type(t.taskTypeId),
        workerName: t.workerId ? names.worker(t.workerId) : "",
        ...(t.invoiceId ? { invoiceId: t.invoiceId, invoiceNumber: invoiceNumber.get(t.invoiceId) ?? "" } : {}),
        unbilled: isUnbilled(t, live),
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    const services: WorkspaceService[] = allSubs
      .filter((s) => s.customerId === customerId)
      .map((s) => {
        const view = this.views.subscription(s, names);
        const perVisit = perVisitCents(view);
        const unbilled = visits.filter((v) => v.subscriptionId === s.id && v.unbilled);
        return {
          id: s.id,
          address: s.address,
          active: s.active,
          cadence: s.cadence,
          schedule: view.schedule,
          ...(view.billing ? { billing: view.billing } : {}), // REQ-699
          items: view.items.map((i) => ({ taskTypeId: i.taskTypeId, taskTypeName: i.taskTypeName, priceCents: i.priceCents })),
          ...(s.netDays != null ? { netDays: s.netDays } : {}),
          ...(s.quoteNumber ? { quoteNumber: s.quoteNumber } : {}),
          ...(s.startDate ? { startDate: s.startDate } : {}),
          ...(s.endDate ? { endDate: s.endDate } : {}),
          perVisitCents: perVisit,
          monthlyCents: Math.round(perVisit * monthlyVisits(s)),
          // a day already done or skipped is not a next visit
          nextVisits: nextVisits(s, today, 5, new Set(visits.filter((v) => v.subscriptionId === s.id && (v.status === "complete" || v.status === "skipped")).map((v) => v.date))),
          unbilledVisits: unbilled.length,
          unbilledCents: unbilled.reduce((sum, v) => sum + v.priceCents, 0),
        };
      })
      .sort((a, b) => Number(b.active) - Number(a.active));

    const workOrders = allWorkOrders
      .filter((w) => w.customerId === customerId)
      .map((w) => ({
        id: w.id,
        number: docNumberOf(w),
        description: w.description,
        status: w.status,
        ...(w.scheduledFor ? { scheduledFor: w.scheduledFor } : {}),
        url: `/work-orders?open=${w.id}`,
        updatedAt: w.updatedAt,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const summary = workspaceSummary({
      today,
      invoices: mine,
      payments: payments.map((p) => ({ amount: p.amountCents, method: p.method, receivedAt: p.receivedAt })),
      quotes: myQuotes,
      services: services.map((s) => ({ active: s.active, perVisitCents: s.perVisitCents, monthlyVisits: s.perVisitCents ? s.monthlyCents / s.perVisitCents : 0, nextVisit: s.nextVisits[0] })),
      unbilledVisitCents: visits.filter((v) => v.unbilled).map((v) => v.priceCents),
    });
    // the services' monthly figure is already rounded per service; the summary sums those
    summary.recurringMonthlyCents = services.filter((s) => s.active).reduce((sum, s) => sum + s.monthlyCents, 0);

    return { customer, today, summary, invoices, quotes, payments, services, visits, workOrders };
  }
}
