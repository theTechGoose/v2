/**
 * REQ-1226 — "Auto Log out … 30 mins to 1 hour and automatically get logged out". The person's
 * sign-out-after-inactivity is enforced by the SERVER on every request: a session idle for the
 * limit is deleted and answers 401 `IdleTimeoutError` (so reopening a closed tab signs out); a
 * live one has its last-seen stamp moved at most once a minute. The owner can set a rule for the
 * whole account (`accountIdleLogoutMinutes`); the shorter of that and the person's own applies.
 * Time is moved with the dev-only seam POST /auth/dev/idle-age (404 on a real deploy).
 * In process on an in-memory KV (harness from idle-logout.int.test.ts).
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { AuthController } from "@users/entrypoints/auth-controller/mod.ts";

@Module({ imports: [UsersModule, CommunicationModule] })
class TestApp {}
const PORT = 9226;
const J = { "content-type": "application/json" };
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
type Call = (method: string, path: string, body?: unknown, headers?: HeadersInit) => Promise<Res>;

async function withServer(fn: (call: Call, app: DanetApplication) => Promise<void>) {
  // nothing of the PROCESS env is switched here beyond the lane's own in-memory KV: the files
  // of this lane run in parallel in one process, so an env change is every other file's too
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  app.get(SmsService).send = (_input: SendSmsInput) => Promise.resolve({ ok: true });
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
    await fn(call, app);
  } finally {
    await app.close();
    await resetKv();
  }
}

async function signIn(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone, language: "en" });
  const stored = await new OtpStore().get(phone);
  const r = await call("POST", "/auth/verify", { phoneNumber: phone, code: stored!.code });
  return { ...r.body, sid: r.body.sessionId as string, H: { "x-session-id": r.body.sessionId as string } };
}

/** the session was last seen `minutes` ago */
async function away(call: Call, H: HeadersInit, minutes: number) {
  const r = await call("POST", "/auth/dev/idle-age", { minutes }, H);
  assertEquals(r.status, 200, JSON.stringify(r.body));
}

Deno.test("REQ-1226 30 minutes chosen: inside the limit the session lives and its stamp moves; 31 idle minutes later the request is a 401 IdleTimeoutError, the session is gone, and signing in again works", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554200");
    assertEquals((await call("PUT", "/me", { idleLogoutMinutes: 30 }, owner.H)).status, 200);

    await away(call, owner.H, 10);
    assertEquals((await call("GET", "/me", undefined, owner.H)).status, 200, "ten idle minutes: still in");
    const seen = Date.parse((await new SessionStore().get(owner.sid))!.lastSeenAt!);
    assert(Date.now() - seen < 5_000, "the request moved the last-seen stamp to now");

    await away(call, owner.H, 31);
    const out = await call("GET", "/me", undefined, owner.H);
    assertEquals(out.status, 401, JSON.stringify(out.body));
    assertEquals(out.body.name, "IdleTimeoutError");
    assertEquals(await new SessionStore().get(owner.sid), null, "the session is deleted, not just refused");
    const again = await call("GET", "/profile", undefined, owner.H);
    assertEquals([again.status, again.body.name], [401, "IdleTimeoutError"], "and it keeps saying why");

    const back = await signIn(call, "+15125554200");
    assertEquals((await call("GET", "/me", undefined, back.H)).status, 200, "a new sign-in is a new session");
  });
});

Deno.test("REQ-1226 Never (the default): however old the stamp, no one is signed out", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554210");
    await away(call, owner.H, 60 * 24 * 7);
    assertEquals((await call("GET", "/me", undefined, owner.H)).status, 200);
  });
});

Deno.test("REQ-1226 the owner's rule for the account signs out everyone on it; an invited person cannot change it; the shorter of the rule and a person's own applies", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554220");
    await call("PUT", "/me", { name: "Alexander Jerez" }, owner.H);
    await call("PUT", "/profile/identity", { businessName: "A2Z Landscape LLC" }, owner.H);
    const rule = await call("PUT", "/me", { accountIdleLogoutMinutes: 30 }, owner.H);
    assertEquals([rule.status, rule.body.accountIdleLogoutMinutes], [200, 30], JSON.stringify(rule.body));
    assertEquals((await call("POST", "/me/admins", { phoneNumber: "+15125554221", name: "Daughter Test" }, owner.H)).status, 201);

    let her = await signIn(call, "+15125554221");
    const view = await call("GET", "/me", undefined, her.H);
    assertEquals(view.body.accountIdleLogoutMinutes, 30, "she can see the rule she is under");
    const tried = await call("PUT", "/me", { accountIdleLogoutMinutes: 240 }, her.H);
    assertEquals(tried.status, 200, JSON.stringify(tried.body));
    assertEquals((await new UserStore().get(owner.userId)).accountIdleLogoutMinutes, 30, "the rule is the owner's to set");
    assertEquals((await new UserStore().get(her.body?.actor?.id ?? view.body.actor.id)).accountIdleLogoutMinutes, undefined, "and nothing lands on her record");

    // she never chose a time of her own: the account's 30 minutes sign her out
    await away(call, her.H, 31);
    assertEquals((await call("GET", "/me", undefined, her.H)).body.name, "IdleTimeoutError");

    // the owner too (his own is Never; the account's rule covers him)
    await away(call, owner.H, 31);
    assertEquals((await call("GET", "/me", undefined, owner.H)).body.name, "IdleTimeoutError");

    // her own 15 minutes are shorter than the account's 30: hers apply
    her = await signIn(call, "+15125554221");
    assertEquals((await call("PUT", "/me", { idleLogoutMinutes: 15 }, her.H)).status, 200);
    await away(call, her.H, 16);
    assertEquals((await call("GET", "/me", undefined, her.H)).body.name, "IdleTimeoutError");
  });
});

Deno.test("REQ-1226 an account rule that is not 0/15/30/60/120/240 is a 400; nothing is stored", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554230");
    for (const bad of [45, "30", null, -30]) {
      const r = await call("PUT", "/me", { accountIdleLogoutMinutes: bad }, owner.H);
      assertEquals(r.status, 400, `${JSON.stringify(bad)} → ${r.status}`);
    }
    assertEquals((await new UserStore().get(owner.userId)).accountIdleLogoutMinutes, undefined);
  });
});

Deno.test("REQ-1226 a request racing a sign-out never brings the session back, and the test seam does not exist on a real deploy", async () => {
  await withServer(async (call, app) => {
    const store = new SessionStore();
    const s = await store.create("someone");
    await store.delete(s.id);
    assertEquals(await store.touch(s.id, Date.now()), false);
    assertEquals(await store.get(s.id), null);

    const owner = await signIn(call, "+15125554240");
    // "on a real deploy" through the controller's own reader — never the process env
    const auth = app.get(AuthController);
    const before = auth.realDeployEnv;
    auth.realDeployEnv = { get: (k: string) => (k === "DENO_DEPLOY" ? "1" : undefined) };
    try {
      const r = await call("POST", "/auth/dev/idle-age", { minutes: 31 }, owner.H);
      assertEquals(r.status, 404, JSON.stringify(r.body));
    } finally {
      auth.realDeployEnv = before;
    }
    // and off it the same call is taken
    assertEquals((await call("POST", "/auth/dev/idle-age", { minutes: 31 }, owner.H)).status, 200);
  });
});
