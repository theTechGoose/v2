/**
 * REQ-1268 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a chargeback's fee and
 * reason can be corrected. PUT /payments/:id/chargeback { feeCents, reason }
 * changes them on the same payment, which stays charged back (its stamp
 * kept); the invoice's fee line follows — the old fee out, the new fee in —
 * so the invoice ends up exactly as if the chargeback had been recorded with
 * the new fee. Nobody is messaged. Another account's payment → 404; a
 * payment that was not charged back → 409 `not_reversed`.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { EventBus } from "@core/business/events/mod.ts";
import { MarkInvoicePaid } from "@paperwork/domain/coordinators/mark-invoice-paid/mod.ts";

@Module({ imports: [AnalyticsModule] })
class TestApp {}

const PORT = 9279;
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
  await call("PUT", "/me", { name: "Chargeback Owner", language: "en" }, sid);
  return sid;
}

/** every event the app emits while the test runs (a message would be one) */
const emitted: string[] = [];
async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("POSTMARK_API_KEY");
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

/** a sent invoice paid in full by check; `itemized` false = amount-only */
async function paidInvoice(sid: string, itemized: boolean) {
  const inv = (await call(
    "POST",
    "/invoices",
    itemized
      ? {
        status: "sent",
        jobName: "Gutter clean",
        billTo: { name: "Rosa Diaz" },
        lineItems: [{
          description: "Gutter clean",
          quantity: 1,
          unit: "job",
          price: 25000,
        }],
        subtotalCents: 25000,
        amount: 25000,
      }
      : {
        status: "sent",
        jobName: "Fence stain",
        billTo: { name: "Rosa Diaz" },
        amount: 40000,
      },
    sid,
  )).body;
  assert(inv.id, JSON.stringify(inv));
  const pay = (await call("POST", "/payments", {
    invoiceId: inv.id,
    amount: inv.amount,
    method: "check",
    receivedAt: new Date().toISOString(),
  }, sid)).body;
  assert(pay.id, JSON.stringify(pay));
  return { inv, pay };
}

/** what the invoice owes and how, with the payment's id taken out of the fee line */
async function owed(sid: string, invoiceId: string, paymentId: string) {
  const i = (await call("GET", `/invoices/${invoiceId}`, undefined, sid)).body;
  return {
    status: i.status,
    amount: i.amount,
    subtotalCents: i.subtotalCents,
    taxCents: i.taxCents,
    paidCents: i.paidCents ?? 0,
    overpaidCents: i.overpaidCents ?? 0,
    paidAt: i.paidAt,
    lineItems: (i.lineItems ?? []).map((l: Record<string, unknown>) => ({
      ...l,
      ...(l.chargebackFor
        ? { chargebackFor: l.chargebackFor === paymentId ? "<it>" : "?" }
        : {}),
    })),
  };
}

for (const itemized of [true, false]) {
  Deno.test(
    `REQ-1268: charge back with fee A then edit to fee B leaves the ${
      itemized ? "itemized" : "amount-only"
    } invoice exactly as charging back with fee B; the payment stays charged back with the new fee and reason`,
    async () => {
      await withServer(async () => {
        const sid = await login(itemized ? "+15125550171" : "+15125550172");
        const edited = await paidInvoice(sid, itemized);
        const direct = await paidInvoice(sid, itemized);

        const cb = await call("POST", `/payments/${edited.pay.id}/chargeback`, {
          feeCents: 3500,
          reason: "Check bounced",
        }, sid);
        assertEquals(cb.status, 200, JSON.stringify(cb.body));
        const stamp = cb.body.reversedAt;

        emitted.length = 0;
        const put = await call("PUT", `/payments/${edited.pay.id}/chargeback`, {
          feeCents: 5000,
          reason: "Insufficient funds",
        }, sid);
        assertEquals(put.status, 200, JSON.stringify(put.body));
        assertEquals(
          [
            put.body.id,
            put.body.reversedAt,
            put.body.reversedFeeCents,
            put.body.reversedReason,
          ],
          [edited.pay.id, stamp, 5000, "Insufficient funds"],
          "the same payment, still charged back, with the new fee and reason",
        );
        assertEquals(emitted, [], "nobody is messaged — nothing is emitted");

        const db = await call("POST", `/payments/${direct.pay.id}/chargeback`, {
          feeCents: 5000,
          reason: "Insufficient funds",
        }, sid);
        assertEquals(db.status, 200, JSON.stringify(db.body));

        const a = await owed(sid, edited.inv.id, edited.pay.id);
        const b = await owed(sid, direct.inv.id, direct.pay.id);
        assertEquals(a, b, "edited A→B equals charged back with B");
        assertEquals(a.amount, (itemized ? 25000 : 40000) + 5000);
        assertEquals(
          a.lineItems.filter((l: { chargebackFor?: string }) => l.chargebackFor)
            .length,
          1,
          "one fee line",
        );

        // the listing carries it charged back with the corrected fee
        const listed = (await call("GET", "/payments", undefined, sid)).body
          .find((p: { id: string }) => p.id === edited.pay.id);
        assertEquals([listed.reversedAt, listed.reversedFeeCents], [
          stamp,
          5000,
        ]);

        // fee to 0 then back to A: the same as charging back with A
        await call("PUT", `/payments/${edited.pay.id}/chargeback`, {
          feeCents: 0,
        }, sid);
        const zero = await owed(sid, edited.inv.id, edited.pay.id);
        assertEquals(
          zero.amount,
          itemized ? 25000 : 40000,
          "fee 0: no fee owed",
        );
        assertEquals(
          zero.lineItems.filter((l: { chargebackFor?: string }) =>
            l.chargebackFor
          ),
          [],
          "fee 0: no fee line",
        );
        const back = await call(
          "PUT",
          `/payments/${edited.pay.id}/chargeback`,
          {
            feeCents: 3500,
          },
          sid,
        );
        assertEquals(
          [back.body.reversedFeeCents, back.body.reversedReason],
          [3500, "Insufficient funds"],
          "a PUT without a reason keeps the reason",
        );
        const again = await paidInvoice(sid, itemized);
        await call("POST", `/payments/${again.pay.id}/chargeback`, {
          feeCents: 3500,
        }, sid);
        assertEquals(
          (await owed(sid, edited.inv.id, edited.pay.id)).lineItems,
          (await owed(sid, again.inv.id, again.pay.id)).lineItems,
          "0 → A equals charged back with A",
        );

        // undo still takes the (corrected) fee off
        const undo = await call(
          "POST",
          `/payments/${direct.pay.id}/chargeback/undo`,
          {},
          sid,
        );
        assertEquals(undo.status, 200);
        const restored = await owed(sid, direct.inv.id, direct.pay.id);
        assertEquals([restored.status, restored.amount], [
          "paid",
          itemized ? 25000 : 40000,
        ]);
      });
    },
  );
}

