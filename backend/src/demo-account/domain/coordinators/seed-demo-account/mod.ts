/**
 * SeedDemoAccount — REQ-1178 / REQ-1179: Hans's brief of 2026-11-28 ("DocuMonster Demo Account
 * Build Prompt") turned into records.
 *
 *   provision(email)  the demo address's account: found, or made (Professor X, no phone), marked
 *                     as a demo BEFORE anything else is written, then seeded. A real account on
 *                     the address is refused — "Do not overwrite a real account or its data."
 *   seed(userId)      the reset: every record the account owns is cleared (SetupReset — the user,
 *                     its sessions, its profile and its demo mark stay) and the dataset is written
 *                     again with dates counted from today. "Make the seed process repeatable
 *                     without creating duplicate records … Reset only this demo's records, and
 *                     refresh dates so the account continues to look active."
 *
 * It writes through the product's own stores, so every number (C-, Q-, INV-, CO-, WO-), customer
 * snapshot, index and document version is the one the product itself would have made; what the
 * stores stamp as "now" is then moved to the day the dataset says. It calls no coordinator that
 * sends: nothing is mailed or texted to make the demo (and nothing could be — REQ-1180).
 */
import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import {
  demoMarkOf,
  isDemoAccount,
  putDemoMark,
} from "@core/data/demo-account/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SetupReset } from "@users/domain/coordinators/setup-reset/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { BusinessAddressStore } from "@profile/domain/data/business-address-store/mod.ts";
import { BusinessInsuranceStore } from "@profile/domain/data/business-insurance-store/mod.ts";
import { TaxIdentityStore } from "@profile/domain/data/tax-identity-store/mod.ts";
import { ContractDefaultsStore } from "@profile/domain/data/contract-defaults-store/mod.ts";
import { PlanStore } from "@users/domain/data/plan-store/mod.ts";
import { FileStore } from "@files/domain/data/file-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { ChangeOrderStore } from "@paperwork/domain/data/change-order-store/mod.ts";
import { WorkOrderStore } from "@paperwork/domain/data/work-order-store/mod.ts";
import { ViewStore } from "@paperwork/domain/data/view-store/mod.ts";
import {
  CrewStore,
  FieldTaskStore,
  FieldWorkerStore,
  TaskTypeStore,
} from "@field/domain/data/field-stores/mod.ts";
import { oneOffTask } from "@field/domain/business/tasks/mod.ts";
import {
  DEFAULT_SETTINGS,
  DepartmentStore,
  HireStore,
  HrDocumentStore,
  HrSettingsStore,
  ProofStore,
} from "@hr/domain/data/hr-stores/mod.ts";
import { mintPacket } from "@hr/domain/business/onboarding/mod.ts";
import { newToken } from "@hr/domain/data/hr-stores/mod.ts";
import { invoiceBalance } from "#documents/versions.ts";
import { paidMethodsOf } from "#documents/paid-how.ts";
import { normalizeEmail } from "#quote-flow/normalize-email.ts";
import type { Customer } from "@crm/dto/customer.ts";
import type { Quote, QuoteTerm } from "@paperwork/dto/quote.ts";
import type { Invoice } from "@paperwork/dto/invoice.ts";
import type { Crew, FieldWorker, TaskType } from "@field/dto/field.ts";
import type { Department, Hire, HrDocument, Proof } from "@hr/dto/hr.ts";
import type {
  DayOffset,
  DemoCustomer,
  DemoDataset,
  DemoLine,
  DemoQuote,
} from "@demo-account/dto/dataset.ts";
import {
  DEMO_DATASET,
  quoteTotalCents,
} from "@demo-account/domain/business/dataset/mod.ts";
import {
  DEMO_LOGO_FILENAME,
  DEMO_LOGO_MIME,
  demoLogoPng,
  demoSignatureDataUrl,
} from "@demo-account/domain/business/dataset/artwork.ts";

/** seeding was asked for an account that is not a demo — it would clear a real account's records */
export class NotADemoAccount extends Error {
  readonly status = 409;
  readonly code = "not_a_demo_account";
  constructor(userId: string) {
    super(
      `not_a_demo_account: ${userId} is not marked as a demo; its records are never cleared by a seed`,
    );
    this.name = "NotADemoAccount";
  }
}

/** a real account already sits on the demo address — it is left exactly as it is */
export class DemoAccountInUse extends Error {
  readonly status = 409;
  readonly code = "account_in_use";
  constructor(email: string) {
    super(
      `account_in_use: a real account already signs in with ${email}; the demo was not made over it`,
    );
    this.name = "DemoAccountInUse";
  }
}

