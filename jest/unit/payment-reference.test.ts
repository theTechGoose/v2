/**
 * REQ-1283 — Raphael (2026-12-15): "can you make it so that if a reference
 * number is entered twice for a payment it rejects and shows a pop up that
 * that payment already exists". Before: nothing compared references, so the
 * same Zelle confirmation or check number could be recorded any number of
 * times. The pure rule — when two references are the same number, which
 * earlier payment a new entry repeats, and the refusal the screens read.
 */
import * as fs from "fs";
import * as path from "path";
import {
  DUPLICATE_REFERENCE,
  duplicateFromBody,
  duplicateReferenceBody,
  findDuplicateReference,
  referenceKey,
} from "../../shared/documents/payment-reference";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1283 the same reference number", () => {
  test("letter case, spaces and punctuation do not make a new number", () => {
    expect(referenceKey("CHK-1042")).toBe("chk1042");
    expect(referenceKey("  chk 1042 ")).toBe(referenceKey("CHK-1042"));
    expect(referenceKey("#1042")).toBe(referenceKey("1042"));
    expect(referenceKey("ZL 88213")).toBe(referenceKey("zl-88213"));
  });

  test("a different number is a different number", () => {
    expect(referenceKey("1042")).not.toBe(referenceKey("1043"));
    expect(referenceKey("CHK 1042")).not.toBe(referenceKey("1042"));
    expect(referenceKey("1042-B")).not.toBe(referenceKey("1042"));
  });

  test("blank, or words with no digit in them, is a note and never a number", () => {
    for (
      const v of [
        "",
        "   ",
        undefined,
        null,
        "cash",
        "In person",
        "n/a",
        "—",
        1042,
      ]
    ) {
      expect(referenceKey(v)).toBeNull();
    }
  });
});

describe("REQ-1283 which earlier payment an entry repeats", () => {
  const rows = [
    { id: "p1", reference: "ZL-88213", method: "zelle", customerId: "ana" },
    { id: "p2", reference: "1042", method: "check", customerId: "ana" },
    { id: "p3", reference: "cash", method: "cash", customerId: "ana" },
    { id: "p4", method: "cash", customerId: "bo" },
  ];

  test("the same number is the earlier payment, whoever the customer and whatever the method", () => {
    const hit = findDuplicateReference(
      { reference: " zl 88213", method: "venmo", customerId: "bo" },
      rows,
    );
    expect(hit?.id).toBe("p1");
    expect(
      findDuplicateReference({
        reference: "ZL-88214",
        method: "zelle",
        customerId: "ana",
      }, rows),
    ).toBeNull();
  });

  test("a note, or no reference at all, repeats nothing", () => {
    expect(
      findDuplicateReference({
        reference: "Cash",
        method: "cash",
        customerId: "ana",
      }, rows),
    ).toBeNull();
    expect(findDuplicateReference({ method: "cash", customerId: "bo" }, rows))
      .toBeNull();
    expect(
      findDuplicateReference({
        reference: "  ",
        method: "cash",
        customerId: "bo",
      }, rows),
    ).toBeNull();
  });

  test("two different customers' checks may carry the same number; the same customer's check, or that number under another method, may not", () => {
    expect(
      findDuplicateReference({
        reference: "1042",
        method: "check",
        customerId: "bo",
      }, rows),
    ).toBeNull();
    expect(
      findDuplicateReference({
        reference: "#1042",
        method: "check",
        customerId: "ana",
      }, rows)?.id,
    ).toBe("p2");
    expect(
      findDuplicateReference({
        reference: "1042",
        method: "zelle",
        customerId: "bo",
      }, rows)?.id,
    ).toBe("p2");
    // a check on an invoice with no customer is not provably somebody else's
    expect(
      findDuplicateReference({ reference: "1042", method: "check" }, rows)?.id,
    ).toBe("p2");
  });

  test("a payment being corrected is not its own duplicate", () => {
    expect(
      findDuplicateReference({
        id: "p2",
        reference: "1042",
        method: "check",
        customerId: "ana",
      }, rows),
    ).toBeNull();
    expect(
      findDuplicateReference({
        id: "p2",
        reference: "zl88213",
        method: "check",
        customerId: "ana",
      }, rows)?.id,
    ).toBe("p1");
  });

  test("of several that carry the number, the first in the list is the one named", () => {
    const twice = [
      { id: "old", reference: "A-7", method: "zelle" },
      { id: "new", reference: "a7", method: "zelle" },
    ];
    expect(
      findDuplicateReference({ reference: "A 7", method: "ach" }, twice)?.id,
    ).toBe("old");
  });
});

