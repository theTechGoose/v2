// REQ-1180 — "Disable real emails, texts, payment collection, and external notifications. Preserve
// the ability to demonstrate those workflows through previews or simulated activity." (Hans's
// brief, 2026-11-28). A demo account takes cards only through the built-in test processor (the
// in-process fake: no money moves, no one is called). Real Stripe or Square keys are refused
// before anything is stored or asked of the processor.
import { assertEquals } from "#std/assert";
import { resetKv } from "@core/data/kv/mod.ts";
import { putDemoMark } from "@core/data/demo-account/mod.ts";
import { StripeGateway } from "@core/data/stripe-gateway/mod.ts";
import { SquareGateway } from "@core/data/square-gateway/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { StripeSettingsStore } from "@users/domain/data/stripe-settings-store/mod.ts";
import { SquareSettingsStore } from "@users/domain/data/square-settings-store/mod.ts";
import { ConnectStripe, StripeConnectError } from "./mod.ts";
import {
  ConnectSquare,
  SquareConnectError,
} from "@users/domain/coordinators/connect-square/mod.ts";

/** the gateway, with every call to the processor noted by name */
function counting<T extends object>(gateway: T, asked: string[]): T {
  return new Proxy(gateway, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);
      if (typeof v !== "function") return v;
      return (
        ...args: unknown[]
      ) => (asked.push(String(prop)), v.apply(target, args));
    },
  });
}

/** a key shaped like a real live one — assembled here so no key-shaped literal sits in the repo
 *  (nothing real: it is refused before Stripe is asked) */
const liveLooking = (kind: "pk" | "sk") =>
  [kind, "live", `51RealLookingKey${"A".repeat(16)}`].join("_");

async function fresh() {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const users = new UserStore();
  const demo = await users.create({
    email: "hello@documonster.com",
    name: "Professor X",
  });
  await putDemoMark({
    userId: demo.id,
    email: "hello@documonster.com",
    createdAt: "x",
    seededAt: "x",
    seeds: 1,
  });
  return { users, demo };
}

Deno.test("REQ-1180 connect-stripe — a demo account's real Stripe keys are refused before Stripe is asked or anything is stored", async () => {
  const { users, demo } = await fresh();
  const store = new StripeSettingsStore();
  const asked: string[] = [];
  const connect = new ConnectStripe(
    store,
    counting(new StripeGateway(), asked),
    new BusinessIdentityStore(),
    users,
  );
  let err: unknown;
  try {
    await connect.connect(
      demo.id,
      liveLooking("pk"),
      liveLooking("sk"),
    );
  } catch (e) {
    err = e;
  }
  assertEquals(err instanceof StripeConnectError, true);
  assertEquals([
    (err as StripeConnectError).status,
    (err as StripeConnectError).code,
  ], [409, "demo_account"]);
  assertEquals(asked, [], "Stripe was never asked");
  assertEquals(
    await store.get(demo.id).catch(() => null),
    null,
    "nothing was stored",
  );
});

Deno.test("REQ-1180 connect-square — a demo account's real Square token is refused before Square is asked or anything is stored", async () => {
  const { users, demo } = await fresh();
  const store = new SquareSettingsStore();
  const asked: string[] = [];
  const stripeStore = new StripeSettingsStore();
  const connect = new ConnectSquare(
    store,
    counting(new SquareGateway(), asked),
    stripeStore,
    new ConnectStripe(
      stripeStore,
      new StripeGateway(),
      new BusinessIdentityStore(),
      users,
    ),
  );
  let err: unknown;
  try {
    await connect.connect(demo.id, "EAAAl" + "A".repeat(59));
  } catch (e) {
    err = e;
  }
  assertEquals(err instanceof SquareConnectError, true, String(err));
  assertEquals([
    (err as SquareConnectError).status,
    (err as SquareConnectError).code,
  ], [409, "demo_account"]);
  assertEquals(asked, [], "Square was never asked");
  assertEquals(
    await store.get(demo.id).catch(() => null),
    null,
    "nothing was stored",
  );
});
