// REQ-1178 / REQ-1179 — Hans's brief of 2026-11-28 ("DocuMonster Demo Account Build Prompt"): "build
// a fully populated, reusable DocuMonster demo account … an account that feels like an active
// business, with connected customers, jobs, crews, documents, and activity", "Make the seed process
// repeatable without creating duplicate records", "Reset only this demo's records, and refresh
// dates so the account continues to look active", "Do not overwrite a real account or its data."
// The seeder against the real stores, on an in-memory KV.
import { assert, assertEquals, assertRejects } from "#std/assert";
import { getKv, resetKv } from "@core/data/kv/mod.ts";
import { demoMarkOf, isDemoAccount } from "@core/data/demo-account/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { BusinessAddressStore } from "@profile/domain/data/business-address-store/mod.ts";
import { BusinessInsuranceStore } from "@profile/domain/data/business-insurance-store/mod.ts";
import { TaxIdentityStore } from "@profile/domain/data/tax-identity-store/mod.ts";
import { PlanStore } from "@users/domain/data/plan-store/mod.ts";
import { FileStore } from "@files/domain/data/file-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { ChangeOrderStore } from "@paperwork/domain/data/change-order-store/mod.ts";
import { WorkOrderStore } from "@paperwork/domain/data/work-order-store/mod.ts";
import { ViewStore } from "@paperwork/domain/data/view-store/mod.ts";
import { computeMilestoneAmounts } from "@paperwork/domain/coordinators/send-signed-confirmation/mod.ts";
import {
  CrewStore,
  FieldTaskStore,
  FieldWorkerStore,
  TaskTypeStore,
} from "@field/domain/data/field-stores/mod.ts";
import {
  DepartmentStore,
  HireStore,
  HrDocumentStore,
  HrSettingsStore,
  ProofStore,
} from "@hr/domain/data/hr-stores/mod.ts";
import { ComputeDashboardStats } from "@analytics/domain/coordinators/compute-dashboard-stats/mod.ts";
import { AgentConversationStore } from "@agents/domain/data/agent-conversation-store/mod.ts";
import { smsTarget } from "@users/domain/business/normalize-phone/mod.ts";
import { sniffLogoImage } from "#quote-flow/logo-image.ts";
import {
  signInLanding,
  unansweredQuestions,
} from "#quote-flow/onboarding-questions.ts";
import {
  DEMO_DATASET as D,
  invoiceAmountCents,
  quoteTotalCents,
} from "@demo-account/domain/business/dataset/mod.ts";
import { DemoAccountInUse, NotADemoAccount, SeedDemoAccount } from "./mod.ts";

const EMAIL = "hello@documonster.com";
const NOW = new Date("2026-11-30T15:00:00.000Z");
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dayAt = (now: Date, offset: number) =>
  isoDay(
    new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + offset,
      ),
    ),
  );

async function fresh() {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  return new SeedDemoAccount();
}

async function all(userId: string) {
  const [
    customers,
    quotes,
    invoices,
    payments,
    changeOrders,
    workOrders,
    workers,
    crews,
    taskTypes,
    tasks,
    hrDocs,
    depts,
    hires,
    proofs,
  ] = await Promise.all([
    new CustomerStore().listByUser(userId),
    new QuoteStore().listByUser(userId),
    new InvoiceStore().listByUser(userId),
    new PaymentStore().listByUser(userId),
    new ChangeOrderStore().listByUser(userId),
    new WorkOrderStore().listByUser(userId),
    new FieldWorkerStore().listByUser(userId),
    new CrewStore().listByUser(userId),
    new TaskTypeStore().listByUser(userId),
    new FieldTaskStore().listByUser(userId),
    new HrDocumentStore().listByUser(userId),
    new DepartmentStore().listByUser(userId),
    new HireStore().listByUser(userId),
    new ProofStore().listByUser(userId),
  ]);
  const bySeq = <T extends { seq?: number }>(xs: T[]) =>
    [...xs].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  return {
    customers: bySeq(customers),
    quotes: bySeq(quotes),
    invoices: bySeq(invoices),
    payments,
    changeOrders: bySeq(changeOrders),
    workOrders: bySeq(workOrders),
    workers,
    crews,
    taskTypes,
    tasks,
    hrDocs,
    depts,
    hires,
    proofs,
  };
}

