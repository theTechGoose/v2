import { assertEquals } from "#std/assert";
import { balanceDue } from "./mod.ts";

Deno.test("balanceDue: amount minus payments", () => {
  assertEquals(balanceDue({ amount: 1000 }, 250), 750);
});

Deno.test("balanceDue: zero when payments exceed amount", () => {
  assertEquals(balanceDue({ amount: 100 }, 250), 0);
});

Deno.test("balanceDue: treats missing amount as 0", () => {
  assertEquals(balanceDue({}, 50), 0);
});

// REQ-1215: the status an invoice carries when its payments no longer cover it
// (a payment lowered, moved away or deleted). Part-paid stays "pending" (what
// a recorded partial payment has always set, read as Sent everywhere); a
// reopened invoice nothing is paid on goes back to "sent" (the canonical
// issued-and-open status); a draft, scheduled, claimed or void bill keeps its
// own status when nothing is paid on it.
import { openInvoiceStatus } from "./mod.ts";

Deno.test("REQ-1215 openInvoiceStatus: part-paid is pending", () => {
  assertEquals(openInvoiceStatus("paid", 2000), "pending");
  assertEquals(openInvoiceStatus("sent", 2000), "pending");
});

Deno.test("REQ-1215 openInvoiceStatus: a paid or part-paid invoice that nothing pays any more is sent again", () => {
  assertEquals(openInvoiceStatus("paid", 0), "sent");
  assertEquals(openInvoiceStatus("pending", 0), "sent");
  assertEquals(openInvoiceStatus(undefined, 0), "sent");
});

Deno.test("REQ-1215 openInvoiceStatus: nothing paid keeps a draft, scheduled, viewed, claimed or void status", () => {
  for (const s of ["draft", "scheduled", "sent", "viewed", "claimed", "void"]) {
    assertEquals(openInvoiceStatus(s, 0), s);
  }
  assertEquals(openInvoiceStatus("void", 500), "void");
});

// REQ-1236: a paid invoice can be corrected. What a published correction does
// to the bill's state: the money already received is never touched; a total
// above it reopens the bill for the difference, a total below it is flagged as
// an overpayment, the same total changes nothing.
import { settleRevised } from "./mod.ts";

type Bill = Parameters<typeof settleRevised>[0];
const PAID: Bill = {
  status: "paid",
  amount: 8000,
  paidCents: 8000,
  paidAt: "2026-12-01T15:00:00.000Z",
  paidMethods: ["zelle"],
};

Deno.test("REQ-1236 settleRevised: a paid invoice corrected to a higher total is open again for the difference", () => {
  const next = settleRevised<Bill>({ ...PAID, amount: 10000 });
  assertEquals(next.status, "pending");
  assertEquals(next.paidCents, 8000);
  assertEquals("paidAt" in next, false);
  assertEquals("paidMethods" in next, false);
  assertEquals("overpaidCents" in next, false);
});

Deno.test("REQ-1236 settleRevised: the same total leaves a paid invoice exactly as it was", () => {
  assertEquals(settleRevised<Bill>({ ...PAID }), PAID);
});

Deno.test("REQ-1236 settleRevised: a lower total keeps it paid and flags the overpayment", () => {
  const next = settleRevised<Bill>({ ...PAID, amount: 6000 });
  assertEquals(next.status, "paid");
  assertEquals(next.paidAt, PAID.paidAt);
  assertEquals(next.overpaidCents, 2000);
});

Deno.test("REQ-1236 settleRevised: an invoice marked paid with no payment on record stays paid whatever the total", () => {
  const byHand: Bill = { status: "paid", amount: 12000, paidAt: PAID.paidAt };
  assertEquals(settleRevised<Bill>(byHand), byHand);
});

Deno.test("REQ-1236 settleRevised: an open or void invoice keeps its status; only the overpayment flag follows the total", () => {
  assertEquals(
    settleRevised<Bill>({ status: "pending", amount: 3000, paidCents: 4000 }),
    { status: "pending", amount: 3000, paidCents: 4000, overpaidCents: 1000 },
  );
  assertEquals(
    settleRevised<Bill>({
      status: "sent",
      amount: 9000,
      paidCents: 0,
      overpaidCents: 500,
    }),
    { status: "sent", amount: 9000, paidCents: 0 },
  );
  assertEquals(
    settleRevised<Bill>({ status: "void", amount: 9000, paidCents: 8000 }),
    { status: "void", amount: 9000, paidCents: 8000 },
  );
});
