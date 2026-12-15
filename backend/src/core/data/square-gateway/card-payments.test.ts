/**
 * REQ-1282 — the Square gateway's card payments, always on the BUSINESS's own access token: a
 * card authorized without being charged (delayed capture), its amount raised, the capture, the
 * release, the read-back, and the application the token belongs to. The in-process fake (a
 * card nonce is single use; debit, prepaid, unknown, declined and can't-be-raised cards) and
 * the real HTTP calls with `fetch` stubbed (the paths and bodies Square documents).
 */
import { assert, assertEquals, assertRejects } from "#std/assert";
import {
  FAKE_SQUARE_CARDS,
  fakeSquareWorld,
  SQUARE_AUTH_HOLD,
  SquareError,
  SquareGateway,
} from "./mod.ts";
import type { EnvReader } from "@core/business/real-deploy/mod.ts";
import { squareCardAuthOf } from "#payments/square.ts";

const OFF: EnvReader = { get: () => undefined };
function gateway(): SquareGateway {
  const g = new SquareGateway();
  g.env = OFF;
  return g;
}
const FAKE = "EAAAfake_acme";
const LOC = "LFAKE_acme_main";
const CREDIT = "4242424242424242";

function input(sourceId: string, amountCents: number) {
  return {
    sourceId,
    idempotencyKey: crypto.randomUUID(),
    amountCents,
    currency: "USD",
    locationId: LOC,
    referenceId: "inv_1",
    note: "INV-001",
  };
}

Deno.test("REQ-1282 square-gateway fake — a card is AUTHORIZED, not charged: APPROVED for the amount, the card's type read back, its amount may be raised; a nonce works once", async () => {
  const world = fakeSquareWorld();
  world.reset();
  const gw = gateway();
  const nonce = world.cardNonce("acme", CREDIT);
  const p = await gw.createCardPayment(FAKE, "sandbox", input(nonce, 6500));
  assertEquals(p.status, "APPROVED");
  const auth = squareCardAuthOf(p)!;
  assertEquals(
    [auth.amountCents, auth.funding, auth.last4, auth.brand, auth.canIncrease],
    [6500, "credit", "4242", "visa", true],
  );
  assertEquals(world.payments.get(auth.paymentId)!.captured, false);
  const again = await assertRejects(
    () => gw.createCardPayment(FAKE, "sandbox", input(nonce, 6500)),
    SquareError,
  );
  assertEquals(again.code, "CARD_TOKEN_USED");
  // another seller's token cannot use (or read) it
  const other = world.cardNonce("acme", CREDIT);
  await assertRejects(
    () =>
      gw.createCardPayment("EAAAfake_other", "sandbox", {
        ...input(other, 6500),
        locationId: "LFAKE_other_main",
      }),
    SquareError,
  );
  await assertRejects(
    () => gw.retrievePayment("EAAAfake_other", "sandbox", auth.paymentId),
    SquareError,
  );
});

Deno.test("REQ-1282 square-gateway fake — debit, prepaid and unknown cards say so; a declined card is a PAYMENT_METHOD_ERROR", async () => {
  const world = fakeSquareWorld();
  world.reset();
  const gw = gateway();
  const fundingOf = async (number: string) =>
    squareCardAuthOf(
      await gw.createCardPayment(
        FAKE,
        "sandbox",
        input(world.cardNonce("acme", number), 6500),
      ),
    )!.funding;
  assertEquals(await fundingOf(FAKE_SQUARE_CARDS.debit), "debit");
  assertEquals(await fundingOf(FAKE_SQUARE_CARDS.prepaid), "prepaid");
  assertEquals(await fundingOf(FAKE_SQUARE_CARDS.unknown), "unknown");
  const e = await assertRejects(
    () =>
      gw.createCardPayment(
        FAKE,
        "sandbox",
        input(world.cardNonce("acme", FAKE_SQUARE_CARDS.declined), 6500),
      ),
    SquareError,
  );
  assertEquals([e.category, e.code], [
    "PAYMENT_METHOD_ERROR",
    "GENERIC_DECLINE",
  ]);
  assertEquals(world.payments.size, 3, "a declined card leaves no payment");
});

