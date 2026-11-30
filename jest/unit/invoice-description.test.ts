/**
 * REQ-1177 — Raphael, 2026-11-30: "allow me to add a description to any
 * invoice optionally". The New invoice form opens as service + price
 * (REQ-921); "+ Add a description" opens one optional box. Edit invoice has
 * the same box. The text is the invoice's `note`.
 */
import * as fs from "fs";
import * as path from "path";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const form = () => require("../../shared/documents/invoice-form");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
const es = JSON.parse(read("lang/es.json")) as Record<string, string>;

const BASE = {
  jobName: "Mowing",
  description: "",
  lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
  discountCents: 0,
  discountReason: "",
  taxRateBp: 0,
  netDays: 30,
  issuedDate: "2026-11-30",
  serviceAddress: "",
  paymentInstructions: "",
  billTo: {
    name: "Ann",
    businessName: "",
    email: "",
    phoneNumber: "",
    address: "",
  },
};

describe("REQ-1177 the new-invoice body carries the description as `note`", () => {
  it("REQ-1177 a typed description is posted trimmed, line breaks kept", () => {
    const { buildInvoiceBody } = form();
    const body = buildInvoiceBody(
      { ...BASE, note: "  Back yard only.\nGate code 1234  " },
      { requestId: "r-1", status: "draft" },
    );
    expect(body.note).toBe("Back yard only.\nGate code 1234");
    // it is not the line's text and not the legacy description
    expect(body).not.toHaveProperty("description");
    expect(body.lineItems).toEqual([{
      description: "Mowing",
      quantity: 1,
      price: 8000,
    }]);
  });

  it("REQ-1177 no description, or a blank one, posts no note", () => {
    const { buildInvoiceBody } = form();
    expect(buildInvoiceBody(BASE, { requestId: "r-2", status: "draft" })).not
      .toHaveProperty("note");
    expect(
      buildInvoiceBody({ ...BASE, note: "  \n " }, {
        requestId: "r-3",
        status: "draft",
      }),
    )
      .not.toHaveProperty("note");
  });

  it("REQ-1177 a quote-drawn invoice posts its note too", () => {
    const { buildInvoiceBody } = form();
    const body = buildInvoiceBody(
      {
        ...BASE,
        quoteId: "q1",
        lineItems: [],
        amountCents: 50000,
        note: "Final payment",
      },
      { requestId: "r-4", status: "draft" },
    );
    expect(body.quoteId).toBe("q1");
    expect(body.note).toBe("Final payment");
  });
});

describe("REQ-1177 the invoices island", () => {
  const inv = read("front-end/islands/InvoicesPage.tsx");

  it("REQ-1177 New invoice: the box exists only once '+ Add a description' was pressed", () => {
    expect(inv).toMatch(/data-cy="new-invoice-description-add"/);
    expect(inv).toMatch(/"invoicesPage\.new\.addDescription"/);
    // the box is rendered under the open flag, never unconditionally
    expect(inv).toMatch(
      /noteOpen\s*\?[\s\S]{0,900}data-cy="new-invoice-description"/,
    );
    expect(inv).toMatch(
      /data-cy="new-invoice-description"[\s\S]{0,400}maxLength=\{INVOICE_NOTE_MAX\}|maxLength=\{INVOICE_NOTE_MAX\}[\s\S]{0,400}data-cy="new-invoice-description"/,
    );
  });

  it("REQ-1177 New invoice posts what was typed as the form's note", () => {
    expect(inv).toMatch(/buildInvoiceBody\(\s*\{[\s\S]{0,900}\bnote,/);
  });

  it("REQ-1177 Edit invoice: the box starts from the invoice's own description and saves only a change", () => {
    expect(inv).toMatch(/noteDraft\(draft\)/);
    expect(inv).toMatch(/notePatch\(draft, editDesc\)/);
    expect(inv).toMatch(/data-cy="invoice-edit-description"/);
    // the old rule skipped an emptied box, so a description could never be removed
    expect(inv).not.toMatch(
      /if \(editDesc\.trim\(\)\) body\.description = editDesc\.trim\(\)/,
    );
  });

  it("REQ-1177 the owner's invoice detail shows the description", () => {
    expect(inv).toMatch(/data-cy="invoice-detail-note"/);
  });
});

describe("REQ-1177 both dictionaries", () => {
  it("REQ-1177 the add button and the box's label and placeholder, in English and Spanish", () => {
    expect(en["invoicesPage.new.addDescription"]).toBe("Add a description");
    expect(es["invoicesPage.new.addDescription"]).toBe(
      "Agregar una descripción",
    );
    expect(en["invoicesPage.new.description"]).toBe("Description (optional)");
    expect(es["invoicesPage.new.description"]).toBe("Descripción (opcional)");
    expect(en["invoicesPage.new.descriptionPlaceholder"]).toBeTruthy();
    expect(es["invoicesPage.new.descriptionPlaceholder"]).toBeTruthy();
    expect(en["invoicesPage.detail.description"]).toBe("Description");
    expect(es["invoicesPage.detail.description"]).toBe("Descripción");
  });
});
