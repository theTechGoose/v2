/**
 * REQ-1249 — "need to be able to edit any object in this application" (REQ-1243): a draft batch's
 * invoice line. The line's Edit form lives in front-end/lib/field-batch-line-edit.ts (pure):
 * filled from the line, checked, sent with the row's key; a sent invoice's "Open invoice" goes to
 * the owner's editable invoice, a draft's to the customer's preview. Its words exist in both
 * dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  batchInvoiceHref,
  lineEditForm,
  lineEditPayload,
  lineEditProblem,
} from "../../front-end/lib/field-batch-line-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const line = {
  description: "Dec 11 — Lawn cut — 4601 Dick Pond Rd",
  service: "Lawn cut",
  price: 6500,
  taskId: "t1",
};

describe("REQ-1249 a draft batch line's Edit form", () => {
  test("REQ-1249 the form opens with what the line bills and its price", () => {
    expect(lineEditForm(line)).toEqual({ text: "Lawn cut", price: "65.00" });
    // a line written without structure: its whole description
    expect(lineEditForm({ description: "Spring cleanup", price: 12000 })).toEqual({ text: "Spring cleanup", price: "120.00" });
  });

  test("REQ-1249 a blank description or a bad price is named; a good form is sent with the row's key", () => {
    expect(lineEditProblem({ text: "  ", price: "10" })).toEqual({ field: "text", key: "field.lt.lineNeedText" });
    expect(lineEditProblem({ text: "Mow", price: "-1" })).toEqual({ field: "price", key: "field.tk.badPrice" });
    expect(lineEditProblem({ text: "Mow", price: "" })).toEqual({ field: "price", key: "field.tk.badPrice" });
    expect(lineEditProblem({ text: "Mow", price: "72.5" })).toBeNull();
    expect(lineEditPayload({ text: " Lawn cut + edging ", price: "72.5" }, line)).toEqual({
      key: "t1",
      description: "Lawn cut + edging",
      priceCents: 7250,
    });
    // a line with no task: its description is its key
    expect(lineEditPayload({ text: "Overhead", price: "5" }, { description: "Overhead", price: 500 }).key).toBe("Overhead");
  });

  test("REQ-1249 a sent invoice opens the owner's editable invoice; a draft opens the customer's preview", () => {
    expect(batchInvoiceHref({ id: "i1", status: "sent" })).toBe("/invoices?open=i1&edit=1");
    expect(batchInvoiceHref({ id: "i1", status: "paid" })).toBe("/invoices?open=i1&edit=1");
    expect(batchInvoiceHref({ id: "i1", status: "draft" })).toBe("/i/i1");
  });

  test("REQ-1249 every word of the line's Edit form exists in English and Spanish", () => {
    const keys = [
      "field.lt.editLine",
      "field.lt.editLineLabel",
      "field.lt.lineText",
      "field.lt.linePrice",
      "field.lt.lineNeedText",
      "field.lt.lineSaved",
      "field.lt.sentReadOnly",
      "field.tk.badPrice",
    ];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
    }
    expect(dict("en")["field.lt.editLine"]).toBe("Edit");
    expect(dict("es")["field.lt.editLine"]).toBe("Editar");
  });
});
