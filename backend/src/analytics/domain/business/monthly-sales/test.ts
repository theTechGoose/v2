/**
 * REQ-1216 — client issue sheet, 2026-12-02: "Reports, Alex wants to know how
 * much he sold on November, automatically in total."
 *
 * The pure arithmetic behind GET /analytics/sales-by-month: "Sold" in a month
 * is the total of the invoices ISSUED in it (`issuedDate ?? createdAt`, the
 * CSV export's own date rule), drafts / scheduled / void left out;
 * "Collected" is the payments RECEIVED in it (`receivedAt`), charged-back
 * payments left out. Month boundaries are the business's own time zone; a
 * plain YYYY-MM-DD date is its own month.
 */
import { assertEquals } from "#std/assert";
import type { Invoice } from "@paperwork/dto/invoice.ts";
import type { Payment } from "@paperwork/dto/payment.ts";
import { isSold, monthKeyOf, monthlySales } from "./mod.ts";

const NY = "America/New_York";
let n = 0;
const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: `i-${++n}`,
    userId: "u-1",
    amount: 10000,
    status: "sent",
    dueDate: "2026-12-31",
    createdAt: "2026-06-01T12:00:00.000Z",
    updatedAt: "2026-06-01T12:00:00.000Z",
    ...over,
  }) as Invoice;
const pay = (over: Partial<Payment>): Payment =>
  ({
    id: `p-${++n}`,
    userId: "u-1",
    invoiceId: "i-x",
    amount: 5000,
    method: "check",
    receivedAt: "2026-06-01T12:00:00.000Z",
    createdAt: "2026-06-01T12:00:00.000Z",
    updatedAt: "2026-06-01T12:00:00.000Z",
    ...over,
  }) as Payment;

Deno.test("REQ-1216 monthKeyOf: a plain YYYY-MM-DD date is its own month; a timestamp falls in the business's zone's month", () => {
  assertEquals(monthKeyOf("2026-11-30", NY), "2026-11");
  assertEquals(monthKeyOf("2026-12-01", "Pacific/Honolulu"), "2026-12");
  // 02:00 UTC on Dec 1 is still Nov 30 in New York
  assertEquals(monthKeyOf("2026-12-01T02:00:00.000Z", NY), "2026-11");
  assertEquals(monthKeyOf("2026-12-01T02:00:00.000Z", "UTC"), "2026-12");
  // 05:30 UTC on Nov 1 is already Nov 1 in New York (EDT, UTC-4)
  assertEquals(monthKeyOf("2026-11-01T05:30:00.000Z", NY), "2026-11");
  assertEquals(monthKeyOf("", NY), null);
  assertEquals(monthKeyOf(undefined, NY), null);
  assertEquals(monthKeyOf("not a date", NY), null);
});

Deno.test("REQ-1216 isSold: issued invoices count; draft, scheduled, void and no status do not", () => {
  for (const s of ["sent", "viewed", "claimed", "paid", "pending"]) {
    assertEquals(isSold(inv({ status: s })), true, s);
  }
  for (const s of ["draft", "scheduled", "void", undefined]) {
    assertEquals(isSold(inv({ status: s })), false, String(s));
  }
  assertEquals(
    isSold(inv({ status: "sent", voidedAt: "2026-11-02T00:00:00Z" })),
    false,
    "a voided stamp is void whatever the status says",
  );
});

Deno.test("REQ-1216 monthlySales: invoices bucket by issued date (else created) at the month boundary, in the business's zone", () => {
  const r = monthlySales(
    [
      inv({ amount: 100000, issuedDate: "2026-11-30" }),
      inv({ amount: 25000, issuedDate: "2026-11-01" }),
      inv({ amount: 70000, issuedDate: "2026-12-01" }),
      // no issuedDate: the created timestamp, 9 pm Nov 30 in New York
      inv({ amount: 5000, createdAt: "2026-12-01T02:00:00.000Z" }),
    ],
    [],
    { year: 2026, timeZone: NY },
  );
  assertEquals(r.year, 2026);
  assertEquals(r.months.length, 12);
  assertEquals(r.months.map((m) => m.month)[0], "2026-01");
  assertEquals(r.months[11].month, "2026-12");
  assertEquals(r.months[10], {
    month: "2026-11",
    invoicedCents: 130000,
    invoiceCount: 3,
    collectedCents: 0,
    paymentCount: 0,
  });
  assertEquals(r.months[11].invoicedCents, 70000);
  assertEquals(r.months[11].invoiceCount, 1);
  assertEquals(r.totals, {
    invoicedCents: 200000,
    invoiceCount: 4,
    collectedCents: 0,
    paymentCount: 0,
  });
  assertEquals(r.latestMonth, "2026-12");
  assertEquals(r.timeZone, NY);
});

