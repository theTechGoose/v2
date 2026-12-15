/**
 * REQ-1283 — Raphael (2026-12-15): "can you make it so that if a reference number is entered twice
 * for a payment it rejects and shows a pop up that that payment already exists". Over HTTP on the
 * booted app: Payment received, Edit payment, Mark as paid and the photo recorder each refuse a
 * number the account already has on a payment (409 `duplicate_reference`, naming that payment) and
 * store nothing.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { UsersModule } from "@users/mod-root.ts";
import { CrmModule } from "@crm/mod-root.ts";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";

@Module({
  imports: [UsersModule, CrmModule, PaperworkModule, CommunicationModule],
})
class TestApp {}

const PORT = 9283;
const J = { "content-type": "application/json" };
type Auth = Record<string, string>;

async function call(
  method: string,
  path: string,
  headers: HeadersInit,
  body?: unknown,
) {
  const r = await fetch(`http://localhost:${PORT}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  // deno-lint-ignore no-explicit-any
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string): Promise<{ auth: Auth; userId: string }> {
  await call("POST", "/auth/send-otp", J, { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", J, {
    phoneNumber: phone,
    code: stored!.code,
  });
  const auth = { ...J, "x-session-id": v.body.sessionId as string };
  await call("PUT", "/me", auth, {
    name: "Alex Owner",
    email: "alex@example.com",
    language: "en",
  });
  const me = await call("GET", "/me", auth);
  return {
    auth,
    userId: String(me.body.id ?? me.body.user?.id ?? v.body.userId),
  };
}

async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const realSms = SmsService.prototype.send;
  const realEmail = EmailService.prototype.send;
  SmsService.prototype.send = (_i: SendSmsInput) =>
    Promise.resolve({ ok: true });
  EmailService.prototype.send = (_i: SendEmailInput) =>
    Promise.resolve({ ok: true, reason: "test_capture" });
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    SmsService.prototype.send = realSms;
    EmailService.prototype.send = realEmail;
    await resetKv();
  }
}

async function customer(auth: Auth, name: string) {
  const c = await call("POST", "/customers", auth, {
    name,
    email: `${name.split(" ")[0].toLowerCase()}@blackhole.postmarkapp.com`,
  });
  assert(c.status < 300, JSON.stringify(c.body));
  return c.body as { id: string };
}

async function invoice(
  auth: Auth,
  customerId: string,
  amount: number,
  jobName = "Lawn care",
) {
  const inv = await call("POST", "/invoices", auth, {
    customerId,
    status: "sent",
    jobName,
    amount,
    lineItems: [{
      description: jobName,
      quantity: 1,
      unit: "job",
      price: amount,
    }],
    dueDate: "2026-12-31",
  });
  assert(inv.status < 300, JSON.stringify(inv.body));
  return inv.body as { id: string; number?: string };
}

const NOON = "2026-12-11T17:00:00.000Z";
const pay = (
  auth: Auth,
  invoiceId: string,
  amount: number,
  method: string,
  reference?: string,
) =>
  call("POST", "/payments", auth, {
    invoiceId,
    amount,
    method,
    receivedAt: NOON,
    ...(reference === undefined ? {} : { reference }),
  });
const paymentsOf = async (auth: Auth, invoiceId: string) =>
  (await call("GET", `/payments?invoiceId=${invoiceId}`, auth)).body as Array<
    { id: string; reference?: string; amount: number }
  >;
const invoiceNow = async (auth: Auth, id: string) =>
  (await call("GET", `/invoices/${id}`, auth)).body as {
    status: string;
    paymentIntent?: { reference?: string } | null;
  };

Deno.test("REQ-1283 the same reference number a second time is a 409 duplicate_reference naming the first payment — nothing stored, the invoice untouched; a different number records", async () => {
  await withServer(async () => {
    const { auth } = await login("+15125556831");
    const ana = await customer(auth, "Ana Torres");
    const a = await invoice(auth, ana.id, 6500);
    const b = await invoice(auth, ana.id, 8000, "Hedge trim");

    const first = await pay(auth, a.id, 6500, "zelle", "ZL-88213");
    assert(first.status < 300, JSON.stringify(first.body));

    // typed differently, on another invoice, by another method: the same number
    const again = await pay(auth, b.id, 8000, "venmo", "  zl 88213 ");
    assertEquals(again.status, 409, JSON.stringify(again.body));
    assertEquals(again.body.error, "duplicate_reference");
    assertEquals(again.body.reason, "duplicate_reference");
    assertEquals(again.body.existing, {
      paymentId: first.body.id,
      invoiceId: a.id,
      invoiceNumber: a.number,
      customerName: "Ana Torres",
      amountCents: 6500,
      method: "zelle",
      receivedAt: NOON,
      reference: "ZL-88213",
    });
    assertEquals(
      await paymentsOf(auth, b.id),
      [],
      "nothing was stored on the second invoice",
    );
    assertEquals(
      (await invoiceNow(auth, b.id)).status,
      "sent",
      "the second invoice is as it was",
    );

    const other = await pay(auth, b.id, 8000, "venmo", "ZL-88214");
    assert(other.status < 300, JSON.stringify(other.body));
    assertEquals((await invoiceNow(auth, b.id)).status, "paid");
  });
});

Deno.test("REQ-1283 no reference, or a note with no digit in it, is never a duplicate", async () => {
  await withServer(async () => {
    const { auth } = await login("+15125556832");
    const ana = await customer(auth, "Ana Torres");
    const inv = await invoice(auth, ana.id, 10_000);
    for (
      const ref of [
        undefined,
        undefined,
        "cash",
        "Cash",
        "in person",
        "in person",
      ]
    ) {
      const r = await pay(auth, inv.id, 1000, "cash", ref);
      assert(r.status < 300, `${ref}: ${JSON.stringify(r.body)}`);
    }
    assertEquals((await paymentsOf(auth, inv.id)).length, 6);
  });
});

Deno.test("REQ-1283 two customers' checks may carry the same number; the same customer's check may not, nor that number under another method", async () => {
  await withServer(async () => {
    const { auth } = await login("+15125556833");
    const ana = await customer(auth, "Ana Torres");
    const bo = await customer(auth, "Bo Reyes");
    const cy = await customer(auth, "Cy Marsh");
    const a = await invoice(auth, ana.id, 10_000);
    const b = await invoice(auth, bo.id, 10_000);
    const c = await invoice(auth, cy.id, 10_000);

    const anaCheck = await pay(auth, a.id, 4000, "check", "1042");
    assert(anaCheck.status < 300, JSON.stringify(anaCheck.body));
    const boCheck = await pay(auth, b.id, 4000, "check", "#1042");
    assert(
      boCheck.status < 300,
      `another customer's check 1042: ${JSON.stringify(boCheck.body)}`,
    );

    const anaAgain = await pay(auth, a.id, 4000, "check", "1042");
    assertEquals(
      anaAgain.status,
      409,
      "the same customer's check a second time",
    );
    assertEquals(anaAgain.body.existing.paymentId, anaCheck.body.id);

    const byZelle = await pay(auth, c.id, 4000, "zelle", "1042");
    assertEquals(
      byZelle.status,
      409,
      "the number under another method is the same payment",
    );
    assertEquals((await paymentsOf(auth, c.id)).length, 0);
  });
});

Deno.test("REQ-1283 Edit payment: changing the reference to another payment's number is refused, keeping its own is not, and a payment whose number was already doubled can still be corrected", async () => {
  await withServer(async () => {
    const { auth, userId } = await login("+15125556834");
    const ana = await customer(auth, "Ana Torres");
    const inv = await invoice(auth, ana.id, 50_000);
    const p1 = await pay(auth, inv.id, 1000, "zelle", "A-100");
    const p2 = await pay(auth, inv.id, 1000, "zelle", "A-200");
    assert(p1.status < 300 && p2.status < 300);

    const clash = await call("PUT", `/payments/${p2.body.id}`, auth, {
      reference: "a 100",
    });
    assertEquals(clash.status, 409, JSON.stringify(clash.body));
    assertEquals(clash.body.reason, "duplicate_reference");
    assertEquals(clash.body.existing.paymentId, p1.body.id);
    assertEquals(
      (await call("GET", `/payments/${p2.body.id}`, auth)).body.reference,
      "A-200",
      "nothing was saved",
    );

    const own = await call("PUT", `/payments/${p2.body.id}`, auth, {
      reference: "A-200",
      amount: 1500,
    });
    assertEquals(own.status, 200, JSON.stringify(own.body));
    assertEquals(own.body.amount, 1500);
    const respelled = await call("PUT", `/payments/${p2.body.id}`, auth, {
      reference: "a200",
    });
    assertEquals(respelled.status, 200, "its own number, spelled another way");

    // two payments that shared a number before the rule existed (written past the route)
    const store = new PaymentStore();
    const old1 = await store.create(userId, {
      invoiceId: inv.id,
      amount: 500,
      method: "ach",
      receivedAt: NOON,
      reference: "L-1",
    });
    const old2 = await store.create(userId, {
      invoiceId: inv.id,
      amount: 500,
      method: "ach",
      receivedAt: NOON,
      reference: "L-1",
    });
    const fix = await call("PUT", `/payments/${old2.id}`, auth, {
      amount: 700,
      reference: "L-1",
    });
    assertEquals(
      fix.status,
      200,
      `correcting the amount of an already-doubled payment: ${
        JSON.stringify(fix.body)
      }`,
    );
    assertEquals(fix.body.amount, 700);
    assert(old1.id !== old2.id);
  });
});

Deno.test("REQ-1283 a deleted payment frees its number; a charged-back one keeps it, and the refusal says it was charged back", async () => {
  await withServer(async () => {
    const { auth } = await login("+15125556835");
    const ana = await customer(auth, "Ana Torres");
    const inv = await invoice(auth, ana.id, 50_000);

    const gone = await pay(auth, inv.id, 1000, "zelle", "D-1");
    assertEquals(
      (await call("DELETE", `/payments/${gone.body.id}`, auth)).status,
      200,
    );
    const reused = await pay(auth, inv.id, 1000, "zelle", "D-1");
    assert(
      reused.status < 300,
      `after the delete: ${JSON.stringify(reused.body)}`,
    );

    const bounced = await pay(auth, inv.id, 1000, "check", "777");
    const cb = await call(
      "POST",
      `/payments/${bounced.body.id}/chargeback`,
      auth,
      { feeCents: 0 },
    );
    assertEquals(cb.status, 200, JSON.stringify(cb.body));
    const again = await pay(auth, inv.id, 1000, "check", "777");
    assertEquals(again.status, 409, JSON.stringify(again.body));
    assertEquals(again.body.existing.paymentId, bounced.body.id);
    assertEquals(again.body.existing.reversed, true);
  });
});

Deno.test("REQ-1283 another account's numbers are its own", async () => {
  await withServer(async () => {
    const one = await login("+15125556836");
    const two = await login("+15125556837");
    const ana = await customer(one.auth, "Ana Torres");
    const bo = await customer(two.auth, "Bo Reyes");
    const a = await invoice(one.auth, ana.id, 6500);
    const b = await invoice(two.auth, bo.id, 6500);
    assert((await pay(one.auth, a.id, 6500, "zelle", "SHARED-9")).status < 300);
    const theirs = await pay(two.auth, b.id, 6500, "zelle", "SHARED-9");
    assert(theirs.status < 300, JSON.stringify(theirs.body));
  });
});

Deno.test("REQ-1283 Mark as paid: a claim confirmed under a number already recorded is a 409 naming that payment — the claim stays, nothing is minted; another number marks it paid", async () => {
  await withServer(async () => {
    const { auth } = await login("+15125556838");
    const ana = await customer(auth, "Ana Torres");
    const a = await invoice(auth, ana.id, 6500);
    const b = await invoice(auth, ana.id, 8000, "Hedge trim");
    const first = await pay(auth, a.id, 6500, "zelle", "Z-1");
    assert(first.status < 300);

    // the customer says they paid the second invoice, quoting the same transfer
    const claim = await call("POST", `/invoices/${b.id}/claim-payment`, J, {
      method: "zelle",
      reference: "Z-1",
    });
    assertEquals(claim.status, 200, JSON.stringify(claim.body));

    // Mark as paid with the reference left as the claim's, then with it retyped
    for (const body of [{}, { reference: "z 1" }]) {
      const r = await call(
        "POST",
        `/invoices/${b.id}/confirm-payment`,
        auth,
        body,
      );
      assertEquals(r.status, 409, JSON.stringify(r.body));
      assertEquals(r.body.reason, "duplicate_reference");
      assertEquals(r.body.existing.paymentId, first.body.id);
      assertEquals(r.body.existing.invoiceNumber, a.number);
    }
    const still = await invoiceNow(auth, b.id);
    assertEquals(still.status, "claimed", "the claim is still waiting");
    assertEquals(still.paymentIntent?.reference, "Z-1");
    assertEquals(await paymentsOf(auth, b.id), []);

    const ok = await call("POST", `/invoices/${b.id}/confirm-payment`, auth, {
      reference: "Z-2",
    });
    assertEquals(ok.status, 200, JSON.stringify(ok.body));
    assertEquals((await paymentsOf(auth, b.id)).map((p) => p.reference), [
      "Z-2",
    ]);
    assertEquals((await invoiceNow(auth, b.id)).status, "paid");
  });
});

Deno.test("REQ-1283 the photo recorder: a check whose number is already recorded records nothing, says which payment has it, and leaves the invoice as it was", async () => {
  await withServer(async () => {
    const { auth } = await login("+15125556839");
    const ana = await customer(auth, "Ana Torres");
    const a = await invoice(auth, ana.id, 6500);
    const b = await invoice(auth, ana.id, 8000, "Hedge trim");
    const first = await pay(auth, a.id, 6500, "check", "1042");
    assert(first.status < 300);

    const photo = await call("POST", "/invoices/record-payment/photo", auth, {
      amount: 8000,
      payerHint: "Ana Torres",
      method: "check",
      reference: "1042",
    });
    assert(photo.status < 300, JSON.stringify(photo.body));
    assertEquals(photo.body.paymentId, undefined, "nothing was recorded");
    assertEquals(photo.body.duplicate?.paymentId, first.body.id);
    const after = await invoiceNow(auth, b.id);
    assertEquals(after.status, "sent", "not left 'claimed'");
    assertEquals(after.paymentIntent ?? null, null);
    assertEquals(await paymentsOf(auth, b.id), []);
  });
});

Deno.test("REQ-1283 two requests carrying the same number at the same moment: one is recorded, the other refused", async () => {
  await withServer(async () => {
    const { auth } = await login("+15125556840");
    const ana = await customer(auth, "Ana Torres");
    const a = await invoice(auth, ana.id, 6500);
    const b = await invoice(auth, ana.id, 8000, "Hedge trim");
    for (let round = 0; round < 5; round++) {
      const ref = `RACE-${round}`;
      const [x, y] = await Promise.all([
        pay(auth, a.id, 100, "zelle", ref),
        pay(auth, b.id, 100, "zelle", ref),
      ]);
      const refused = [x, y].filter((r) => r.status === 409);
      const stored = [x, y].filter((r) => r.status < 300);
      assertEquals(
        [stored.length, refused.length],
        [1, 1],
        `round ${round}: ${x.status} / ${y.status}`,
      );
      assertEquals(refused[0].body.existing.paymentId, stored[0].body.id);
    }
  });
});