Deno.test("REQ-1179 provision — the demo address gets its account: Professor X, no phone, marked as a demo, and it lands on the dashboard, not in the welcome wizard", async () => {
  const seed = await fresh();
  const out = await seed.provision(EMAIL, NOW);
  assertEquals(out.created, true);
  const user = await new UserStore().get(out.userId);
  assertEquals([user.email, user.name, user.phoneNumber, user.language], [
    EMAIL,
    "Professor X",
    "",
    "en",
  ]);
  assertEquals(await isDemoAccount(user.id), true);
  assertEquals((await demoMarkOf(user.id))?.seeds, 1);

  const identity = await new BusinessIdentityStore().get(user.id);
  const address = await new BusinessAddressStore().get(user.id);
  const insurance = await new BusinessInsuranceStore().get(user.id);
  const plan = await new PlanStore().get(user.id);
  assertEquals(identity?.businessName, "Xavier’s School for Gifted Youngsters");
  assertEquals(identity?.websiteUrl, "https://xaviersschool.example");
  assertEquals([
    address?.street,
    address?.city,
    address?.state,
    address?.postal,
  ], ["1407 Graymalkin Lane", "Salem Center", "NY", "10560"]);
  assertEquals(
    (await new TaxIdentityStore().get(user.id))?.tinMasked?.endsWith("0000"),
    true,
    "the placeholder tax id, masked",
  );
  assertEquals([plan?.planId, plan?.status], ["assist", "active"]);
  assertEquals([plan?.customerId, plan?.dueId, plan?.subscriptionId], [
    undefined,
    undefined,
    undefined,
  ], "no CRM customer, due or billing behind the demo's plan");
  // the logo is a real image the documents can print
  const logo = await new FileStore().readOwnedBytes(
    identity!.logoFileId!,
    user.id,
  );
  assertEquals(sniffLogoImage(logo), "image/png");
  // every welcome question is answered: a sign-in goes straight to the dashboard
  assertEquals(
    unansweredQuestions({ user, identity, address, insurance, plan }),
    [],
  );
  assertEquals(
    signInLanding({ user, identity, address, insurance, plan }).startsWith(
      "/dashboard",
    ),
    true,
  );
});

Deno.test("REQ-1178 seed — the brief's records are in the product's own stores, numbered by its own sequences", async () => {
  const seed = await fresh();
  const { userId } = await seed.provision(EMAIL, NOW);
  const s = await all(userId);
  assertEquals(
    s.customers.map((c) => c.name).sort(),
    D.customers.map((c) => c.name).sort(),
    "the brief's fifteen customers",
  );
  assertEquals(
    s.customers.map((c) => c.number),
    D.customers.map((_, i) => `C-${String(i + 1).padStart(3, "0")}`),
  );
  // every sequence counts up with time, as a real account's does
  for (
    const [what, rows] of Object.entries({
      customers: s.customers,
      quotes: s.quotes,
      invoices: s.invoices,
      changeOrders: s.changeOrders,
      workOrders: s.workOrders,
    })
  ) {
    const made = rows.map((r) => r.createdAt);
    assertEquals(
      made,
      [...made].sort(),
      `${what}: numbered in the order they were made`,
    );
  }
  assertEquals(
    s.customers.every((c) => !c.phoneNumber && c.email?.endsWith(".example")),
    true,
    "no phone numbers; reserved addresses",
  );
  for (const c of D.customers) {
    const stored = s.customers.find((x) => x.name === c.name)!;
    assert(
      stored.notes?.includes(c.contactName) &&
        stored.notes?.includes(c.propertyName),
      `${c.name}: the contact and the property are on the record`,
    );
  }
  assertEquals(s.quotes.length, 15);
  assertEquals(
    s.quotes.map((q) => q.number),
    D.quotes.map((_, i) => `Q-${String(i + 1).padStart(3, "0")}`),
  );
  const count = (xs: string[]) =>
    xs.reduce<Record<string, number>>(
      (m, x) => (m[x] = (m[x] ?? 0) + 1, m),
      {},
    );
  assertEquals(count(s.quotes.map((q) => q.status ?? "")), {
    accepted: 10,
    sent: 1,
    viewed: 1,
    lost: 1,
    draft: 2,
  });
  assertEquals(
    s.invoices.length,
    24,
    "eighteen invoices in front of the customer or in draft, and six scheduled milestones",
  );
  assertEquals(s.invoices.filter((i) => i.status !== "scheduled").length, 18);
  assertEquals(s.changeOrders.length, 4);
  assertEquals(count(s.changeOrders.map((c) => c.status)), {
    approved: 2,
    pending: 2,
  });
  assertEquals(s.workOrders.length, 10);
  assertEquals(count(s.workOrders.map((w) => w.status)), {
    open: 3,
    in_progress: 3,
    done: 4,
  });
  assertEquals(
    s.workOrders.map((w) => w.number),
    D.workOrders.map((_, i) => `WO-${String(i + 1).padStart(3, "0")}`),
  );
  assertEquals([
    s.workers.length,
    s.crews.length,
    s.taskTypes.length,
    s.tasks.length,
  ], [17, 4, D.services.length, D.visits.length]);
  assertEquals([s.hrDocs.length, s.depts.length, s.hires.length], [8, 2, 5]);
  assertEquals(
    s.payments.length,
    D.invoices.reduce((n, i) => n + i.payments.length, 0),
  );
  assertEquals(
    s.payments.every((p) => p.reference?.startsWith("DEMO-")),
    true,
    "every payment is marked as demo data",
  );
});