Deno.test("REQ-1282 square-gateway fake — the amount is raised, then captured for exactly that; a captured payment is neither raised nor released", async () => {
  const world = fakeSquareWorld();
  world.reset();
  const gw = gateway();
  const p = squareCardAuthOf(
    await gw.createCardPayment(
      FAKE,
      "sandbox",
      input(world.cardNonce("acme", CREDIT), 6500),
    ),
  )!;
  const up = await gw.updatePaymentAmount(FAKE, "sandbox", p.paymentId, {
    amountCents: 6695,
    currency: "USD",
    idempotencyKey: crypto.randomUUID(),
    versionToken: p.versionToken,
  });
  assertEquals([up.status, up.amount_money?.amount], ["APPROVED", 6695]);
  assert(up.version_token !== p.versionToken, "a new version");
  const done = await gw.completePayment(FAKE, "sandbox", p.paymentId);
  assertEquals([done.status, done.total_money?.amount], ["COMPLETED", 6695]);
  assertEquals(world.payments.get(p.paymentId)!.captured, true);
  // complete is safe to repeat; nothing else moves a captured payment
  assertEquals(
    (await gw.completePayment(FAKE, "sandbox", p.paymentId)).status,
    "COMPLETED",
  );
  await assertRejects(
    () =>
      gw.updatePaymentAmount(FAKE, "sandbox", p.paymentId, {
        amountCents: 7000,
        currency: "USD",
        idempotencyKey: crypto.randomUUID(),
      }),
    SquareError,
  );
  await assertRejects(
    () => gw.cancelPayment(FAKE, "sandbox", p.paymentId),
    SquareError,
  );
  assertEquals(
    (await gw.retrievePayment(FAKE, "sandbox", p.paymentId)).status,
    "COMPLETED",
  );
});

Deno.test("REQ-1282 square-gateway fake — a released authorization is CANCELED and can no longer be captured; a stale version is refused", async () => {
  const world = fakeSquareWorld();
  world.reset();
  const gw = gateway();
  const p = squareCardAuthOf(
    await gw.createCardPayment(
      FAKE,
      "sandbox",
      input(world.cardNonce("acme", CREDIT), 6500),
    ),
  )!;
  const stale = await assertRejects(
    () =>
      gw.updatePaymentAmount(FAKE, "sandbox", p.paymentId, {
        amountCents: 6695,
        currency: "USD",
        idempotencyKey: crypto.randomUUID(),
        versionToken: "not-the-version",
      }),
    SquareError,
  );
  assertEquals(stale.code, "VERSION_MISMATCH");
  assertEquals(
    (await gw.cancelPayment(FAKE, "sandbox", p.paymentId)).status,
    "CANCELED",
  );
  await assertRejects(
    () => gw.completePayment(FAKE, "sandbox", p.paymentId),
    SquareError,
  );
  assertEquals(world.payments.get(p.paymentId)!.captured, false);
});

Deno.test("REQ-1282 square-gateway fake — some cards cannot be raised: one says so up front (no EDIT_AMOUNT_UP), one refuses the raise (AMOUNT_TOO_HIGH) and stays capturable as it was", async () => {
  const world = fakeSquareWorld();
  world.reset();
  const gw = gateway();
  const fixed = squareCardAuthOf(
    await gw.createCardPayment(
      FAKE,
      "sandbox",
      input(world.cardNonce("acme", FAKE_SQUARE_CARDS.creditNoIncrease), 6500),
    ),
  )!;
  assertEquals([fixed.funding, fixed.canIncrease], ["credit", false]);
  const refuses = squareCardAuthOf(
    await gw.createCardPayment(
      FAKE,
      "sandbox",
      input(
        world.cardNonce("acme", FAKE_SQUARE_CARDS.creditIncreaseRefused),
        6500,
      ),
    ),
  )!;
  assertEquals([refuses.funding, refuses.canIncrease], ["credit", true]);
  const e = await assertRejects(
    () =>
      gw.updatePaymentAmount(FAKE, "sandbox", refuses.paymentId, {
        amountCents: 6695,
        currency: "USD",
        idempotencyKey: crypto.randomUUID(),
      }),
    SquareError,
  );
  assertEquals(e.code, "AMOUNT_TOO_HIGH");
  assertEquals(
    world.payments.get(refuses.paymentId)!.amount_money?.amount,
    6500,
    "the unmodified payment is still there",
  );
});

Deno.test("REQ-1282 square-gateway fake — the token's application id; a token that will not say is an error", async () => {
  fakeSquareWorld().reset();
  const gw = gateway();
  const s = await gw.tokenStatus(FAKE, "sandbox");
  assert(/^sandbox-sq0idb-/.test(s.applicationId), s.applicationId);
  await assertRejects(
    () => gw.tokenStatus("EAAAfake_noapp", "sandbox"),
    SquareError,
  );
});

// ------------------------------------------------------------------ the real calls (stubbed)

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}
async function withFetch(
  answer: (c: Call) => Response,
  fn: (calls: Call[]) => Promise<void>,
) {
  const calls: Call[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) => {
    const h = new Headers(init?.headers);
    const c: Call = {
      url: String(url),
      method: init?.method ?? "GET",
      headers: Object.fromEntries(h.entries()),
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    };
    calls.push(c);
    return Promise.resolve(answer(c));
  }) as typeof fetch;
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = real;
  }
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const TOKEN = "EAAAEOuLQPDHcpdXrA-0123456789abcdefghijklmnopqrstuvwxyzABCD";

