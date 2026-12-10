/**
 * REQ-1221 — the client's issue sheet, 12/2/2026: "add description of the
 * service, but when its printed is not showing." / "Add a service and with
 * its own description, add another service and its own description. Each
 * service should have their own description."
 *
 * Each invoice line carries its own optional description (`details` — never
 * `description`, which is the service's NAME since REQ-921). Picking a
 * catalogue service fills it from the catalogue; the owner may change or
 * clear it for this invoice alone. Pure helpers here:
 *   shared/documents/service-lines.ts — the form's rows
 *   shared/documents/line-details.ts — the stored text, cleaned and capped
 *   shared/documents/invoice-form.ts — the POST body
 *   shared/quote-flow/* — what /i reads off the projection
 */
import * as fs from "fs";
import * as path from "path";

/* eslint-disable @typescript-eslint/no-var-requires */
const lines = () => require("../../shared/documents/service-lines");
const details = () => require("../../shared/documents/line-details");
const form = () => require("../../shared/documents/invoice-form");
const pub = () => require("../../shared/quote-flow/public-doc-state");
const tr = () => require("../../shared/quote-flow/quote-translations");
/* eslint-enable @typescript-eslint/no-var-requires */

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const CATALOG = [
  { id: "t1", name: "Lawn mowing", description: "Front and back, clippings bagged." },
  { id: "t2", name: "Edging", description: "  Walks and driveway.  " },
  { id: "t3", name: "Leaf pickup" },
];