Deno.test("REQ-1178 seed — the money reconciles in the stored records: balances, change orders, milestones", async () => {
  const seed = await fresh();
  const { userId } = await seed.provision(EMAIL, NOW);
  const s = await all(userId);
  const ids = seed.lastSeed!.ids;
  const quoteByKey = new Map(
    D.quotes.map((q) => [
      q.key,
      s.quotes.find((x) => x.id === ids.quotes[q.key])!,
    ]),
  );
  const invByKey = new Map(
    D.invoices.map((inv) => [
      inv.key,
      s.invoices.find((x) => x.id === ids.invoices[inv.key])!,
    ]),
  );
  for (const d of D.invoices) {
    const inv = invByKey.get(d.key)!;
    const paid = s.payments.filter((p) => p.invoiceId === inv.id).reduce(
      (n, p) => n + p.amount,
      0,
    );
    assertEquals(
      inv.amount,
      invoiceAmountCents(d, D),
      `${d.key}: the amount, with its approved change orders`,
    );
    assertEquals(
      paid,
      d.payments.reduce((n, p) => n + p.amountCents, 0),
      `${d.key}: its payments`,
    );
    assertEquals(
      inv.paidCents ?? 0,
      paid,
      `${d.key}: paidCents is the sum of its payments`,
    );
    if (d.kind === "paid") {
      assertEquals(
        [inv.status, paid],
        ["paid", inv.amount],
        `${d.key}: paid in full`,
      );
      assert(
        inv.paidAt && inv.paidMethods?.length,
        `${d.key}: when and how it was paid`,
      );
    }
    if (d.kind === "partially_paid") {
      assert(
        inv.status === "pending" && paid > 0 && paid < (inv.amount ?? 0),
        `${d.key}: partly paid leaves a balance`,
      );
    }
    if (d.kind === "unpaid" || d.kind === "overdue") {
      assertEquals([inv.status, paid], ["sent", 0], d.key);
    }
    if (d.kind === "overdue") {
      assert(inv.dueDate < isoDay(NOW), `${d.key}: past due`);
    }
    if (d.kind === "draft") {
      assertEquals([inv.status, inv.sentAt], ["draft", undefined], d.key);
    }
    if (d.kind === "scheduled") {
      assert(
        inv.status === "scheduled" && inv.scheduledFor! > isoDay(NOW),
        `${d.key}: a milestone still ahead`,
      );
    }
    if (d.quote) {
      assertEquals(
        inv.quoteId,
        quoteByKey.get(d.quote)!.id,
        `${d.key}: linked to its agreement`,
      );
    }
  }
  // every signed agreement is billed exactly as the product itself would bill it
  for (const d of D.quotes.filter((q) => q.status === "accepted")) {
    const q = quoteByKey.get(d.key)!;
    assertEquals(q.estimatedTotal, quoteTotalCents(d));
    const billed = D.invoices.filter((i) => i.quote === d.key).sort((a, b) =>
      a.installmentIndex! - b.installmentIndex!
    ).map((i) => i.amountCents);
    assertEquals(
      billed,
      computeMilestoneAmounts(q.estimatedTotal!, q.terms),
      `${d.key}: the milestones the product makes for "${d.paymentTerms}"`,
    );
    assert(
      q.acceptedAt && q.acceptedName?.includes("demo") && q.acceptedNotifiedAt,
      `${d.key}: a simulated signature, marked as demo, never billed twice`,
    );
  }
  // an approved change order is on its invoice as a published revision; a pending one is not
  for (const d of D.changeOrders) {
    const co = s.changeOrders.find((x) => x.id === ids.changeOrders[d.key])!;
    const inv = invByKey.get(d.invoice)!;
    assertEquals([co.invoiceId, co.deltaAmountCents, co.status], [
      inv.id,
      d.deltaCents,
      d.status,
    ]);
    assertEquals(co.quoteId, inv.quoteId, "it names its parent agreement");
    if (d.status === "approved") {
      assertEquals([inv.version, co.approvedName?.includes("demo")], [2, true]);
    }
  }
});

