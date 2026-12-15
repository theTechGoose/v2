/**
 * REQ-1240 — Customers opens the customer page: the board of cards is gone, the new view is the only
 * view. Where `/customers` goes for each query and roster, the routes that no longer draw a board, the
 * left bar without "All customers", every link that opened a card, and what only the board could do
 * (Delete customer, the export) on the customer page.
 * REQ-1241 — a PDF button on every invoice row of the customer page.
 */
import * as fs from "fs";
import * as path from "path";
import {
  customerHref,
  customersEntry,
} from "../../front-end/lib/customers-home";
import { customerFixHref } from "../../front-end/lib/customer-card-edit";
import { urlFor } from "../../shared/documents/search";
import { compareForNav, firstForNav } from "../../shared/customers/nav-order";
import {
  customerNavRows,
  sameNameTags,
} from "../../front-end/lib/customer-nav";
import { printPdfPath } from "../../shared/documents/pay-qr";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const dict = (rel: string) => JSON.parse(read(rel)) as Record<string, string>;

describe("REQ-1240 where /customers goes", () => {
  test("?open=<id> is that customer's page — the old card links keep working", () => {
    expect(customersEntry("?open=abc")).toEqual({
      kind: "page",
      href: "/customers/abc",
    });
    expect(customersEntry("?open=a%2Fb")).toEqual({
      kind: "page",
      href: "/customers/a%2Fb",
    });
    // an open customer wins over the form
    expect(customersEntry("?new=1&open=abc")).toEqual({
      kind: "page",
      href: "/customers/abc",
    });
  });

  test("?new=1 is the customer form in the new view", () => {
    expect(customersEntry("?new=1")).toEqual({ kind: "new" });
    expect(customersEntry("?new=0")).toEqual({ kind: "roster" });
  });

  test("anything else reads the roster: no query, an empty ?open=, a chip link of the old board", () => {
    expect(customersEntry("")).toEqual({ kind: "roster" });
    expect(customersEntry("?open=")).toEqual({ kind: "roster" });
    expect(customersEntry("?segment=owes")).toEqual({ kind: "roster" });
  });

  test("a customer's page address carries the id escaped", () => {
    expect(customerHref("sj")).toBe("/customers/sj");
    expect(customerHref("a/b c")).toBe("/customers/a%2Fb%20c");
  });
});

describe("REQ-1240 the customer that opens is the left bar's first row — one order rule for both", () => {
  const roster = [
    { id: "tb", name: "Tom Bradley", balanceCents: 0 },
    { id: "cm", name: "Carlos Méndez", balanceCents: 640000, overdueCents: 0 },
    {
      id: "sj",
      name: "Sarah Johnson",
      balanceCents: 455000,
      overdueCents: 270000,
    },
    {
      id: "bp",
      name: "Bayside Property Mgmt",
      balanceCents: 158000,
      overdueCents: 158000,
    },
    { id: "ab", name: "Abe Credit", balanceCents: -5000 },
  ];

  test("most overdue, then most owed, then by name; a credit is nothing owed", () => {
    expect([...roster].sort(compareForNav).map((c) => c.id)).toEqual([
      "sj",
      "bp",
      "cm",
      "ab",
      "tb",
    ]);
    expect(firstForNav(roster)?.id).toBe("sj");
    expect(firstForNav(roster.slice(0, 2))?.id).toBe("cm");
    expect(firstForNav([roster[0], roster[4]])?.id).toBe("ab");
    expect(firstForNav([])).toBeNull();
  });

  test("the server's answer (firstForNav) is the row the left bar draws first, whatever the roster", () => {
    for (let n = 1; n <= roster.length; n++) {
      for (let from = 0; from + n <= roster.length; from++) {
        const cut = roster.slice(from, from + n);
        expect(firstForNav(cut)?.id).toBe(customerNavRows(cut)[0].id);
      }
    }
    expect(read("backend/src/analytics/entrypoints/clients-controller/mod.ts"))
      .toMatch(
        /@Get\("clients\/first"\)[\s\S]{0,400}firstForNav\(cards\)/,
      );
    expect(read("front-end/lib/customer-nav.ts")).toMatch(
      /\.sort\(compareForNav\)/,
    );
  });
});

