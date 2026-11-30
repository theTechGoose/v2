/**
 * REQ-1178 — the demo account's dataset (Hans's brief of 2026-11-28, "Xavier's School for Gifted
 * Youngsters") is complete, internally consistent and reconciles to the cent.
 */
import { assert, assertEquals } from "#std/assert";
import type {
  DemoDataset,
  DemoInvoice,
  DemoQuote,
} from "../../../dto/dataset.ts";
import {
  agreedTotalCents,
  DEMO_DATASET,
  invoiceAmountCents,
  invoiceBalanceCents,
  invoicePaidCents,
  quoteTotalCents,
} from "./mod.ts";

const D: DemoDataset = DEMO_DATASET;

const by = <T extends { key: string }>(xs: T[]) =>
  new Map(xs.map((x) => [x.key, x]));
const count = <T>(xs: T[], f: (x: T) => boolean) => xs.filter(f).length;
const quoteOf = (k: string) => by(D.quotes).get(k)!;
const invoicesOf = (q: DemoQuote) =>
  D.invoices.filter((i) => i.quote === q.key).sort((a, b) =>
    (a.installmentIndex ?? 0) - (b.installmentIndex ?? 0)
  );
const dollars = (c: number) => c / 100;

/** every string anywhere in the dataset, with its path */
function strings(
  v: unknown,
  path = "$",
  out: [string, string][] = [],
): [string, string][] {
  if (typeof v === "string") out.push([path, v]);
  else if (Array.isArray(v)) {
    v.forEach((x, i) => strings(x, `${path}[${i}]`, out));
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      strings(x, `${path}.${k}`, out);
    }
  }
  return out;
}
function keysDeep(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      out.push(k);
      keysDeep(x, out);
    }
  }
  return out;
}
function numbersDeep(
  v: unknown,
  path = "$",
  out: [string, number][] = [],
): [string, number][] {
  if (typeof v === "number") out.push([path, v]);
  else if (Array.isArray(v)) {
    v.forEach((x, i) => numbersDeep(x, `${path}[${i}]`, out));
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      numbersDeep(x, `${path}.${k}`, out);
    }
  }
  return out;
}
const words = (html: string) =>
  html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length;

Deno.test("REQ-1178 the exact counts of every collection", () => {
  assertEquals(D.customers.length, 15);
  assert(
    D.services.length >= 10 && D.services.length <= 12,
    `services ${D.services.length}`,
  );
  assertEquals(D.workers.length, 17);
  assertEquals(D.crews.length, 4);
  assertEquals(D.quotes.length, 15);
  assertEquals(D.invoices.length, 24);
  assertEquals(count(D.invoices, (i) => i.kind !== "scheduled"), 18);
  assertEquals(D.changeOrders.length, 4);
  assertEquals(D.workOrders.length, 10);
  assert(
    D.visits.length >= 12 && D.visits.length <= 16,
    `visits ${D.visits.length}`,
  );
  assertEquals(D.hrDocuments.length, 8);
  assertEquals(D.departments.length, 2);
  assertEquals(D.hires.length, 5);
});

Deno.test("REQ-1178 every key is unique within its collection", () => {
  const cols = {
    customers: D.customers,
    services: D.services,
    workers: D.workers,
    crews: D.crews,
    quotes: D.quotes,
    invoices: D.invoices,
    changeOrders: D.changeOrders,
    workOrders: D.workOrders,
    visits: D.visits,
    hrDocuments: D.hrDocuments,
    departments: D.departments,
    hires: D.hires,
  };
  for (const [name, xs] of Object.entries(cols)) {
    const keys = xs.map((x) => x.key);
    assertEquals(new Set(keys).size, keys.length, `${name} has duplicate keys`);
    for (const k of keys) {
      assert(
        /^[a-z0-9]+(-[a-z0-9]+)*$/.test(k),
        `${name} key "${k}" is not kebab-case`,
      );
    }
  }
});

