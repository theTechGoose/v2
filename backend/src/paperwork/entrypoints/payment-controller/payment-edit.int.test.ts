/**
 * REQ-1215 — a client's issue sheet, 12/2/2026: "Ability to edit all
 * information on payments because if mistake is made there is no way to
 * correct it."
 *
 * PUT /payments/:id corrects amount, method, date, reference and the invoice
 * (one of the same customer's), DELETE /payments/:id removes a payment
 * recorded by mistake; every correction leaves the invoices right and
 * messages nobody. A processor's card payment keeps amount, method and
 * invoice; a charged-back one waits for its undo.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";
import { MarkInvoicePaid } from "@paperwork/domain/coordinators/mark-invoice-paid/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";

@Module({ imports: [AnalyticsModule] })
class TestApp {}

const PORT = 9215;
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
  await call("PUT", "/me", { name: "Edit Owner", language: "en" }, sid);
  return sid;
}

/** every customer-bound send, counted at the seams (never a real send) */
const sent = { email: 0, sms: 0, markPaid: 0 };
async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("POSTMARK_API_KEY");
  const email = EmailService.prototype.send;
  const sms = SmsService.prototype.send;
  const mark = MarkInvoicePaid.prototype.run;
  EmailService.prototype.send = function () {
    sent.email++;
    return Promise.resolve({ ok: true } as never);
  };
  SmsService.prototype.send = function () {
    sent.sms++;
    return Promise.resolve({ ok: true } as never);
  };
  MarkInvoicePaid.prototype.run = function (this: MarkInvoicePaid, ...a) {
    sent.markPaid++;
    return mark.apply(this, a);
  };
  sent.email = sent.sms = sent.markPaid = 0;
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    await resetKv();
    EmailService.prototype.send = email;
    SmsService.prototype.send = sms;
    MarkInvoicePaid.prototype.run = mark;
  }
}

async function customer(sid: string, name: string): Promise<string> {
  const c = await call("POST", "/customers", {
    name,
    email: `${name.split(" ")[0].toLowerCase()}@example.com`,
    phoneNumber: "+15125550188",
  }, sid);
  assert(c.body?.id, JSON.stringify(c.body));
  return c.body.id;
}

async function invoice(
  sid: string,
  customerId: string,
  cents: number,
  status = "sent",
): Promise<string> {
  const r = await call("POST", "/invoices", {
    status,
    customerId,
    jobName: "Fence repair",
    billTo: { name: "Rosa Diaz" },
    lineItems: [{
      description: "Fence repair",
      quantity: 1,
      unit: "job",
      price: cents,
    }],
    subtotalCents: cents,
    amount: cents,
    dueDate: "2026-12-30",
  }, sid);
  assert(r.body?.id, JSON.stringify(r.body));
  return r.body.id;
}

async function pay(
  sid: string,
  invoiceId: string,
  amount: number,
  method = "cash",
): Promise<string> {
  const r = await call("POST", "/payments", {
    invoiceId,
    amount,
    method,
    receivedAt: "2026-12-03T17:00:00.000Z",
    reference: "wrong",
  }, sid);
  assertEquals(r.status, 200, JSON.stringify(r.body));
  return r.body.id;
}

const inv = async (sid: string, id: string) =>
  (await call("GET", `/invoices/${id}`, undefined, sid)).body;

Deno.test("REQ-1215 PUT /payments/:id corrects amount, method, date and reference; the invoice is recomputed; lowering a paid invoice's payment reopens it part-paid, raising it back marks it paid — and nobody is messaged", async () => {
  await withServer(async () => {
    const sid = await login("+15125591215");
    const rosa = await customer(sid, "Rosa Diaz");
    const a = await invoice(sid, rosa, 100000);
    const p = await pay(sid, a, 100000, "cash");
    assertEquals((await inv(sid, a)).status, "paid");
    assertEquals(sent.markPaid, 1, "the seam sees a first payment's PAID send");
    sent.email = sent.sms = sent.markPaid = 0;

    const put = await call("PUT", `/payments/${p}`, {
      amount: 45050,
      method: "check",
      receivedAt: "2026-12-01T12:00:00.000Z",
      reference: "Check 1042",
    }, sid);
    assertEquals(put.status, 200, JSON.stringify(put.body));
    assertEquals(
      [
        put.body.amount,
        put.body.method,
        put.body.receivedAt,
        put.body.reference,
      ],
      [45050, "check", "2026-12-01T12:00:00.000Z", "Check 1042"],
    );
    assert(put.body.editedAt, "stamped as edited");
    const reopened = await inv(sid, a);
    assertEquals(
      [reopened.status, reopened.paidCents, reopened.paidAt ?? null],
      ["pending", 45050, null],
    );

    const back = await call("PUT", `/payments/${p}`, { amount: 100000 }, sid);
    assertEquals(back.status, 200, JSON.stringify(back.body));
    const paid = await inv(sid, a);
    assertEquals([paid.status, paid.paidCents], ["paid", 100000]);
    assertEquals(paid.paidMethods, ["check"]);

    assertEquals(
      sent,
      { email: 0, sms: 0, markPaid: 0 },
      "a correction messages nobody",
    );
  });
});

