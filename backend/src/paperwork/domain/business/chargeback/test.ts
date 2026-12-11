/**
 * REQ-926 — Raphael: "add to the payment a 'chargeback' button … a modal
 * when the chargeback is clicked to add a fee." The fee joins the reopened
 * invoice as its own untaxed line, and comes off again on undo.
 */
import { assertEquals } from "#std/assert";
import {
  CHARGEBACK_FEE_LABEL,
  withChargebackFee,
  withChargebackFeeChanged,
  withoutChargebackFee,
} from "./mod.ts";

const LINES = [
  { description: "Mow", quantity: 2, unit: "visit", price: 5000 },
];

Deno.test("REQ-926 withChargebackFee: a fee line, flagged for the payment, in the invoice's language; subtotal and amount rise by the fee; tax is untouched", () => {
  const patch = withChargebackFee(
    {
      lineItems: LINES,
      subtotalCents: 10000,
      taxCents: 825,
      amount: 10825,
      lang: "es",
    },
    "pay-1",
    3500,
  );
  assertEquals(patch.lineItems, [
    ...LINES,
    {
      description: CHARGEBACK_FEE_LABEL.es,
      quantity: 1,
      unit: "ea",
      price: 3500,
      chargebackFor: "pay-1",
    },
  ]);
  assertEquals([patch.subtotalCents, patch.amount], [13500, 14325]);
  assertEquals("taxCents" in patch, false);
});

Deno.test("REQ-926 withChargebackFee: an amount-only invoice first gets its amount as one line; English by default; no subtotal stays none", () => {
  const patch = withChargebackFee(
    { amount: 40000, jobName: "Fence stain" },
    "pay-2",
    2500,
  );
  assertEquals(patch.lineItems, [
    { description: "Fence stain", quantity: 1, unit: "ea", price: 40000 },
    {
      description: "Chargeback fee",
      quantity: 1,
      unit: "ea",
      price: 2500,
      chargebackFor: "pay-2",
    },
  ]);
  assertEquals(patch.amount, 42500);
  assertEquals("subtotalCents" in patch, false);
});

Deno.test("REQ-926 withoutChargebackFee: takes that payment's fee line off and lowers subtotal and amount; nothing to take → null", () => {
  const added = withChargebackFee(
    { lineItems: LINES, subtotalCents: 10000, amount: 10000 },
    "pay-1",
    3500,
  );
  const removed = withoutChargebackFee(added, "pay-1")!;
  assertEquals(removed.lineItems, LINES);
  assertEquals([removed.subtotalCents, removed.amount], [10000, 10000]);
  assertEquals(withoutChargebackFee(added, "pay-other"), null);
  assertEquals(withoutChargebackFee({ amount: 5 }, "pay-1"), null);
});

Deno.test("REQ-1268 withChargebackFeeChanged: fee A → B is exactly the invoice charged back with B (the line kept in place, beside another payment's fee)", () => {
  for (
    const inv of [
      { lineItems: LINES, subtotalCents: 10000, taxCents: 825, amount: 10825 },
      { amount: 40000, jobName: "Fence stain" },
    ]
  ) {
    // another payment's fee after this one: the line keeps its place
    const withA = withChargebackFee(inv, "pay-1", 3500);
    const both = {
      ...inv,
      ...withA,
      ...withChargebackFee({ ...inv, ...withA }, "pay-2", 700),
    };
    const withB = withChargebackFee(inv, "pay-1", 5000);
    const bothB = {
      ...inv,
      ...withB,
      ...withChargebackFee({ ...inv, ...withB }, "pay-2", 700),
    };
    const changed = withChargebackFeeChanged(both, "pay-1", 5000)!;
    assertEquals(
      [changed.lineItems, changed.amount, changed.subtotalCents],
      [bothB.lineItems, bothB.amount, bothB.subtotalCents],
    );
    // alone: A → B equals B
    const alone = withChargebackFeeChanged(
      { ...inv, ...withA },
      "pay-1",
      5000,
    )!;
    assertEquals(alone, withB);
  }
});

Deno.test("REQ-1268 withChargebackFeeChanged: to 0 takes the line off; from none (0) to B adds it as a chargeback would; 0 → 0 and an unchanged fee are null", () => {
  const inv = { lineItems: LINES, subtotalCents: 10000, amount: 10000 };
  const withA = { ...inv, ...withChargebackFee(inv, "pay-1", 3500) };
  assertEquals(
    withChargebackFeeChanged(withA, "pay-1", 0),
    withoutChargebackFee(withA, "pay-1"),
  );
  assertEquals(
    withChargebackFeeChanged(inv, "pay-1", 2500),
    withChargebackFee(inv, "pay-1", 2500),
  );
  assertEquals(withChargebackFeeChanged(inv, "pay-1", 0), null);
  assertEquals(withChargebackFeeChanged(withA, "pay-1", 3500), null);
});
