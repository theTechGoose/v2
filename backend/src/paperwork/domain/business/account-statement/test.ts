/**
 * REQ-1214 — "Access to print account statements for their clients." The
 * statement's arithmetic, pure: opening balance, charges and credits in date
 * order with a running balance, the amount due, the aging as of the end.
 */
import { assertEquals } from "#std/assert";
import {
  buildAccountStatement,
  type StatementInvoice,
  type StatementPayment,
} from "./mod.ts";

const inv = (
  o: Partial<StatementInvoice> & { id: string; amount: number },
): StatementInvoice => ({
  number: o.id.toUpperCase(),
  status: "sent",
  createdAt: "2026-01-01T10:00:00Z",
  ...o,
});
const pay = (
  o: Partial<StatementPayment> & {
    id: string;
    invoiceId: string;
    amount: number;
    receivedAt: string;
  },
): StatementPayment => ({ method: "check", ...o });

Deno.test("REQ-1214 statement: the opening balance is what was owed before `from` — invoices issued before it minus payments received before it", () => {
  const s = buildAccountStatement({
    from: "2026-03-01",
    to: "2026-03-31",
    invoices: [
      inv({
        id: "inv-1",
        amount: 100_00,
        issuedDate: "2026-01-10",
        dueDate: "2026-02-09",
      }),
      inv({
        id: "inv-2",
        amount: 50_00,
        issuedDate: "2026-02-20",
        dueDate: "2026-03-22",
      }),
    ],
    payments: [
      pay({
        id: "p1",
        invoiceId: "inv-1",
        amount: 40_00,
        receivedAt: "2026-02-01",
      }),
    ],
  });
  assertEquals(s.openingCents, 110_00);
  assertEquals(s.chargesCents, 0);
  assertEquals(s.paymentsCents, 0);
  assertEquals(s.closingCents, 110_00);
  assertEquals(s.rows, []);
});

Deno.test("REQ-1214 statement: charges and credits in date order, each row carrying the running balance; the closing balance is the amount due", () => {
  const s = buildAccountStatement({
    from: "2026-03-01",
    to: "2026-03-31",
    invoices: [
      inv({
        id: "inv-1",
        amount: 100_00,
        issuedDate: "2026-02-10",
        dueDate: "2026-03-12",
      }),
      inv({
        id: "inv-3",
        amount: 75_50,
        issuedDate: "2026-03-20",
        dueDate: "2026-04-19",
        jobName: "Gutter clean",
      }),
      inv({
        id: "inv-2",
        amount: 200_00,
        issuedDate: "2026-03-05",
        dueDate: "2026-04-04",
        description: "Roof patch\nnorth side",
      }),
    ],
    payments: [
      pay({
        id: "p2",
        invoiceId: "inv-2",
        amount: 150_00,
        receivedAt: "2026-03-25T15:00:00Z",
        method: "zelle",
        reference: "ZL-9",
      }),
      pay({
        id: "p1",
        invoiceId: "inv-1",
        amount: 100_00,
        receivedAt: "2026-03-10",
      }),
    ],
  });
  assertEquals(s.openingCents, 100_00);
  assertEquals(
    s.rows.map((
      r,
    ) => [r.date, r.kind, r.invoiceNumber, r.amountCents, r.balanceCents]),
    [
      ["2026-03-05", "charge", "INV-2", 200_00, 300_00],
      ["2026-03-10", "credit", "INV-1", 100_00, 200_00],
      ["2026-03-20", "charge", "INV-3", 75_50, 275_50],
      ["2026-03-25", "credit", "INV-2", 150_00, 125_50],
    ],
  );
  assertEquals(
    s.rows[0].description,
    "Roof patch",
    "the first line when there is no job name",
  );
  assertEquals(s.rows[2].description, "Gutter clean");
  assertEquals([s.rows[3].method, s.rows[3].reference], ["zelle", "ZL-9"]);
  assertEquals(s.chargesCents, 275_50);
  assertEquals(s.paymentsCents, 250_00);
  assertEquals(s.closingCents, 125_50);
});

