/**
 * REQ-1222 — the client's issue sheet, 12/2/2026: "It takes a lot of of the
 * steps to get to the invoice with the QR code."
 *
 * The owner's invoice detail shows the pay QR code itself (an invoice that is
 * not void, not paid and not a draft), drawn as inline SVG from the matrix
 * the print PDF's own generator makes; "Print" opens the print PDF inline in
 * a new tab, from the detail, from the card and after a new invoice is made.
 *   shared/documents/pay-qr.ts
 */
import * as fs from "fs";
import * as path from "path";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const mod = () => require("../../shared/documents/pay-qr");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1222 the pay QR on the owner's detail", () => {
  it("REQ-1222 shown for an invoice the customer can still pay: sent, viewed, claimed, overdue, part-paid", () => {
    const { payQrShown } = mod();
    for (const status of ["sent", "viewed", "claimed", "pending", "scheduled"]) {
      expect(payQrShown({ status, amount: 9000, paidCents: 0 })).toBe(true);
    }
    expect(payQrShown({ status: "sent", amount: 9000, paidCents: 4000 })).toBe(true);
  });

  it("REQ-1222 never on a draft, a void or a paid invoice, nor one with nothing left to pay", () => {
    const { payQrShown } = mod();
    expect(payQrShown({ status: "draft", amount: 9000 })).toBe(false);
    expect(payQrShown({ status: "void", amount: 9000 })).toBe(false);
    expect(payQrShown({ status: "paid", amount: 9000, paidCents: 9000 })).toBe(false);
    expect(payQrShown({ status: "sent", amount: 9000, paidCents: 9000 })).toBe(false);
    expect(payQrShown({ status: "sent", amount: 0 })).toBe(false);
    expect(payQrShown({})).toBe(false);
  });

  it("REQ-1222 the matrix becomes one SVG path of dark runs, row by row", () => {
    const { qrSvgPath } = mod();
    expect(qrSvgPath(["110", "011", "000"])).toBe("M0 0h2v1h-2zM1 1h2v1h-2z");
    expect(qrSvgPath(["101"])).toBe("M0 0h1v1h-1zM2 0h1v1h-1z");
    expect(qrSvgPath([])).toBe("");
  });

  it("REQ-1222 Print opens the inline PDF of exactly this invoice", () => {
    const { printPdfPath } = mod();
    expect(printPdfPath("abc-123")).toBe("/api/invoices/abc-123/print");
    expect(printPdfPath("a/b")).toBe("/api/invoices/a%2Fb/print");
  });

  it("REQ-1222 the detail, the card and the page after a new invoice all offer Print; the detail shows the QR", () => {
    const inv = read("front-end/islands/InvoicesPage.tsx");
    expect(inv).toMatch(/<PayQrPanel/);
    expect(inv).toMatch(/<PrintLink[\s\S]{0,200}cy="invoice-detail-print"/);
    expect(inv).toMatch(/<PrintLink[\s\S]{0,200}cy="invoice-card-print"/);
    expect(inv).toMatch(/<PrintOffer/);
    // the same generator as the print PDF — no outside QR service, no new dependency
    const panel = read("front-end/components/PayQrPanel.tsx");
    expect(panel).toMatch(/\/pay-qr/);
    expect(panel).not.toMatch(/https?:\/\//);
  });

  it("REQ-1222 both dictionaries carry the new copy", () => {
    const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
    const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
    for (const k of ["payQr.scan", "payQr.print", "payQr.printReady"]) {
      expect(typeof en[k]).toBe("string");
      expect(typeof es[k]).toBe("string");
      expect(en[k]).not.toBe(es[k]);
    }
    expect(en["payQr.scan"]).toBe("Customer scans to pay");
  });
});