Deno.test("REQ-1178 every reference resolves", () => {
  const customers = by(D.customers),
    quotes = by(D.quotes),
    invoices = by(D.invoices),
    crews = by(D.crews);
  const services = by(D.services),
    workers = by(D.workers),
    docs = by(D.hrDocuments),
    depts = by(D.departments);
  for (const w of D.workers) {
    assert(crews.has(w.crew), `worker ${w.key} → crew ${w.crew}`);
  }
  for (const c of D.crews) {
    assert(workers.has(c.foreman), `crew ${c.key} foreman`);
    for (const m of c.members) {
      assert(workers.get(m)?.crew === c.key, `crew ${c.key} member ${m}`);
    }
    for (const s of c.services) {
      assert(services.has(s), `crew ${c.key} service ${s}`);
    }
  }
  for (const q of D.quotes) {
    assert(customers.has(q.customer), `quote ${q.key} customer`);
    if (q.crew) assert(crews.has(q.crew), `quote ${q.key} crew`);
  }
  for (const i of D.invoices) {
    assert(customers.has(i.customer), `invoice ${i.key} customer`);
    if (i.quote) {
      assert(quotes.has(i.quote), `invoice ${i.key} quote`);
      assertEquals(
        quotes.get(i.quote)!.customer,
        i.customer,
        `invoice ${i.key} customer = its quote's`,
      );
    }
  }
  for (const c of D.changeOrders) {
    assert(invoices.has(c.invoice), `change order ${c.key} invoice`);
  }
  for (const w of D.workOrders) {
    assert(
      customers.has(w.customer) && crews.has(w.crew),
      `work order ${w.key}`,
    );
    if (w.quote) {
      assertEquals(
        quotes.get(w.quote)?.customer,
        w.customer,
        `work order ${w.key} quote`,
      );
    }
    if (w.invoice) {
      assertEquals(
        invoices.get(w.invoice)?.customer,
        w.customer,
        `work order ${w.key} invoice`,
      );
    }
  }
  for (const v of D.visits) {
    assert(
      customers.has(v.customer) && crews.has(v.crew) && services.has(v.service),
      `visit ${v.key}`,
    );
    assert(
      crews.get(v.crew)!.services.includes(v.service),
      `visit ${v.key}: its crew does not do ${v.service}`,
    );
  }
  for (const d of D.departments) {
    for (const k of d.documents) {
      assert(docs.has(k), `department ${d.key} doc ${k}`);
    }
  }
  for (const h of D.hires) {
    assert(depts.has(h.department), `hire ${h.key} department`);
    for (const d of h.done) {
      assert(docs.has(d.document), `hire ${h.key} doc ${d.document}`);
    }
  }
});

Deno.test("REQ-1178 the business profile is the brief's", () => {
  const b = D.business;
  assertEquals(b.ownerName, "Professor X");
  assertEquals(b.businessName, "Xavier’s School for Gifted Youngsters");
  assertEquals(b.legalName, "Xavier’s School for Gifted Youngsters, LLC");
  assertEquals(
    b.description,
    "Property improvements, repairs, and facility maintenance for heroes, villains, and everyone in between.",
  );
  assertEquals([b.street, b.city, b.state, b.postal], [
    "1407 Graymalkin Lane",
    "Salem Center",
    "NY",
    "10560",
  ]);
  assertEquals(b.websiteUrl, "https://xaviersschool.example");
  assertEquals(b.taxId, "00-0000000");
  assertEquals(b.timezone, "America/New_York");
  assertEquals(b.zelleHandle, "payments@xaviersschool.example");
  assertEquals(b.insurancePolicyNumber, "DEMO-XS-1984");
  assertEquals(b.insuranceCoverageCents, 200_000_000);
  assert(b.insuranceExpires > 100, "insurance is current");
  assert(
    /demo/i.test(b.paymentInstructions) &&
      /simulat/i.test(b.paymentInstructions),
  );
  assert(b.checkMailTo.includes("1407 Graymalkin Lane"));
});

Deno.test("REQ-1178 the brief's 15 customer rows, verbatim and in order", () => {
  const rows = [
    ["wolverine", "Wolverine", "Logan", "Logan’s Cabin"],
    ["storm", "Storm", "Ororo Munroe", "Storm’s Garden Retreat"],
    ["jean-grey", "Jean Grey", "Jean Grey", "Phoenix House"],
    ["magneto", "Magneto", "Erik Lehnsherr", "Magneto’s Metalworks"],
    ["mystique", "Mystique", "Raven Darkhölme", "Raven’s Hideaway"],
    ["beast", "Beast", "Hank McCoy", "Beast’s Research Lab"],
    ["rogue", "Rogue", "Anna Marie", "Rogue’s Southern Retreat"],
    ["gambit", "Gambit", "Remy LeBeau", "Gambit’s Card Room"],
    ["captain-america", "Captain America", "Steve Rogers", "Liberty House"],
    ["black-widow", "Black Widow", "Natasha Romanoff", "Widow’s Safe House"],
    ["black-panther", "Black Panther", "T’Challa", "Wakandan Outreach Center"],
    [
      "doctor-strange",
      "Doctor Strange",
      "Stephen Strange",
      "Sanctum Renovation",
    ],
    ["scarlet-witch", "Scarlet Witch", "Wanda Maximoff", "Wanda’s Cottage"],
    ["loki", "Loki", "Loki", "The Trickster’s Townhouse"],
    ["doctor-doom", "Doctor Doom", "Victor von Doom", "Doom’s Castle Annex"],
  ];
  assertEquals(
    D.customers.map((c) => [c.key, c.name, c.contactName, c.propertyName]),
    rows,
  );
  for (const c of D.customers) {
    assert(
      c.street && c.city && /^[A-Z]{2}$/.test(c.state) && /^\d{5}$/.test(c.zip),
      `${c.key} address`,
    );
    assert(!/bleecker/i.test(c.street), `${c.key}: no real-world addresses`);
    assert(c.notes.length > 20 && c.notes.length < 320, `${c.key} note length`);
    assert(c.added >= -200 && c.added <= -1, `${c.key} added`);
  }
  for (const k of ["black-widow", "scarlet-witch", "loki"]) {
    assert(by(D.customers).get(k)!.added >= -6, `${k} is newly added`);
  }
  const seg = (k: string) => by(D.customers).get(k)!.segment;
  for (const k of ["magneto", "black-panther", "doctor-doom"]) {
    assertEquals(seg(k), "small_biz", k);
  }
  assertEquals(count(D.customers, (c) => c.segment === "homeowner"), 12);
  assertEquals(D.customers.filter((c) => c.vip).map((c) => c.key).sort(), [
    "doctor-doom",
    "magneto",
    "storm",
  ]);
});