Deno.test("REQ-1214 statement: drafts, scheduled and voided invoices are left out; a reversed (charged-back) payment is no credit", () => {
  const s = buildAccountStatement({
    from: "2026-03-01",
    to: "2026-03-31",
    invoices: [
      inv({
        id: "inv-1",
        amount: 100_00,
        issuedDate: "2026-03-02",
        dueDate: "2026-04-01",
      }),
      inv({
        id: "draft",
        amount: 999_00,
        status: "draft",
        createdAt: "2026-03-03T00:00:00Z",
      }),
      inv({
        id: "sched",
        amount: 888_00,
        status: "scheduled",
        dueDate: "2026-03-15",
      }),
      inv({
        id: "void",
        amount: 777_00,
        status: "void",
        issuedDate: "2026-03-04",
      }),
      inv({
        id: "nostatus",
        amount: 666_00,
        status: undefined,
        issuedDate: "2026-03-04",
      }),
    ],
    payments: [
      pay({
        id: "p1",
        invoiceId: "inv-1",
        amount: 100_00,
        receivedAt: "2026-03-05",
        reversedAt: "2026-03-09T00:00:00Z",
      }),
      pay({
        id: "p2",
        invoiceId: "inv-1",
        amount: 30_00,
        receivedAt: "2026-03-06",
      }),
      pay({
        id: "p3",
        invoiceId: "void",
        amount: 10_00,
        receivedAt: "2026-03-06",
      }),
    ],
  });
  assertEquals(
    s.rows.map((r) => `${r.kind}:${r.invoiceNumber}:${r.amountCents}`),
    [
      "charge:INV-1:10000",
      "credit:INV-1:3000",
    ],
  );
  assertEquals(s.closingCents, 70_00);
  assertEquals(s.everInvoiced, true);
});

Deno.test("REQ-1214 statement: a payment in the period for an invoice issued before it is a credit in the period, against the opening balance", () => {
  const s = buildAccountStatement({
    from: "2026-03-01",
    to: "2026-03-31",
    invoices: [
      inv({
        id: "inv-1",
        amount: 500_00,
        issuedDate: "2026-01-15",
        dueDate: "2026-02-14",
      }),
    ],
    payments: [
      pay({
        id: "p1",
        invoiceId: "inv-1",
        amount: 200_00,
        receivedAt: "2026-03-03",
      }),
    ],
  });
  assertEquals(s.openingCents, 500_00);
  assertEquals(s.rows.map((r) => [r.kind, r.invoiceNumber, r.balanceCents]), [[
    "credit",
    "INV-1",
    300_00,
  ]]);
  assertEquals(s.closingCents, 300_00);
  assertEquals(s.oldestOpenDate, "2026-01-15");
});

Deno.test("REQ-1214 statement: aging as of `to` — current, 1–30, 31–60, 61–90, 90+ days past due, at the 30/31-day edge", () => {
  const to = "2026-06-30";
  const due = (days: number) =>
    new Date(Date.parse(to + "T00:00:00Z") - days * 86_400_000).toISOString()
      .slice(0, 10);
  const s = buildAccountStatement({
    to,
    invoices: [
      inv({ id: "a", amount: 1_00, issuedDate: "2026-01-01", dueDate: due(0) }), // due today → current
      inv({ id: "b", amount: 2_00, issuedDate: "2026-01-01", dueDate: due(1) }),
      inv({
        id: "c",
        amount: 4_00,
        issuedDate: "2026-01-01",
        dueDate: due(30),
      }),
      inv({
        id: "d",
        amount: 8_00,
        issuedDate: "2026-01-01",
        dueDate: due(31),
      }),
      inv({
        id: "e",
        amount: 16_00,
        issuedDate: "2026-01-01",
        dueDate: due(60),
      }),
      inv({
        id: "f",
        amount: 32_00,
        issuedDate: "2026-01-01",
        dueDate: due(61),
      }),
      inv({
        id: "g",
        amount: 64_00,
        issuedDate: "2026-01-01",
        dueDate: due(90),
      }),
      inv({
        id: "h",
        amount: 128_00,
        issuedDate: "2026-01-01",
        dueDate: due(91),
      }),
      inv({
        id: "i",
        amount: 256_00,
        issuedDate: "2026-01-01",
        dueDate: "2026-07-30",
      }), // not due yet
      // issued after `to`: not on this statement, not aged
      inv({
        id: "later",
        amount: 999_00,
        issuedDate: "2026-07-01",
        dueDate: "2026-07-31",
      }),
      // part-paid before `to`: only what is still open is aged
      inv({
        id: "part",
        amount: 100_00,
        issuedDate: "2026-01-01",
        dueDate: due(45),
      }),
    ],
    payments: [
      pay({
        id: "p",
        invoiceId: "part",
        amount: 60_00,
        receivedAt: "2026-06-01",
      }),
      // after `to`: does not reduce the aging as of `to`
      pay({
        id: "q",
        invoiceId: "h",
        amount: 128_00,
        receivedAt: "2026-07-02",
      }),
    ],
  });
  assertEquals(s.aging, {
    currentCents: 1_00 + 256_00,
    days1to30Cents: 2_00 + 4_00,
    days31to60Cents: 8_00 + 16_00 + 40_00,
    days61to90Cents: 32_00 + 64_00,
    days90plusCents: 128_00,
  });
  const agingSum = Object.values(s.aging).reduce((a, b) => a + b, 0);
  assertEquals(agingSum, s.closingCents, "everything due is in one bucket");
  assertEquals(s.rows.some((r) => r.invoiceNumber === "LATER"), false);
});