Deno.test("REQ-1268: editing a chargeback — another account's payment is 404, a payment not charged back is 409, a bad fee is 400; a blank reason clears it", async () => {
  await withServer(async () => {
    const sid = await login("+15125550173");
    const other = await login("+15125550174");
    const { inv, pay } = await paidInvoice(sid, true);

    const notYet = await call("PUT", `/payments/${pay.id}/chargeback`, {
      feeCents: 100,
    }, sid);
    assertEquals([notYet.status, notYet.body.reason], [409, "not_reversed"]);

    await call("POST", `/payments/${pay.id}/chargeback`, {
      feeCents: 3500,
      reason: "Check bounced",
    }, sid);
    const before = await owed(sid, inv.id, pay.id);

    const foreign = await call("PUT", `/payments/${pay.id}/chargeback`, {
      feeCents: 9900,
      reason: "Mine",
    }, other);
    assertEquals([foreign.status, foreign.body.reason], [404, "not_found"]);
    const missing = await call("PUT", `/payments/nope/chargeback`, {
      feeCents: 1,
    }, sid);
    assertEquals(missing.status, 404);

    for (const feeCents of [-5, 1.5, "35"]) {
      const bad = await call("PUT", `/payments/${pay.id}/chargeback`, {
        feeCents,
      }, sid);
      assertEquals(
        [bad.status, bad.body.reason],
        [400, "invalid_fee"],
        `fee ${feeCents}`,
      );
    }
    assertEquals(
      await owed(sid, inv.id, pay.id),
      before,
      "nothing refused changed the invoice",
    );
    const p = (await call("GET", `/payments/${pay.id}`, undefined, sid)).body;
    assertEquals([p.reversedFeeCents, p.reversedReason], [
      3500,
      "Check bounced",
    ]);

    const cleared = await call("PUT", `/payments/${pay.id}/chargeback`, {
      feeCents: 3500,
      reason: "  ",
    }, sid);
    assertEquals(cleared.status, 200);
    assertEquals(
      cleared.body.reversedReason,
      undefined,
      "a blank reason clears it",
    );
    // the ordinary payment edit stays refused on a charged-back payment
    const putPay = await call("PUT", `/payments/${pay.id}`, {
      amount: 100,
    }, sid);
    assertEquals([putPay.status, putPay.body.reason], [409, "reversed"]);

    // a fee lowered until another payment covers the bill: paid, and the
    // customer is NOT sent the PAID invoice (a correction messages nobody)
    const second = await call("POST", "/payments", {
      invoiceId: inv.id,
      amount: 25000,
      method: "cash",
      receivedAt: new Date().toISOString(),
    }, sid);
    assertEquals(second.status, 200, JSON.stringify(second.body));
    assertEquals((await owed(sid, inv.id, pay.id)).status !== "paid", true);
    paidSent.length = 0;
    emitted.length = 0;
    const lowered = await call("PUT", `/payments/${pay.id}/chargeback`, {
      feeCents: 0,
    }, sid);
    assertEquals(lowered.status, 200);
    assertEquals((await owed(sid, inv.id, pay.id)).status, "paid");
    assertEquals(paidSent, [], "no PAID invoice sent");
    assertEquals(emitted, [], "nothing emitted");
  });
});

/** every PAID-invoice send (MarkInvoicePaid messages the customer) */
const paidSent: string[] = [];
const realMarkPaid = MarkInvoicePaid.prototype.run;
MarkInvoicePaid.prototype.run = function (
  this: MarkInvoicePaid,
  ...args: Parameters<typeof realMarkPaid>
) {
  paidSent.push(String(args[1]));
  return realMarkPaid.apply(this, args);
};

// a message would go out as an event on the bus — record every emit
const realEmit = EventBus.prototype.emit;
EventBus.prototype.emit = function (
  this: EventBus,
  ...args: Parameters<typeof realEmit>
) {
  const e = args[0] as { type?: string; name?: string };
  emitted.push(String(e?.type ?? e?.name ?? "event"));
  return realEmit.apply(this, args);
};
