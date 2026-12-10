/**
 * REQ-1215 — a client's issue sheet, 12/2/2026: "Ability to edit all
 * information on payments because if mistake is made there is no way to
 * correct it."
 *
 * The pure rules behind the Edit payment form: which payment may be changed
 * and how (a processor's card payment keeps amount, method and invoice; a
 * charged-back one is not editable), the form's first values, and the
 * checks Save runs before PUT /payments/:id.
 */
import {
  paymentEditRules,
  paymentProcessor,
  refusePaymentChange,
  refusePaymentDelete,
} from "../../shared/documents/payment-edit";
import {
  paymentEditInitial,
  validatePaymentEdit,
} from "../../front-end/lib/payment-edit";

const hand = {
  id: "p-1",
  invoiceId: "inv-1",
  amount: 50000,
  method: "cash" as const,
  receivedAt: "2026-12-03T17:00:00.000Z",
  reference: "wrong",
};

describe("REQ-1215 which payments a processor made", () => {
  test("a payment stamped by the processor is the processor's", () => {
    expect(paymentProcessor({ method: "card", processor: "stripe" })).toBe(
      "stripe",
    );
    expect(paymentProcessor({ method: "card", processor: "square" })).toBe(
      "square",
    );
  });
  test("an older card payment carrying a Stripe PaymentIntent id is Stripe's", () => {
    expect(
      paymentProcessor({ method: "card", reference: "pi_3PZx9aBc12" }),
    ).toBe("stripe");
  });
  test("a hand-recorded card payment, or any other method, is nobody's", () => {
    expect(paymentProcessor({ method: "card", reference: "Visa 4242" })).toBe(
      null,
    );
    expect(paymentProcessor({ method: "card" })).toBe(null);
    expect(paymentProcessor({ method: "check", reference: "pi_123" })).toBe(
      null,
    );
  });
});

describe("REQ-1215 what may be edited", () => {
  test("a hand-recorded payment: everything, and it may be deleted", () => {
    expect(paymentEditRules(hand)).toEqual({
      canEdit: true,
      canDelete: true,
      lockAmount: false,
      lockMethod: false,
      lockInvoice: false,
      why: null,
      processor: null,
    });
  });
  test("a processor's card payment: only the reference, never deleted", () => {
    expect(
      paymentEditRules({ ...hand, method: "card", processor: "stripe" }),
    ).toEqual({
      canEdit: true,
      canDelete: false,
      lockAmount: true,
      lockMethod: true,
      lockInvoice: true,
      why: "processor",
      processor: "stripe",
    });
  });
  test("a charged-back payment: nothing until the chargeback is undone", () => {
    const r = paymentEditRules({ ...hand, reversedAt: "2026-12-04T00:00:00Z" });
    expect([r.canEdit, r.canDelete, r.why]).toEqual([false, false, "reversed"]);
  });
  test("the server refuses a processor payment's amount, method or invoice — not the same value resent, not the reference", () => {
    const p = { ...hand, method: "card" as const, processor: "stripe" };
    expect(refusePaymentChange(p, { amount: 1 })).toBe("processor_locked");
    expect(refusePaymentChange(p, { method: "cash" })).toBe(
      "processor_locked",
    );
    expect(refusePaymentChange(p, { invoiceId: "inv-2" })).toBe(
      "processor_locked",
    );
    expect(
      refusePaymentChange(p, {
        amount: 50000,
        method: "card",
        invoiceId: "inv-1",
      }),
    ).toBe(null);
    expect(refusePaymentChange(p, { reference: "new" })).toBe(null);
    expect(refusePaymentDelete(p)).toBe("processor_locked");
  });
  test("the server refuses any change to, or the removal of, a charged-back payment", () => {
    const p = { ...hand, reversedAt: "2026-12-04T00:00:00Z" };
    expect(refusePaymentChange(p, { reference: "x" })).toBe("reversed");
    expect(refusePaymentDelete(p)).toBe("reversed");
    expect(refusePaymentDelete(hand)).toBe(null);
    expect(refusePaymentChange(hand, { amount: 1, invoiceId: "inv-2" })).toBe(
      null,
    );
  });
  test("an explicit processor answer (a Square checkout found by the server) locks it too", () => {
    expect(refusePaymentChange(hand, { amount: 1 }, "square")).toBe(
      "processor_locked",
    );
    expect(refusePaymentDelete(hand, "square")).toBe("processor_locked");
  });
});

