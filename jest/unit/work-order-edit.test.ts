/**
 * REQ-1266 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a work order can be
 * edited, every field, from its row. The pure half lives in
 * front-end/lib/work-order-edit.ts: the form starts from EVERY field the
 * create form sets (plus the completion date and the status), a customer
 * change drops a quote / invoice of the old customer, Save sends every field
 * (a blank clears it), and the server's "not your record" refusal is said in
 * words. The list's row carries the Edit control; the work order page edits
 * the same fields with the same form; the words exist in both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  workOrderEditForm,
  workOrderEditPayload,
  workOrderEditPickCustomer,
  workOrderEditProblems,
  workOrderEditRefusalKey,
} from "../../front-end/lib/work-order-edit";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const dict = (l: string) =>
  JSON.parse(read(`lang/${l}.json`)) as Record<string, string>;

const WO = {
  id: "wo-1",
  number: "WO-001",
  version: 1,
  url: "/wo/wo-1",
  status: "in_progress" as const,
  description: "Replace gutters",
  customerId: "c-1",
  quoteId: "q-1",
  invoiceId: "i-1",
  serviceAddress: "1 Elm St",
  scheduledFor: "2026-12-20",
  completedOn: "2026-12-21",
  assignee: "Crew A",
  notes: "Gate code 1234",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("REQ-1266 editing a work order", () => {
  test("REQ-1266 the form starts from every field the work order holds; missing ones are blank", () => {
    expect(workOrderEditForm(WO)).toEqual({
      description: "Replace gutters",
      customerId: "c-1",
      quoteId: "q-1",
      invoiceId: "i-1",
      serviceAddress: "1 Elm St",
      scheduledFor: "2026-12-20",
      completedOn: "2026-12-21",
      assignee: "Crew A",
      notes: "Gate code 1234",
      status: "in_progress",
    });
    expect(
      workOrderEditForm({
        ...WO,
        status: "open",
        customerId: undefined,
        quoteId: undefined,
        invoiceId: undefined,
        serviceAddress: undefined,
        scheduledFor: undefined,
        completedOn: undefined,
        assignee: undefined,
        notes: undefined,
      }),
    ).toEqual({
      description: "Replace gutters",
      customerId: "",
      quoteId: "",
      invoiceId: "",
      serviceAddress: "",
      scheduledFor: "",
      completedOn: "",
      assignee: "",
      notes: "",
      status: "open",
    });
  });

  test("REQ-1266 Save sends every field, trimmed; a blank clears it (it is sent as blank, never left out)", () => {
    const f = {
      ...workOrderEditForm(WO),
      description: "  Replace gutters and downspouts ",
      assignee: " Crew B ",
      notes: "",
      quoteId: "",
    };
    expect(workOrderEditPayload(f)).toEqual({
      description: "Replace gutters and downspouts",
      customerId: "c-1",
      quoteId: "",
      invoiceId: "i-1",
      serviceAddress: "1 Elm St",
      scheduledFor: "2026-12-20",
      completedOn: "2026-12-21",
      assignee: "Crew B",
      notes: "",
      status: "in_progress",
    });
  });

  test("REQ-1266 the description is required, with the create form's words", () => {
    expect(workOrderEditProblems(workOrderEditForm(WO))).toEqual({});
    expect(
      workOrderEditProblems({ ...workOrderEditForm(WO), description: "  " }),
    ).toEqual({ description: "workOrders.modal.errDescription" });
  });

  test("REQ-1266 picking another customer drops the old customer's quote and invoice and fills a blank address from the new one", () => {
    const lists = {
      quotes: [{ id: "q-1", customerId: "c-1" }, { id: "q-2", customerId: "c-2" }],
      invoices: [{ id: "i-1", customerId: "c-1" }],
      customers: [{ id: "c-2", address: "9 Oak Ave" }],
    };
    const f = workOrderEditForm(WO);
    expect(workOrderEditPickCustomer(f, "c-2", lists)).toEqual({
      ...f,
      customerId: "c-2",
      quoteId: "",
      invoiceId: "",
    });
    expect(
      workOrderEditPickCustomer({ ...f, serviceAddress: "" }, "c-2", lists)
        .serviceAddress,
    ).toBe("9 Oak Ave");
    // the same customer again keeps everything
    expect(workOrderEditPickCustomer(f, "c-1", lists)).toEqual(f);
  });

  test("REQ-1266 the server's refusal of another account's customer / quote / invoice is said in words", () => {
    for (const field of ["customerId", "quoteId", "invoiceId"]) {
      expect(workOrderEditRefusalKey({ reason: "not_found", field })).toBe(
        `workOrders.edit.err.${field}`,
      );
    }
    expect(workOrderEditRefusalKey({ reason: "invalid" })).toBeNull();
    expect(workOrderEditRefusalKey(null)).toBeNull();
  });

  test("REQ-1266 wiring: every row of the list carries Edit and opens the edit form; the work order page edits with the same form", () => {
    const list = read("front-end/islands/WorkOrdersPage.tsx");
    expect(list).toMatch(/data-cy="wo-row-edit"/);
    expect(list).toMatch(/<WorkOrderEditForm/);
    const page = read("front-end/islands/WorkOrderPage.tsx");
    expect(page).toMatch(/<WorkOrderEditForm/);
    const form = read("front-end/components/WorkOrderEditForm.tsx");
    for (
      const cy of [
        "wo-edit-form",
        "wo-edit-description",
        "wo-edit-customer",
        "wo-edit-quote",
        "wo-edit-invoice",
        "wo-edit-address",
        "wo-edit-scheduled",
        "wo-edit-completed",
        "wo-edit-assignee",
        "wo-edit-notes",
        "wo-edit-status",
        "wo-edit-save",
        "wo-edit-cancel",
      ]
    ) {
      expect(form).toContain(`data-cy="${cy}"`);
    }
    // one solid primary (Save), a ghost Cancel
    expect(form).toMatch(/class="btn--submit"[\s\S]*data-cy="wo-edit-save"/);
    expect(form).toMatch(/class="btn--cancel"[\s\S]*data-cy="wo-edit-cancel"/);
  });

  test("REQ-1266 the words exist in English and Spanish; Edit reads Edit / Editar", () => {
    const en = dict("en"), es = dict("es");
    expect([en["workOrders.detail.edit"], es["workOrders.detail.edit"]]).toEqual([
      "Edit",
      "Editar",
    ]);
    for (
      const k of [
        "workOrders.edit.title",
        "workOrders.edit.aria",
        "workOrders.edit.err.customerId",
        "workOrders.edit.err.quoteId",
        "workOrders.edit.err.invoiceId",
      ]
    ) {
      expect([k, typeof en[k], typeof es[k]]).toEqual([k, "string", "string"]);
      expect(en[k]).not.toEqual(es[k]);
    }
  });
});