export interface SeedSummary {
  userId: string;
  seededAt: string;
  seeds: number;
  customers: number;
  quotes: number;
  invoices: number;
  payments: number;
  changeOrders: number;
  workOrders: number;
  workers: number;
  crews: number;
  visits: number;
  hrDocuments: number;
  hires: number;
  /** dataset key → the id of the record made for it (the walkthrough's links, the tests' lookups) */
  ids: Record<
    "customers" | "quotes" | "invoices" | "changeOrders" | "workOrders",
    Record<string, string>
  >;
}

/** oldest first by `day`, the dataset's own order between equals — so every sequence (C-, Q-, INV-, CO-, WO-) counts up with time, as a real account's does */
function chronological<T>(items: readonly T[], day: (x: T) => number): T[] {
  return items.map((x, i) => [x, i] as const).sort((a, b) =>
    day(a[0]) - day(b[0]) || a[1] - b[1]
  ).map(([x]) => x);
}

/** the PIN every demo worker signs in with on /worker — the team's shared demo code */
export const DEMO_WORKER_PIN = "1984";
/** the browsers the simulated opens of a quote name (what the public page would have recorded) */
const DEMO_UA_DESKTOP =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15 (demo)";
const DEMO_UA_PHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 (demo)";
/** two-phase provisioning lock: [LOCK, email] → the userId being made */
const LOCK = "demo_account_provision";

/** the seed day and everything counted from it, in the business's own time zone */
class Clock {
  private readonly base: number;
  constructor(readonly now: Date, timezone: string) {
    const local = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    const [y, m, d] = local.split("-").map(Number);
    this.base = Date.UTC(y, m - 1, d);
  }
  /** YYYY-MM-DD, `offset` days from the seed day */
  day(offset: DayOffset): string {
    return new Date(this.base + offset * 86_400_000).toISOString().slice(0, 10);
  }
  /** a time on that day (mid-afternoon by default) — never after the moment of the seed */
  at(offset: DayOffset, hour = 19, minute = 0): string {
    const t = this.base + offset * 86_400_000 + hour * 3_600_000 +
      minute * 60_000;
    return new Date(Math.min(t, this.now.getTime())).toISOString();
  }
}

const serviceAddress = (c: DemoCustomer) =>
  `${c.propertyName}, ${c.street}, ${c.city}, ${c.state} ${c.zip}`;
const lineItems = (lines: DemoLine[]) =>
  lines.map((l) => ({
    description: l.description,
    quantity: l.quantity,
    unit: l.unit,
    price: l.priceCents,
    ...(l.descriptionEs
      ? { descriptionByLang: { en: l.description, es: l.descriptionEs } }
      : {}),
  }));

/** move what a store stamped as "now" to the day the dataset says */
async function restamp(
  prefix: string,
  id: string,
  patch: Record<string, unknown>,
  base?: object,
): Promise<void> {
  const kv = await getKv();
  // `base`: the record as the store just returned it — nothing else has written it since, so no read is needed
  const current = base ??
    (await kv.get<Record<string, unknown>>([prefix, id])).value;
  if (current) await kv.set([prefix, id], { ...current, ...patch });
}

interface People {
  service: Map<string, TaskType>;
  worker: Map<string, FieldWorker>;
  crew: Map<string, Crew>;
}

@Injectable()
export class SeedDemoAccount {
  // Every store is stateless (each call opens the process's one KV), so the seeder builds its own
  // rather than pulling eight modules' providers through the injector.
  private users = new UserStore();
  private reset = new SetupReset();
  private identity = new BusinessIdentityStore();
  private address = new BusinessAddressStore();
  private insurance = new BusinessInsuranceStore();
  private tax = new TaxIdentityStore();
  private defaults = new ContractDefaultsStore();
  private plans = new PlanStore();
  private files = new FileStore();
  private customers = new CustomerStore();
  private quotes = new QuoteStore();
  private invoices = new InvoiceStore();
  private payments = new PaymentStore();
  private changeOrders = new ChangeOrderStore();
  private workOrders = new WorkOrderStore();
  private views = new ViewStore();
  private workers = new FieldWorkerStore();
  private crews = new CrewStore();
  private taskTypes = new TaskTypeStore();
  private tasks = new FieldTaskStore();
  private hrDocs = new HrDocumentStore();
  private depts = new DepartmentStore();
  private hires = new HireStore();
  private proofs = new ProofStore();
  private hrSettings = new HrSettingsStore();

  /** the dataset written — a parameter so a test can seed a smaller one */
  data: DemoDataset = DEMO_DATASET;
  /** what the last seed of this instance made */
  lastSeed: SeedSummary | null = null;

