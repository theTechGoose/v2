import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { GlobalSearch } from "./mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { ChangeOrderStore } from "@paperwork/domain/data/change-order-store/mod.ts";
import { WorkOrderStore } from "@paperwork/domain/data/work-order-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { EnsureSampleQuote } from "@agents/domain/coordinators/ensure-sample-quote/mod.ts";

function fresh() {
  const customers = new CustomerStore();
  const quotes = new QuoteStore();
  const invoices = new InvoiceStore();
  return {
    customers,
    quotes,
    invoices,
    flow: new GlobalSearch(
      customers,
      quotes,
      invoices,
      new ChangeOrderStore(),
      new WorkOrderStore(),
    ),
  };
}

Deno.test("global-search integration: empty query returns []", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { flow } = fresh();
  assertEquals(await flow.run("u-1", { q: "" }), []);
  assertEquals(await flow.run("u-1", { q: "  " }), []);
  await resetKv();
});

Deno.test("global-search integration: substring match across customer fields (case-insensitive)", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, flow } = fresh();
  await customers.create("u-1", {
    name: "Acme Roofing",
    email: "ops@acme.test",
    phoneNumber: "555-1234",
  });
  await customers.create("u-1", { name: "Beta Plumbing" });

  const byName = await flow.run("u-1", { q: "ACME" });
  const byEmail = await flow.run("u-1", { q: "ops@" });
  const byPhone = await flow.run("u-1", { q: "1234" });

  assertEquals(byName.length, 1);
  assertEquals(byName[0].label, "Acme Roofing");
  assertEquals(byEmail.length, 1);
  assertEquals(byEmail[0].label, "Acme Roofing");
  assertEquals(byPhone.length, 1);
  assertEquals(byPhone[0].label, "Acme Roofing");

  await resetKv();
});

Deno.test("global-search integration: type filter narrows the search to a single entity", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, quotes, flow } = fresh();
  await customers.create("u-1", { name: "Roofing pros" });
  await quotes.create("u-1", {
    summary: "Roofing job",
    lineItems: [],
    status: "sent",
  });

  const all = await flow.run("u-1", { q: "roofing" });
  const onlyQuote = await flow.run("u-1", { q: "roofing", type: "quote" });
  assertEquals(all.length, 2);
  assertEquals(onlyQuote.length, 1);
  assertEquals(onlyQuote[0].type, "quote");
  await resetKv();
});

Deno.test("global-search integration: per-user scoping — A's data never appears for B", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, flow } = fresh();
  await customers.create("u-1", { name: "Acme Roofing" });
  await customers.create("u-2", { name: "Acme Roofing" });

  const aHits = await flow.run("u-1", { q: "Acme" });
  const bHits = await flow.run("u-2", { q: "Acme" });
  assertEquals(aHits.length, 1);
  assertEquals(bHits.length, 1);
  assertEquals(aHits[0].id !== bHits[0].id, true);
  await resetKv();
});

Deno.test("global-search integration: limit caps results per type", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, flow } = fresh();
  for (let i = 0; i < 25; i++) {
    await customers.create("u-1", { name: `Acme ${i}` });
  }
  const out = await flow.run("u-1", { q: "Acme", limit: 5 });
  assertEquals(out.length, 5);
  await resetKv();
});

Deno.test("global-search integration: matches quote summary + invoice quote id", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { quotes, invoices, flow } = fresh();
  const q = await quotes.create("u-1", {
    summary: "Garage epoxy floor",
    lineItems: [],
  });
  const i = await invoices.create("u-1", {
    quoteId: q.id,
    dueDate: "2026-05-01",
    status: "pending",
  });
  const out = await flow.run("u-1", { q: "garage" });
  // Quote matches "garage", invoice does not (matches by quoteId/id only).
  assertEquals(out.find((r) => r.type === "quote")?.id, q.id);
  assertEquals(out.find((r) => r.type === "invoice"), undefined);
  // But searching by the invoice's own id finds it:
  const byInvoiceId = await flow.run("u-1", { q: i.id.slice(0, 8) });
  assertEquals(byInvoiceId.find((r) => r.type === "invoice")?.id, i.id);
  await resetKv();
});

/**
 * REQ-360 — Raphael: "fix every issue the demo found, loop until there are
 * none." Demo-loop cycle 1, issue m11: global search for "roof" listed the
 * onboarding sample as "Roof Shingle Replacement #9876481D $8,000.00 Draft"
 * next to the real Q-001. The sample is made the way onboarding makes it
 * (EnsureSampleQuote, a roofer's business name) on the real stores.
 */