Deno.test("REQ-1282 square-gateway real — a card payment is created with autocomplete false, a short hold that CANCELS by itself, on the location, for the exact amount", async () => {
  await withFetch(
    () =>
      json(200, {
        payment: {
          id: "PAY1",
          status: "APPROVED",
          amount_money: { amount: 6500, currency: "USD" },
          version_token: "v1",
          capabilities: ["EDIT_AMOUNT_UP"],
          card_details: {
            card: {
              card_brand: "VISA",
              last_4: "1111",
              card_type: "DEBIT",
              prepaid_type: "NOT_PREPAID",
            },
          },
        },
      }),
    async (calls) => {
      const p = await gateway().createCardPayment(TOKEN, "production", {
        sourceId: "cnon:abc",
        idempotencyKey: "idem-1",
        amountCents: 6500,
        currency: "USD",
        locationId: "L1",
        referenceId: "inv_1",
        note: "INV-001",
      });
      assertEquals(squareCardAuthOf(p)!.funding, "debit");
      assertEquals(calls.length, 1);
      assertEquals(
        [calls[0].method, calls[0].url],
        ["POST", "https://connect.squareup.com/v2/payments"],
      );
      assertEquals(calls[0].headers.authorization, `Bearer ${TOKEN}`);
      assertEquals(calls[0].body, {
        source_id: "cnon:abc",
        idempotency_key: "idem-1",
        amount_money: { amount: 6500, currency: "USD" },
        autocomplete: false,
        delay_duration: SQUARE_AUTH_HOLD,
        delay_action: "CANCEL",
        location_id: "L1",
        reference_id: "inv_1",
        note: "INV-001",
      });
      assertEquals(SQUARE_AUTH_HOLD, "PT15M");
    },
  );
});

Deno.test("REQ-1282 square-gateway real — raise, capture, release and read back use Square's documented paths; a refusal carries Square's category and code", async () => {
  await withFetch(
    (c) =>
      c.url.endsWith("/cancel")
        ? json(400, {
          errors: [{
            category: "INVALID_REQUEST_ERROR",
            code: "BAD_REQUEST",
            detail: "Payment already completed.",
          }],
        })
        : json(200, { payment: { id: "PAY1", status: "APPROVED" } }),
    async (calls) => {
      const gw = gateway();
      await gw.updatePaymentAmount(TOKEN, "sandbox", "PAY1", {
        amountCents: 6695,
        currency: "USD",
        idempotencyKey: "idem-2",
        versionToken: "v1",
      });
      await gw.completePayment(TOKEN, "sandbox", "PAY1");
      await gw.retrievePayment(TOKEN, "sandbox", "PAY1");
      const e = await assertRejects(
        () => gw.cancelPayment(TOKEN, "sandbox", "PAY1"),
        SquareError,
      );
      assertEquals([e.category, e.code, e.status], [
        "INVALID_REQUEST_ERROR",
        "BAD_REQUEST",
        400,
      ]);
      const base = "https://connect.squareupsandbox.com/v2/payments/PAY1";
      assertEquals(calls.map((c) => [c.method, c.url]), [
        ["PUT", base],
        ["POST", `${base}/complete`],
        ["GET", base],
        ["POST", `${base}/cancel`],
      ]);
      assertEquals(calls[0].body, {
        idempotency_key: "idem-2",
        payment: {
          amount_money: { amount: 6695, currency: "USD" },
          version_token: "v1",
        },
      });
      assertEquals(calls[1].body, {});
    },
  );
});

Deno.test("REQ-1282 square-gateway real — the token's application id comes from POST /oauth2/token/status on the token's own host", async () => {
  await withFetch(
    () =>
      json(200, {
        client_id: "sq0idp-wGVapF8sNt9PLrdj5znuKA",
        scopes: ["PAYMENTS_WRITE"],
        merchant_id: "M1234567",
      }),
    async (calls) => {
      const s = await gateway().tokenStatus(TOKEN, "production");
      assertEquals(s, {
        applicationId: "sq0idp-wGVapF8sNt9PLrdj5znuKA",
        scopes: ["PAYMENTS_WRITE"],
      });
      assertEquals(
        [calls[0].method, calls[0].url, calls[0].headers.authorization],
        [
          "POST",
          "https://connect.squareup.com/oauth2/token/status",
          `Bearer ${TOKEN}`,
        ],
      );
    },
  );
  await withFetch(
    () => json(200, { scopes: [] }),
    async () => {
      await assertRejects(
        () => gateway().tokenStatus(TOKEN, "production"),
        SquareError,
      );
    },
  );
});