describe("REQ-1221 a line's own description", () => {
  it("REQ-1221 picking a catalogue service carries its description onto the row; a service without one leaves it empty", () => {
    const { pickService, emptyServiceRow } = lines();
    const row = pickService({ ...emptyServiceRow(), price: "60" }, "t1", CATALOG);
    expect(row).toEqual({
      serviceId: "t1",
      name: "Lawn mowing",
      details: "Front and back, clippings bagged.",
      price: "60",
    });
    expect(pickService(row, "t2", CATALOG).details).toBe("Walks and driveway.");
    expect(pickService(row, "t3", CATALOG).details).toBe("");
    expect(pickService(row, "", CATALOG).details).toBe("");
    expect(emptyServiceRow().details).toBe("");
  });

  it("REQ-1221 editing a row's description changes that row only — never the catalogue, never another row", () => {
    const { pickService, emptyServiceRow, setRowDetails } = lines();
    const before = JSON.stringify(CATALOG);
    const a = pickService(emptyServiceRow(), "t1", CATALOG);
    const b = pickService(emptyServiceRow(), "t2", CATALOG);
    const a2 = setRowDetails(a, "Front only this time.");
    expect(a2.details).toBe("Front only this time.");
    expect(a.details).toBe("Front and back, clippings bagged.");
    expect(b.details).toBe("Walks and driveway.");
    expect(JSON.stringify(CATALOG)).toBe(before);
    // cleared for this invoice
    expect(setRowDetails(a, "").details).toBe("");
  });

  it("REQ-1221 two services → two lines, each with its own description; a cleared one carries none", () => {
    const { serviceRowsToLines } = lines();
    expect(serviceRowsToLines([
      { serviceId: "t1", name: "Lawn mowing", details: " Front and back. ", price: "60" },
      { serviceId: "t2", name: "Edging", details: "Walks and driveway.", price: "30" },
      { serviceId: "t3", name: "Leaf pickup", details: "   ", price: "15" },
    ])).toEqual([
      { description: "Lawn mowing", details: "Front and back.", quantity: 1, price: 6000 },
      { description: "Edging", details: "Walks and driveway.", quantity: 1, price: 3000 },
      { description: "Leaf pickup", quantity: 1, price: 1500 },
    ]);
  });

  it("REQ-1221 the New invoice POST body keeps each line's description", () => {
    const { buildInvoiceBody } = form();
    const body = buildInvoiceBody({
      jobName: "Lawn mowing, Edging",
      description: "",
      lineItems: [
        { description: "Lawn mowing", details: "Front and back.", quantity: 1, price: 6000 },
        { description: "Edging", quantity: 1, price: 3000 },
      ],
      discountCents: 0,
      discountReason: "",
      taxRateBp: 0,
      netDays: 0,
      issuedDate: "2026-12-10",
      dueDate: "2026-12-10",
      serviceAddress: "",
      paymentInstructions: "",
      billTo: { name: "Rosa", businessName: "", email: "", phoneNumber: "", address: "" },
    }, { requestId: "r1", status: "draft" });
    expect(body.lineItems).toEqual([
      { description: "Lawn mowing", details: "Front and back.", quantity: 1, price: 6000 },
      { description: "Edging", quantity: 1, price: 3000 },
    ]);
  });

  it("REQ-1221 the stored text: trimmed, blank dropped, other fields untouched, past the cap refused", () => {
    const { cleanLineDetails, lineDetailsOf, LINE_DETAILS_MAX } = details();
    expect(LINE_DETAILS_MAX).toBe(1000);
    expect(cleanLineDetails([
      { description: "A", price: 1, quantity: 1, details: "  one\ntwo  " },
      { description: "B", price: 1, quantity: 1, details: "   " },
      { description: "C", price: 1, quantity: 1, details: 42 },
      { description: "D", price: 1, quantity: 1, taskId: "x" },
    ])).toEqual([
      { description: "A", price: 1, quantity: 1, details: "one\ntwo" },
      { description: "B", price: 1, quantity: 1 },
      { description: "C", price: 1, quantity: 1 },
      { description: "D", price: 1, quantity: 1, taskId: "x" },
    ]);
    expect(cleanLineDetails(undefined)).toBeUndefined();
    expect(cleanLineDetails([{ description: "A", details: "a".repeat(1000) }]))
      .toEqual([{ description: "A", details: "a".repeat(1000) }]);
    expect(cleanLineDetails([{ description: "A", details: "a".repeat(1001) }]))
      .toBe("details_too_long");
    expect(lineDetailsOf({ details: "  x " })).toBe("x");
    expect(lineDetailsOf({ details: "" })).toBeUndefined();
    expect(lineDetailsOf({})).toBeUndefined();
    expect(lineDetailsOf(null)).toBeUndefined();
  });

  it("REQ-1221 the public page's line helpers keep each line's description through the language pass", () => {
    const { projectLineItems } = pub();
    const { localizeLineItems } = tr();
    const items = [
      { description: "Lawn mowing", descriptionByLang: { en: "Lawn mowing", es: "Corte de césped" }, details: "Front and back.", quantity: 1, price: 6000 },
      { description: "Edging", details: "Walks.", quantity: 1, price: 3000 },
    ];
    const es = projectLineItems(localizeLineItems(items, "es"), undefined, "es");
    expect(es.map((li: { description: string; details?: string }) => [li.description, li.details]))
      .toEqual([["Corte de césped", "Front and back."], ["Edging", "Walks."]]);
  });
});

describe("REQ-1221 the pages draw it", () => {
  it("REQ-1221 New invoice and Edit invoice give every line its own description box; the detail lists the lines with theirs; /i's table draws it under the name", () => {
    const inv = read("front-end/islands/InvoicesPage.tsx");
    expect(inv).toMatch(/<LineDetailsBox[\s\S]{0,400}data-cy=\{`new-invoice-line-details-\$\{i\}`\}/);
    expect(inv).toMatch(/<LineDetailsBox[\s\S]{0,400}data-cy=\{`invoice-edit-line-details-\$\{i\}`\}/);
    expect(inv).toMatch(/<InvoiceDetailLines/);
    const parts = read("front-end/components/doc-parts.tsx");
    expect(parts).toMatch(/data-line-details/);
  });

  it("REQ-1221 both dictionaries carry the new copy", () => {
    const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
    const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
    for (const k of ["serviceLines.details", "serviceLines.detailsPlaceholder", "invoicesPage.detail.services"]) {
      expect(typeof en[k]).toBe("string");
      expect(typeof es[k]).toBe("string");
      expect(en[k]).not.toBe(es[k]);
    }
  });
});
