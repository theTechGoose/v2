// REQ-1181 — the demo address signs in with its fixed code: asking for a code on it mails nothing
// and generates nothing (hello@documonster.com is the team's own inbox), and says so, so the next
// screen asks for the demo code. Every other address — and the demo address while a REAL account
// sits on it — gets its emailed code as before.
import { assertEquals } from "#std/assert";
import { resetKv } from "@core/data/kv/mod.ts";
import { putDemoMark } from "@core/data/demo-account/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import type { SendEmailInput } from "@communication/domain/data/email-service/mod.ts";
import { emailOtpKey, SendEmailOtp } from "./mod.ts";

async function fresh() {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const users = new UserStore();
  const otps = new OtpStore();
  const coord = new SendEmailOtp(users, otps);
  const mails: SendEmailInput[] = [];
  coord.email = {
    send: (
      input: SendEmailInput,
    ) => (mails.push(input), Promise.resolve({ ok: true, messageId: "m" })),
  };
  return { users, otps, coord, mails };
}

Deno.test("REQ-1181 send-email-otp — the demo address before the demo exists: no code is made, nothing is mailed, the answer says demo and how long its code is", async () => {
  const { otps, coord, mails } = await fresh();
  const out = await coord.run({
    email: " Hello@DocuMonster.com ",
    language: "en",
  });
  assertEquals(out, {
    sent: true,
    normalizedEmail: "hello@documonster.com",
    demo: { codeLength: 4 },
  });
  assertEquals(mails, []);
  assertEquals(await otps.get(emailOtpKey("hello@documonster.com")), null);
});

Deno.test("REQ-1181 send-email-otp — the demo address once the demo account is on it: the same", async () => {
  const { users, otps, coord, mails } = await fresh();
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
  const out = await coord.run({ email: "hello@documonster.com" });
  assertEquals(out.demo, { codeLength: 4 });
  assertEquals(mails, []);
  assertEquals(await otps.get(emailOtpKey("hello@documonster.com")), null);
});

Deno.test("REQ-1181 send-email-otp — a REAL account on the demo address keeps the emailed code: the demo code is no way into it", async () => {
  const { users, otps, coord, mails } = await fresh();
  await users.create({ email: "hello@documonster.com", name: "A real person" }); // not marked as a demo
  const out = await coord.run({
    email: "hello@documonster.com",
    language: "en",
  });
  assertEquals(out, { sent: true, normalizedEmail: "hello@documonster.com" });
  assertEquals(mails.length, 1);
  assertEquals(
    mails[0].account,
    null,
    "a sign-in code is the house's own mail",
  );
  assertEquals(
    (await otps.get(emailOtpKey("hello@documonster.com")))?.code.length,
    6,
  );
});

Deno.test("REQ-1181 send-email-otp — any other address gets its six-digit code by mail, as before", async () => {
  const { otps, coord, mails } = await fresh();
  const out = await coord.run({ email: "tom@example.test", language: "en" });
  assertEquals(out, { sent: true, normalizedEmail: "tom@example.test" });
  assertEquals(mails.length, 1);
  assertEquals(mails[0].to, "tom@example.test");
  assertEquals(
    (await otps.get(emailOtpKey("tom@example.test")))?.code.length,
    6,
  );
});
