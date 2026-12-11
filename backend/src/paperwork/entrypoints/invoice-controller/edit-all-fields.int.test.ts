/**
 * REQ-1262 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — over HTTP, app booted:
 * `PUT /invoices/:id` changes every field an invoice is made with. On a
 * draft the change is the invoice at once; on a sent one it waits as a
 * pending revision and publishing it puts all of it on the live record and
 * the customer's page; a scheduled invoice's send date moves at once. The
 * customer an invoice is moved to must be the account's own.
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

const PORT = 9262;
const BASE = `http://localhost:${PORT}`;

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
async function call(method: string, path: string, body?: unknown, sid?: string): Promise<Res> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(sid ? { "x-session-id": sid } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string, name: string): Promise<string> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", { phoneNumber: phone, code: stored!.code });
  const sid = v.body.sessionId as string;
  await call("PUT", "/me", { name, language: "en" }, sid);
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

const EDIT = (customerId: string) => ({
  customerId,
  billTo: { id: customerId, name: "Luis Vega", businessName: "Vega LLC", email: "luis@blackhole.postmarkapp.com", phoneNumber: "5125550142", address: "4 Ash Ave" },
  serviceAddress: "12 Pine Rd",
  serviceDateFrom: "2026-12-02",
  serviceDateTo: "2026-12-04",
  lineItems: [{ description: "Mowing", quantity: 3, unit: "ea", price: 4000 }],
  subtotalCents: 12000,
  discountCents: 2000,
  discountReason: "Loyal customer",
  taxRateBp: 1000,
  taxCents: 1000,
  amount: 11000,
  issuedDate: "2026-12-06",
  netDays: 30,
  dueDate: "2027-01-05",
  paymentInstructions: "Check to Dana Reyes",
});

function assertEdited(inv: Record<string, unknown>, customerId: string, label: string) {
  const want = EDIT(customerId) as Record<string, unknown>;
  for (const k of ["customerId", "serviceAddress", "serviceDateFrom", "serviceDateTo", "subtotalCents", "discountCents", "discountReason", "taxRateBp", "taxCents", "amount", "issuedDate", "netDays", "dueDate", "paymentInstructions"]) {
    assertEquals(inv[k], want[k], `${label}: ${k}`);
  }
  const bill = inv.billTo as Record<string, unknown>;
  assertEquals(bill.name, "Luis Vega", `${label}: bill-to name`);
  assertEquals(bill.email, "luis@blackhole.postmarkapp.com", `${label}: bill-to email`);
  assertEquals(bill.address, "4 Ash Ave", `${label}: bill-to address`);
  const lines = inv.lineItems as { quantity: number; price: number }[];
  assertEquals([lines.length, lines[0].quantity, lines[0].price], [1, 3, 4000], `${label}: the line's quantity and price`);
}

Deno.test({
  name: "REQ-1262: PUT /invoices/:id changes every field — at once on a draft, as a revision on a sent invoice (published → live and on the customer's page), the send date of a scheduled one; never to another account's customer",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async () => {
      const sid = await login("+15125550140", "Dana Reyes");
      const a = (await call("POST", "/customers", { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" }, sid)).body;
      const b = (await call("POST", "/customers", { name: "Luis Vega", email: "luis@blackhole.postmarkapp.com" }, sid)).body;
      const make = async (status: string, extra: Record<string, unknown> = {}) =>
        (await call("POST", "/invoices", {
          customerId: a.id,
          status,
          jobName: "Lawn care",
          amount: 8000,
          lineItems: [{ description: "Mowing", quantity: 1, unit: "ea", price: 8000 }],
          dueDate: "2026-12-31",
          ...extra,
        }, sid)).body;

      // a draft: the edit is the invoice
      const draft = await make("draft");
      const put1 = await call("PUT", `/invoices/${draft.id}`, EDIT(b.id), sid);
      assertEquals(put1.status, 200, JSON.stringify(put1.body).slice(0, 300));
      assertEdited((await call("GET", `/invoices/${draft.id}`, undefined, sid)).body, b.id, "draft");

      // a sent invoice: the edit waits, the customer's page still shows the old bill
      const sent = await make("sent");
      const put2 = await call("PUT", `/invoices/${sent.id}`, EDIT(b.id), sid);
      assertEquals(put2.status, 200, JSON.stringify(put2.body).slice(0, 300));
      const waiting = (await call("GET", `/invoices/${sent.id}`, undefined, sid)).body;
      assertEquals(waiting.amount, 8000, "sent: nothing changed before publishing");
      assertEquals(waiting.dueDate, "2026-12-31", "sent: the due date is still the published one");
      assert(waiting.pendingRevision, "sent: the edit waits as a pending revision");
      const pubBefore = (await call("GET", `/invoices/${sent.id}/public`)).body;
      assertEquals(pubBefore.amount, 8000, "sent: the customer's page still shows $80");
      const published = await call("POST", `/invoices/${sent.id}/publish`, { notify: false }, sid);
      assertEquals(published.status, 200, JSON.stringify(published.body).slice(0, 300));
      assertEdited((await call("GET", `/invoices/${sent.id}`, undefined, sid)).body, b.id, "published");
      const pub = (await call("GET", `/invoices/${sent.id}/public`)).body;
      assertEquals(pub.amount, 11000, "the customer's page shows the new total");
      assertEquals(pub.dueDate, "2027-01-05", "and the new due date");

      // a scheduled invoice: its send date moves at once
      const sched = await make("scheduled", { scheduledFor: "2026-12-20" });
      const put3 = await call("PUT", `/invoices/${sched.id}`, { scheduledFor: "2026-12-27" }, sid);
      assertEquals(put3.status, 200);
      const moved = (await call("GET", `/invoices/${sched.id}`, undefined, sid)).body;
      assertEquals(String(moved.scheduledFor).slice(0, 10), "2026-12-27", "the send date moved");

      // another account's customer is never accepted
      const other = await login("+15125550141", "Omar Diaz");
      const theirs = (await call("POST", "/customers", { name: "Not Yours" }, other)).body;
      const draft2 = await make("draft");
      const put4 = await call("PUT", `/invoices/${draft2.id}`, { customerId: theirs.id }, sid);
      assert(put4.status >= 400 && put4.status < 500, `a foreign customer is refused, got ${put4.status}`);
      const kept = (await call("GET", `/invoices/${draft2.id}`, undefined, sid)).body;
      assertEquals(kept.customerId, a.id, "the invoice stays with its own customer");
      const post = await call("POST", "/invoices", { customerId: theirs.id, status: "draft", amount: 5000, dueDate: "2026-12-31" }, sid);
      assert(post.status >= 400 && post.status < 500, `a new invoice for a foreign customer is refused too, got ${post.status}`);
    }),
});
