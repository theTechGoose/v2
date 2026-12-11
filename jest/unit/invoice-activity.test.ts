/**
 * REQ-1230 — the client's sheet (12/2/2026): "add invoice activity, they want
 * to know if their customer viewed their email (invoice)". Before: nothing
 * recorded a customer opening an invoice link, and the owner's invoice showed
 * no history of what was sent. The two pure rules: how opens are counted, and
 * how the invoice's activity list is put together.
 */
import * as fs from "fs";
import * as path from "path";
import {
  buildInvoiceActivity,
  isDayOnly,
  nextOpens,
  OPEN_BUCKET_MS,
  OPEN_QUIET_MS,
} from "../../shared/documents/invoice-activity";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const T0 = Date.parse("2026-12-10T14:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const who = { invoiceId: "inv1", userId: "alex" };

describe("REQ-1230 counting opens", () => {
  test("the first open starts the record, owned by the invoice's account", () => {
    expect(nextOpens(null, { ...who, now: T0 })).toEqual({
      invoiceId: "inv1",
      userId: "alex",
      firstAt: iso(T0),
      lastAt: iso(T0),
      countedAt: iso(T0),
      count: 1,
    });
  });

  test("a reload inside a minute writes nothing; later in the same hour it moves 'last' without counting again; an hour on it counts", () => {
    const first = nextOpens(null, { ...who, now: T0 })!;
    expect(OPEN_QUIET_MS).toBe(60_000);
    expect(OPEN_BUCKET_MS).toBe(3_600_000);
    expect(nextOpens(first, { ...who, now: T0 + 59_000 })).toBeNull();
    const later = nextOpens(first, { ...who, now: T0 + 20 * 60_000 })!;
    expect([later.count, later.firstAt, later.lastAt]).toEqual([1, iso(T0), iso(T0 + 20 * 60_000)]);
    const nextHour = nextOpens(later, { ...who, now: T0 + 61 * 60_000 })!;
    expect([nextHour.count, nextHour.firstAt, nextHour.lastAt]).toEqual([2, iso(T0), iso(T0 + 61 * 60_000)]);
  });
});

describe("REQ-1230 the activity list", () => {
  const invoice = { status: "sent" };
  const sentEmail = { createdAt: iso(T0), channel: "email", status: "sent", kind: "invoice", to: "ana@example.com" };
  const failedText = {
    createdAt: iso(T0 + 1000),
    channel: "text",
    status: "not_sent",
    kind: "invoice",
    to: "+15125550188",
    reasonCode: "fictional",
  };

  test("sent, then not opened yet", () => {
    const list = buildInvoiceActivity({ invoice, outbox: [failedText, sentEmail], opens: null, payments: [] });
    expect(list.map((e) => e.kind)).toEqual(["sent", "not_sent", "not_opened"]);
    expect(list[0]).toMatchObject({ channel: "email", to: "ana@example.com", at: iso(T0) });
    expect(list[1]).toMatchObject({ channel: "text", reasonCode: "fictional" });
    expect(list[2].at).toBeUndefined();
  });

  test("opened sits at the first open, with the count and the last time; then the claim, the reminder, the payment and the receipt, oldest first", () => {
    const list = buildInvoiceActivity({
      invoice: {
        status: "claimed",
        paymentIntent: { method: "venmo", amount: 6500, claimedAt: iso(T0 + 3 * 3_600_000) },
      },
      outbox: [
        sentEmail,
        { createdAt: iso(T0 + 2 * 3_600_000), channel: "email", status: "sent", kind: "reminder", to: "ana@example.com" },
        { createdAt: iso(T0 + 5 * 3_600_000), channel: "email", status: "sent", kind: "receipt", to: "ana@example.com" },
      ],
      opens: { ...who, firstAt: iso(T0 + 3_600_000), lastAt: iso(T0 + 4 * 3_600_000), countedAt: iso(T0 + 4 * 3_600_000), count: 3 },
      payments: [{ receivedAt: iso(T0 + 4.5 * 3_600_000), amount: 6500, method: "venmo" }],
    });
    expect(list.map((e) => e.kind)).toEqual(["sent", "opened", "reminder", "claimed", "payment", "receipt"]);
    expect(list[1]).toMatchObject({ at: iso(T0 + 3_600_000), count: 3, lastAt: iso(T0 + 4 * 3_600_000) });
    expect(list[3]).toMatchObject({ method: "venmo", amountCents: 6500 });
    expect(list[4]).toMatchObject({ method: "venmo", amountCents: 6500 });
  });

  test("a draft that was never sent has no 'not opened yet'; neither has a paid or a void invoice", () => {
    expect(buildInvoiceActivity({ invoice: { status: "draft" }, outbox: [], opens: null, payments: [] })).toEqual([]);
    for (const status of ["paid", "void"]) {
      const list = buildInvoiceActivity({ invoice: { status }, outbox: [sentEmail], opens: null, payments: [] });
      expect(list.map((e) => e.kind)).toEqual(["sent"]);
    }
    // issued without a send from the app (handed over, link copied): still waiting to be opened
    expect(
      buildInvoiceActivity({ invoice: { status: "sent" }, outbox: [], opens: null, payments: [] }).map((e) => e.kind),
    ).toEqual(["not_opened"]);
  });
});

describe("REQ-1230 wiring", () => {
  test("the customer's page reports the open from the browser, never for the business's own session", () => {
    const beacon = read("front-end/islands/InvoiceOpenBeacon.tsx");
    expect(beacon).toMatch(/\/opened/);
    expect(beacon).toMatch(/internal/);
    expect(read("front-end/routes/i/[id].tsx")).toMatch(/<InvoiceOpenBeacon/);
  });

  test("the owner's invoice detail shows the activity", () => {
    expect(read("front-end/islands/InvoicesPage.tsx")).toMatch(/<InvoiceActivity/);
    expect(read("front-end/components/InvoiceActivity.tsx")).toMatch(/data-cy="invoice-activity"/);
  });

  test("every line of the list has words in both languages", () => {
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      for (
        const key of [
          "invoiceActivity.title",
          "invoiceActivity.sent.email",
          "invoiceActivity.sent.text",
          "invoiceActivity.reminder.email",
          "invoiceActivity.reminder.text",
          "invoiceActivity.receipt.email",
          "invoiceActivity.receipt.text",
          "invoiceActivity.notSent.email",
          "invoiceActivity.notSent.text",
          "invoiceActivity.opened",
          "invoiceActivity.openedMore",
          "invoiceActivity.notOpened",
          "invoiceActivity.notOpenedHint",
          "invoiceActivity.claimed",
          "invoiceActivity.payment",
          "notify.invoice.opened",
        ]
      ) {
        expect(typeof dict[key]).toBe("string");
      }
    }
  });
});