  /**
   * The demo account on `email`: the one already there, or a new one, seeded.
   * @throws DemoAccountInUse — a real (or closed) account signs in with that address
   */
  async provision(
    email: string,
    now: Date = new Date(),
  ): Promise<{ userId: string; created: boolean }> {
    const address = normalizeEmail(email);
    if (!address) {
      throw new Error("demo account: the sign-in address is not an email");
    }
    const existing = await this.users.findByEmail(address);
    if (existing) {
      if (existing.deletedAt || !(await isDemoAccount(existing.id))) {
        throw new DemoAccountInUse(address);
      }
      return { userId: existing.id, created: false };
    }
    // two first sign-ins at the same moment must not make two accounts: the first takes the lock,
    // the second waits for the first's account
    const kv = await getKv();
    const lock = await kv.atomic().check({
      key: [LOCK, address],
      versionstamp: null,
    }).set([LOCK, address], "making", { expireIn: 120_000 }).commit();
    if (!lock.ok) {
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 300));
        const made = await this.users.findByEmail(address);
        if (made && (await demoMarkOf(made.id))?.seeds) {
          return { userId: made.id, created: false };
        }
      }
      throw new Error(
        "demo account: it is being made by another request; try again in a moment",
      );
    }
    try {
      const user = await this.users.create({
        email: address,
        name: this.data.business.ownerName,
        language: "en",
      });
      const at = now.toISOString();
      // marked BEFORE the first record: an account that is half seeded already cannot send
      await putDemoMark({
        userId: user.id,
        email: address,
        createdAt: at,
        seededAt: at,
        seeds: 0,
      });
      await this.seed(user.id, now);
      return { userId: user.id, created: true };
    } finally {
      await kv.delete([LOCK, address]);
    }
  }

  /**
   * Clear the demo account's records and write the dataset again, dated from `now`.
   * @throws NotADemoAccount — the account is not marked as a demo (nothing is touched)
   */
  async seed(userId: string, now: Date = new Date()): Promise<SeedSummary> {
    const mark = await demoMarkOf(userId);
    if (!mark) throw new NotADemoAccount(userId);
    const D = this.data;
    const clock = new Clock(now, D.business.timezone);

    // a reset clears what the account owns; an account made a moment ago owns nothing yet
    if (mark.seeds > 0) await this.reset.run(userId);

    // On a deploy every store call is a round trip, so what does not depend on each other is
    // written side by side: the profile, HR and the field's people run beside the documents'
    // chain (customers → quotes → invoices → change orders), whose numbered records are made one
    // after another so that each sequence counts up with time.
    const side = Promise.all([
      this.profile(userId, clock, mark.email),
      this.hr(userId, clock),
      this.people(userId, clock),
    ]);
    side.catch(() => {}); // awaited below — never an unhandled rejection if the chain fails first

    // ---- customers ------------------------------------------------------------------------
    const customer = new Map<string, Customer>();
    const stamps: Promise<void>[] = [];
    for (const c of chronological(D.customers, (x) => x.added)) {
      const made = await this.customers.create(userId, {
        name: c.name,
        email: c.email,
        street: c.street,
        city: c.city,
        state: c.state,
        zip: c.zip,
        // the product has no field for the property's name or the contact's: the note opens with
        // the property (the dataset writes it so) and closes with the person behind the name
        notes: `${
          c.notes.startsWith(c.propertyName)
            ? c.notes
            : `${c.propertyName}. ${c.notes}`
        }\nContact: ${c.contactName}`,
        ...(c.segment ? { segment: c.segment } : {}),
        ...(c.vip ? { vip: true } : {}),
        ...(c.language ? { language: c.language } : {}),
      });
      const at = clock.at(c.added);
      stamps.push(
        restamp("customer", made.id, { createdAt: at, updatedAt: at }, made),
      );
      customer.set(c.key, { ...made, createdAt: at, updatedAt: at });
    }
    const demoCustomer = new Map(D.customers.map((c) => [c.key, c]));

    // ---- quotes (the quote is the agreement) ----------------------------------------------
    const quote = new Map<string, Quote>();
    for (const q of chronological(D.quotes, (x) => x.created)) {
      const made = await this.quote(
        userId,
        q,
        demoCustomer.get(q.customer)!,
        customer.get(q.customer)!,
        clock,
      );
      quote.set(q.key, made.quote);
      stamps.push(made.after);
    }

    // ---- invoices -------------------------------------------------------------------------
    // Signing an agreement makes ALL its milestone invoices at once (the first sent, the rest
    // scheduled), so an agreement's invoices are made on the day it was signed, in order; a
    // standalone invoice on the day it was issued; a draft just now.
    const demoQuote = new Map(D.quotes.map((q) => [q.key, q]));
    const madeOn = (inv: DemoDataset["invoices"][number]) =>
      inv.quote
        ? demoQuote.get(inv.quote)!.accepted ?? inv.issued ?? -1
        : inv.issued ?? -1;
    const invoice = new Map<string, Invoice>();
    for (
      const inv of chronological(
        D.invoices,
        (x) => madeOn(x) * 100 + (x.installmentIndex ?? 0),
      )
    ) {
      const c = demoCustomer.get(inv.customer)!;
      const q = inv.quote ? quote.get(inv.quote)! : undefined;
      const made = await this.invoices.create(userId, {
        ...(q ? { quoteId: q.id } : {}),
        customerId: customer.get(inv.customer)!.id,
        amount: inv.amountCents,
        dueDate: clock.day(inv.due),
        serviceAddress: serviceAddress(c),
        ...(inv.installmentIndex
          ? {
            installmentIndex: inv.installmentIndex,
            installmentTotal: inv.installmentTotal,
          }
          : {}),
        ...(inv.lines
          ? { lineItems: lineItems(inv.lines), subtotalCents: inv.amountCents }
          : {}),
        ...(inv.jobName ? { jobName: inv.jobName } : {}),
        ...(inv.description ? { description: inv.description } : {}),
        ...(inv.kind === "scheduled"
          ? { status: "scheduled", scheduledFor: clock.day(inv.due - 7) }
          : inv.kind === "draft"
          ? { status: "draft" }
          : {
            status: "sent",
            issuedDate: clock.day(inv.issued!),
            sentAt: clock.at(inv.issued!),
          }),
      });
      const createdAt = clock.at(madeOn(inv), 17, 5);
      const touchedAt = inv.issued === undefined
        ? createdAt
        : clock.at(inv.issued);
      stamps.push(
        restamp("invoice", made.id, {
          createdAt,
          updatedAt: touchedAt,
          ...(made.publishedAt ? { publishedAt: touchedAt } : {}),
        }, made),
      );
      invoice.set(inv.key, made);
    }
    // every record is on its day before anything revises it
    await Promise.all(stamps);

    // ---- change orders --------------------------------------------------------------------
    // made pending, as the product makes them; an approved one is then decided and lands on its
    // invoice as a published revision (amount + delta), exactly as the customer's approval does it
    const changeOrderIds: Record<string, string> = {};
    for (const co of chronological(D.changeOrders, (x) => x.created)) {
      const inv = D.invoices.find((x) => x.key === co.invoice)!;
      const target = invoice.get(co.invoice)!;
      const order = await this.changeOrders.create(userId, target.id, {
        description: co.description,
        deltaAmountCents: co.deltaCents,
        ...(target.quoteId ? { quoteId: target.quoteId } : {}),
        customerId: customer.get(inv.customer)!.id,
        originalAmountCents: inv.amountCents,
      });
      changeOrderIds[co.key] = order.id;
      const coAt = clock.at(co.created, 15);
      let stamp: Record<string, unknown> = { createdAt: coAt, updatedAt: coAt };
      if (co.status === "approved") {
        await this.changeOrders.decide(order.id, "approved", {
          approvedName: co.approvedName,
        });
        await this.invoices.publishRevision(target.id, userId, {
          amount: inv.amountCents + co.deltaCents,
        }, {
          customer: true,
          ...(co.approvedName ? { name: co.approvedName } : {}),
        });
        const decidedAt = clock.at(co.decided ?? co.created, 18);
        stamp = { ...stamp, decidedAt, updatedAt: decidedAt };
        await restamp("invoice", target.id, {
          publishedAt: decidedAt,
          updatedAt: decidedAt,
        });
      }
      await restamp("change_order", order.id, stamp);
    }

    const [, hires, { service, worker, crew }] = await side;
    const crewLabel = (key: string) => {
      const c = D.crews.find((x) => x.key === key)!;
      return `${c.name} — ${D.workers.find((w) => w.key === c.foreman)!.name}`;
    };

    // ---- side by side: payments and balances, work orders, the field schedule --------------
    let paymentCount = 0;
    const workOrderIds: Record<string, string> = {};
    await Promise.all([
      // payments, then the balance the product itself computes from them (ComputeInvoiceBalance,
      // minus its receipt: nothing is sent to make the demo) — each invoice on its own
      ...D.invoices.map(async (inv) => {
        const id = invoice.get(inv.key)!.id;
        if (inv.payments.length) {
          const rows = await Promise.all(inv.payments.map(async (p) => {
            const receivedAt = clock.at(p.received, 16);
            const paid = await this.payments.create(userId, {
              invoiceId: id,
              amount: p.amountCents,
              method: p.method,
              receivedAt,
              reference: p.reference,
            });
            await restamp("payment", paid.id, {
              createdAt: receivedAt,
              updatedAt: receivedAt,
            }, paid);
            return paid;
          }));
          paymentCount += rows.length;
          rows.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
          const live = await this.invoices.getOwned(id, userId);
          const paidTotal = rows.reduce((n, p) => n + p.amount, 0);
          const closed = paidTotal >= (live.amount ?? 0);
          const { overpaidCents } = invoiceBalance(live.amount ?? 0, paidTotal);
          const lastPaid = rows.at(-1)!.receivedAt;
          await restamp("invoice", id, {
            status: closed ? "paid" : "pending",
            paidCents: paidTotal,
            ...(closed
              ? {
                paidAt: lastPaid,
                paidMethods: paidMethodsOf(rows),
                receiptSentVia: "none",
              }
              : {}),
            ...(overpaidCents > 0 ? { overpaidCents } : {}),
            updatedAt: lastPaid,
          }, live);
        }
        invoice.set(inv.key, await this.invoices.getOwned(id, userId));
      }),
      // work orders, one after another (their own sequence)
      (async () => {
        const dated: Promise<void>[] = [];
        for (
          const w of chronological(
            D.workOrders,
            (x) => Math.min(x.scheduled, 0) - 3,
          )
        ) {
          const c = demoCustomer.get(w.customer)!;
          const order = await this.workOrders.create(userId, {
            customerId: customer.get(w.customer)!.id,
            ...(w.quote ? { quoteId: quote.get(w.quote)!.id } : {}),
            ...(w.invoice ? { invoiceId: invoice.get(w.invoice)!.id } : {}),
            description: w.description,
            serviceAddress: serviceAddress(c),
            scheduledFor: clock.day(w.scheduled),
            ...(w.completed !== undefined
              ? { completedOn: clock.day(w.completed) }
              : {}),
            assignee: crewLabel(w.crew),
            notes: w.notes,
            status: w.status,
          });
          workOrderIds[w.key] = order.id;
          dated.push(
            restamp("work_order", order.id, {
              createdAt: clock.at(Math.min(w.scheduled, 0) - 3),
              updatedAt: clock.at(w.completed ?? Math.min(w.scheduled, 0)),
            }, order),
          );
        }
        await Promise.all(dated);
      })(),
      // the field schedule: one-off visits for the crews, in one write
      this.tasks.putMany(D.visits.map((v) => {
        const c = demoCustomer.get(v.customer)!;
        const team = D.crews.find((x) => x.key === v.crew)!;
        const task = oneOffTask({
          userId,
          customerId: customer.get(v.customer)!.id,
          date: clock.day(v.day),
          taskTypeId: service.get(v.service)!.id,
          priceCents: v.priceCents,
          workerId: worker.get(team.foreman)!.id,
          address: serviceAddress(c),
          ...(v.endDay !== undefined ? { endDate: clock.day(v.endDay) } : {}),
          crewIds: team.members.filter((k) => k !== team.foreman).map((k) =>
            worker.get(k)!.id
          ),
          newId: () => crypto.randomUUID(),
        });
        return {
          ...task,
          crewId: crew.get(v.crew)!.id,
          addedByName: D.business.ownerName,
          ...(v.note ? { adminNote: v.note } : {}),
          ...(v.status === "complete"
            ? {
              status: "complete" as const,
              completedAt: clock.at(v.endDay ?? v.day, 21),
            }
            : {}),
        };
      })),
    ]);

    const seededAt = now.toISOString();
    const seeds = mark.seeds + 1;
    await putDemoMark({ ...mark, seededAt, seeds });
    const idsOf = (m: Map<string, { id: string }>) =>
      Object.fromEntries([...m].map(([k, v]) => [k, v.id]));
    return this.lastSeed = {
      userId,
      seededAt,
      seeds,
      customers: D.customers.length,
      quotes: D.quotes.length,
      invoices: D.invoices.length,
      payments: paymentCount,
      changeOrders: D.changeOrders.length,
      workOrders: D.workOrders.length,
      workers: D.workers.length,
      crews: D.crews.length,
      visits: D.visits.length,
      hrDocuments: D.hrDocuments.length,
      hires,
      ids: {
        customers: idsOf(customer),
        quotes: idsOf(quote),
        invoices: idsOf(invoice),
        changeOrders: changeOrderIds,
        workOrders: workOrderIds,
      },
    };
  }

  /** the account and everything that configures it — every welcome question answered */
  private async profile(
    userId: string,
    clock: Clock,
    email: string,
  ): Promise<void> {
    const b = this.data.business;
    // the owner as the brief names him — and on the demo's own address again, should a demo have changed it
    const user = await this.users.update(userId, {
      name: b.ownerName,
      language: "en",
      email,
    });
    // the logo is a record too (the reset cleared the last one): the brief's blue-and-yellow X
    const logo = await this.files.create({
      userId,
      filename: DEMO_LOGO_FILENAME,
      mimeType: DEMO_LOGO_MIME,
      bytes: demoLogoPng(),
    });
    const existing = await this.plans.get(userId);
    const at = clock.at(-200);
    await Promise.all([
      this.users.markOnboarded(userId, false),
      this.identity.upsert(userId, {
        businessName: b.businessName,
        legalName: b.legalName,
        websiteUrl: b.websiteUrl,
        logoFileId: logo.id,
        commsLanguage: "en",
        commsLanguages: ["en", "es"],
        timezone: b.timezone,
        invoiceNetDays: 15,
        acceptedPaymentMethods: {
          check: { enabled: true, mailTo: b.checkMailTo },
          zelle: { enabled: true, handle: b.zelleHandle },
          cash: { enabled: true },
        },
      }),
      this.address.upsert(userId, {
        street: b.street,
        city: b.city,
        state: b.state,
        postal: b.postal,
        country: "US",
      }),
      this.insurance.upsert(userId, {
        provider: b.insuranceProvider,
        policyNumber: b.insurancePolicyNumber,
        coverageCents: b.insuranceCoverageCents,
        expiresAt: clock.day(b.insuranceExpires),
      }),
      this.tax.update(userId, { tin: b.taxId }),
      this.defaults.upsert(userId, {
        paymentInstructions: b.paymentInstructions,
      }),
      // Monster Assist, on — a plain record: no CRM customer, no due, no billing behind it (REQ-1180)
      !existing || existing.planId !== "assist" || existing.status !== "active"
        ? this.plans.put({
          userId,
          planId: "assist",
          status: "active",
          chosenAt: at,
          activatedAt: at,
          updatedAt: at,
        })
        : Promise.resolve(existing),
      this.hrSettings.put({
        ...DEFAULT_SETTINGS,
        userId,
        companyName: b.businessName,
        hrEmail: user.email ?? "",
        updatedAt: clock.at(-120),
      }),
    ]);
  }

  /** the services, the workers and the crews — straight to the stores: no welcome text, no invitation */
  private async people(userId: string, clock: Clock): Promise<People> {
    const D = this.data;
    const service = new Map<string, TaskType>();
    for (const s of D.services) {
      service.set(s.key, {
        id: crypto.randomUUID(),
        userId,
        name: s.name,
        description: s.description,
        createdAt: clock.at(-200),
      });
    }
    const phones = await this.freeWorkerPhones(D.workers.length);
    const crew = new Map<string, Crew>();
    for (const c of D.crews) {
      const at = clock.at(-180);
      crew.set(c.key, {
        id: crypto.randomUUID(),
        userId,
        name: c.name,
        color: c.color,
        taskTypeIds: c.services.map((k) => service.get(k)!.id),
        createdAt: at,
        updatedAt: at,
      });
    }
    const worker = new Map<string, FieldWorker>();
    for (const [i, w] of D.workers.entries()) {
      const at = clock.at(-180 + i);
      worker.set(w.key, {
        id: crypto.randomUUID(),
        userId,
        name: w.name,
        phoneNumber: phones[i],
        pin: DEMO_WORKER_PIN,
        role: w.role,
        language: w.language,
        crewId: crew.get(w.crew)!.id,
        createdAt: at,
        updatedAt: at,
      });
    }
    for (const c of D.crews) {
      crew.set(c.key, {
        ...crew.get(c.key)!,
        foremanId: worker.get(c.foreman)!.id,
      });
    }
    await Promise.all([
      this.taskTypes.putMany([...service.values()]),
      this.workers.putMany([...worker.values()]),
      this.crews.putMany([...crew.values()]),
    ]);
    return { service, worker, crew };
  }

  /** one quote, made as it was first sent; `after` moves it to its day and records the customer's opens */
  private async quote(
    userId: string,
    q: DemoQuote,
    c: DemoCustomer,
    owner: Customer,
    clock: Clock,
  ): Promise<{ quote: Quote; after: Promise<void> }> {
    const total = quoteTotalCents(q);
    const lines = lineItems(q.lines);
    // a revised quote was first sent without its last line; the revision added it (version 2)
    const revised = (q.version ?? 1) > 1 && q.lines.length > 1;
    const firstLines = revised ? lines.slice(0, -1) : lines;
    const firstTotal = revised
      ? total - q.lines.at(-1)!.quantity * q.lines.at(-1)!.priceCents
      : total;
    const terms: QuoteTerm[] = [
      ...(q.start !== undefined
        ? [{ stepId: "start_date", label: "Start", value: clock.day(q.start) }]
        : []),
      ...(q.duration
        ? [{ stepId: "wraps", label: "Time to complete", value: q.duration }]
        : []),
      ...(q.paymentTerms
        ? [{ stepId: "payment_terms", label: "Payment", value: q.paymentTerms }]
        : []),
      ...(q.warranty
        ? [{ stepId: "warranty", label: "Warranty", value: q.warranty }]
        : []),
    ];
    const sentAt = q.sent === undefined ? undefined : clock.at(q.sent, 15);
    const signer = `${c.contactName} (demo signature)`;
    let made = await this.quotes.create(userId, {
      customerId: owner.id,
      summary: q.summary,
      jobName: q.jobName,
      description: q.description,
      serviceAddress: serviceAddress(c),
      lineItems: firstLines,
      estimatedTotal: firstTotal,
      ...(q.descriptionEs
        ? {
          lang: "en",
          descriptionByLang: { en: q.description, es: q.descriptionEs },
        }
        : {}),
      ...(q.jobNameEs
        ? { jobNameByLang: { en: q.jobName, es: q.jobNameEs } }
        : {}),
      ...(terms.length ? { terms } : {}),
      ...(q.start !== undefined ? { startDate: clock.day(q.start) } : {}),
      ...(q.completion !== undefined
        ? { estimatedCompletionDate: clock.day(q.completion) }
        : {}),
      // born as it was first sent; signing and declining are stamped below
      status: q.status === "draft" ? "draft" : "sent",
      ...(sentAt ? { sentAt, lockedAt: sentAt } : {}),
    });
    const createdAt = clock.at(q.created, 14);
    let stamp: Record<string, unknown> = {
      createdAt,
      updatedAt: sentAt ?? createdAt,
      ...(made.publishedAt ? { publishedAt: sentAt ?? createdAt } : {}),
    };
    if (revised) {
      made = await this.quotes.publishRevision(made.id, userId, {
        lineItems: lines,
        estimatedTotal: total,
      }, { userId });
      const revisedAt = clock.at(Math.min((q.sent ?? q.created) + 2, 0), 16);
      stamp = { ...stamp, publishedAt: revisedAt, updatedAt: revisedAt };
    }
    if (q.status === "viewed") stamp = { ...stamp, status: "viewed" };
    if (q.status === "accepted") {
      const acceptedAt = clock.at(q.accepted!, 17);
      stamp = {
        ...stamp,
        status: "accepted",
        acceptedAt,
        effectiveDate: clock.day(q.accepted!),
        acceptedName: signer,
        acceptedSignature: signer,
        // the milestones are this agreement's bill: the product must never bill it again
        acceptedNotifiedAt: acceptedAt,
        updatedAt: acceptedAt,
      };
    }
    if (q.status === "lost") {
      const lostAt = clock.at(q.declined!, 18);
      stamp = {
        ...stamp,
        status: "lost",
        lostAt,
        declinedName: `${c.contactName} (demo)`,
        ...(q.declineReason ? { declineReason: q.declineReason } : {}),
        ...(q.declineNote ? { declineNote: q.declineNote } : {}),
        updatedAt: lostAt,
      };
    }
    // the customer's opens, as the public page records them: a quote that was looked at three
    // times and not yet signed; one look on the day of each signature
    const opens = q.status === "viewed" && q.sent !== undefined
      ? [
        clock.at(q.sent + 1, 13),
        clock.at(Math.min(q.sent + 3, -1), 22),
        clock.at(-1, 15),
      ]
      : q.status === "accepted"
      ? [clock.at(q.accepted!, 16, 40)]
      : [];
    const base = made;
    const after = Promise.all([
      restamp("quote", base.id, stamp, base),
      ...opens.map((viewedAt, i) =>
        this.views.create({
          paperworkType: "quote",
          paperworkId: base.id,
          viewedAt,
          viewerEmail: c.email,
          userAgent: i % 2 ? DEMO_UA_PHONE : DEMO_UA_DESKTOP,
          durationMs: 45_000 + i * 20_000,
        })
      ),
    ]).then(() => {});
    return { quote: { ...base, ...stamp } as Quote, after };
  }

  private async hr(userId: string, clock: Clock): Promise<number> {
    const D = this.data;
    const doc = new Map<string, HrDocument>();
    for (const [i, d] of D.hrDocuments.entries()) {
      const at = clock.at(-150 + i);
      doc.set(d.key, {
        id: crypto.randomUUID(),
        userId,
        name: d.name,
        label: d.label,
        category: d.category,
        kind: d.kind,
        type: "text",
        creds: false,
        contentHtml: d.html,
        pdfFileId: null,
        pdfName: null,
        fields: [],
        version: 1,
        createdAt: at,
        updatedAt: at,
        discardedAt: null,
      });
    }
    const dept = new Map<string, Department>();
    for (const d of D.departments) {
      const at = clock.at(-140);
      dept.set(d.key, {
        id: crypto.randomUUID(),
        userId,
        name: d.name,
        division: d.division,
        docIds: d.documents.map((k) => doc.get(k)!.id),
        systemIds: [],
        createdAt: at,
        updatedAt: at,
      });
    }
    const signature = demoSignatureDataUrl();
    const proofs: Proof[] = [];
    const hires: Hire[] = [];
    for (const h of D.hires) {
      const department = dept.get(h.department)!;
      const hireId = crypto.randomUUID();
      const printedName = `${h.firstName} ${h.lastName} (demo)`;
      const packet = mintPacket(department, [...doc.values()]);
      let lastDone: string | null = null;
      for (const done of h.done) {
        const d = doc.get(done.document)!;
        const at = clock.at(done.day, 20);
        const proof: Proof = {
          id: crypto.randomUUID(),
          userId,
          hireId,
          docId: d.id,
          docVersion: d.version,
          kind: d.kind,
          printedName,
          signaturePng: d.kind === "sign" ? signature : null,
          consentText:
            "Simulated for the demo account: no person signed or acknowledged this document.",
          ip: "demo",
          userAgent: "demo seed",
          at,
        };
        proofs.push(proof);
        const row = packet.find((p) => p.docId === d.id);
        if (row) {
          Object.assign(row, { done: true, doneAt: at, proofId: proof.id });
        }
        lastDone = at;
      }
      const all = packet.length > 0 && packet.every((p) => p.done);
      const invitedAt = clock.at(h.invited, 14);
      hires.push({
        id: hireId,
        userId,
        firstName: h.firstName,
        lastName: h.lastName,
        email: h.email,
        phone: "",
        departmentId: department.id,
        departmentName: department.name,
        startDate: clock.day(h.start),
        status: h.status,
        token: newToken(),
        // an unfinished packet's link stays open for the demo
        tokenExpiresAt: new Date(clock.now.getTime() + 30 * 86_400_000)
          .toISOString(),
        packet,
        systemIds: [],
        mail: {
          sentAt: invitedAt,
          openedAt: h.opened === undefined ? null : clock.at(h.opened, 15),
          remindedAt: null,
        },
        provisioning: [],
        createdAt: invitedAt,
        updatedAt: lastDone ?? invitedAt,
        signedAt: all ? lastDone : null,
        activeAt: h.status === "active" ? lastDone : null,
        offboardedAt: null,
      });
    }
    await Promise.all([
      this.hrDocs.putMany([...doc.values()]),
      this.depts.putMany([...dept.values()]),
      this.proofs.putMany(proofs),
      this.hires.putMany(hires),
    ]);
    return hires.length;
  }

  /**
   * `n` worker logins nobody else has, all from the numbers reserved for fiction (exchange 555,
   * line 0100–0199): the text service refuses every one of them on any deploy, so no demo worker
   * can ever be texted. Digits only, the form the worker store keys on.
   */
  private async freeWorkerPhones(n: number): Promise<string[]> {
    const out: string[] = [];
    for (const area of ["914", "845", "631", "516", "718"]) {
      const block = Array.from(
        { length: 100 },
        (_, i) => `${area}555${String(100 + i).padStart(4, "0")}`,
      ).slice(0, Math.max(n * 2, 40));
      const taken = await Promise.all(
        block.map((digits) => this.workers.findByPhone(digits)),
      );
      for (const [i, digits] of block.entries()) {
        if (!taken[i] && out.length < n) out.push(digits);
      }
      if (out.length >= n) return out;
    }
    throw new Error(
      "demo account: no fictional phone numbers are left for its workers",
    );
  }
}