Deno.test("REQ-1178 seed — crews with their leaders, workers nobody can text, new hires at different stages with their paperwork", async () => {
  const seed = await fresh();
  const { userId } = await seed.provision(EMAIL, NOW);
  const s = await all(userId);
  for (const d of D.crews) {
    const crew = s.crews.find((c) => c.name === d.name)!;
    const foreman = s.workers.find((w) => w.id === crew.foremanId)!;
    assertEquals(
      foreman.name,
      D.workers.find((w) => w.key === d.foreman)!.name,
      `${d.name}: its team leader`,
    );
    assertEquals(foreman.role, "foreman");
    assertEquals(
      s.workers.filter((w) => w.crewId === crew.id).map((w) => w.name).sort(),
      d.members.map((k) => D.workers.find((w) => w.key === k)!.name).sort(),
    );
    assertEquals(crew.taskTypeIds.length, d.services.length);
  }
  assertEquals(
    new Set(s.workers.map((w) => w.phoneNumber)).size,
    17,
    "each worker's login is its own",
  );
  assertEquals(
    s.workers.every((w) => smsTarget(w.phoneNumber).ok === false),
    true,
    "every worker's number is a fictional one: no text can ever reach it",
  );
  for (const d of D.hires) {
    const hire = s.hires.find((h) =>
      h.firstName === d.firstName && h.lastName === d.lastName
    )!;
    assertEquals(
      [
        hire.status,
        hire.packet.filter((p) => p.done).length,
        hire.phone,
      ],
      [d.status, d.done.length, ""],
      d.key,
    );
    assertEquals(
      s.proofs.filter((p) => p.hireId === hire.id).length,
      d.done.length,
      `${d.key}: a proof for each document done`,
    );
    assertEquals(hire.startDate, dayAt(NOW, d.start));
  }
  assertEquals(
    s.hrDocs.every((doc) =>
      doc.type === "text" && doc.contentHtml.length > 400
    ),
    true,
    "documents with a body, not empty titles",
  );
  const settings = await new HrSettingsStore().find(userId);
  assertEquals(settings?.companyName, "Xavier’s School for Gifted Youngsters");
});

Deno.test("REQ-1178 seed — the dashboard's totals come from these records", async () => {
  const seed = await fresh();
  const { userId } = await seed.provision(EMAIL, NOW);
  const stats = await new ComputeDashboardStats(
    new CustomerStore(),
    new QuoteStore(),
    new InvoiceStore(),
    new PaymentStore(),
    new AgentConversationStore(),
  ).run(userId, NOW);
  assertEquals(stats.customers, 15);
  assertEquals(
    [stats.quotes.total, stats.quotes.accepted, stats.quotes.draft],
    [15, 10, 2],
  );
  assert(stats.invoices.overdue >= 1, "an overdue balance to review");
  assert(stats.invoices.paid >= 10);
  const received = D.invoices.flatMap((i) => i.payments).reduce(
    (n, p) => n + p.amountCents,
    0,
  );
  assertEquals(
    stats.payments.receivedYtdCents,
    received,
    "received this year is the sum of the simulated payments",
  );
});