describe("REQ-1215 the edit form", () => {
  test("starts on the payment: dollars, the received day, method, reference, invoice", () => {
    const f = paymentEditInitial(hand);
    expect(f.dollars).toBe("500");
    expect(f.date).toMatch(/^2026-12-0[34]$/);
    expect([f.method, f.reference, f.invoiceId]).toEqual([
      "cash",
      "wrong",
      "inv-1",
    ]);
    expect(paymentEditInitial({ ...hand, amount: 12345 }).dollars).toBe(
      "123.45",
    );
  });

  const target = { amountCents: 100000, paidCents: 50000 }; // inv-1, paid by this payment

  test("an amount of zero or less, or none, is refused", () => {
    for (const dollars of ["0", "-5", "", "abc"]) {
      const v = validatePaymentEdit({
        original: hand,
        form: { ...paymentEditInitial(hand), dollars },
        target,
      });
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.errKey).toBe("invoicesPage.pay.errAmount");
    }
  });
  test("a cleared date is refused", () => {
    const v = validatePaymentEdit({
      original: hand,
      form: { ...paymentEditInitial(hand), date: "" },
      target,
    });
    expect(v.ok ? "" : v.errKey).toBe("invoicesPage.pay.errDate");
  });
  test("the payment's own amount is not counted twice against its invoice: raising it to the total is fine", () => {
    const v = validatePaymentEdit({
      original: hand,
      form: { ...paymentEditInitial(hand), dollars: "1000" },
      target,
    });
    expect(v.ok).toBe(true);
  });
  test("above what the invoice owes asks first, then sends override", () => {
    const form = { ...paymentEditInitial(hand), dollars: "1200" };
    const ask = validatePaymentEdit({ original: hand, form, target });
    expect(ask.ok).toBe(false);
    if (!ask.ok) expect(ask.confirmOver).toBeTruthy();
    const yes = validatePaymentEdit({
      original: hand,
      form,
      target,
      confirmedOver: true,
    });
    expect(yes.ok && yes.patch.override).toBe(true);
  });
  test("moving it counts the OTHER invoice's balance", () => {
    const v = validatePaymentEdit({
      original: hand,
      form: { ...paymentEditInitial(hand), invoiceId: "inv-2" },
      target: { amountCents: 30000, paidCents: 0 },
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.confirmOver?.balanceCents).toBe(30000);
  });
  test("the patch carries every field; an unchanged day keeps the stored instant; an unchanged invoice is not sent", () => {
    const v = validatePaymentEdit({
      original: hand,
      form: {
        ...paymentEditInitial(hand),
        dollars: "450.50",
        method: "check",
        reference: "  Check 1042 ",
      },
      target,
    });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.patch).toEqual({
        amount: 45050,
        method: "check",
        receivedAt: hand.receivedAt,
        reference: "Check 1042",
      });
    }
    const moved = validatePaymentEdit({
      original: hand,
      form: {
        ...paymentEditInitial(hand),
        invoiceId: "inv-2",
        date: "2026-12-01",
      },
      target: { amountCents: 90000, paidCents: 0 },
    });
    expect(moved.ok && moved.patch.invoiceId).toBe("inv-2");
    expect(moved.ok && moved.patch.receivedAt?.slice(0, 10)).toMatch(
      /^2026-12-0[12]$/,
    );
    expect(moved.ok && moved.patch.receivedAt).not.toBe(hand.receivedAt);
  });
  test("a processor's payment sends its reference only", () => {
    const card = { ...hand, method: "card" as const, processor: "stripe" };
    const v = validatePaymentEdit({
      original: card,
      form: { ...paymentEditInitial(card), reference: "Deposit" },
      target,
    });
    expect(v.ok && v.patch).toEqual({ reference: "Deposit" });
  });
});
