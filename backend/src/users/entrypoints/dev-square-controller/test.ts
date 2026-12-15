/**
 * REQ-803 — the fake Square checkout page is a dev-only route: off the real deploy it names
 * what is being paid and the amount, Pay completes the fake order and heads back to the
 * invoice, Cancel heads back unpaid; on the real deploy every one of its routes is a 404
 * (exactly like dev-stripe-controller). The switch is read from the controller's own `env`.
 */
import { assert, assertEquals, assertStringIncludes } from "#std/assert";
import type { ExecutionContext } from "#danet/core";
import type { EnvReader } from "@core/business/real-deploy/mod.ts";
import {
  fakeSquareWorld,
  SquareGateway,
} from "@core/data/square-gateway/mod.ts";
import { DevSquareCardController, DevSquareController } from "./mod.ts";
import { FAKE_SQUARE_CARDS } from "@core/data/square-gateway/mod.ts";

const OFF: EnvReader = { get: () => undefined };
const ON: EnvReader = { get: (k) => (k === "DENO_DEPLOY" ? "1" : undefined) };
const ctx = {
  json: (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status }),
} as unknown as ExecutionContext;

function controller(env: EnvReader) {
  const c = new DevSquareController();
  c.env = env;
  return c;
}

async function mkLink(key: string) {
  const gw = new SquareGateway();
  gw.env = OFF;
  return await gw.createPaymentLink("EAAAfake_acme", "sandbox", {
    idempotencyKey: key,
    name: "Invoice INV-009 · Acme Roofing",
    amountCents: 12345,
    currency: "USD",
    locationId: "LFAKE_acme_main",
    redirectUrl: "http://localhost:1/i/x?square=return",
  });
}

Deno.test("REQ-803 /dev/square — off the real deploy: the page, Pay completes the fake order and goes back, Cancel goes back unpaid", async () => {
  fakeSquareWorld().reset();
  const link = await mkLink("dev-ctl-1");
  const c = controller(OFF);
  const page = c.page(ctx, link.id);
  assertEquals(page.status, 200);
  const html = await page.text();
  assertStringIncludes(html, "Invoice INV-009 · Acme Roofing");
  assertStringIncludes(html, "$123.45");

  const cancel = c.cancel(ctx, link.id);
  assertStringIncludes(
    await cancel.text(),
    "http://localhost:1/i/x?square=return",
  );
  assertEquals(
    fakeSquareWorld().orders.get(link.orderId)!.state,
    "OPEN",
    "cancel pays nothing",
  );

  const pay = c.pay(ctx, link.id);
  assertStringIncludes(
    await pay.text(),
    "http://localhost:1/i/x?square=return",
  );
  assertEquals(fakeSquareWorld().orders.get(link.orderId)!.state, "COMPLETED");

  const missing = c.page(ctx, "sqlink_nope");
  assertEquals(missing.status, 404);
  await missing.body?.cancel();
});

Deno.test("REQ-803 /dev/square — on the real deploy none of it exists (404), and nothing is paid", async () => {
  fakeSquareWorld().reset();
  const link = await mkLink("dev-ctl-2");
  const c = controller(ON);
  for (
    const r of [
      c.page(ctx, link.id),
      c.pay(ctx, link.id),
      c.cancel(ctx, link.id),
    ]
  ) {
    assertEquals(r.status, 404);
    await r.body?.cancel();
  }
  assert(fakeSquareWorld().orders.get(link.orderId)!.state === "OPEN");
});

// ------------------------------------------------------------------ REQ-1282: the card form

function cardController(env: EnvReader) {
  const c = new DevSquareCardController();
  c.env = env;
  return c;
}

Deno.test("REQ-1282 /dev/square/card-nonce — off the real deploy: a single-use card token for the fake seller the location belongs to; a body without a card or a fake location is refused", async () => {
  fakeSquareWorld().reset();
  const c = cardController(OFF);
  const r = c.nonce(ctx, {
    locationId: "LFAKE_acme_main",
    number: "4242 4242 4242 4242",
  });
  assertEquals(r.status, 200);
  const { token } = await r.json() as { token: string };
  assert(token && typeof token === "string");
  // the token authorizes a card payment at that seller — once
  const gw = new SquareGateway();
  gw.env = OFF;
  const input = {
    sourceId: token,
    idempotencyKey: "nonce-1",
    amountCents: 6500,
    currency: "USD",
    locationId: "LFAKE_acme_main",
  };
  const p = await gw.createCardPayment("EAAAfake_acme", "sandbox", input);
  assertEquals([p.status, p.card_details?.card?.last_4], ["APPROVED", "4242"]);
  let again: unknown;
  try {
    await gw.createCardPayment("EAAAfake_acme", "sandbox", {
      ...input,
      idempotencyKey: "nonce-2",
    });
  } catch (e) {
    again = e;
  }
  assert(again, "a card token is used once");

  for (
    const bad of [
      { locationId: "LFAKE_acme_main" },
      { locationId: "LFAKE_acme_main", number: "42" },
      { locationId: "L_REAL_1", number: "4242424242424242" },
      { number: FAKE_SQUARE_CARDS.debit },
      null,
    ]
  ) {
    const b = c.nonce(ctx, bad);
    assertEquals(b.status, 400, JSON.stringify(bad));
    await b.body?.cancel();
  }
});

Deno.test("REQ-1282 /dev/square/web-sdk.js — off the real deploy: a stand-in for Square's card-form script (Square.payments(app, location).card() → attach / tokenize / destroy)", async () => {
  const r = cardController(OFF).sdk(ctx);
  assertEquals(r.status, 200);
  assertStringIncludes(r.headers.get("content-type") ?? "", "javascript");
  const js = await r.text();
  for (
    const part of [
      "Square",
      "payments",
      "attach",
      "tokenize",
      "destroy",
      "/api/dev/square/card-nonce",
    ]
  ) assertStringIncludes(js, part);
  // it parses as a script
  new Function(js);
});

Deno.test("REQ-1282 /dev/square — on the real deploy neither the card token nor the stand-in script exists (404), and no token is made", async () => {
  fakeSquareWorld().reset();
  const c = cardController(ON);
  for (
    const r of [
      c.nonce(ctx, {
        locationId: "LFAKE_acme_main",
        number: "4242424242424242",
      }),
      c.sdk(ctx),
    ]
  ) {
    assertEquals(r.status, 404);
    await r.body?.cancel();
  }
});
