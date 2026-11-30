// REQ-1180 — "Disable real emails, texts, payment collection, and external notifications. Preserve
// the ability to demonstrate those workflows through previews or simulated activity." (Hans's
// brief, 2026-11-28). Mail sent for a demo account is answered as delivered and never leaves.
import { assertEquals } from "#std/assert";
import { resetKv } from "@core/data/kv/mod.ts";
import { DEMO_NO_DISPATCH, putDemoMark } from "@core/data/demo-account/mod.ts";
import { EmailService } from "./mod.ts";

async function fresh() {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  await putDemoMark({
    userId: "u-demo",
    email: "hello@documonster.com",
    createdAt: "x",
    seededAt: "x",
    seeds: 1,
  });
}

function service() {
  const svc = new EmailService();
  svc.apiKeyOverride = "a-real-looking-token"; // production's case: a key IS configured
  const calls: string[] = [];
  svc.fetchOverride = ((url: string | URL | Request) => {
    calls.push(String(url));
    return Promise.resolve(
      new Response(JSON.stringify({ MessageID: "pm-1" }), { status: 200 }),
    );
  }) as typeof fetch;
  return { svc, calls };
}

Deno.test("REQ-1180 EmailService — mail sent for a demo account never reaches Postmark, key or no key, whoever it is addressed to", async () => {
  await fresh();
  const { svc, calls } = service();
  for (
    const to of [
      "logan@wolverine.example",
      "a.real.person@gmail.com",
      "hello@documonster.com",
    ]
  ) {
    const out = await svc.send({
      account: "u-demo",
      to,
      subject: "Your quote Q-001",
      htmlBody: "<p>hi</p>",
    });
    assertEquals(out, { ok: true, reason: DEMO_NO_DISPATCH }, to);
  }
  assertEquals(calls, [], "Postmark was never asked");
});

Deno.test("REQ-1180 EmailService — the same mail for an ordinary account, and the house's own mail, are sent as before", async () => {
  await fresh();
  const { svc, calls } = service();
  const forAccount = await svc.send({
    account: "u-ordinary",
    to: "tom@example.test",
    subject: "s",
    htmlBody: "h",
  });
  assertEquals(forAccount, { ok: true, messageId: "pm-1" });
  const house = await svc.send({
    account: null,
    to: "tom@example.test",
    subject: "Your code",
    htmlBody: "h",
  });
  assertEquals(house, { ok: true, messageId: "pm-1" });
  assertEquals(calls.length, 2, "both reached Postmark");
});

Deno.test("REQ-1180 EmailService — a demo account's mail from a wrong From is still refused: the demo answers what the real send would", async () => {
  await fresh();
  const { svc, calls } = service();
  const out = await svc.send({
    account: "u-demo",
    to: "tom@example.test",
    subject: "s",
    htmlBody: "h",
    from: "someone@elsewhere.test",
  });
  assertEquals(out.ok, false);
  assertEquals(calls, []);
});

Deno.test("REQ-1180 EmailService — when it cannot be told whether the account is a demo, the mail is not sent and the send says so: it never throws, and never guesses", async () => {
  await fresh();
  const { svc, calls } = service();
  svc.demoCheck = () => Promise.reject(new Error("kv is away"));
  const out = await svc.send({ account: "u-ordinary", to: "tom@example.test", subject: "s", htmlBody: "h" });
  assertEquals(out.ok, false);
  assertEquals(out.reason, "demo_check_failed: kv is away");
  assertEquals(calls, [], "nothing left while the answer was unknown");
  // the house's own mail asks nothing: a sign-in code still goes out
  const house = await svc.send({ account: null, to: "tom@example.test", subject: "Your code", htmlBody: "h" });
  assertEquals(house, { ok: true, messageId: "pm-1" });
});
