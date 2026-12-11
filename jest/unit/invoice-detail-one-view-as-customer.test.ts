/**
 * REQ-1273 — the invoice detail offers "View as customer" once. Seen
 * 2026-12-11: the button stood twice in the panel — in the top action row
 * (REQ-702's shared stage actions, `invoice-detail-open`) and again at the
 * end of the second row (an older link from REQ-626, made redundant by it).
 */
import * as fs from "fs";
import * as path from "path";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1273 one View as customer in the invoice detail", () => {
  const page = read("front-end/islands/InvoicesPage.tsx");
  const detail = page.slice(page.indexOf("function InvoiceDetail("), page.indexOf("/** One channel's honest send result"));

  test("the detail panel is found in the source", () => {
    expect(detail.length).toBeGreaterThan(1000);
    expect(detail).toContain('cyPrefix="invoice-detail"');
  });

  test("the top action row carries it (the shared stage actions)", () => {
    expect(read("front-end/components/InvoiceStageActions.tsx")).toContain('tFor(lang, "invoicesPage.detail.viewAsCustomer")');
  });

  test("the panel adds no second one of its own", () => {
    expect(detail).not.toContain("invoice-detail-view-as-customer");
    expect(detail).not.toContain("viewAsCustomer");
  });

  test("the card's back keeps its own link (REQ-626)", () => {
    expect(page).toContain('data-cy="invoice-view-as-customer"');
  });
});
