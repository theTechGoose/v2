/**
 * REQ-1262 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — Edit invoice changes
 * EVERY field the invoice was made with: customer and bill-to, service
 * address and dates, discount and its reason, tax, issue date, terms and due
 * date, payment instructions, a scheduled invoice's send date. The pure part
 * lives in front-end/lib/invoice-edit-fields.ts.
 */
import * as fs from "fs";
import * as path from "path";
import {
  editMoreOf,
  editMorePatch,
  editMoreProblem,
  editTotals,
  pickEditCustomer,
  setEditTerms,
} from "../../front-end/lib/invoice-edit-fields";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const INV = {
  id: "inv-1",
  customerId: "cust-a",
  billTo: { id: "cust-a", name: "Ana Torres", businessName: "", email: "ana@example.com", phoneNumber: "5125550101", address: "1 Oak St" },
  serviceAddress: "9 Elm St",
  serviceDateFrom: "2026-12-01",
  serviceDateTo: "2026-12-03",
  discountCents: 500,
  discountReason: "Neighbor",
  taxRateBp: 825,
  issuedDate: "2026-12-05",
  netDays: 15,
  dueDate: "2026-12-20",
  paymentInstructions: "Zelle to 512-555-0101",
  scheduledFor: "2026-12-09T00:00:00.000Z",
  amount: 10283,
};

