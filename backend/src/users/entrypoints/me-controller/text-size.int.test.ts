/**
 * REQ-1239 — the client's sheet (12/7/26): "Make the screen bigger so they can see the letters".
 * PUT /me { textSize } stores the person's own choice ("normal" | "large" | "larger", else a 400);
 * /me and /profile read it back; while acting in someone's account it is HER record, never the
 * owner's. In process on an in-memory KV (harness from search-mode.int.test.ts).
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";

@Module({ imports: [UsersModule, CommunicationModule, AnalyticsModule] })
class TestApp {}
const PORT = 9239;
const J = { "content-type": "application/json" };
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
type Call = (
  method: string,
  path: string,
  body?: unknown,
  headers?: HeadersInit,
) => Promise<Res>;

async function withServer(fn: (call: Call) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  // the seam, never the env: no text leaves this process
  app.get(SmsService).send = (_input: SendSmsInput) =>
    Promise.resolve({ ok: true });
  await app.listen(PORT);
  const call: Call = async (method, path, body, headers = {}) => {
    const r = await fetch(`http://localhost:${PORT}${path}`, {
      method,
      headers: { ...J, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch { /* raw */ }
    return { status: r.status, body: parsed };
  };
  try {
    await fn(call);
  } finally {
    await app.close();
    await resetKv();
  }
}

async function signIn(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone, language: "en" });
  const stored = await new OtpStore().get(phone);
  const r = await call("POST", "/auth/verify", {
    phoneNumber: phone,
    code: stored!.code,
  });
  return { ...r.body, H: { "x-session-id": r.body.sessionId as string } };
}

Deno.test("REQ-1239 PUT /me { textSize } stores the person's choice; /me and /profile read it back; anything else is a 400 and changes nothing", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554300");
    assertEquals(
      (await call("GET", "/me", undefined, owner.H)).body.textSize,
      undefined,
      "unset: normal",
    );
    const put = await call("PUT", "/me", { textSize: "larger" }, owner.H);
    assertEquals(put.status, 200, JSON.stringify(put.body));
    assertEquals(put.body.textSize, "larger");
    assertEquals((await new UserStore().get(owner.userId)).textSize, "larger");
    assertEquals(
      (await call("GET", "/me", undefined, owner.H)).body.textSize,
      "larger",
    );
    assertEquals(
      (await call("GET", "/profile", undefined, owner.H)).body.user.textSize,
      "larger",
    );
    for (const bad of ["huge", "", 130, null, true]) {
      const r = await call("PUT", "/me", { textSize: bad }, owner.H);
      assertEquals(
        r.status,
        400,
        `${JSON.stringify(bad)} → ${r.status} ${JSON.stringify(r.body)}`,
      );
    }
    assertEquals(
      (await new UserStore().get(owner.userId)).textSize,
      "larger",
      "a refused value changes nothing",
    );
    assertEquals(
      (await call("PUT", "/me", { textSize: "large" }, owner.H)).body.textSize,
      "large",
    );
    assertEquals(
      (await call("PUT", "/me", { textSize: "normal" }, owner.H)).body.textSize,
      "normal",
    );
  });
});

Deno.test("REQ-1239 an invited person's choice is HERS: written to her record, on actor.textSize; the owner's stays unset", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554310");
    await call("PUT", "/me", { name: "Alexander Jerez" }, owner.H);
    await call("PUT", "/profile/identity", {
      businessName: "A2Z Landscape LLC",
    }, owner.H);
    const inv = await call("POST", "/me/admins", {
      phoneNumber: "+15125554311",
      name: "Daughter Test",
    }, owner.H);
    assertEquals(inv.status, 201, JSON.stringify(inv.body));
    const her = await signIn(call, "+15125554311");
    assertEquals(her.userId, owner.userId, "she acts in the owner's account");

    const put = await call("PUT", "/me", { textSize: "large" }, her.H);
    assertEquals(put.status, 200, JSON.stringify(put.body));
    assertEquals(put.body.actor.textSize, "large");
    assertEquals(
      put.body.textSize,
      undefined,
      "the owner's record is untouched",
    );
    assertEquals(
      (await call("GET", "/me", undefined, her.H)).body.actor.textSize,
      "large",
    );
    assertEquals(
      (await call("GET", "/me", undefined, owner.H)).body.textSize,
      undefined,
    );
  });
});
