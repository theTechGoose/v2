/**
 * REQ-1264 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a change order listed in
 * the invoice detail is edited there. Its Edit existed only on the back of a
 * flipped card; the detail panel — what a person opens — listed change orders
 * with no way to change one.
 */
import * as fs from "fs";
import * as path from "path";
import { coEditBody, coEditChanged, coEditProblem, coEditStart } from "../../front-end/lib/change-order-edit";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const CO = { id: "co-1", description: "Extra gate", deltaAmountCents: 15000, status: "pending" };

describe("REQ-1264 the change order's edit form", () => {
  test("starts from the change order: its words and its amount in dollars — a credit keeps its minus", () => {
    expect(coEditStart(CO)).toEqual({ description: "Extra gate", dollars: "150.00" });
    expect(coEditStart({ ...CO, deltaAmountCents: -2550 })).toEqual({ description: "Extra gate", dollars: "-25.50" });
  });

  test("what is sent: trimmed words and INTEGER CENTS", () => {
    expect(coEditBody({ description: "  Extra gate and latch ", dollars: "175.5" })).toEqual({ description: "Extra gate and latch", deltaAmountCents: 17550 });
    expect(coEditBody({ description: "Credit", dollars: "-19.99" })).toEqual({ description: "Credit", deltaAmountCents: -1999 });
  });

  test("no words, no amount, a zero or a non-number is stopped with the form's own words", () => {
    expect(coEditProblem({ description: " ", dollars: "10" })).toBe("invoicesPage.adjust.errCoFields");
    expect(coEditProblem({ description: "Gate", dollars: "" })).toBe("invoicesPage.adjust.errCoFields");
    expect(coEditProblem({ description: "Gate", dollars: "0" })).toBe("invoicesPage.adjust.errCoFields");
    expect(coEditProblem({ description: "Gate", dollars: "abc" })).toBe("invoicesPage.adjust.errCoFields");
    expect(coEditProblem({ description: "Gate", dollars: "-5" })).toBeNull();
    expect(coEditProblem({ description: "Gate", dollars: "150" })).toBeNull();
  });

  test("an untouched form is not a change (Save sends nothing, the customer is not asked again)", () => {
    expect(coEditChanged(CO, coEditStart(CO))).toBe(false);
    expect(coEditChanged(CO, { description: "Extra gate ", dollars: "150" })).toBe(false);
    expect(coEditChanged(CO, { description: "Extra gate", dollars: "151" })).toBe(true);
    expect(coEditChanged(CO, { description: "Extra gates", dollars: "150.00" })).toBe(true);
  });
});

describe("REQ-1264 wiring", () => {
  test("the detail's change order rows carry Edit, the form and the locked line", () => {
    const page = read("front-end/islands/InvoicesPage.tsx");
    for (const cy of ["invoice-detail-co-edit", "invoice-detail-co-form", "invoice-detail-co-desc", "invoice-detail-co-amount", "invoice-detail-co-save", "invoice-detail-co-locked"]) {
      expect(page).toContain(`data-cy="${cy}"`);
    }
    expect(page).toContain("coEditBody");
  });

  test("the words, in both languages", () => {
    const en = JSON.parse(read("lang/en.json"));
    const es = JSON.parse(read("lang/es.json"));
    expect(en["invoicesPage.adjust.coEdit"]).toBe("Edit");
    expect(es["invoicesPage.adjust.coEdit"]).toBe("Editar");
    expect(en["invoicesPage.adjust.coApprovedLocked"]).toBe("Approved by the customer — it can't be changed");
    expect(es["invoicesPage.adjust.coApprovedLocked"]).toBe("Aprobada por el cliente — no se puede cambiar");
    expect(en["invoicesPage.adjust.coEditHint"]).toBe("Saving sends it back to the customer for approval.");
    expect(es["invoicesPage.adjust.coEditHint"]).toBe("Al guardar vuelve al cliente para su aprobación.");
    expect(en["invoicesPage.adjust.coAmountLabel"]).toBe("Amount ($, minus for a credit)");
    expect(es["invoicesPage.adjust.coAmountLabel"]).toBe("Monto ($, con menos para un crédito)");
    expect(en["invoicesPage.adjust.coDescLabel"]).toBe("What changed");
    expect(es["invoicesPage.adjust.coDescLabel"]).toBe("Qué cambió");
  });
});