describe("REQ-1262 Edit invoice changes every field", () => {
  test("REQ-1262 the form starts from what the invoice holds", () => {
    const f = editMoreOf(INV);
    expect(f.customerId).toBe("cust-a");
    expect(f.billTo).toEqual({ name: "Ana Torres", businessName: "", email: "ana@example.com", phoneNumber: "5125550101", address: "1 Oak St" });
    expect([f.serviceAddress, f.serviceFrom, f.serviceTo]).toEqual(["9 Elm St", "2026-12-01", "2026-12-03"]);
    expect([f.discount, f.discountReason, f.taxRate]).toEqual(["5.00", "Neighbor", "8.25"]);
    expect([f.issuedDate, f.netDays, f.customTerms, f.dueDate]).toEqual(["2026-12-05", 15, false, "2026-12-20"]);
    expect(f.paymentInstructions).toBe("Zelle to 512-555-0101");
    expect(f.scheduledFor).toBe("2026-12-09");
  });

  test("REQ-1262 an invoice with none of them gives an empty form, and custom terms when only a due date is known", () => {
    const f = editMoreOf({ id: "x", dueDate: "2027-01-31" });
    expect(f.billTo).toEqual({ name: "", businessName: "", email: "", phoneNumber: "", address: "" });
    expect([f.discount, f.taxRate, f.issuedDate]).toEqual(["", "0", ""]);
    expect([f.customTerms, f.dueDate]).toEqual([true, "2027-01-31"]);
  });

  test("REQ-1262 an invoice with no bill-to of its own shows its customer's card — and an untouched form still sends nothing", () => {
    const bare = { id: "inv-2", customerId: "cust-a", dueDate: "2027-01-31" };
    const ana = { id: "cust-a", name: "Ana Torres", email: "ana@example.com", address: "1 Oak St" };
    const f = editMoreOf(bare, ana);
    expect(f.billTo).toEqual({ name: "Ana Torres", businessName: "", email: "ana@example.com", phoneNumber: "", address: "1 Oak St" });
    expect(editMorePatch(bare, f, { scheduled: false, customer: ana })).toEqual({});
    const p = editMorePatch(bare, { ...f, billTo: { ...f.billTo, email: "ana.t@example.com" } }, { scheduled: false, customer: ana });
    expect(p).toEqual({ billTo: { name: "Ana Torres", businessName: "", email: "ana.t@example.com", phoneNumber: "", address: "1 Oak St" } });
    // a snapshot on the invoice always wins over the card
    expect(editMoreOf(INV, { id: "cust-a", name: "Someone Else" }).billTo.name).toBe("Ana Torres");
  });

  test("REQ-1262 nothing changed → nothing is sent", () => {
    expect(editMorePatch(INV, editMoreOf(INV), { scheduled: true })).toEqual({});
  });

  test("REQ-1262 each changed field is sent, and only it", () => {
    const base = editMoreOf(INV);
    expect(editMorePatch(INV, { ...base, serviceAddress: " 12 Pine Rd " }, { scheduled: false })).toEqual({ serviceAddress: "12 Pine Rd" });
    expect(editMorePatch(INV, { ...base, serviceFrom: "2026-12-02", serviceTo: "" }, { scheduled: false }))
      .toEqual({ serviceDateFrom: "2026-12-02", serviceDateTo: "" });
    expect(editMorePatch(INV, { ...base, discount: "12.50" }, { scheduled: false })).toEqual({ discountCents: 1250, discountReason: "Neighbor" });
    expect(editMorePatch(INV, { ...base, discount: "", discountReason: "" }, { scheduled: false })).toEqual({ discountCents: 0, discountReason: "" });
    expect(editMorePatch(INV, { ...base, taxRate: "0" }, { scheduled: false })).toEqual({ taxRateBp: 0 });
    expect(editMorePatch(INV, { ...base, paymentInstructions: "Check" }, { scheduled: false })).toEqual({ paymentInstructions: "Check" });
    expect(editMorePatch(INV, { ...base, issuedDate: "2026-12-06" }, { scheduled: false })).toEqual({ issuedDate: "2026-12-06" });
    expect(editMorePatch(INV, { ...base, dueDate: "2026-12-28", customTerms: true }, { scheduled: false })).toEqual({ dueDate: "2026-12-28" });
  });

  test("REQ-1262 the send date goes only for a scheduled invoice", () => {
    const moved = { ...editMoreOf(INV), scheduledFor: "2026-12-15" };
    expect(editMorePatch(INV, moved, { scheduled: true })).toEqual({ scheduledFor: "2026-12-15" });
    expect(editMorePatch(INV, moved, { scheduled: false })).toEqual({});
  });

  test("REQ-1262 a bill-to change sends the whole snapshot, keeping what the form does not show", () => {
    const f = editMoreOf(INV);
    const p = editMorePatch(INV, { ...f, billTo: { ...f.billTo, email: " ana.t@example.com " } }, { scheduled: false });
    expect(p).toEqual({
      billTo: { id: "cust-a", name: "Ana Torres", businessName: "", email: "ana.t@example.com", phoneNumber: "5125550101", address: "1 Oak St" },
    });
  });

  test("REQ-1262 picking another customer moves the invoice to them and fills bill-to from their card", () => {
    const f = pickEditCustomer(editMoreOf(INV), { id: "cust-b", name: "Luis Vega", businessName: "Vega LLC", email: "luis@example.com", phoneNumber: "5125550102", address: "4 Ash Ave" });
    expect(f.customerId).toBe("cust-b");
    expect(f.billTo.name).toBe("Luis Vega");
    expect(f.billTo.businessName).toBe("Vega LLC");
    const p = editMorePatch(INV, f, { scheduled: false });
    expect(p.customerId).toBe("cust-b");
    expect((p.billTo as { name: string; id?: string }).name).toBe("Luis Vega");
    // the old customer's id never rides along in the new snapshot
    expect((p.billTo as { id?: string }).id).toBe("cust-b");
  });

  test("REQ-1262 picking terms moves the due date from the issue date; Custom keeps the typed date", () => {
    const f = editMoreOf(INV);
    const net30 = setEditTerms(f, "30");
    expect([net30.netDays, net30.customTerms, net30.dueDate]).toEqual([30, false, "2027-01-04"]);
    expect(editMorePatch(INV, net30, { scheduled: false })).toEqual({ netDays: 30, dueDate: "2027-01-04" });
    const custom = setEditTerms(f, "custom");
    expect([custom.customTerms, custom.dueDate]).toEqual([true, "2026-12-20"]);
  });

  test("REQ-1262 the total follows the lines, the discount and the tax", () => {
    const f = { ...editMoreOf(INV), discount: "10", taxRate: "10" };
    const t = editTotals([{ description: "Mowing", quantity: 2, price: 5000 }], f, 0);
    expect([t.subtotalCents, t.discountCents, t.taxCents, t.totalCents]).toEqual([10000, 1000, 900, 9900]);
    // no lines: the amount on file is the base
    const t2 = editTotals([], f, 8000);
    expect([t2.subtotalCents, t2.totalCents]).toEqual([8000, 7700]);
  });

  test("REQ-1262 what stops a save, each with its own words", () => {
    const f = editMoreOf(INV);
    expect(editMoreProblem(f, 10000)).toBeNull();
    expect(editMoreProblem({ ...f, billTo: { ...f.billTo, email: "ana@" } }, 10000)).toBe("customer.invalidEmail");
    expect(editMoreProblem({ ...f, dueDate: "2026-12-01" }, 10000)).toBe("invoicesPage.detail.errDueBeforeIssued");
    expect(editMoreProblem({ ...f, serviceTo: "2026-11-30" }, 10000)).toBe("invoicesPage.detail.errServiceDates");
    expect(editMoreProblem({ ...f, discount: "150" }, 10000)).toBe("invoicesPage.detail.errDiscountTooBig");
    expect(editMoreProblem({ ...f, taxRate: "120" }, 10000)).toBe("invoicesPage.detail.errTaxRate");
    for (const key of ["invoicesPage.detail.errDueBeforeIssued", "invoicesPage.detail.errServiceDates", "invoicesPage.detail.errDiscountTooBig", "invoicesPage.detail.errTaxRate", "invoicesPage.detail.customer", "invoicesPage.detail.moreTitle", "invoicesPage.detail.qty"]) {
      expect(dict("en")[key]).toBeTruthy();
      expect(dict("es")[key]).toBeTruthy();
      expect(dict("es")[key]).not.toBe(dict("en")[key]);
    }
  });
});

describe("REQ-1262 REVISION: the form's totals read like every other amount", () => {
  test("the totals box uses the page's money format — $3,590.00, not $3590.00", () => {
    const fs = require("fs");
    const path = require("path");
    const src = fs.readFileSync(path.resolve(__dirname, "../../front-end/components/InvoiceEditMore.tsx"), "utf8");
    expect(src).toContain("fmtMoneyExact");
    expect(src).not.toMatch(/`\$\$\{centsToDollars\(/);
  });
});