Deno.test("REQ-1215 PUT /payments/:id moves a payment to another invoice of the same customer and recomputes both; another customer's invoice is 409, another account's 404, a void one 409", async () => {
  await withServer(async () => {
    const sid = await login("+15125591216");
    const rosa = await customer(sid, "Rosa Diaz");
    const ben = await customer(sid, "Ben Ortiz");
    const a = await invoice(sid, rosa, 100000);
    const b = await invoice(sid, rosa, 50000);
    const p = await pay(sid, a, 50000);
    sent.email = sent.sms = sent.markPaid = 0;

    const moved = await call("PUT", `/payments/${p}`, { invoiceId: b }, sid);
    assertEquals(moved.status, 200, JSON.stringify(moved.body));
    assertEquals(moved.body.invoiceId, b);
    const [ia, ib] = [await inv(sid, a), await inv(sid, b)];
    assertEquals(
      [ia.status, ia.paidCents ?? 0],
      ["sent", 0],
      "A owes it all again",
    );
    assertEquals([ib.status, ib.paidCents], ["paid", 50000], "B is paid by it");
    assertEquals(
      (await call("GET", `/payments?invoiceId=${b}`, undefined, sid)).body
        .map((x: { id: string }) => x.id),
      [p],
    );
    assertEquals(
      (await call("GET", `/payments?invoiceId=${a}`, undefined, sid)).body,
      [],
    );
    assertEquals(
      sent,
      { email: 0, sms: 0, markPaid: 0 },
      "B became paid through an edit: no PAID send",
    );

    const other = await invoice(sid, ben, 50000);
    const cross = await call(
      "PUT",
      `/payments/${p}`,
      { invoiceId: other },
      sid,
    );
    assertEquals(
      [cross.status, cross.body.reason],
      [409, "different_customer"],
    );

    const voided = await invoice(sid, rosa, 50000, "void");
    const v = await call("PUT", `/payments/${p}`, { invoiceId: voided }, sid);
    assertEquals([v.status, v.body.reason], [409, "invoice_void"]);

    const sid2 = await login("+15125591217");
    const theirs = await invoice(
      sid2,
      await customer(sid2, "Rosa Diaz"),
      50000,
    );
    const foreignTarget = await call(
      "PUT",
      `/payments/${p}`,
      { invoiceId: theirs },
      sid,
    );
    assertEquals(foreignTarget.status, 404);
    const foreignPut = await call("PUT", `/payments/${p}`, { amount: 1 }, sid2);
    assertEquals(foreignPut.status, 404);
    const foreignDel = await call("DELETE", `/payments/${p}`, undefined, sid2);
    assertEquals(foreignDel.status, 404);
    assertEquals(
      (await call("GET", `/payments/${p}`, undefined, sid)).body.invoiceId,
      b,
      "untouched",
    );
  });
});

Deno.test("REQ-1215 the overpayment guard holds on an edit and on a move — against the TARGET invoice, the payment itself not counted twice", async () => {
  await withServer(async () => {
    const sid = await login("+15125591218");
    const rosa = await customer(sid, "Rosa Diaz");
    const a = await invoice(sid, rosa, 100000);
    const b = await invoice(sid, rosa, 30000);
    const p = await pay(sid, a, 60000);

    const same = await call("PUT", `/payments/${p}`, { amount: 100000 }, sid);
    assertEquals(same.status, 200, "its own amount is not counted twice");
    const over = await call("PUT", `/payments/${p}`, { amount: 120000 }, sid);
    assertEquals([over.status, over.body.reason], [409, "overpayment"]);
    const tenX = await call("PUT", `/payments/${p}`, {
      amount: 2000000,
      override: true,
    }, sid);
    assertEquals([tenX.status, tenX.body.reason], [422, "overpayment_limit"]);

    const move = await call("PUT", `/payments/${p}`, { invoiceId: b }, sid);
    assertEquals(
      [move.status, move.body.reason, move.body.balanceCents],
      [409, "overpayment", 30000],
    );
    assertEquals(
      (await call("GET", `/payments/${p}`, undefined, sid)).body.invoiceId,
      a,
      "refused: not moved",
    );
    const moveOk = await call("PUT", `/payments/${p}`, {
      invoiceId: b,
      amount: 30000,
    }, sid);
    assertEquals(moveOk.status, 200, JSON.stringify(moveOk.body));
    assertEquals((await inv(sid, b)).status, "paid");
  });
});

