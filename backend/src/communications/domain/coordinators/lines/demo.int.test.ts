// REQ-1180 — "Disable real emails, texts, payment collection, and external notifications." (Hans's
// brief, 2026-11-28). Every text and call of the business line starts from the account's own
// number; a demo account can never get one — nothing is bought at Twilio, and the line pages
// read as they do for any account without a line.
import "#reflect-metadata";
import { assertEquals, assertRejects } from "#std/assert";
import {
  DemoAccountRefusal,
  putDemoMark,
} from "@core/data/demo-account/mod.ts";
import { freshLine, stores } from "../_test-support/mod.ts";
import { ProvisioningTwilio } from "../_test-support/provisioning.ts";
import { LineContext, NoLineError } from "../line-context/mod.ts";
import { Lines } from "./mod.ts";

Deno.test("REQ-1180 lines — a demo account cannot buy a number: Twilio is never asked, nothing is stored", async () => {
  const { restore, cfg } = await freshLine();
  try {
    await putDemoMark({
      userId: "u_demo",
      email: "hello@documonster.com",
      createdAt: "x",
      seededAt: "x",
      seeds: 1,
    });
    const twilio = new ProvisioningTwilio();
    const s = await stores();
    const lines = new Lines(twilio.asClient(), s.lines, cfg);
    await assertRejects(
      () =>
        lines.buy("u_demo", {
          phoneNumber: "+18435550100",
          friendlyName: "School",
        }),
      DemoAccountRefusal,
    );
    assertEquals(twilio.calls, [], "no subaccount, no key, no number");
    assertEquals(await lines.get("u_demo"), null);

    // an ordinary account buys as before
    const line = await lines.buy("u_1", {
      phoneNumber: "+18435550100",
      friendlyName: "Shop",
    });
    assertEquals(line.number, "+18435550100");
  } finally {
    await restore();
  }
});

Deno.test("REQ-1180 line context — a demo account has no line to text or call from, whatever is stored", async () => {
  const { restore, cfg } = await freshLine();
  try {
    const twilio = new ProvisioningTwilio();
    const s = await stores();
    const lines = new Lines(twilio.asClient(), s.lines, cfg);
    await lines.buy("u_later_demo", {
      phoneNumber: "+18435550100",
      friendlyName: "Shop",
    });
    const context = new LineContext(s.lines, cfg);
    assertEquals(
      (await context.forUser("u_later_demo")).number,
      "+18435550100",
    );
    // the account becomes a demo afterwards: its line is not used again
    await putDemoMark({
      userId: "u_later_demo",
      email: "hello@documonster.com",
      createdAt: "x",
      seededAt: "x",
      seeds: 1,
    });
    await assertRejects(() => context.forUser("u_later_demo"), NoLineError);
  } finally {
    await restore();
  }
});