/**
 * REQ-1230 REVISION 2 — found 2026-12-11 while putting the list on the customer's page
 * (REQ-1242): the Record-payment form dates a payment with a day and no time ("2026-12-10").
 * Sorted as a string that day came ahead of everything timed on it, and read as a timestamp it
 * was midnight UTC — the evening before in the Americas.
 */
describe("REQ-1230 REVISION 2 a payment dated with a day and no time", () => {
  const sentEmail = { createdAt: iso(T0), channel: "email", status: "sent", kind: "invoice", to: "ana@example.com" };
  const opens = { ...who, firstAt: iso(T0 + 3_600_000), lastAt: iso(T0 + 3_600_000), countedAt: iso(T0 + 3_600_000), count: 1 };

  test("recorded on that very day (what the Record-payment form sends): it comes after that day's send and open, at the moment it was recorded", () => {
    const recorded = iso(T0 + 2 * 3_600_000);
    const list = buildInvoiceActivity({
      invoice: { status: "paid" },
      outbox: [sentEmail],
      opens,
      payments: [{ receivedAt: "2026-12-10", createdAt: recorded, amount: 6500, method: "zelle" }],
    });
    expect(list.map((e) => e.kind)).toEqual(["sent", "opened", "payment"]);
    expect(list[2].at).toBe(recorded);
  });

  test("dated back by hand: it keeps its day, with no time — after what is timed on that day, before the next day", () => {
    const list = buildInvoiceActivity({
      invoice: { status: "paid" },
      outbox: [
        sentEmail,
        { createdAt: "2026-12-11T10:00:00.000Z", channel: "email", status: "sent", kind: "receipt", to: "ana@example.com" },
      ],
      opens: null,
      payments: [{ receivedAt: "2026-12-10", createdAt: "2026-12-12T09:00:00.000Z", amount: 6500, method: "check" }],
    });
    expect(list.map((e) => e.kind)).toEqual(["sent", "payment", "receipt"]);
    expect(list[1].at).toBe("2026-12-10");
  });

  test("a day with no time is told apart, and the list shows it as its day alone", () => {
    expect(isDayOnly("2026-12-10")).toBe(true);
    expect(isDayOnly(iso(T0))).toBe(false);
    expect(isDayOnly(undefined)).toBe(false);
    expect(read("front-end/components/InvoiceActivity.tsx")).toMatch(/if \(isDayOnly\(iso\)\)/);
  });
});
