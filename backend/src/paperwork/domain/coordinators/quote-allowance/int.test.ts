import { assertEquals } from "#std/assert";
import { resetKv } from "@core/data/kv/mod.ts";
import { PlanStore } from "@users/domain/data/plan-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { QuoteAllowance } from "./mod.ts";

// REQ-766 (demo-loop cycle 5v2, m17): the allowance reads the account's plan and this month's
// quotes from the stores the app writes.

const line = [{
  description: "Deep clean",
  quantity: 1,
  unit: "ea",
  price: 30_000,
}];

Deno.test("REQ-766 m17 QuoteAllowance: a Free account's sixth quote this month is refused; Monster's is not", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  try {
    const plans = new PlanStore();
    const quotes = new QuoteStore();
    const allowance = new QuoteAllowance(plans, quotes);
    const now = new Date().toISOString();
    await plans.put({
      userId: "u-free",
      planId: "free",
      status: "free",
      chosenAt: now,
      updatedAt: now,
    });
    for (let i = 0; i < 5; i++) {
      assertEquals(
        (await allowance.check("u-free")).ok,
        true,
        `quote ${i + 1} is allowed`,
      );
      await quotes.create("u-free", {
        summary: `Job ${i + 1}`,
        lineItems: line,
      });
    }
    assertEquals(await allowance.check("u-free"), {
      ok: false,
      reason: "quote_limit",
      limit: 5,
      used: 5,
    });

    await plans.put({
      userId: "u-free",
      planId: "monster",
      status: "active",
      chosenAt: now,
      updatedAt: now,
    });
    assertEquals(
      (await allowance.check("u-free")).ok,
      true,
      "Monster is unlimited",
    );
  } finally {
    await resetKv();
  }
});

// REQ-1170: Raphael, 2026-11-24 — "change it so email accounts dont have limit." The allowance
// reads the account record too: one with no phone on record (the email sign-in's account, REQ-050)
// is never refused, on any plan.
Deno.test("REQ-1170 QuoteAllowance: an email account on Monster Free is never refused; a phone account on the same plan is refused at five; the email account given a phone is capped", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  try {
    const plans = new PlanStore();
    const quotes = new QuoteStore();
    const users = new UserStore();
    const allowance = new QuoteAllowance(plans, quotes, users);
    const now = new Date().toISOString();
    const byEmail = await users.create({ email: "demo@documonster.com" });
    const byPhone = await users.create({
      phoneNumber: "+15125551170",
      email: "owner@example.com",
    });
    assertEquals(byEmail.phoneNumber, "", "the email account has no phone");
    for (const u of [byEmail, byPhone]) {
      await plans.put({
        userId: u.id,
        planId: "free",
        status: "free",
        chosenAt: now,
        updatedAt: now,
      });
    }
    for (let i = 0; i < 7; i++) {
      assertEquals(
        await allowance.check(byEmail.id),
        { ok: true },
        `the email account's quote ${i + 1} is allowed`,
      );
      await quotes.create(byEmail.id, {
        summary: `Demo ${i + 1}`,
        lineItems: line,
      });
    }
    assertEquals(
      await allowance.check(byEmail.id),
      { ok: true },
      "seven made this month, the eighth is still allowed",
    );

    for (let i = 0; i < 5; i++) {
      await quotes.create(byPhone.id, {
        summary: `Job ${i + 1}`,
        lineItems: line,
      });
    }
    assertEquals(await allowance.check(byPhone.id), {
      ok: false,
      reason: "quote_limit",
      limit: 5,
      used: 5,
    });

    // the account moves to a phone (REQ-220): it is a phone account now, and its plan's cap holds
    await users.changePhone(byEmail.id, "+15125551171");
    assertEquals(await allowance.check(byEmail.id), {
      ok: false,
      reason: "quote_limit",
      limit: 5,
      used: 7,
    });
  } finally {
    await resetKv();
  }
});
