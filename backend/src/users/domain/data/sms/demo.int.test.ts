// REQ-1180 — "Disable real emails, texts, payment collection, and external notifications." (Hans's
// brief, 2026-11-28). A text sent for a demo account is answered as delivered and never leaves.
import { assertEquals } from "#std/assert";
import { resetKv } from "@core/data/kv/mod.ts";
import { DEMO_NO_DISPATCH, putDemoMark } from "@core/data/demo-account/mod.ts";
import { SmsService } from "./mod.ts";

/** Twilio IS configured (production's case) — handed to the service itself, never through process
 *  env: the int lane runs files in parallel and other files' texts read that env. */
async function withTwilio(
  fn: (svc: SmsService, calls: string[]) => Promise<void>,
) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  await putDemoMark({
    userId: "u-demo",
    email: "hello@documonster.com",
    createdAt: "x",
    seededAt: "x",
    seeds: 1,
  });
  const svc = new SmsService();
  svc.twilioOverride = { sid: "ACtest", token: "tok", from: "+18435550199" };
  const calls: string[] = [];
  svc.fetchOverride = ((url: string | URL | Request) => {
    calls.push(String(url));
    return Promise.resolve(
      new Response(JSON.stringify({ sid: "SM1" }), { status: 201 }),
    );
  }) as typeof fetch;
  await fn(svc, calls);
}

Deno.test({
  name:
    "REQ-1180 SmsService — a text sent for a demo account never reaches Twilio, even to a real mobile number",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withTwilio(async (svc, calls) => {
      const out = await svc.send({
        account: "u-demo",
        to: "+18432223333",
        body: "Your quote is ready",
      });
      assertEquals(out, { ok: true, reason: DEMO_NO_DISPATCH });
      assertEquals(calls, [], "Twilio was never asked");
    }),
});

Deno.test({
  name:
    "REQ-1180 SmsService — the same text for an ordinary account, and the house's own text, are sent as before",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withTwilio(async (svc, calls) => {
      const forAccount = await svc.send({
        account: "u-ordinary",
        to: "+18432223333",
        body: "b",
      });
      assertEquals(forAccount.ok, true);
      assertEquals(forAccount.sid, "SM1");
      const house = await svc.send({
        account: null,
        to: "+18432223333",
        body: "Your code is 123456",
      });
      assertEquals(house.sid, "SM1");
      assertEquals(calls.length, 2, "both reached Twilio");
    }),
});

Deno.test({
  name:
    "REQ-1180 SmsService — a demo account's text to a number that cannot take one is still refused: the demo answers what the real send would",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withTwilio(async (svc, calls) => {
      const out = await svc.send({
        account: "u-demo",
        to: "+19145550101",
        body: "b",
      });
      assertEquals(out.ok, false);
      assertEquals(out.failureCode, "fictional");
      assertEquals(calls, []);
    }),
});

Deno.test({
  name:
    "REQ-1180 SmsService — when it cannot be told whether the account is a demo, the text is not sent and the send says so: it never throws, and never guesses",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withTwilio(async (svc, calls) => {
      svc.demoCheck = () => Promise.reject(new Error("kv is away"));
      const out = await svc.send({
        account: "u-ordinary",
        to: "+18432223333",
        body: "b",
      });
      assertEquals([out.ok, out.reason], [
        false,
        "demo_check_failed: kv is away",
      ]);
      assertEquals(calls, [], "nothing left while the answer was unknown");
      // the house's own text asks nothing: a sign-in code still goes out
      const house = await svc.send({
        account: null,
        to: "+18432223333",
        body: "Your code is 123456",
      });
      assertEquals(house.sid, "SM1");
    }),
});
