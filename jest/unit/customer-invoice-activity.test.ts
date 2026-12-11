/**
 * REQ-1242 — Raphael, 2026-12-11: "i want to be able to see the events in
 * customer view -> invoices". Before: an invoice's activity (REQ-1230) was
 * drawn only on the invoice screen; a customer's page listed her invoices
 * with no events. The pure rule here is the headline — the one event shown
 * under an invoice until its list is opened — and the wiring that puts the
 * events on the customer's page.
 */
import * as fs from "fs";
import * as path from "path";
import {
  type ActivityEvent,
  activityHeadline,
} from "../../shared/documents/invoice-activity";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const sent: ActivityEvent = { kind: "sent", at: "2026-12-01T15:00:00.000Z", channel: "email", to: "ana@example.com" };
const opened: ActivityEvent = { kind: "opened", at: "2026-12-02T09:30:00.000Z", count: 2, lastAt: "2026-12-05T10:00:00.000Z" };
const reminder: ActivityEvent = { kind: "reminder", at: "2026-12-08T15:00:00.000Z", channel: "text", to: "+15125550100" };
const payment: ActivityEvent = { kind: "payment", at: "2026-12-09T12:00:00.000Z", amountCents: 6500, method: "zelle" };
const notOpened: ActivityEvent = { kind: "not_opened" };

describe("REQ-1242 the headline", () => {
  test("opened by the customer is the headline, whatever came after it", () => {
    expect(activityHeadline([sent, opened])).toBe(opened);
    expect(activityHeadline([sent, opened, reminder, payment])).toBe(opened);
  });

  test("while she has it and never looked: not opened yet", () => {
    expect(activityHeadline([sent, reminder, notOpened])).toBe(notOpened);
  });

  test("with no open either way it is the latest event; with no events there is none", () => {
    expect(activityHeadline([sent, payment])).toBe(payment);
    expect(activityHeadline([sent])).toBe(sent);
    expect(activityHeadline([])).toBeNull();
  });
});

describe("REQ-1242 wiring", () => {
  test("the customer's page answer builds each invoice's events with the invoice screen's own builder, reading the outbox once", () => {
    const coordinator = read("backend/src/analytics/domain/coordinators/build-customer-workspace/mod.ts");
    expect(coordinator).toMatch(/buildInvoiceActivity\(/);
    expect(coordinator).toMatch(/OutboxStore/);
    expect(coordinator).toMatch(/InvoiceOpensStore/);
    // one read of the outbox for the page, not one per invoice
    expect(coordinator.match(/outbox\.listByUser\(/g)?.length).toBe(1);
    for (const dto of ["backend/src/analytics/dto/customer-workspace.ts", "front-end/clients/customer-workspace.ts"]) {
      expect(read(dto)).toMatch(/activity: ActivityEvent\[\]/);
    }
  });

  test("the customer's page draws the events under each invoice, with the invoice screen's own words", () => {
    const page = read("front-end/islands/CustomerWorkspace.tsx");
    expect(page).toMatch(/data-cy="cws-invoice-activity"/);
    expect(page).toMatch(/data-cy="cws-invoice-activity-toggle"/);
    expect(page).toMatch(/activityHeadline\(/);
    expect(page).toMatch(/<ActivityRows/);
    // one renderer for both screens
    const list = read("front-end/components/InvoiceActivity.tsx");
    expect(list).toMatch(/export function ActivityRows/);
    expect(list.match(/<ActivityRows/g)?.length).toBe(1);
  });

  test("the button has words in both languages", () => {
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      expect(dict["invoiceActivity.toggle"]).toMatch(/\{count\}/);
    }
    expect(JSON.parse(read("lang/en.json"))["invoiceActivity.toggle"]).toBe("Activity ({count})");
    expect(JSON.parse(read("lang/es.json"))["invoiceActivity.toggle"]).toBe("Actividad ({count})");
  });
});