describe("REQ-1283 the refusal", () => {
  const existing = {
    paymentId: "p1",
    invoiceId: "i1",
    invoiceNumber: "INV-001",
    customerName: "Ana Torres",
    amountCents: 6500,
    method: "zelle",
    receivedAt: "2026-12-11T17:00:00.000Z",
    reference: "ZL-88213",
  };

  test("its body names the reason and carries the payment that has the number; a screen reads it back whole", () => {
    const body = duplicateReferenceBody(existing);
    expect(body.ok).toBe(false);
    expect(body.error).toBe(DUPLICATE_REFERENCE);
    expect(body.reason).toBe("duplicate_reference");
    expect(duplicateFromBody(JSON.parse(JSON.stringify(body)))).toEqual(
      existing,
    );
    expect(
      duplicateFromBody({ ...body, existing: { ...existing, reversed: true } })
        ?.reversed,
    ).toBe(true);
  });

  test("another refusal, or a body that names no payment, is not this one", () => {
    expect(
      duplicateFromBody({ ok: false, error: "overpayment", overCents: 100 }),
    ).toBeNull();
    expect(duplicateFromBody(null)).toBeNull();
    expect(duplicateFromBody("duplicate_reference")).toBeNull();
    expect(duplicateFromBody({ ok: false, reason: DUPLICATE_REFERENCE }))
      .toBeNull();
    expect(
      duplicateFromBody({
        ok: false,
        reason: DUPLICATE_REFERENCE,
        existing: { paymentId: "p1" },
      }),
    ).toBeNull();
  });
});

describe("REQ-1283 wiring", () => {
  test("every server path a person's reference comes in by goes through the rule", () => {
    const controller = read(
      "backend/src/paperwork/entrypoints/payment-controller/mod.ts",
    );
    expect(controller.match(/recordOnce\(/g)?.length).toBe(2); // POST and PUT
    expect(controller).toContain("duplicateReferenceBody(");
    const confirm = read(
      "backend/src/paperwork/domain/coordinators/confirm-payment/mod.ts",
    );
    expect(confirm).toContain("recordOnce(");
    expect(confirm).toContain("DUPLICATE_REFERENCE");
    const utterance = read(
      "backend/src/paperwork/domain/coordinators/record-payment-from-utterance/mod.ts",
    );
    // asked BEFORE the claim is stamped on the invoice, in both recorders
    expect(utterance.match(/this\.confirm\.duplicateOf\(/g)?.length).toBe(2);
    const invoices = read(
      "backend/src/paperwork/entrypoints/invoice-controller/mod.ts",
    );
    expect(invoices).toContain("duplicateReferenceBody(");
  });

  test("every form a reference is typed in shows the pop-up", () => {
    for (
      const f of ["PaymentReceivedForm", "PaymentEditDialog", "MarkPaidDialog"]
    ) {
      expect(read(`front-end/components/${f}.tsx`)).toMatch(
        /<DuplicatePaymentDialog\b/,
      );
    }
  });

  test("every Mark as paid host reads the refusal and hands it to the dialog", () => {
    for (const f of ["InvoicesPage", "PaymentsPage", "OwnerClaimReview"]) {
      const src = read(`front-end/islands/${f}.tsx`);
      expect(src).toContain("duplicateFromResponse(");
      expect(src).toMatch(/duplicate=\{/);
    }
  });

  test("the words exist in both languages, and the chat has its sentence", () => {
    const keys = [
      "duplicatePayment.title",
      "duplicatePayment.body",
      "duplicatePayment.amount",
      "duplicatePayment.method",
      "duplicatePayment.received",
      "duplicatePayment.invoice",
      "duplicatePayment.customer",
      "duplicatePayment.reversed",
      "duplicatePayment.note",
      "duplicatePayment.ok",
      "chatCoordinator.payment.duplicateReference",
    ];
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      for (const k of keys) expect(typeof dict[k]).toBe("string");
      expect(dict["duplicatePayment.body"]).toContain("{reference}");
    }
    expect(JSON.parse(read("lang/en.json"))["duplicatePayment.title"]).toBe(
      "This payment already exists",
    );
  });
});
