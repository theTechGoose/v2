/**
 * REQ-1263 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a payment listed on an
 * invoice is edited from there: its row in the invoice's activity carries the
 * payment's own record, shows Edit, and opens the payment's edit form.
 */
import * as fs from "fs";
import * as path from "path";
import { buildInvoiceActivity } from "../../shared/documents/invoice-activity";
import {
  activityPaymentEditable,
  paymentEditTargets,
  paymentOfActivity,
} from "../../front-end/lib/activity-payment-edit";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1263 the activity's payment rows carry the payment", () => {
  const events = buildInvoiceActivity({
    invoice: { status: "sent" },
    outbox: [],
    opens: null,
    payments: [
      { id: "pay-1", receivedAt: "2026-12-05", createdAt: "2026-12-08T15:00:00.000Z", amount: 4000, method: "check", reference: "Check 1042" },
      { id: "pay-2", receivedAt: "2026-12-06T10:00:00.000Z", createdAt: "2026-12-06T10:00:00.000Z", amount: 2500, method: "card", processor: "stripe" },
      { id: "pay-3", receivedAt: "2026-12-07T10:00:00.000Z", createdAt: "2026-12-07T10:00:00.000Z", amount: 1000, method: "cash", reversedAt: "2026-12-09T10:00:00.000Z" },
    ],
  });
  const pays = events.filter((e) => e.kind === "payment");

  test("each payment event names its payment, with the day on its record, its reference and its processor", () => {
    expect(pays.map((e) => e.paymentId)).toEqual(["pay-1", "pay-2", "pay-3"]);
    expect(pays[0]).toMatchObject({ paymentId: "pay-1", receivedAt: "2026-12-05", reference: "Check 1042", amountCents: 4000, method: "check" });
    expect(pays[1]).toMatchObject({ paymentId: "pay-2", processor: "stripe" });
    expect(pays[2]).toMatchObject({ paymentId: "pay-3", reversedAt: "2026-12-09T10:00:00.000Z" });
    // a payment with no reference carries no empty one
    expect("reference" in pays[1]).toBe(false);
  });

  test("a payment with no id (an older caller) still lists, without Edit", () => {
    const [e] = buildInvoiceActivity({ invoice: { status: "paid" }, outbox: [], opens: null, payments: [{ receivedAt: "2026-12-05", amount: 100 }] });
    expect(e.kind).toBe("payment");
    expect(activityPaymentEditable(e)).toBe(false);
    expect(paymentOfActivity(e, "inv-1")).toBeNull();
  });

  test("Edit shows on a recorded payment and on a processor's; never on a charged-back one, nor on other rows", () => {
    expect(pays.map(activityPaymentEditable)).toEqual([true, true, false]);
    expect(activityPaymentEditable({ kind: "opened", at: "2026-12-05T10:00:00.000Z" })).toBe(false);
    expect(activityPaymentEditable({ kind: "claimed", at: "2026-12-05T10:00:00.000Z", amountCents: 100 })).toBe(false);
  });

  test("the edit form starts from the payment as recorded, on this invoice", () => {
    expect(paymentOfActivity(pays[0], "inv-1")).toEqual({
      id: "pay-1",
      invoiceId: "inv-1",
      amount: 4000,
      method: "check",
      receivedAt: "2026-12-05",
      reference: "Check 1042",
    });
    expect(paymentOfActivity(pays[1], "inv-1")).toEqual({
      id: "pay-2",
      invoiceId: "inv-1",
      amount: 2500,
      method: "card",
      receivedAt: "2026-12-06T10:00:00.000Z",
      processor: "stripe",
    });
    expect(paymentOfActivity(pays[2], "inv-1")).toBeNull();
  });

  test("the payment can move to the same customer's other invoices — not a void one, not another customer's; its own invoice is always offered", () => {
    const invoices = [
      { id: "inv-1", customerId: "ana", number: "INV-001", jobName: "Lawn", amount: 10000, paidCents: 4000, status: "sent" },
      { id: "inv-2", customerId: "ana", number: "INV-002", amount: 3000, status: "sent" },
      { id: "inv-3", customerId: "ana", number: "INV-003", amount: 3000, status: "void" },
      { id: "inv-4", customerId: "bob", number: "INV-004", amount: 3000, status: "sent" },
    ];
    expect(paymentEditTargets("inv-1", invoices)).toEqual([
      { id: "inv-1", label: "INV-001 · Lawn", amountCents: 10000, paidCents: 4000 },
      { id: "inv-2", label: "INV-002", amountCents: 3000, paidCents: undefined },
    ]);
    // an invoice with no customer: only itself; a void invoice still offers itself
    expect(paymentEditTargets("x", [{ id: "x", number: "INV-009", amount: 1, status: "sent" }]).map((i) => i.id)).toEqual(["x"]);
    expect(paymentEditTargets("inv-3", invoices).map((i) => i.id)).toEqual(["inv-1", "inv-2", "inv-3"]);
  });
});

describe("REQ-1263 wiring", () => {
  test("the activity row has the Edit control and the invoice detail opens the payment's edit form with it", () => {
    const rows = read("front-end/components/InvoiceActivity.tsx");
    expect(rows).toContain('data-cy="invoice-activity-payment-edit"');
    expect(rows).toContain("activityPaymentEditable");
    const page = read("front-end/islands/InvoicesPage.tsx");
    expect(page).toContain("PaymentEditDialog");
    expect(page).toContain("paymentOfActivity");
    // the customer's page, which shows the same rows under each invoice, opens its own edit form
    expect(read("front-end/islands/CustomerWorkspace.tsx")).toMatch(/onEditPayment=/);
  });

  test("the control reads Edit / Editar", () => {
    const en = JSON.parse(read("lang/en.json"));
    const es = JSON.parse(read("lang/es.json"));
    expect(en["invoiceActivity.editPayment"]).toBe("Edit");
    expect(es["invoiceActivity.editPayment"]).toBe("Editar");
    expect(en["invoiceActivity.editPaymentAria"]).toBe("Edit this payment");
    expect(es["invoiceActivity.editPaymentAria"]).toBe("Editar este pago");
  });
});
