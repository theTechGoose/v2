/**
 * REQ-1281 — Raphael, 2026-12-15: "on the customer view for invoices the open
 * button should be 'edit' the link should open it".
 *
 * On a customer's page, each invoice row's number opened the customer-facing
 * page (/i/<id>) and a paid row's only way into the invoice was a button
 * reading "Open". Now the number opens the invoice in the app and the row's
 * button reads "Edit" and opens its edit form — on every row that can be
 * edited (a cancelled invoice cannot).
 */
import * as fs from "fs";
import * as path from "path";
import { invoiceRowLinks } from "../../front-end/lib/customer-invoice-row";
import { detailStartMode } from "../../front-end/lib/invoice-card";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const search = (href: string) => new URL(href, "http://x").search;

describe("REQ-1281 the row's two links", () => {
  test("the number opens the invoice in the app, never the customer-facing page", () => {
    const l = invoiceRowLinks({ id: "inv-1", state: "sent" });
    expect(l.open).toBe("/invoices?open=inv-1");
    expect(l.open.startsWith("/i/")).toBe(false);
    expect(detailStartMode(search(l.open), false)).toBe("none");
  });

  test.each(["draft", "scheduled", "sent", "revised", "claimed", "paid"])(
    "a %s invoice's Edit opens its edit form",
    (state) => {
      const l = invoiceRowLinks({ id: "inv-1", state });
      expect(l.edit).toBe("/invoices?open=inv-1&edit=1");
      expect(detailStartMode(search(l.edit as string), false)).toBe("edit");
      expect(new URL(l.edit as string, "http://x").searchParams.get("open")).toBe("inv-1");
    },
  );

  test("a cancelled invoice has no Edit — its number still opens it", () => {
    expect(invoiceRowLinks({ id: "inv-1", state: "void" })).toEqual({
      open: "/invoices?open=inv-1",
      edit: null,
    });
    expect(invoiceRowLinks({ id: "inv-1", status: "void" }).edit).toBeNull();
  });

  test("an id is carried whole", () => {
    const l = invoiceRowLinks({ id: "a b&c", state: "sent" });
    expect(new URL(l.open, "http://x").searchParams.get("open")).toBe("a b&c");
    expect(new URL(l.edit as string, "http://x").searchParams.get("open")).toBe("a b&c");
  });
});

describe("REQ-1281 the customer page's invoice row", () => {
  const src = read("front-end/islands/CustomerWorkspace.tsx");
  const from = src.indexOf('data-cy="cws-invoice-row"');
  const to = src.indexOf('data-cy="cws-invoice-activity"');
  const row = src.slice(from, to);

  test("the row is found in the page", () => {
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
  });

  test("the number is the open link", () => {
    expect(row).toMatch(/<a\s+data-cy="cws-invoice-open"\s+href=\{links\.open\}/);
    expect(row).not.toMatch(/href=\{i\.url\}/);
  });

  test("the button reads Edit and is the edit link; no button reads Open", () => {
    expect(row).toContain('data-cy="cws-invoice-edit"');
    expect(row).toMatch(/href=\{links\.edit\}/);
    expect(row).toContain("customerWs.act.editShort");
    expect(row).not.toContain("customerWs.act.open");
  });

  test("Edit does not hang on what is owed — it is outside the unpaid/paid choice", () => {
    const choice = row.indexOf("i.balanceCents > 0");
    const edit = row.indexOf('data-cy="cws-invoice-edit"');
    expect(choice).toBeGreaterThan(0);
    // the unpaid branch holds Remind and Mark paid only
    const branch = row.slice(choice, row.indexOf("cws-mark-paid"));
    expect(branch).not.toContain("cws-invoice-edit");
    expect(edit).toBeGreaterThan(0);
    expect(row).toMatch(/links\.edit\s*&&/);
  });

  test("both languages say Edit, and name the invoice for a screen reader", () => {
    for (const f of ["lang/en.json", "lang/es.json"]) {
      const d = JSON.parse(read(f)) as Record<string, string>;
      expect(d["customerWs.act.editShort"]).toBe(f.includes("en.json") ? "Edit" : "Editar");
      expect(d["customerWs.act.editInvoiceAria"]).toContain("{number}");
      expect(d["customerWs.act.editInvoiceAria"]).toMatch(f.includes("en.json") ? /^Edit / : /^Editar /);
    }
  });
});
