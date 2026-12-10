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