Deno.test("REQ-360 m11: global search never returns the onboarding sample quote", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, quotes, flow } = fresh();
  const identity = new BusinessIdentityStore();
  await identity.upsert("u-1", { businessName: "Austin Roofing Co" });
  const made = await new EnsureSampleQuote(quotes, identity).run({
    userId: "u-1",
    language: "en",
  });
  const sample = await quotes.get(made.quoteId);
  const tom = await customers.create("u-1", { name: "Tom Reyes" });
  const real = await quotes.create("u-1", {
    summary: "Roof leak repair",
    jobName: "Roof Leak Repair",
    customerId: tom.id,
    lineItems: [],
    status: "sent",
  });

  const roof = await flow.run("u-1", { q: "roof" });
  assertEquals(roof.map((h) => h.id).includes(sample.id), false);
  assertEquals(roof.some((h) => h.id === real.id), true);
  assertEquals(roof.some((h) => h.number.startsWith("#")), false);
  assertEquals(await flow.run("u-1", { q: sample.jobName ?? "" }), []);
  assertEquals(
    await flow.run("u-1", { q: sample.id.slice(0, 8).toUpperCase() }),
    [],
  );
  await resetKv();
});

Deno.test("REQ-519 (demo cycle 3, M33) global-search integration: accent-blind and word-by-word — 'maria' and 'maria pena' find 'María José Peña'", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, flow } = fresh();
  await customers.create("u-1", { name: "María José Peña" });
  await customers.create("u-1", { name: "Bob Smith" });

  for (const q of ["maria", "pena", "maria pena", "MARÍA"]) {
    const hits = await flow.run("u-1", { q });
    assertEquals(hits.map((h) => h.label), ["María José Peña"], q);
  }
  assertEquals(await flow.run("u-1", { q: "maria smith" }), []);

  await resetKv();
});

/**
 * REQ-713 — Raphael: "fix every issue the demo found, loop until there are
 * none." Demo-loop cycle 5, issue m27: the Spanish topbar search showed
 * "INV-002 … Programada 2026-11-29" — the due date baked into `sub` as raw
 * ISO. A hit now carries its dates as typed fields for the client to spell
 * in the page language; `sub` holds no ISO date.
 */
Deno.test("REQ-713 m27 global-search integration: invoice and work-order dates are typed fields, never ISO text in sub", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, invoices, flow } = fresh();
  const workOrders = new WorkOrderStore();
  const searchFlow = new GlobalSearch(
    customers,
    new QuoteStore(),
    invoices,
    new ChangeOrderStore(),
    workOrders,
  );
  const ann = await customers.create("u-1", { name: "Ann Lee" });
  const due = await invoices.create("u-1", {
    customerId: ann.id,
    jobName: "Lawn care",
    dueDate: "2026-11-29T00:00:00.000Z",
    status: "pending",
  });
  const svc = await invoices.create("u-1", {
    customerId: ann.id,
    jobName: "Lawn care",
    dueDate: "2026-12-06",
    serviceDateFrom: "2026-11-20",
    serviceDateTo: "2026-11-22",
    status: "pending",
  });
  await workOrders.create("u-1", {
    customerId: ann.id,
    description: "Lawn care visit",
    scheduledFor: "2026-11-21",
  });

  const hits = await searchFlow.run("u-1", { q: "lawn" });
  const iso = /\d{4}-\d{2}-\d{2}/;
  for (const h of hits) assertEquals(iso.test(h.sub ?? ""), false, h.number);
  const byId = (id: string) => hits.find((h) => h.id === id)!;
  assertEquals(byId(due.id).dueDate, "2026-11-29");
  assertEquals(byId(svc.id).serviceFrom, "2026-11-20");
  assertEquals(byId(svc.id).serviceTo, "2026-11-22");
  assertEquals(
    hits.find((h) => h.type === "workOrder")?.scheduledFor,
    "2026-11-21",
  );
  await resetKv();
});

// REQ-1240: there is no sheet or card any more — a customer hit opens the customer's own page
Deno.test("REQ-799 / REQ-1240 global-search integration: a customer hit's url opens the customer's own page, not the roster", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const { customers, flow } = fresh();
  const c = await customers.create("u-1", { name: "Zelda Ortiz" });
  const hits = await flow.run("u-1", { q: "zelda" });
  const hit = hits.find((h) => h.type === "customer");
  assertEquals(hit?.url, `/customers/${encodeURIComponent(c.id)}`);
  await resetKv();
});