Deno.test("REQ-1179 seed again — the same account, the same records, no duplicates; whatever was added in a demo is gone; sessions survive", async () => {
  const seed = await fresh();
  const { userId } = await seed.provision(EMAIL, NOW);
  const session = await new SessionStore().create(userId);
  const before = await all(userId);
  // a live demo adds a customer and a quote, then the account is reset
  const extra = await new CustomerStore().create(userId, { name: "Deadpool" });
  await new QuoteStore().create(userId, {
    customerId: extra.id,
    summary: "Chimichanga cart repair",
    lineItems: [{
      description: "Repair",
      quantity: 1,
      unit: "ea",
      price: 12000,
    }],
    estimatedTotal: 12000,
  });
  const again = await seed.seed(userId, NOW);
  const after = await all(userId);
  for (
    const k of [
      "customers",
      "quotes",
      "invoices",
      "payments",
      "changeOrders",
      "workOrders",
      "workers",
      "crews",
      "taskTypes",
      "tasks",
      "hrDocs",
      "depts",
      "hires",
      "proofs",
    ] as const
  ) {
    assertEquals(
      after[k].length,
      before[k].length,
      `${k}: the same count after a second seed`,
    );
  }
  assertEquals(
    after.customers.map((c) => c.number),
    before.customers.map((c) => c.number),
    "numbering starts over: C-001 … C-015 again",
  );
  assertEquals(after.customers.some((c) => c.name === "Deadpool"), false);
  assertEquals(
    after.invoices.map((i) => [i.number, i.amount, i.status]),
    before.invoices.map((i) => [i.number, i.amount, i.status]),
  );
  assertEquals((await demoMarkOf(userId))?.seeds, 2);
  const viewed = D.quotes.find((q) => q.status === "viewed")!;
  const opens = await new ViewStore().listByPaperwork(
    "quote",
    seed.lastSeed!.ids.quotes[viewed.key],
  );
  assertEquals(
    opens.length,
    3,
    "the quote the customer keeps opening has its three looks — not six after a second seed",
  );
  assertEquals(
    (await new ViewStore().list()).length,
    3 + D.quotes.filter((q) => q.status === "accepted").length,
    "no look survives from the records the reset cleared",
  );
  assertEquals(again.customers, 15);
  assertEquals(
    (await new SessionStore().get(session.id))?.userId,
    userId,
    "whoever is signed in stays signed in",
  );
  // signing in again finds the same account
  // a demo changed the owner's address and name: the reset puts the demo's own back
  await new UserStore().update(userId, {
    email: "someone@else.example",
    name: "Mojo",
  });
  await seed.seed(userId, NOW);
  const owner = await new UserStore().get(userId);
  assertEquals([owner.email, owner.name], [EMAIL, "Professor X"]);
  assertEquals(await seed.provision(EMAIL, NOW), { userId, created: false });
});

Deno.test("REQ-1179 dates follow the day of the seed: reset later and the account is as active as on day one", async () => {
  const seed = await fresh();
  const { userId } = await seed.provision(EMAIL, NOW);
  const later = new Date("2027-03-10T12:00:00.000Z");
  await seed.seed(userId, later);
  const s = await all(userId);
  const overdue = D.invoices.find((i) => i.kind === "overdue")!;
  const ids = seed.lastSeed!.ids;
  assertEquals(
    s.invoices.find((i) => i.id === ids.invoices[overdue.key])!.dueDate,
    dayAt(later, overdue.due),
  );
  const signed = D.quotes.find((q) => q.status === "accepted")!;
  assertEquals(
    s.quotes.find((q) => q.id === ids.quotes[signed.key])!.acceptedAt?.slice(
      0,
      10,
    ),
    dayAt(later, signed.accepted!),
  );
  assert(
    s.quotes.every((q) => q.createdAt <= later.toISOString()),
    "nothing is made in the future",
  );
  assert(
    s.payments.every((p) => p.receivedAt <= later.toISOString()),
    "no payment is received in the future",
  );
  assert(
    s.tasks.some((t) => t.date === dayAt(later, 0)),
    "work on today's schedule",
  );
});

Deno.test("REQ-1179 a real account is never seeded over: not by id, not by sitting on the demo address", async () => {
  const seed = await fresh();
  const users = new UserStore();
  const real = await users.create({ email: EMAIL, name: "A real person" });
  const customer = await new CustomerStore().create(real.id, {
    name: "A real customer",
  });
  await assertRejects(() => seed.seed(real.id, NOW), NotADemoAccount);
  await assertRejects(() => seed.provision(EMAIL, NOW), DemoAccountInUse);
  assertEquals(
    (await new CustomerStore().getOwned(customer.id, real.id)).name,
    "A real customer",
    "its records are untouched",
  );
  assertEquals(await isDemoAccount(real.id), false);
  assertEquals(
    (await (await getKv()).get(["user", real.id])).value !== null,
    true,
  );
});
