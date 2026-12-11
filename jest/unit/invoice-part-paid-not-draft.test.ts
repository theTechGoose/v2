/**
 * REQ-1272 — an invoice that has money received on it is never shown as a
 * draft. Seen 2026-12-11 on the invoice detail: a sent invoice with $40 of
 * $100 received read "DRAFT" with a "Finish + send" button, under a version
 * line that said "Sent". Cause: a part-paid invoice's status is "pending",
 * and the page called every "pending" invoice with no issue date a draft.
 */
import * as fs from "fs";
import * as path from "path";
import { invoiceIsDraft } from "../../front-end/lib/invoice-card";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1272 which invoices are drafts", () => {
  test("a part-paid invoice (status pending, money received) is not a draft — with or without an issue date", () => {
    expect(invoiceIsDraft({ status: "pending", paidCents: 4000 })).toBe(false);
    expect(invoiceIsDraft({ status: "pending", paidCents: 4000, issuedDate: "2026-12-01" })).toBe(false);
    // sent at some point: not a draft either
    expect(invoiceIsDraft({ status: "pending", sentAt: "2026-12-01T10:00:00.000Z" })).toBe(false);
  });

  test("the drafts stay drafts", () => {
    expect(invoiceIsDraft({ status: "draft" })).toBe(true);
    expect(invoiceIsDraft({ status: "Drafting" })).toBe(true);
    expect(invoiceIsDraft({ status: "drafted" })).toBe(true);
    // no status, never issued, not paid: still being prepared
    expect(invoiceIsDraft({})).toBe(true);
    // an old "pending" row that was never issued, never sent, with nothing received
    expect(invoiceIsDraft({ status: "pending" })).toBe(true);
    expect(invoiceIsDraft({ status: "pending", paidCents: 0 })).toBe(true);
  });

  test("sent, paid, scheduled, claimed and void are not drafts", () => {
    for (const status of ["sent", "paid", "scheduled", "claimed", "void", "viewed"]) {
      expect(invoiceIsDraft({ status })).toBe(false);
    }
    expect(invoiceIsDraft({ paidAt: "2026-12-01T10:00:00.000Z" })).toBe(false);
    expect(invoiceIsDraft({ issuedDate: "2026-12-01" })).toBe(false);
  });

  test("the invoices page uses this one rule", () => {
    const page = read("front-end/islands/InvoicesPage.tsx");
    expect(page).toContain("invoiceIsDraft");
    expect(page).not.toMatch(/status === "pending" && !inv\.issuedDate/);
  });
});