Deno.test("REQ-1215 DELETE /payments/:id reopens the invoice with the right balance and status, and messages nobody", async () => {
  await withServer(async () => {
    const sid = await login("+15125591219");
    const rosa = await customer(sid, "Rosa Diaz");
    const a = await invoice(sid, rosa, 100000);
    const p1 = await pay(sid, a, 40000);
    const p2 = await pay(sid, a, 60000);
    assertEquals((await inv(sid, a)).status, "paid");
    sent.email = sent.sms = sent.markPaid = 0;

    assertEquals(
      (await call("DELETE", `/payments/${p2}`, undefined, sid)).status,
      200,
    );
    const part = await inv(sid, a);
    assertEquals([part.status, part.paidCents, part.paidAt ?? null], [
      "pending",
      40000,
      null,
    ]);
    assertEquals(
      (await call("DELETE", `/payments/${p1}`, undefined, sid)).status,
      200,
    );
    const open = await inv(sid, a);
    assertEquals([open.status, open.paidCents ?? 0], ["sent", 0]);
    assertEquals((await call("GET", "/payments", undefined, sid)).body, []);
    assertEquals(sent, { email: 0, sms: 0, markPaid: 0 });
  });
});

Deno.test("REQ-1215 a processor's card payment refuses amount, method, invoice and deletion but takes a reference; a charged-back payment refuses edits and deletion until undone", async () => {
  await withServer(async () => {
    const sid = await login("+15125591220");
    const rosa = await customer(sid, "Rosa Diaz");
    const a = await invoice(sid, rosa, 100000);
    const b = await invoice(sid, rosa, 100000);
    const p = await pay(sid, a, 50000, "card");
    // what RecordCardPayment stamps on a Stripe charge
    const me = (await call("GET", `/payments/${p}`, undefined, sid)).body;
    await new PaymentStore().update(p, me.userId, {
      reference: "pi_3Qtest123",
    });

    for (
      const patch of [{ amount: 1000 }, { method: "cash" }, { invoiceId: b }]
    ) {
      const r = await call("PUT", `/payments/${p}`, patch, sid);
      assertEquals(
        [r.status, r.body.reason],
        [409, "processor_locked"],
        JSON.stringify(patch),
      );
    }
    const del = await call("DELETE", `/payments/${p}`, undefined, sid);
    assertEquals([del.status, del.body.reason], [409, "processor_locked"]);
    const ref = await call("PUT", `/payments/${p}`, {
      amount: 50000,
      method: "card",
      reference: "Deposit, card",
    }, sid);
    assertEquals(ref.status, 200, JSON.stringify(ref.body));
    assertEquals(ref.body.reference, "Deposit, card");
    // the reference no longer reads pi_…, but the stamp keeps it Stripe's
    assertEquals(ref.body.processor, "stripe");
    const again = await call("PUT", `/payments/${p}`, { amount: 1000 }, sid);
    assertEquals(again.status, 409);

    const h = await pay(sid, b, 20000, "check");
    assertEquals(
      (await call("POST", `/payments/${h}/chargeback`, {}, sid)).status,
      200,
    );
    const r1 = await call("PUT", `/payments/${h}`, { reference: "x" }, sid);
    assertEquals([r1.status, r1.body.reason], [409, "reversed"]);
    const r2 = await call("DELETE", `/payments/${h}`, undefined, sid);
    assertEquals([r2.status, r2.body.reason], [409, "reversed"]);
    assertEquals(
      (await call("POST", `/payments/${h}/chargeback/undo`, {}, sid)).status,
      200,
    );
    const r3 = await call("PUT", `/payments/${h}`, { amount: 15000 }, sid);
    assertEquals(r3.status, 200, JSON.stringify(r3.body));
  });
});

Deno.test("REQ-1215 the customer page's payments carry the edit stamp and the processor", async () => {
  await withServer(async () => {
    const sid = await login("+15125591221");
    const rosa = await customer(sid, "Rosa Diaz");
    const a = await invoice(sid, rosa, 100000);
    const p = await pay(sid, a, 30000);
    const before = await call(
      "GET",
      `/customers/${rosa}/workspace`,
      undefined,
      sid,
    );
    assertEquals(before.status, 200, JSON.stringify(before.body));
    assertEquals(before.body.payments[0].editedAt, undefined);
    await call("PUT", `/payments/${p}`, { amount: 35000 }, sid);
    const after =
      (await call("GET", `/customers/${rosa}/workspace`, undefined, sid)).body;
    assertEquals(after.payments[0].amountCents, 35000);
    assert(after.payments[0].editedAt, "Edited, with its date");
    assertEquals(after.payments[0].processor ?? null, null);
  });
});