describe("REQ-390 / REQ-1240 two customers with the same name are told apart in the left bar (the cards that did it are gone)", () => {
  const bobs = [
    {
      id: "a",
      name: "Bob",
      balanceCents: 0,
      number: "C-001",
      phoneNumber: "5125550142",
    },
    { id: "b", name: "bób ", balanceCents: 0, phoneNumber: "(512) 555-0177" },
    { id: "c", name: "BOB", balanceCents: 0, email: "bob@example.com" },
    { id: "d", name: "Bob", balanceCents: 0 },
    { id: "e", name: "Ana", balanceCents: 0, number: "C-009" },
  ];

  test("the tag: the customer's number, else the phone's last four, else the email; a name nobody shares gets none", () => {
    expect(Object.fromEntries(sameNameTags(bobs))).toEqual({
      a: "C-001",
      b: "···0177",
      c: "bob@example.com",
    });
    expect(sameNameTags([bobs[0], bobs[4]]).size).toBe(0);
  });

  test("the left bar's rows carry it and the bar draws it beside the name", () => {
    const rows = customerNavRows(bobs);
    expect(Object.fromEntries(rows.map((r) => [r.id, r.tag]))).toEqual({
      a: "C-001",
      b: "···0177",
      c: "bob@example.com",
      d: undefined,
      e: undefined,
    });
    const nav = read("front-end/components/CustomersNav.tsx");
    expect(nav).toMatch(/r\.tag &&[\s\S]{0,200}data-cy="nav-customer-tag"/);
    // the name still shortens with "…"; the tag never does
    expect(nav).toMatch(/\.cnav__tag\{flex:none/);
    // one rule: the board's old helper is the same function
    expect(read("front-end/lib/clients-display.ts")).toMatch(
      /export const cardDisambiguators = sameNameTags;/,
    );
  });
});

describe("REQ-565 / REQ-1240 the customer page's Quotes tab says what change orders added and lists them (the card that did it is gone)", () => {
  const ws = read("front-end/islands/CustomerWorkspace.tsx");

  test("a quote with approved change orders says what they added, from the customer's documents", () => {
    expect(ws).toMatch(/d\.kind === "quote" && d\.changeOrdersCents/);
    expect(ws).toMatch(
      /data-cy="cws-quote-incl"[\s\S]{0,200}clientsBoard\.doc\.inclChangeOrders[\s\S]{0,120}signedMoney\(/,
    );
    expect(ws).toMatch(/docs=\{ws\.customer\.documents\}/);
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      expect(dict["clientsBoard.doc.inclChangeOrders"]).toMatch(/\{amount\}/);
      expect(dict["clientsBoard.doc.change_order"]).toBeTruthy();
      for (const state of ["approved", "pending", "declined"]) {
        expect(dict[`clientsBoard.docState.${state}`]).toBeTruthy();
      }
    }
  });

  test("the Quotes tab lists the change orders, each opening its own page, with its signed amount", () => {
    expect(ws).toMatch(/d\.kind === "change_order"/);
    expect(ws).toMatch(
      /data-cy="cws-co-row"[\s\S]{0,200}<a href=\{d\.url\}>\{d\.number\}<\/a>/,
    );
    expect(ws).toMatch(/signedMoney\(d\.amountCents, lang\)/);
    // only the Quotes tab asks for them; the Overview's open quotes stay short
    expect(ws.match(/\bchangeOrders\n\s+lang=\{lang\}/g)?.length).toBe(1);
  });
});

describe("REQ-1240 no board is drawn or kept", () => {
  test("/customers and /clients are one route that redirects or draws the home — never the board", () => {
    const route = read("front-end/routes/clients/index.tsx");
    expect(route).not.toMatch(/ClientsPage|ClientsBoard|ClientSheet/);
    expect(route).toMatch(/customersEntry\(/);
    // one read however long the roster is — never every page of it
    // REQ-1240 REVISION (2026-12-15): the one read is made in process (lib/customers-ssr.ts) — as
    // `clientsClient.first(` over HTTP it failed on production and the route drew the home
    expect(route).toMatch(/firstCustomer\(/);
    expect(route).not.toMatch(/clientsClient\.first\(/);
    expect(route).not.toMatch(/allCustomerCards/);
    expect(route).toMatch(/status: 302/);
    expect(route).toMatch(/<CustomersHome/);
    // the customer page's shell: the Customers context, the minimal top bar, the scoped search
    expect(route).toMatch(/<DashSidebar active="customers"/);
    expect(route).toMatch(/minimal/);
    expect(route).toMatch(/searchScope=\{\{\}\}/);
    expect(read("front-end/routes/customers/index.tsx")).toMatch(
      /from "\.\.\/clients\/index\.tsx"/,
    );
  });

  test("the board's code is gone", () => {
    for (
      const rel of [
        "front-end/islands/ClientsPage.tsx",
        "front-end/islands/ClientsBoard.tsx",
        "front-end/components/ClientSheet.tsx",
        "front-end/components/ClientsSections.tsx",
      ]
    ) expect([rel, exists(rel)]).toEqual([rel, false]);
  });

  test("the left bar has no All customers row; New customer is the active row while its form is open", () => {
    const nav = read("front-end/components/CustomersNav.tsx");
    expect(nav).not.toMatch(/nav-customers-all/);
    expect(nav).not.toMatch(/customerWs\.nav\.all/);
    expect(nav).toMatch(/data-cy="nav-customers-new"/);
    expect(nav).toMatch(/onNew \? "nav-item--active" : ""/);
    for (const rel of ["lang/en.json", "lang/es.json"]) {
      expect(dict(rel)["customerWs.nav.all"]).toBeUndefined();
    }
  });
});

describe("REQ-1240 every link that opened a card opens the customer's page", () => {
  test("a customer search result", () => {
    expect(urlFor("customer", "abc")).toBe("/customers/abc");
    expect(urlFor("customer", "a b")).toBe("/customers/a%20b");
  });

  test("the send's add-a-contact fix link", () => {
    expect(customerFixHref("abc")).toBe("/customers/abc");
    expect(customerFixHref("a b")).toBe("/customers/a%20b");
    expect(customerFixHref(null)).toBe("/customers");
  });

  test("the Payments card's client link", () => {
    const src = read("front-end/islands/PaymentsPage.tsx");
    expect(src).not.toMatch(/\/clients\?open=/);
    expect(src).toMatch(
      /`\/customers\/\$\{encodeURIComponent\(p\.customerId\)\}`/,
    );
  });

  test("nothing in the app links to a card any more", () => {
    for (
      const rel of [
        "front-end/islands/InvoicesPage.tsx",
        "front-end/islands/PaymentsPage.tsx",
        "front-end/islands/CustomerWorkspace.tsx",
        "front-end/components/CustomersNav.tsx",
        "front-end/lib/customer-card-edit.ts",
        "shared/documents/search.ts",
      ]
    ) {
      expect([rel, /(customers|clients)\?open=\$\{/.test(read(rel))]).toEqual([
        rel,
        false,
      ]);
    }
  });
});

describe("REQ-1240 what only the board could do is on the customer page", () => {
  const ws = () => read("front-end/islands/CustomerWorkspace.tsx");

  test("More → Delete customer asks in the page, deletes, and opens the next customer", () => {
    expect(ws()).toMatch(/data-cy="cws-delete"/);
    expect(ws()).toMatch(/data-cy="cws-delete-yes"/);
    expect(ws()).toMatch(/data-cy="cws-delete-keep"/);
    expect(ws()).toMatch(/clientsClient\.delete\(/);
    expect(ws()).toMatch(/location\.assign\("\/customers"\)/);
  });

  test("More → Export customers is REQ-208's file", () => {
    expect(ws()).toMatch(/data-cy="cws-export"/);
    expect(ws()).toMatch(/href="\/api\/customers\/export\.csv"/);
  });

  test("both dictionaries carry every new string", () => {
    const keys = [
      "customerWs.act.delete",
      "customerWs.act.export",
      "customerWs.delete.ask",
      "customerWs.delete.yes",
      "customerWs.delete.keep",
      "customerWs.delete.error",
      "customerWs.deleted",
      "customerWs.home.empty.title",
      "customerWs.home.empty.body",
      "customerWs.home.new.title",
      "customerWs.home.new.body",
    ];
    for (const rel of ["lang/en.json", "lang/es.json"]) {
      const d = dict(rel);
      for (const k of keys) {
        expect([rel, k, typeof d[k]]).toEqual([rel, k, "string"]);
      }
    }
    expect(dict("lang/en.json")["customerWs.delete.ask"]).toContain("{name}");
    expect(dict("lang/es.json")["customerWs.delete.ask"]).toContain("{name}");
    expect(dict("lang/en.json")["customerWs.deleted"]).toContain("{name}");
    expect(dict("lang/es.json")["customerWs.deleted"]).toContain("{name}");
  });
});

describe("REQ-1241 a PDF button on every invoice row of the customer page", () => {
  test("the row's button is the invoice's print PDF, in a new tab", () => {
    const src = read("front-end/islands/CustomerWorkspace.tsx");
    expect(src).toMatch(/data-cy="cws-invoice-pdf"/);
    expect(src).toMatch(/href=\{printPdfPath\(i\.id\)\}/);
    const link = src.slice(src.indexOf('data-cy="cws-invoice-pdf"') - 200)
      .slice(0, 700);
    expect(link).toMatch(/target="_blank"/);
    expect(link).toMatch(/rel="noopener"/);
    expect(printPdfPath("inv-1")).toBe("/api/invoices/inv-1/print");
  });

  test("it is on every row — not inside the balance / no-balance branches", () => {
    const src = read("front-end/islands/CustomerWorkspace.tsx");
    const rowAct = src.slice(src.indexOf('<div class="cws-rowact">'));
    const pdfAt = rowAct.indexOf('data-cy="cws-invoice-pdf"');
    const branchAt = rowAct.indexOf("i.balanceCents > 0");
    expect(pdfAt).toBeGreaterThan(0);
    expect(pdfAt).toBeLessThan(branchAt);
  });

  test("named in both dictionaries, with the invoice's number for a screen reader", () => {
    for (const rel of ["lang/en.json", "lang/es.json"]) {
      const d = dict(rel);
      expect([rel, d["customerWs.act.pdf"]]).toEqual([rel, "PDF"]);
      expect(d["customerWs.act.pdfAria"]).toContain("{number}");
    }
  });
});
