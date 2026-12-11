/**
 * REQ-1236 — the client's sheet (12/7/26): "They want to have access to edit
 * invoices after creating them and paid ones."
 *
 * Over HTTP, app booted. A paid invoice takes a correction like any issued
 * one: the edit waits as a pending revision, publishing it makes a new
 * version on the same link, and the money received is never touched — a
 * higher total reopens the bill for the difference, a lower one is flagged as
 * an overpayment, the same total leaves it paid. Discounts, change orders
 * and delete stay off on a paid invoice (REQ-202 / REQ-485).
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [AnalyticsModule] })
class TestApp {}

const PORT = 40000 + Math.floor(Math.random() * 20000);
const BASE = `http://localhost:${PORT}`;

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
async function call(
  method: string,
  path: string,
  body?: unknown,
  sid?: string,
): Promise<Res> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(sid ? { "x-session-id": sid } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string): Promise<string> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const sid = v.body.sessionId as string;
  await call("PUT", "/me", { name: "Dana Reyes", language: "en" }, sid);
  return sid;
}

async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    await resetKv();
  }
}

const line = (price: number) => [{
  description: "Mowing",
  quantity: 1,
  price,
}];

const sentInvoice = (sid: string, amount = 8000) =>
  call("POST", "/invoices", {
    status: "sent",
    amount,
    jobName: "Mowing",
    lineItems: line(amount),
    billTo: { name: "Rosa Diaz", email: "rosa@blackhole.postmarkapp.com" },
  }, sid);

const pay = (sid: string, invoiceId: string, amount: number) =>
  call("POST", "/payments", {
    invoiceId,
    amount,
    method: "zelle",
    receivedAt: "2026-12-01T15:00:00.000Z",
  }, sid);

const owner = (sid: string, id: string) =>
  call("GET", `/invoices/${id}`, undefined, sid);
const customer = (id: string) => call("GET", `/invoices/${id}/public`);

Deno.test({
  name:
    "REQ-1236 a paid invoice is corrected: the edit waits, publishing it is a new version, a higher total reopens the bill for the difference and paying that closes it again",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async () => {
      const sid = await login("+15125550161");
      const inv = (await sentInvoice(sid)).body;
      assert((await pay(sid, inv.id, 8000)).status < 300);
      const paid = (await owner(sid, inv.id)).body;
      assertEquals(paid.status, "paid");
      assertEquals(paid.version ?? 1, 1);

      // the correction is accepted and waits: the customer still sees what was published
      const edit = await call("PUT", `/invoices/${inv.id}`, {
        amount: 10000,
        lineItems: line(10000),
        jobName: "Mowing and edging",
      }, sid);
      assertEquals(edit.status, 200, JSON.stringify(edit.body));
      assertEquals(edit.body.pendingRevision.amount, 10000);
      assertEquals(edit.body.status, "paid");
      const before = (await customer(inv.id)).body;
      assertEquals(before.amount, 8000);
      assertEquals(before.balanceCents, 0);

      const published = await call(
        "POST",
        `/invoices/${inv.id}/publish`,
        {},
        sid,
      );
      assertEquals(published.status, 200, JSON.stringify(published.body));
      assertEquals(published.body.version, 2);
      assertEquals(published.body.amount, 10000);
      assertEquals(published.body.jobName, "Mowing and edging");
      // the money received is untouched; the bill is open for the difference
      assertEquals(published.body.paidCents, 8000);
      assertEquals(published.body.status, "pending");
      assertEquals(published.body.paidAt ?? undefined, undefined);
      const after = (await customer(inv.id)).body;
      assertEquals(after.amount, 10000);
      assertEquals(after.balanceCents, 2000);
      // the version it was paid at is on file
      const versions =
        (await call("GET", `/invoices/${inv.id}/versions`, undefined, sid))
          .body;
      assertEquals(versions.length, 2);

      // the difference is paid: closed again
      assert((await pay(sid, inv.id, 2000)).status < 300);
      const closed = (await owner(sid, inv.id)).body;
      assertEquals(closed.status, "paid");
      assertEquals(closed.paidCents, 10000);
    }),
});

Deno.test({
  name:
    "REQ-1236 a paid invoice corrected to a lower total stays paid with the overpayment flagged; a correction of words only changes nothing about the money",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async () => {
      const sid = await login("+15125550162");
      const inv = (await sentInvoice(sid)).body;
      assert((await pay(sid, inv.id, 8000)).status < 300);
      const paidAt = (await owner(sid, inv.id)).body.paidAt;
      assert(paidAt);

      // words only
      const words = await call("PUT", `/invoices/${inv.id}`, {
        jobName: "Front yard mowing",
      }, sid);
      assertEquals(words.status, 200, JSON.stringify(words.body));
      const p1 = await call("POST", `/invoices/${inv.id}/publish`, {}, sid);
      assertEquals(p1.status, 200, JSON.stringify(p1.body));
      assertEquals(p1.body.jobName, "Front yard mowing");
      assertEquals(p1.body.status, "paid");
      assertEquals(p1.body.paidAt, paidAt);
      assertEquals(p1.body.overpaidCents, undefined);
      assertEquals((await customer(inv.id)).body.jobName, "Front yard mowing");

      // a lower total
      await call("PUT", `/invoices/${inv.id}`, {
        amount: 6000,
        lineItems: line(6000),
      }, sid);
      const p2 = await call("POST", `/invoices/${inv.id}/publish`, {}, sid);
      assertEquals(p2.status, 200, JSON.stringify(p2.body));
      assertEquals(p2.body.status, "paid");
      assertEquals(p2.body.paidAt, paidAt);
      assertEquals(p2.body.paidCents, 8000);
      assertEquals(p2.body.overpaidCents, 2000);
      assertEquals(p2.body.version, 3);
    }),
});

Deno.test({
  name:
    "REQ-1236 an invoice marked paid with no payment on record stays paid after a correction; discount, change order and delete stay off on a paid invoice; another account's is refused",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async () => {
      const sid = await login("+15125550163");
      const inv = (await sentInvoice(sid)).body;
      const marked = await call("PUT", `/invoices/${inv.id}`, {
        status: "paid",
        paidAt: "2026-12-02T10:00:00.000Z",
      }, sid);
      assertEquals(marked.body.status, "paid", JSON.stringify(marked.body));
      await call("PUT", `/invoices/${inv.id}`, {
        amount: 9500,
        lineItems: line(9500),
      }, sid);
      const pub = await call("POST", `/invoices/${inv.id}/publish`, {}, sid);
      assertEquals(pub.status, 200, JSON.stringify(pub.body));
      assertEquals(pub.body.amount, 9500);
      assertEquals(pub.body.status, "paid");

      for (
        const [method, path, body] of [
          ["POST", `/invoices/${inv.id}/discount`, { discountCents: 100 }],
          ["POST", `/invoices/${inv.id}/change-orders`, {
            description: "x",
            deltaAmountCents: 100,
          }],
          ["DELETE", `/invoices/${inv.id}`, undefined],
        ] as const
      ) {
        const r = await call(method, path, body, sid);
        assertEquals(r.status, 409, `${method} ${path}`);
        assertEquals(r.body.reason, "locked_paid", `${method} ${path}`);
      }

      const other = await login("+15125550164");
      const foreign = await call("PUT", `/invoices/${inv.id}`, {
        jobName: "Mine now",
      }, other);
      assertEquals(foreign.status, 403);
      const foreignPub = await call(
        "POST",
        `/invoices/${inv.id}/publish`,
        {},
        other,
      );
      assertEquals(foreignPub.status, 403);
    }),
});