Deno.test("REQ-1216 monthlySales: drafts, scheduled, void and charged-back payments count toward nothing", () => {
  const r = monthlySales([
    inv({ amount: 50000, issuedDate: "2026-11-10" }),
    inv({ amount: 9900, status: "draft", issuedDate: "2026-11-10" }),
    inv({ amount: 9900, status: "scheduled", issuedDate: "2026-11-10" }),
    inv({ amount: 9900, status: "void", issuedDate: "2026-11-10" }),
  ], [
    pay({ amount: 20000, receivedAt: "2026-11-12" }),
    pay({
      amount: 7000,
      receivedAt: "2026-11-13",
      reversedAt: "2026-11-20T00:00:00Z",
    }),
  ], { year: 2026, timeZone: NY });
  assertEquals(r.months[10], {
    month: "2026-11",
    invoicedCents: 50000,
    invoiceCount: 1,
    collectedCents: 20000,
    paymentCount: 1,
  });
});

Deno.test("REQ-1216 monthlySales: a partial payment counts toward Collected in the month it was received, not the month invoiced", () => {
  const r = monthlySales(
    [inv({ id: "big", amount: 300000, issuedDate: "2026-10-28" })],
    [
      pay({ invoiceId: "big", amount: 100000, receivedAt: "2026-10-30" }),
      // 11 pm Nov 30 in New York = Dec 1 04:00 UTC
      pay({
        invoiceId: "big",
        amount: 50000,
        receivedAt: "2026-12-01T04:00:00.000Z",
      }),
      pay({ invoiceId: "big", amount: 25000, receivedAt: "2026-12-02" }),
    ],
    { year: 2026, timeZone: NY },
  );
  assertEquals(r.months[9].invoicedCents, 300000);
  assertEquals(r.months[9].collectedCents, 100000);
  assertEquals(r.months[10].invoicedCents, 0);
  assertEquals(r.months[10].collectedCents, 50000);
  assertEquals(r.months[10].paymentCount, 1);
  assertEquals(r.months[11].collectedCents, 25000);
  assertEquals(r.totals.collectedCents, 175000);
  assertEquals(r.totals.paymentCount, 3);
  assertEquals(r.latestMonth, "2026-10", "the latest month with sales");
});

Deno.test("REQ-1216 monthlySales: years with data, newest first; the year defaults to the latest sales month's", () => {
  const invoices = [
    inv({ amount: 1000, issuedDate: "2025-03-04" }),
    inv({ amount: 2000, issuedDate: "2026-11-04" }),
    inv({ amount: 3000, status: "draft", issuedDate: "2027-01-04" }),
  ];
  const payments = [pay({ amount: 500, receivedAt: "2024-12-31" })];
  const r = monthlySales(invoices, payments, { timeZone: NY });
  assertEquals(r.years, [2026, 2025, 2024]);
  assertEquals(r.year, 2026);
  assertEquals(r.latestMonth, "2026-11");
  const y25 = monthlySales(invoices, payments, { year: 2025, timeZone: NY });
  assertEquals(y25.year, 2025);
  assertEquals(y25.totals.invoicedCents, 1000);
  assertEquals(y25.months[2].invoiceCount, 1);
  assertEquals(y25.latestMonth, "2026-11", "the latest month is account-wide");
  // a year with no data still answers twelve empty months
  const y20 = monthlySales(invoices, payments, { year: 2020, timeZone: NY });
  assertEquals(y20.months.every((m) => m.invoiceCount === 0), true);
  assertEquals(y20.totals.invoicedCents, 0);
});

Deno.test("REQ-1216 monthlySales: an empty account answers twelve zero months, no years, no latest month, the current year in the zone", () => {
  const r = monthlySales([], [], {
    timeZone: NY,
    now: new Date("2027-01-01T03:00:00.000Z"), // still Dec 31 2026 in New York
  });
  assertEquals(r.year, 2026);
  assertEquals(r.years, []);
  assertEquals(r.latestMonth, null);
  assertEquals(r.months.length, 12);
  assertEquals(r.totals, {
    invoicedCents: 0,
    invoiceCount: 0,
    collectedCents: 0,
    paymentCount: 0,
  });
  // drafts only is still "nothing sold"
  const drafts = monthlySales(
    [inv({ status: "draft", issuedDate: "2026-11-01" })],
    [],
    { timeZone: NY, now: new Date("2026-12-10T12:00:00Z") },
  );
  assertEquals(drafts.years, []);
  assertEquals(drafts.latestMonth, null);
});