Deno.test("REQ-1214 statement: all time — no `from` starts the period at the first charge or credit, with no opening balance", () => {
  const s = buildAccountStatement({
    to: "2026-03-31",
    invoices: [
      inv({
        id: "inv-1",
        amount: 10_00,
        issuedDate: "2025-11-02",
        dueDate: "2025-12-02",
      }),
    ],
    payments: [],
  });
  assertEquals(s.from, "2025-11-02");
  assertEquals(s.openingCents, 0);
  assertEquals(s.rows.length, 1);
  assertEquals(s.closingCents, 10_00);
});

Deno.test("REQ-1214 statement: an invoice marked paid with no payment recorded is credited on the day it was paid, so the amount due matches the customer's balance", () => {
  const s = buildAccountStatement({
    from: "2026-03-01",
    to: "2026-03-31",
    invoices: [
      inv({
        id: "inv-1",
        amount: 80_00,
        status: "paid",
        issuedDate: "2026-03-02",
        dueDate: "2026-04-01",
        paidAt: "2026-03-08T12:00:00Z",
      }),
    ],
    payments: [],
  });
  assertEquals(
    s.rows.map((
      r,
    ) => [r.date, r.kind, r.amountCents, r.balanceCents, r.method]),
    [
      ["2026-03-02", "charge", 80_00, 80_00, undefined],
      ["2026-03-08", "credit", 80_00, 0, "marked_paid"],
    ],
  );
  assertEquals(s.closingCents, 0);
});

Deno.test("REQ-1214 statement: an issued invoice with no issuedDate is dated by when it was sent", () => {
  const s = buildAccountStatement({
    from: "2026-03-01",
    to: "2026-03-31",
    invoices: [
      inv({
        id: "inv-1",
        amount: 10_00,
        sentAt: "2026-03-09T18:00:00Z",
        dueDate: "2026-04-08",
      }),
    ],
    payments: [],
  });
  assertEquals(s.rows[0].date, "2026-03-09");
});

Deno.test("REQ-1214 statement: a customer with no invoices has an empty statement", () => {
  const s = buildAccountStatement({
    from: "2026-01-01",
    to: "2026-12-31",
    invoices: [],
    payments: [],
  });
  assertEquals(s, {
    from: "2026-01-01",
    to: "2026-12-31",
    openingCents: 0,
    chargesCents: 0,
    paymentsCents: 0,
    closingCents: 0,
    rows: [],
    aging: {
      currentCents: 0,
      days1to30Cents: 0,
      days31to60Cents: 0,
      days61to90Cents: 0,
      days90plusCents: 0,
    },
    everInvoiced: false,
  });
  const allTime = buildAccountStatement({
    to: "2026-12-31",
    invoices: [],
    payments: [],
  });
  assertEquals(allTime.from, "2026-12-31");
});
