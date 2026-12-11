/**
 * REQ-1274 — Raphael, 2026-12-11: "the biggest thing is register complete that happens when the
 * user lands on the dashboard."
 *
 * POST /me/registration is what the dashboard asks on a landing: is THIS the account's
 * registration? Yes exactly once per account — the answer carries the pixel's event id and the
 * account's record is stamped, so no browser, device or later visit counts it again. Never for an
 * account made before the rule began (those counted at the wizard), a staff login, a staff member
 * acting as the person, or an invited editor in someone else's account. In process on an
 * in-memory KV (harness from text-size.int.test.ts).
 */
import "#reflect-metadata";
import { assertEquals, assertMatch } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { getKv, resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { REGISTRATION_AT_DASHBOARD_SINCE } from "#meta-pixel/pixel.ts";

@Module({ imports: [UsersModule, CommunicationModule, AnalyticsModule] })
class TestApp {}
const PORT = 9274;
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

const header = (sessionId: string) => ({ "x-session-id": sessionId });

Deno.test("REQ-1274 POST /me/registration — a new account's first ask is its registration: the event id, a stamp on the record, and never a second time", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125557401");
    assertEquals(
      (await new UserStore().get(owner.userId)).registrationReportedAt,
      undefined,
      "not counted before the dashboard",
    );

    const first = await call("POST", "/me/registration", {}, owner.H);
    assertEquals(first.status, 200, JSON.stringify(first.body));
    assertEquals(first.body, { eventId: `reg:${owner.userId}` });

    const stamped =
      (await new UserStore().get(owner.userId)).registrationReportedAt;
    assertMatch(
      stamped ?? "",
      /^\d{4}-\d{2}-\d{2}T/,
      "the record says when it was counted",
    );
    // /me carries the stamp: the dashboard does not ask again for a counted account
    assertEquals(
      (await call("GET", "/me", undefined, owner.H)).body
        .registrationReportedAt,
      stamped,
    );

    const second = await call("POST", "/me/registration", {}, owner.H);
    assertEquals(
      second.body,
      { eventId: null },
      "a reload is not a registration",
    );
    // another browser of the same person: a new session, the same account
    const again = await signIn(call, "+15125557401");
    assertEquals((await call("POST", "/me/registration", {}, again.H)).body, {
      eventId: null,
    });
    assertEquals(
      (await new UserStore().get(owner.userId)).registrationReportedAt,
      stamped,
      "the stamp never moves",
    );
  });
});

Deno.test("REQ-1274 POST /me/registration — two asks at once count one registration", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125557402");
    const answers = await Promise.all(
      [1, 2, 3, 4].map(() => call("POST", "/me/registration", {}, owner.H)),
    );
    assertEquals(
      answers.map((a) => a.body.eventId).filter(Boolean),
      [`reg:${owner.userId}`],
      "exactly one of the four is the registration",
    );
  });
});

Deno.test("REQ-1274 POST /me/registration — an account made before the rule began counted at the wizard: never again, and nothing is stamped", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125557403");
    const kv = await getKv();
    const record = await new UserStore().get(owner.userId);
    await kv.set(["user", owner.userId], {
      ...record,
      createdAt: new Date(Date.parse(REGISTRATION_AT_DASHBOARD_SINCE) - 1000)
        .toISOString(),
    });
    const r = await call("POST", "/me/registration", {}, owner.H);
    assertEquals(r.status, 200);
    assertEquals(r.body, { eventId: null });
    assertEquals(
      (await new UserStore().get(owner.userId)).registrationReportedAt,
      undefined,
    );
  });
});

Deno.test("REQ-1274 POST /me/registration — never staff, never a staff member acting as the person, never an invited editor; and the person's own landing still counts afterwards", async () => {
  await withServer(async (call) => {
    const staff = await signIn(call, "+15125557404");
    await new UserStore().setSuperAdmin(staff.userId, true);
    assertEquals((await call("POST", "/me/registration", {}, staff.H)).body, {
      eventId: null,
    }, "a staff login");

    const owner = await signIn(call, "+15125557405");
    const sessions = new SessionStore();
    const impersonation = await sessions.createImpersonation({
      targetUserId: owner.userId,
      impersonatorId: staff.userId,
      returnSessionId: staff.sessionId,
    });
    assertEquals(
      (await call("POST", "/me/registration", {}, header(impersonation.id)))
        .body,
      { eventId: null },
      "the staff member acting as the person (the demo stage)",
    );

    // the owner invites an editor; her sign-in lands in the owner's account, acting (REQ-146)
    const invited = await call("POST", "/me/admins", {
      phoneNumber: "5125557406",
      name: "Editor Test",
    }, owner.H);
    assertEquals(invited.status, 201, JSON.stringify(invited.body));
    const editor = await signIn(call, "+15125557406");
    const editorMe = await call("GET", "/me", undefined, editor.H);
    assertEquals(
      editorMe.body.id,
      owner.userId,
      "her session is in the owner's account",
    );
    assertEquals(editorMe.body.actor?.name, "Editor Test");
    assertEquals(
      (await call("POST", "/me/registration", {}, editor.H)).body,
      { eventId: null },
      "an invited editor in the owner's account",
    );
    assertEquals(
      (await new UserStore().get(owner.userId)).registrationReportedAt,
      undefined,
      "none of them spent the owner's registration",
    );

    assertEquals(
      (await call("POST", "/me/registration", {}, owner.H)).body,
      { eventId: `reg:${owner.userId}` },
      "the person's own landing is the registration",
    );
  });
});

Deno.test("REQ-1274 POST /me/registration — no session is a 401", async () => {
  await withServer(async (call) => {
    const r = await call("POST", "/me/registration", {});
    assertEquals(r.status, 401, JSON.stringify(r.body));
  });
});
