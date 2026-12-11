/**
 * REQ-1218 AMENDMENT — the payment dialogs keep what was typed too. The
 * client's words (sheet, 12/2/2026) were about an invoice: "if they click
 * outside of the box, the invoice disappears and they have start all over
 * again." Recording or correcting a payment had the same hole: a reference
 * or an amount typed into Record a payment (/payments and a customer's page)
 * or Edit payment was thrown away by one click on the dim area. Deferred in
 * REQ-1218 until the payment-edit work (REQ-1215) had landed.
 */
import * as fs from "fs";
import * as path from "path";
import { paymentEditDirty, paymentReceivedDirty } from "../../shared/documents/invoice-form";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1218 AMENDMENT is a payment being typed?", () => {
  const opened = { method: null, dollars: "65", initialDollars: "65", date: "2026-12-10", initialDate: "2026-12-10", reference: "" };

  test("the form as it opens (the balance and today prefilled) is not dirty", () => {
    expect(paymentReceivedDirty(opened)).toBe(false);
    expect(paymentReceivedDirty({ ...opened, dollars: " 65 " })).toBe(false);
  });

  test("a picked method, a changed amount, another date or a typed reference each make it dirty", () => {
    expect(paymentReceivedDirty({ ...opened, method: "check" })).toBe(true);
    expect(paymentReceivedDirty({ ...opened, dollars: "40" })).toBe(true);
    expect(paymentReceivedDirty({ ...opened, date: "2026-12-08" })).toBe(true);
    expect(paymentReceivedDirty({ ...opened, reference: "Check 1042" })).toBe(true);
    expect(paymentReceivedDirty({ ...opened, reference: "   " })).toBe(false);
  });

  test("an edit is dirty once any field differs from the payment it opened on", () => {
    const start = { dollars: "1000", method: "cash", date: "2026-12-01", reference: "wrong", invoiceId: "a" };
    expect(paymentEditDirty(start, { ...start })).toBe(false);
    expect(paymentEditDirty(start, { ...start, reference: " wrong " })).toBe(false);
    expect(paymentEditDirty(start, { ...start, reference: "Check 1042" })).toBe(true);
    expect(paymentEditDirty(start, { ...start, dollars: "300" })).toBe(true);
    expect(paymentEditDirty(start, { ...start, invoiceId: "b" })).toBe(true);
  });
});

describe("REQ-1218 AMENDMENT wiring", () => {
  test("the Record payment form reports its dirty state and shows the kept line", () => {
    const src = read("front-end/components/PaymentReceivedForm.tsx");
    expect(src).toMatch(/paymentReceivedDirty\(/);
    expect(src).toMatch(/onDirty/);
    expect(src).toMatch(/data-cy="pay-received-kept"/);
  });

  test("/payments, the customer's page and Edit payment hand `dirty` to their Backdrop", () => {
    expect(read("front-end/islands/PaymentsPage.tsx")).toMatch(/data-cy="payments-record-modal"[\s\S]{0,400}dirty=\{recordDirty\}/);
    expect(read("front-end/islands/CustomerWorkspace.tsx")).toMatch(/<Backdrop[\s\S]{0,200}dirty=\{payDirty\}/);
    const edit = read("front-end/components/PaymentEditDialog.tsx");
    expect(edit).toMatch(/paymentEditDirty\(/);
    expect(edit).toMatch(/<Backdrop[\s\S]{0,400}dirty=\{dirty\}/);
    expect(edit).toMatch(/data-cy="pay-edit-kept"/);
  });

  test("the kept line exists in both languages", () => {
    for (const lang of ["en", "es"]) {
      expect(typeof JSON.parse(read(`lang/${lang}.json`))["paymentsPage.kept"]).toBe("string");
    }
  });
});