Deno.test("REQ-1178 at least three Spanish notes, on customers who read Spanish", () => {
  const es = D.customers.filter((c) => c.language === "es");
  assert(es.length >= 3);
  for (const k of ["gambit", "black-widow", "scarlet-witch"]) {
    assert(es.some((c) => c.key === k), k);
  }
  const spanish = /\b(el|la|los|las|que|para|por|con|una|del)\b/;
  for (const c of es) {
    assert(spanish.test(c.notes), `${c.key}'s note reads as Spanish`);
  }
});

Deno.test("REQ-1178 the four crews with their leaders and members, verbatim", () => {
  const name = (k: string) => by(D.workers).get(k)!.name;
  const crews = D.crews.map((
    c,
  ) => [c.key, c.name, name(c.foreman), c.members.map(name)]);
  assertEquals(crews, [
    ["x-team", "X-Team Renovations", "Cyclops", [
      "Cyclops",
      "Iceman",
      "Colossus",
      "Nightcrawler",
      "Kitty Pryde",
    ]],
    ["armor", "Armor & Infrastructure", "Iron Man", [
      "Iron Man",
      "War Machine",
      "Vision",
      "Falcon",
    ]],
    [
      "neighborhood",
      "Neighborhood Repairs",
      "Spider-Man",
      ["Spider-Man", "Miles Morales", "Ms. Marvel", "Kate Bishop"],
    ],
    [
      "fantastic",
      "Fantastic Finishers",
      "Mr. Fantastic",
      ["Mr. Fantastic", "Invisible Woman", "Human Torch", "The Thing"],
    ],
  ]);
  for (const c of D.crews) {
    assert(/^#[0-9a-fA-F]{6}$/.test(c.color), `${c.key} colour`);
    assert(
      c.services.length >= 3 && c.services.length <= 5,
      `${c.key} services`,
    );
    for (const m of c.members) {
      assertEquals(
        by(D.workers).get(m)!.role,
        m === c.foreman ? "foreman" : "worker",
      );
    }
  }
  assertEquals(
    new Set(D.crews.map((c) => c.color.toLowerCase())).size,
    4,
    "distinct colours",
  );
  assertEquals(count(D.workers, (w) => w.language === "es"), 2);
  assertEquals(count(D.workers, (w) => w.role === "foreman"), 4);
});

Deno.test("REQ-1178 no phone number anywhere", () => {
  for (const k of keysDeep(D)) {
    assert(!/phone|mobile|cell|^tel/i.test(k), `field "${k}"`);
  }
  for (const [p, s] of strings(D)) {
    assert(!/\d{10}/.test(s), `${p}: a 10-digit run`);
    assert(
      !/\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/.test(s),
      `${p}: looks like a phone number`,
    );
  }
});

Deno.test("REQ-1178 every email is unique and on the reserved .example TLD", () => {
  const emails = strings(D).map(([, s]) => s).filter((s) => s.includes("@"));
  const all = [
    ...D.customers.map((c) => c.email),
    ...D.hires.map((h) => h.email),
    D.business.zelleHandle,
  ];
  for (const e of all) {
    assert(
      /^[a-z0-9.+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.example$/.test(e),
      `email ${e}`,
    );
  }
  assertEquals(new Set(all).size, all.length, "emails are unique");
  for (const s of emails) {
    for (const m of s.match(/[\w.+-]+@[\w.-]+/g) ?? []) {
      assert(m.endsWith(".example"), `stray email ${m}`);
    }
  }
});

Deno.test("REQ-1178 quote statuses: 10 accepted, 2 awaiting response, 1 lost, 2 drafts", () => {
  const st = (s: string) =>
    D.quotes.filter((q) => q.status === s).map((q) => q.customer).sort();
  assertEquals(
    D.quotes.map((q) => q.customer).sort(),
    D.customers.map((c) => c.key).sort(),
    "one quote each",
  );
  assertEquals(count(D.quotes, (q) => q.status === "accepted"), 10);
  assertEquals(st("viewed"), ["black-panther"]);
  assertEquals(st("sent"), ["doctor-strange"]);
  assertEquals(st("lost"), ["loki"]);
  assertEquals(st("draft"), ["black-widow", "scarlet-witch"]);
  const loki = D.quotes.find((q) => q.status === "lost")!;
  assert(loki.declined !== undefined && loki.declineReason && loki.declineNote);
  assertEquals(
    D.quotes.find((q) => q.customer === "black-panther")!.version,
    2,
  );
});

Deno.test("REQ-1178 the twelve jobs, their crews and states", () => {
  const jobs: Record<string, [string, string, string]> = {
    wolverine: ["neighborhood", "completed", "50/50"],
    storm: ["armor", "in_progress", "30/30/40"],
    "jean-grey": ["x-team", "completed", "Payment upon completion"],
    magneto: ["armor", "in_progress", "30/30/40"],
    mystique: ["x-team", "scheduled", "50/50"],
    beast: ["fantastic", "in_progress", "50/50"],
    rogue: ["x-team", "completed", "50/50"],
    gambit: ["fantastic", "completed", "Payment upon completion"],
    "captain-america": ["armor", "scheduled", "50/50"],
    "doctor-doom": ["x-team", "in_progress", "30/30/40"],
    "black-panther": ["armor", "awaiting_approval", "30/30/40"],
    "doctor-strange": ["neighborhood", "awaiting_approval", "50/50"],
  };
  const withJob = D.quotes.filter((q) => q.job);
  assertEquals(withJob.map((q) => q.customer).sort(), Object.keys(jobs).sort());
  for (const q of withJob) {
    assertEquals([q.crew, q.job, q.paymentTerms], jobs[q.customer], q.key);
    assert(
      q.start !== undefined && q.completion !== undefined &&
        q.start <= q.completion,
      `${q.key} dates`,
    );
    if (q.job === "completed") {
      assert(q.completion! < 0, `${q.key} completed in the past`);
    }
    if (q.job === "in_progress") {
      assert(q.start! < 0 && q.completion! > 0, `${q.key} in progress`);
    }
    if (q.job === "scheduled" || q.job === "awaiting_approval") {
      assert(q.start! > 0, `${q.key} starts ahead`);
    }
    assertEquals(
      q.status === "accepted",
      q.job !== "awaiting_approval",
      `${q.key}: accepted = a job under way`,
    );
  }
  const states = (s: string) => count(withJob, (q) => q.job === s);
  assertEquals([
    states("completed"),
    states("in_progress"),
    states("scheduled"),
    states("awaiting_approval"),
  ], [
    4,
    4,
    2,
    2,
  ]);
  for (const q of D.quotes.filter((q) => q.status !== "draft")) {
    assert(
      q.paymentTerms && q.duration && q.warranty,
      `${q.key} terms/duration/warranty`,
    );
    assert(
      /^(\d+(–\d+)? (day|days|week|weeks))$/.test(q.duration!),
      `${q.key} duration "${q.duration}"`,
    );
    assert(
      ["6 months", "1 year", "2 years"].includes(q.warranty!),
      `${q.key} warranty`,
    );
  }
});

Deno.test("REQ-1178 quotes have 3–7 realistic lines and totals fall in the brief's three bands", () => {
  const units = new Set(["sq ft", "lin ft", "ea", "hr", "day", "lot"]);
  let small = 0, medium = 0, large = 0;
  for (const q of D.quotes) {
    assert(
      q.lines.length >= 3 && q.lines.length <= 7,
      `${q.key} has ${q.lines.length} lines`,
    );
    for (const l of q.lines) {
      assert(units.has(l.unit), `${q.key} unit ${l.unit}`);
      assert(
        Number.isInteger(l.priceCents) && l.priceCents > 0 && l.quantity > 0,
        `${q.key} line`,
      );
      assert(l.description.length > 8, `${q.key} line description`);
    }
    const t = dollars(quoteTotalCents(q));
    assert(
      Number.isInteger(quoteTotalCents(q)),
      `${q.key} total is integer cents`,
    );
    if (t >= 350 && t <= 1500) small++;
    else if (t >= 3000 && t <= 12000) medium++;
    else if (t >= 20000 && t <= 45000) large++;
    else throw new Error(`${q.key} total $${t} is outside the bands`);
    if (q.paymentTerms === "50/50" || q.paymentTerms === "30/30/40") {
      assertEquals(
        quoteTotalCents(q) % 100,
        0,
        `${q.key} total is whole dollars`,
      );
    }
  }
  assert(
    small >= 3 && medium >= 5 && large >= 3,
    `bands ${small}/${medium}/${large}`,
  );
  assert(
    by(D.customers) && dollars(quoteTotalCents(
          D.quotes.find((q) => q.customer === "magneto")!,
        )) >= 20000,
  );
  assert(
    dollars(quoteTotalCents(
      D.quotes.find((q) => q.customer === "black-panther")!,
    )) >= 20000,
  );
});

Deno.test("REQ-1178 each accepted quote carries its full milestone set, summing exactly to its total", () => {
  const parts: Record<string, number> = {
    "50/50": 2,
    "30/30/40": 3,
    "Payment upon completion": 1,
  };
  for (const q of D.quotes) {
    const invs = invoicesOf(q);
    if (q.status !== "accepted") {
      assertEquals(
        invs.length,
        0,
        `${q.key} is not accepted and has no invoices`,
      );
      continue;
    }
    assertEquals(
      invs.length,
      parts[q.paymentTerms!],
      `${q.key} milestone count`,
    );
    assertEquals(
      invs.reduce((s, i) => s + i.amountCents, 0),
      quoteTotalCents(q),
      `${q.key} invoices sum`,
    );
    invs.forEach((inv, n) => {
      assertEquals([inv.installmentIndex, inv.installmentTotal], [
        n + 1,
        invs.length,
      ], `${inv.key} numbering`);
      assert(Number.isInteger(inv.amountCents) && inv.amountCents > 0);
    });
    if (q.paymentTerms === "30/30/40") {
      const t = quoteTotalCents(q);
      const p = Math.round((t * 30) / 100);
      assertEquals(
        invs.map((i) => i.amountCents),
        [p, p, t - 2 * p],
        `${q.key} split`,
      );
    }
    if (q.paymentTerms === "50/50") {
      assertEquals(
        invs[0].amountCents,
        quoteTotalCents(q) / 2,
        `${q.key} split`,
      );
    }
    // later milestones never run ahead of earlier ones
    for (let n = 1; n < invs.length; n++) {
      if (invs[n].kind !== "scheduled") {
        assert(invs[n - 1].kind !== "scheduled", `${invs[n].key} order`);
      }
    }
    for (const i of invs) {
      if (i.issued !== undefined) {
        assert(i.issued >= q.accepted!, `${i.key} issued after signing`);
      }
    }
    assert(invs.every((i) => i.label.length > 0));
  }
});

Deno.test("REQ-1178 invoice kinds: paid 10, unpaid 2, partially paid 3, overdue 1, draft 2, scheduled 6", () => {
  const k = (s: string) => count(D.invoices, (i) => i.kind === s);
  assertEquals(
    [
      k("paid"),
      k("unpaid"),
      k("partially_paid"),
      k("overdue"),
      k("draft"),
      k("scheduled"),
    ],
    [10, 2, 3, 1, 2, 6],
  );
  const standalone = D.invoices.filter((i) => !i.quote);
  assertEquals(standalone.map((i) => i.kind).sort(), [
    "draft",
    "draft",
    "paid",
  ]);
  for (const i of standalone) {
    assert(
      i.lines && i.lines.length > 0 && i.jobName && i.description,
      `${i.key} has its own lines`,
    );
    assertEquals(
      i.lines!.reduce((s, l) => s + l.quantity * l.priceCents, 0),
      i.amountCents,
      `${i.key} lines sum`,
    );
    assertEquals(i.installmentIndex, undefined);
  }
  const smoke = standalone.find((i) => i.kind === "paid")!;
  assertEquals([smoke.customer, smoke.amountCents], ["jean-grey", 35_000]);
  for (const i of D.invoices.filter((i) => i.quote)) {
    assert(i.installmentIndex && i.installmentTotal, i.key);
  }
});

Deno.test("REQ-1178 payments cover paid invoices exactly, partials strictly in between, others none", () => {
  const methods = new Set<string>();
  let twoPayments = 0;
  for (const i of D.invoices) {
    const amount = invoiceAmountCents(i, D), paid = invoicePaidCents(i);
    assertEquals(invoiceBalanceCents(i, D), amount - paid);
    for (const p of i.payments) {
      methods.add(p.method);
      assert(
        p.reference.startsWith("DEMO-"),
        `${i.key} reference ${p.reference}`,
      );
      assert(Number.isInteger(p.amountCents) && p.amountCents > 0);
      assert(
        i.issued !== undefined && p.received >= i.issued && p.received <= 0,
        `${i.key} payment date`,
      );
    }
    if (i.kind === "paid") {
      assertEquals(paid, amount, `${i.key} paid in full`);
      if (i.payments.length >= 2) twoPayments++;
    } else if (i.kind === "partially_paid") {
      assert(paid > 0 && paid < amount, `${i.key} partial`);
    } else assertEquals(i.payments.length, 0, `${i.key} has no payments`);
    if (i.kind === "scheduled") {
      assert(i.issued === undefined && i.due > 0, `${i.key} scheduled`);
    } else if (i.kind === "draft") {
      assertEquals(i.issued, undefined, `${i.key} draft`);
    } else {assert(
        i.issued !== undefined && i.issued <= 0 && i.due >= i.issued,
        `${i.key} issued`,
      );}
    if (i.kind === "unpaid") {
      assert(i.due >= 0, `${i.key} unpaid is not past due`);
    }
  }
  assert(methods.size >= 5, `payment methods ${[...methods]}`);
  assert(twoPayments >= 2, "some paid invoices have two payments");
  const refs = D.invoices.flatMap((i) => i.payments.map((p) => p.reference));
  assertEquals(
    new Set(refs).size,
    refs.length,
    "payment references are unique",
  );
});

Deno.test("REQ-1178 overdue and past-due balances are real", () => {
  const overdue = D.invoices.filter((i) => i.kind === "overdue");
  assertEquals(overdue.map((i) => i.customer), ["rogue"]);
  const gambit = D.invoices.find((i) => i.customer === "gambit" && i.quote)!;
  assertEquals(gambit.kind, "partially_paid");
  for (const i of [...overdue, gambit]) {
    assert(i.due < 0, `${i.key} is past due`);
    assert(invoiceBalanceCents(i, D) > 0, `${i.key} has a balance`);
  }
  const share = invoicePaidCents(gambit) / invoiceAmountCents(gambit, D);
  assert(share > 0.5 && share < 0.7, `gambit ~60 % paid (${share})`);
  for (
    const i of D.invoices.filter((i) =>
      i.kind === "partially_paid" && i.customer !== "gambit"
    )
  ) {
    assert(i.due >= 0, `${i.key} partial is not past due`);
  }
});

Deno.test("REQ-1178 change orders: 2 approved, 2 pending, approved ones change the totals", () => {
  const inv = by(D.invoices);
  const co = (s: string) =>
    D.changeOrders.filter((c) => c.status === s).map((
      c,
    ) => [inv.get(c.invoice)!.customer, c.deltaCents]).sort();
  assertEquals(co("approved"), [["doctor-doom", 385_000], [
    "magneto",
    220_000,
  ]]);
  assertEquals(co("pending"), [["beast", 115_000], ["storm", 98_000]]);
  const customers = by(D.customers);
  for (const c of D.changeOrders) {
    const i = inv.get(c.invoice)!;
    assert(i.kind !== "paid", `${c.key} is not on a paid invoice`);
    assert(c.description.length > 15);
    if (c.status === "approved") {
      assert(
        c.decided !== undefined && c.decided >= c.created && c.decided <= 0,
        `${c.key} decided`,
      );
      assertEquals(
        c.approvedName,
        `${customers.get(i.customer)!.contactName} (demo signature)`,
      );
      assertEquals(invoiceAmountCents(i, D), i.amountCents + c.deltaCents);
      assert(invoiceBalanceCents(i, D) > 0, `${c.key} leaves a balance`);
      const q = quoteOf(i.quote!);
      assertEquals(agreedTotalCents(q, D), quoteTotalCents(q) + c.deltaCents);
    } else {
      assertEquals(c.decided, undefined);
      assertEquals(c.approvedName, undefined);
      assertEquals(
        invoiceAmountCents(i, D),
        i.amountCents,
        "a pending change order does not count yet",
      );
    }
  }
  const storm = quoteOf(
    inv.get(D.changeOrders.find((c) => c.status === "pending")!.invoice)!
      .quote!,
  );
  assertEquals(agreedTotalCents(storm, D), quoteTotalCents(storm));
  const progress = D.changeOrders.filter((c) => c.status === "approved").map((
    c,
  ) => inv.get(c.invoice)!);
  for (const i of progress) {
    assertEquals([i.kind, i.installmentIndex, i.installmentTotal], [
      "partially_paid",
      2,
      3,
    ]);
  }
});

Deno.test("REQ-1178 work orders: 3 open, 3 in progress, 4 done; Doom ≥ 3; every crew ≥ 2", () => {
  const st = (s: string) => count(D.workOrders, (w) => w.status === s);
  assertEquals([st("open"), st("in_progress"), st("done")], [3, 3, 4]);
  assert(count(D.workOrders, (w) => w.customer === "doctor-doom") >= 3);
  for (const c of D.crews) {
    assert(
      count(D.workOrders, (w) => w.crew === c.key) >= 2,
      `${c.key} work orders`,
    );
  }
  for (const w of D.workOrders) {
    assert(w.description.length > 15 && w.notes.length > 10, `${w.key} text`);
    if (w.quote) {
      assertEquals(quoteOf(w.quote).crew, w.crew, `${w.key} crew = its job's`);
    }
    if (w.status === "open") {
      assert(w.scheduled > 0 && w.completed === undefined, w.key);
    }
    if (w.status === "in_progress") {
      assert(w.scheduled <= 0 && w.completed === undefined, w.key);
    }
    if (w.status === "done") {
      assert(
        w.completed !== undefined && w.completed < 0 &&
          w.scheduled <= w.completed,
        w.key,
      );
    }
  }
});

Deno.test("REQ-1178 visits: single days within ten days, on the live jobs", () => {
  const live = new Set(
    D.quotes.filter((q) => q.job === "in_progress" || q.job === "scheduled")
      .map((q) => q.customer),
  );
  for (const v of D.visits) {
    assert(live.has(v.customer), `${v.key} is on a live job`);
    assert(v.day >= -10 && v.day <= 10, `${v.key} day`);
    if (v.endDay !== undefined) {
      assert(v.endDay > v.day && v.endDay <= 10, `${v.key} endDay`);
    }
    assertEquals(
      v.status,
      v.day < 0 ? "complete" : "assigned",
      `${v.key} status`,
    );
    assert(Number.isInteger(v.priceCents) && v.priceCents >= 0);
    const q = D.quotes.find((q) => q.customer === v.customer)!;
    assertEquals(v.crew, q.crew, `${v.key} crew = the job's`);
  }
  assert(count(D.visits, (v) => v.day === 0) >= 2, "two visits today");
  assert(
    D.visits.some((v) =>
      v.customer === "doctor-doom" && v.endDay !== undefined
    ),
    "a multi-day Doom visit",
  );
  const priced = count(D.visits, (v) => v.priceCents > 0);
  assert(priced >= 2 && priced <= 3, `priced visits ${priced}`);
});

Deno.test("REQ-1178 dates are sane", () => {
  const customers = by(D.customers);
  for (const q of D.quotes) {
    assert(
      q.created >= customers.get(q.customer)!.added,
      `${q.key} created after the customer`,
    );
    assert(q.created <= 0);
    if (q.status === "draft") assertEquals(q.sent, undefined);
    else {assert(
        q.sent !== undefined && q.created <= q.sent && q.sent <= 0,
        `${q.key} sent`,
      );}
    if (q.status === "accepted") {
      assert(
        q.accepted !== undefined && q.sent! <= q.accepted && q.accepted <= 0,
      );
    } else assertEquals(q.accepted, undefined);
    if (q.status === "lost") {
      assert(
        q.declined !== undefined && q.sent! <= q.declined && q.declined <= 0,
      );
    }
    if (q.accepted !== undefined && q.start !== undefined) {
      assert(q.start >= q.accepted, `${q.key} starts after signing`);
    }
  }
  for (const [p, n] of numbersDeep(D)) {
    if (/Cents$|quantity$|version$|installment/.test(p)) continue;
    assert(Math.abs(n) <= 400, `${p} = ${n} is too far away`);
    assert(Number.isInteger(n), `${p} is a whole day`);
  }
});

Deno.test("REQ-1178 the eight HR documents, in the brief's order, are real short documents", () => {
  assertEquals(D.hrDocuments.map((d) => [d.key, d.name]), [
    ["better-mutant", "How to Be a Better Mutant"],
    ["nice-to-supervillains", "Being Nice to Supervillains"],
    ["powers-not-ppe", "Jobsite Safety: Powers Are Not PPE"],
    ["laser-vision", "No Laser Vision Without Supervisor Approval"],
    ["handbook", "The Xavier School Employee Handbook"],
    ["onboarding-checklist", "New Hero Onboarding Checklist"],
    ["equipment-signout", "Company Equipment Sign-Out Policy"],
    ["secret-identities", "Customer Privacy and Secret Identities"],
  ]);
  for (const d of D.hrDocuments) {
    const w = words(d.html);
    assert(w >= 120 && w <= 230, `${d.key} has ${w} words`);
    assert(
      !/<script|<style|<a\s|<img|<iframe|on\w+=/i.test(d.html),
      `${d.key} is inert`,
    );
    for (const tag of d.html.match(/<\/?([a-z0-9]+)/gi) ?? []) {
      assert(
        ["h2", "p", "ul", "li", "strong"].includes(
          tag.replace(/[</]/g, "").toLowerCase(),
        ),
        `${d.key} ${tag}`,
      );
    }
    assert(
      ["Training", "Safety", "Policy", "Onboarding"].includes(d.category),
      `${d.key} category`,
    );
    assert(d.label.length > 0 && d.label.length <= d.name.length + 10);
    assertEquals(
      d.kind,
      d.key === "handbook" || d.key === "equipment-signout" ? "sign" : "ack",
      d.key,
    );
  }
  const doc = by(D.hrDocuments);
  assert(
    doc.get("handbook")!.html.match(/<p>[^]*?<\/p>/)![0].includes(
      D.business.description,
    ),
    "handbook intro",
  );
  const checklist = doc.get("onboarding-checklist")!.html;
  assert(checklist.includes("<ul>"));
  assert(
    (checklist.match(/<li>/g) ?? []).length >= 6,
    "four brief items plus two",
  );
  for (const item of [/profile/i, /document/i, /training/i, /crew/i]) {
    assert(item.test(checklist), `${item}`);
  }
});

Deno.test("REQ-1178 departments and their packets", () => {
  assertEquals(
    D.departments.map((d) => [d.key, d.name, d.division, d.documents]),
    [
      ["field-crews", "Field Crews", "outbound", [
        "handbook",
        "onboarding-checklist",
        "powers-not-ppe",
        "laser-vision",
        "equipment-signout",
        "secret-identities",
      ]],
      ["office", "Office & Customer Care", "inbound", [
        "handbook",
        "onboarding-checklist",
        "nice-to-supervillains",
        "secret-identities",
        "better-mutant",
      ]],
    ],
  );
});

Deno.test("REQ-1178 hires: done ⊂ their packet in order, counts 3/0/2/6/6", () => {
  const depts = by(D.departments);
  assertEquals(
    D.hires.map((
      h,
    ) => [
      h.key,
      `${h.firstName} ${h.lastName}`,
      h.department,
      h.status,
      h.done.length,
    ]),
    [
      ["jubilee", "Jubilation Lee", "field-crews", "signing", 3],
      ["sunspot", "Roberto da Costa", "office", "opened", 0],
      ["thor", "Thor Odinson", "field-crews", "signing", 2],
      ["kitty", "Kitty Pryde", "field-crews", "active", 6],
      ["miles", "Miles Morales", "field-crews", "active", 6],
    ],
  );
  const h = by(D.hires);
  assertEquals([
    h.get("jubilee")!.start,
    h.get("sunspot")!.start,
    h.get("thor")!.start,
  ], [5, 12, -9]);
  assert(h.get("kitty")!.start === -60 && h.get("miles")!.start === -35);
  for (const hire of D.hires) {
    const packet = depts.get(hire.department)!.documents;
    assertEquals(
      hire.done.map((d) => d.document),
      packet.slice(0, hire.done.length),
      `${hire.key} packet order`,
    );
    if (hire.opened !== undefined) {
      assert(hire.opened >= hire.invited, `${hire.key} opened`);
    }
    let last = hire.opened ?? hire.invited;
    for (const d of hire.done) {
      assert(d.day >= last && d.day <= 0, `${hire.key} ${d.document} day`);
      last = d.day;
    }
    assert(hire.invited <= 0 && hire.note.length > 10);
    if (hire.status === "active") assertEquals(hire.done.length, packet.length);
  }
});

Deno.test("REQ-1178 a bilingual quote with Spanish on every line", () => {
  const bi = D.quotes.filter((q) => q.descriptionEs);
  assertEquals(bi.map((q) => q.customer), ["gambit"]);
  const g = bi[0];
  assert(g.jobNameEs && g.descriptionEs!.length > 40);
  for (const l of g.lines) {
    assert(l.descriptionEs && l.descriptionEs !== l.description, l.description);
  }
  assertEquals(by(D.customers).get("gambit")!.language, "es");
});

Deno.test("REQ-1178 the flagship: Doctor Doom's job is large, phased, staffed, billed in progress", () => {
  const q: DemoQuote = D.quotes.find((q) => q.customer === "doctor-doom")!;
  assert(q.lines.length >= 4);
  const total = dollars(quoteTotalCents(q));
  assert(total >= 40000 && total <= 45000, `doom total ${total}`);
  assertEquals(by(D.crews).get(q.crew!)!.members.length, 5);
  const invs: DemoInvoice[] = invoicesOf(q);
  assertEquals(invs.length, 3);
  assert(
    D.changeOrders.some((c) =>
      c.status === "approved" && invs.some((i) => i.key === c.invoice)
    ),
  );
  assert(count(D.workOrders, (w) => w.quote === q.key) >= 3);
  assert(agreedTotalCents(q, D) > quoteTotalCents(q));
});

Deno.test("REQ-1178 quote text fields are filled and jobName is three words or less", () => {
  for (const q of D.quotes) {
    assert(
      q.jobName.split(/\s+/).length <= 3,
      `${q.key} jobName "${q.jobName}"`,
    );
    assert(q.summary.length > 10 && q.description.length > 40, `${q.key} text`);
  }
  for (const s of D.services) {
    assert(s.name.length > 3 && s.description.length > 15, s.key);
  }
});
