/**
 * REQ-1248 — "need to be able to edit any object in this application" (REQ-1243): a Task. The task
 * card's Edit form lives in front-end/lib/field-task-edit.ts (pure): filled with everything the
 * task was made with, checked box by box, sent as only what changed; a task on an invoice links to
 * the invoice's own edit form. Its words exist in both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  invoiceEditHref,
  taskEditForm,
  taskEditPayload,
  taskEditProblem,
} from "../../front-end/lib/field-task-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const oneOff = {
  customerId: "c1",
  taskTypeName: "Gutter clean",
  address: "4601 Dick Pond Rd",
  date: "2026-12-11",
  endDate: "2026-12-12",
  priceCents: 9000,
  workerId: "w1",
  crewIds: ["w2"],
  adminNote: "Gate code",
  oneOff: true as const,
};
const visit = {
  customerId: "c1",
  taskTypeName: "Lawn cut",
  address: "725 Frederick Rd",
  date: "2026-12-11",
  priceCents: 6500,
  workerId: "w1",
};

describe("REQ-1248 the task card's Edit form", () => {
  test("REQ-1248 the form opens filled with every field the task was made with", () => {
    expect(taskEditForm(oneOff)).toEqual({
      customerId: "c1",
      typeName: "Gutter clean",
      address: "4601 Dick Pond Rd",
      date: "2026-12-11",
      endDate: "2026-12-12",
      price: "90.00",
      workerId: "w1",
      crewIds: ["w2"],
      adminNote: "Gate code",
    });
    // a repeat visit's occurrence: one day, no note yet, no crew
    expect(taskEditForm(visit)).toEqual({
      customerId: "c1",
      typeName: "Lawn cut",
      address: "725 Frederick Rd",
      date: "2026-12-11",
      endDate: "",
      price: "65.00",
      workerId: "w1",
      crewIds: [],
      adminNote: "",
    });
  });

  test("REQ-1248 an untouched form sends nothing; each change is sent alone", () => {
    expect(taskEditPayload(taskEditForm(oneOff), oneOff)).toEqual({});
    expect(taskEditPayload(taskEditForm(visit), visit)).toEqual({});
    const f = taskEditForm(visit);
    expect(taskEditPayload({ ...f, customerId: "c2" }, visit)).toEqual({ customerId: "c2" });
    expect(taskEditPayload({ ...f, typeName: " Leaf cleanup " }, visit)).toEqual({ taskTypeName: "Leaf cleanup" });
    expect(taskEditPayload({ ...f, address: "" }, visit)).toEqual({ address: "" });
    expect(taskEditPayload({ ...f, date: "2026-12-14" }, visit)).toEqual({ date: "2026-12-14" });
    expect(taskEditPayload({ ...f, price: "70" }, visit)).toEqual({ priceCents: 7000 });
    expect(taskEditPayload({ ...f, workerId: "w3" }, visit)).toEqual({ workerId: "w3" });
    expect(taskEditPayload({ ...f, adminNote: " call first " }, visit)).toEqual({ adminNote: "call first" });
  });

  test("REQ-1248 a one-off's days go together, and one day clears the last day", () => {
    const f = taskEditForm(oneOff);
    expect(taskEditPayload({ ...f, date: "2026-12-12", endDate: "2026-12-14" }, oneOff)).toEqual({
      date: "2026-12-12",
      endDate: "2026-12-14",
    });
    expect(taskEditPayload({ ...f, endDate: "" }, oneOff)).toEqual({ date: "2026-12-11", endDate: null });
    expect(taskEditPayload({ ...f, crewIds: [] }, oneOff)).toEqual({ crewIds: [] });
    // the new worker is never also on the crew
    expect(taskEditPayload({ ...f, workerId: "w2" }, oneOff)).toEqual({ workerId: "w2", crewIds: [] });
  });

  test("REQ-1248 what cannot be saved is named box by box", () => {
    const f = taskEditForm(oneOff);
    expect(taskEditProblem(f, true)).toBeNull();
    expect(taskEditProblem({ ...f, customerId: "" }, true)).toEqual({ field: "customer", key: "field.tk.needCustomer" });
    expect(taskEditProblem({ ...f, typeName: "  " }, true)).toEqual({ field: "type", key: "field.tk.needType" });
    expect(taskEditProblem({ ...f, price: "abc" }, true)).toEqual({ field: "price", key: "field.tk.badPrice" });
    expect(taskEditProblem({ ...f, date: "" }, true)).toEqual({ field: "date", key: "field.tk.badDay" });
    expect(taskEditProblem({ ...f, workerId: "" }, true)).toEqual({ field: "worker", key: "field.tk.needWorker" });
    expect(taskEditProblem({ ...f, endDate: "2026-12-01" }, true)).toEqual({ field: "end", key: "field.tk.badEnd" });
    // a repeat visit's occurrence has no last day to check
    expect(taskEditProblem({ ...taskEditForm(visit), endDate: "2026-12-01" }, false)).toBeNull();
  });

  test("REQ-1248 a task on an invoice links to that invoice, opened in its edit form", () => {
    expect(invoiceEditHref("inv 1")).toBe("/invoices?open=inv%201&edit=1");
  });

  test("REQ-1248 every word of the Edit form and of the locked card exists in English and Spanish", () => {
    const keys = [
      "field.tk.edit",
      "field.tk.editTitle",
      "field.tk.editOccurrence",
      "field.tk.editSaved",
      "field.tk.badDay",
      "field.tk.lockedWhy",
      "field.tk.editInvoice",
      "field.tk.needCustomer",
      "field.tk.needType",
      "field.tk.badPrice",
      "field.tk.needWorker",
    ];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
    }
    expect(dict("en")["field.tk.edit"]).toBe("Edit");
    expect(dict("es")["field.tk.edit"]).toBe("Editar");
  });
});
