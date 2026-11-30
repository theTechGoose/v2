// REQ-1180 — "Keep all records separate from real customer data. Mark the account clearly as DEMO.
// Disable real emails, texts, payment collection, and external notifications." (Hans's brief,
// 2026-11-28). The mark every guard reads: one record per demo account, written by the seeder.
import { assertEquals } from "#std/assert";
import { getKv, resetKv } from "@core/data/kv/mod.ts";
import {
  DEMO_MARK_PREFIX,
  demoMarkOf,
  isDemoAccount,
  putDemoMark,
} from "./mod.ts";
import { SetupReset } from "@users/domain/coordinators/setup-reset/mod.ts";
import { WipeAccount } from "@users/domain/coordinators/wipe-account/mod.ts";

async function fresh() {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
}

Deno.test("REQ-1180 isDemoAccount — no account, an unknown account and an ordinary account are not demo accounts", async () => {
  await fresh();
  assertEquals(await isDemoAccount(null), false);
  assertEquals(await isDemoAccount(undefined), false);
  assertEquals(await isDemoAccount(""), false);
  assertEquals(await isDemoAccount("u-ordinary"), false);
  assertEquals(await demoMarkOf("u-ordinary"), null);
});

Deno.test("REQ-1180 putDemoMark — the marked account is a demo account, and only that one", async () => {
  await fresh();
  const mark = {
    userId: "u-demo",
    email: "hello@documonster.com",
    createdAt: "2026-11-30T00:00:00.000Z",
    seededAt: "2026-11-30T00:00:00.000Z",
    seeds: 1,
  };
  await putDemoMark(mark);
  assertEquals(await isDemoAccount("u-demo"), true);
  assertEquals(await demoMarkOf("u-demo"), mark);
  assertEquals(await isDemoAccount("u-other"), false);
  const kv = await getKv();
  assertEquals(
    (await kv.get([DEMO_MARK_PREFIX, "u-demo"])).value,
    mark,
    "kept under its own key, by account",
  );
});

Deno.test("REQ-1180 the mark survives a reset of the account's records and goes when the account is closed", async () => {
  await fresh();
  const kv = await getKv();
  await kv.set(["user", "u-demo"], {
    id: "u-demo",
    phoneNumber: "",
    email: "hello@documonster.com",
    createdAt: "x",
    updatedAt: "x",
  });
  await kv.set(["customer", "c-1"], {
    id: "c-1",
    userId: "u-demo",
    name: "Wolverine",
  });
  await putDemoMark({
    userId: "u-demo",
    email: "hello@documonster.com",
    createdAt: "x",
    seededAt: "x",
    seeds: 1,
  });

  await new SetupReset().run("u-demo");
  assertEquals(
    (await kv.get(["customer", "c-1"])).value,
    null,
    "the reset cleared the record",
  );
  assertEquals(
    await isDemoAccount("u-demo"),
    true,
    "a reset account is still a demo account — it must never start sending",
  );

  await new WipeAccount().run("u-demo");
  assertEquals(
    await isDemoAccount("u-demo"),
    false,
    "a closed account leaves no mark behind",
  );
});
