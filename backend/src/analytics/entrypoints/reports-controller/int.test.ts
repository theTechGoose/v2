/**
 * REQ-1216 — GET /analytics/sales-by-month over real HTTP: the months of a
 * year with what was sold (invoices issued) and collected (payments
 * received), the year totals and the years with data — for the signed-in
 * account only. Records are written through the stores (fast); the read is
 * HTTP.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { getKv, resetKv } from "@core/data/kv/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import type { SalesByMonth } from "@analytics/dto/sales-by-month.ts";

@Module({ imports: [AnalyticsModule] })
class TestApp {}

const PORT = 9937;
const BASE = `http://localhost:${PORT}`;

async function login(phone: string): Promise<{ sid: string; userId: string }> {
  await (await fetch(`${BASE}/auth/send-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone }),
  })).body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`${BASE}/auth/verify-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  const profile = await fetch(`${BASE}/profile`, {
    headers: { "x-session-id": v.sessionId },
  }).then((r) => r.json());
  return { sid: v.sessionId, userId: profile.user.id };
}

async function get(
  sid: string | null,
  query = "",
): Promise<{ status: number; body: SalesByMonth & Record<string, unknown> }> {
  const res = await fetch(`${BASE}/analytics/sales-by-month${query}`, {
    headers: sid ? { "x-session-id": sid } : {},
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch { /* keep raw */ }
  return {
    status: res.status,
    body: body as SalesByMonth & Record<string, unknown>,
  };
}

Deno.test("REQ-1216 GET /analytics/sales-by-month: invoices issued + payments received across two months and two years, in the business's zone, scoped to the signed-in account", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const alex = await login("+15125550111");
    const other = await login("+15125550222");
    const invoices = new InvoiceStore();
    const payments = new PaymentStore();
    // Alex's business runs on Los Angeles time
    await new BusinessIdentityStore().upsert(alex.userId, {
      timezone: "America/Los_Angeles",
    });

    const nov1 = await invoices.create(alex.userId, {
      amount: 120000,
      status: "sent",
      issuedDate: "2026-11-03",
    });
    await invoices.create(alex.userId, {
      amount: 80000,
      status: "paid",
      issuedDate: "2026-11-30",
    });
    await invoices.create(alex.userId, {
      amount: 45000,
      status: "viewed",
      issuedDate: "2026-12-01",
    });
    await invoices.create(alex.userId, {
      amount: 30000,
      status: "paid",
      issuedDate: "2025-06-15",
    });
    // not sold: a draft, a scheduled milestone, a voided invoice
    await invoices.create(alex.userId, {
      amount: 99900,
      status: "draft",
      issuedDate: "2026-11-10",
    });
    await invoices.create(alex.userId, {
      amount: 99900,
      status: "scheduled",
      issuedDate: "2026-11-11",
    });
    await invoices.create(alex.userId, {
      amount: 99900,
      status: "void",
      issuedDate: "2026-11-12",
    });
    // collected: a partial payment in November (9 pm Nov 30 in LA = Dec 1 UTC)
    await payments.create(alex.userId, {
      invoiceId: nov1.id,
      amount: 50000,
      method: "zelle",
      receivedAt: "2026-12-01T05:00:00.000Z",
    });
    await payments.create(alex.userId, {
      invoiceId: nov1.id,
      amount: 20000,
      method: "check",
      receivedAt: "2026-12-05",
    });
    // a charged-back payment counts toward nothing
    const back = await payments.create(alex.userId, {
      invoiceId: nov1.id,
      amount: 77700,
      method: "card",
      receivedAt: "2026-11-20",
    });
    // stamped the way POST /payments/:id/chargeback stamps it (REQ-926)
    const kv = await getKv();
    await kv.set(["payment", back.id], {
      ...back,
      reversedAt: "2026-11-25T00:00:00.000Z",
    });
    // the other account's November sale is never Alex's
    const theirs = await invoices.create(other.userId, {
      amount: 555500,
      status: "sent",
      issuedDate: "2026-11-15",
    });
    await payments.create(other.userId, {
      invoiceId: theirs.id,
      amount: 555500,
      method: "cash",
      receivedAt: "2026-11-16",
    });

    // no session → 401
    assertEquals((await get(null)).status, 401);

    // no ?year → the year of the latest sales month
    const def = await get(alex.sid);
    assertEquals(def.status, 200);
    assertEquals(def.body.year, 2026);
    assertEquals(def.body.latestMonth, "2026-12");
    assertEquals(def.body.years, [2026, 2025]);
    assertEquals(def.body.timeZone, "America/Los_Angeles");
    assertEquals(def.body.months.length, 12);
    assertEquals(def.body.months[10], {
      month: "2026-11",
      invoicedCents: 200000,
      invoiceCount: 2,
      collectedCents: 50000,
      paymentCount: 1,
    });
    assertEquals(def.body.months[11], {
      month: "2026-12",
      invoicedCents: 45000,
      invoiceCount: 1,
      collectedCents: 20000,
      paymentCount: 1,
    });
    assertEquals(def.body.totals, {
      invoicedCents: 245000,
      invoiceCount: 3,
      collectedCents: 70000,
      paymentCount: 2,
    });

    // ?year=2025 → that year's months, the same years and latest month
    const y25 = await get(alex.sid, "?year=2025");
    assertEquals(y25.status, 200);
    assertEquals(y25.body.year, 2025);
    assertEquals(y25.body.months[5].invoicedCents, 30000);
    assertEquals(y25.body.totals.invoicedCents, 30000);
    assertEquals(y25.body.totals.collectedCents, 0);
    assertEquals(y25.body.latestMonth, "2026-12");

    // a bad year is refused
    const bad = await get(alex.sid, "?year=abc");
    assertEquals(bad.status, 400);
    assertEquals(bad.body.reason, "invalid");

    // the other account sees only its own sale
    const them = await get(other.sid, "?year=2026");
    assertEquals(them.body.totals, {
      invoicedCents: 555500,
      invoiceCount: 1,
      collectedCents: 555500,
      paymentCount: 1,
    });
    assertEquals(them.body.years, [2026]);
    assertEquals(them.body.timeZone, "America/New_York");
  } finally {
    await server.stop();
  }
});

Deno.test("REQ-1216 GET /analytics/sales-by-month: an account with no invoices answers twelve empty months and no years", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const { sid } = await login("+15125550333");
    const r = await get(sid);
    assertEquals(r.status, 200);
    assertEquals(r.body.years, []);
    assertEquals(r.body.latestMonth, null);
    assertEquals(r.body.months.length, 12);
    assertEquals(r.body.totals.invoiceCount, 0);
  } finally {
    await server.stop();
  }
});
