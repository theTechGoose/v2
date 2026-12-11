/**
 * REQ-1252 (part of REQ-1243, "need to be able to edit any object in this application") — a team
 * member's name or phone is edited in place: PUT /me/admins/:id, with the invite's own checks.
 * The phone is the team member's identity (the sign-in looks the number up), so after a phone
 * change the NEW number signs in as that team member and the OLD one stops: its live acting
 * sessions die on their next request and its next sign-in lands in its own account.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [UsersModule] })
class TestApp {}
const PORT = 9252;
const J = { "content-type": "application/json" };
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
type Call = (method: string, path: string, body?: unknown, headers?: HeadersInit) => Promise<Res>;

async function withServer(fn: (call: Call, texts: SendSmsInput[]) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  const texts: SendSmsInput[] = [];
  app.get(SmsService).send = (input: SendSmsInput) => {
    texts.push(input);
    return Promise.resolve({ ok: true });
  };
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
    await fn(call, texts);
  } finally {
    await app.close();
    await resetKv();
  }
}

async function signIn(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  return await call("POST", "/auth/verify", { phoneNumber: phone, code: stored!.code });
}
const H = (sessionId: string) => ({ "x-session-id": sessionId });

Deno.test("REQ-1252 PUT /me/admins/:id edits a team member's name and phone with the invite's checks: 200 the record (same id, owner, invite date); bad name, bad phone, own number, a number already on the team, someone else's record, an acting team member, no session are refused", async () => {
  await withServer(async (call, texts) => {
    const owner = await signIn(call, "+15125551600");
    const O = H(owner.body.sessionId);
    await call("PUT", "/me", { name: "Raphael", language: "en" }, O);
    const hans = await call("POST", "/me/admins", { phoneNumber: "5125551601", name: "Hnas" }, O);
    assertEquals(hans.status, 201, JSON.stringify(hans.body));
    const sofia = await call("POST", "/me/admins", { phoneNumber: "5125551602", name: "Sofia" }, O);
    assertEquals(sofia.status, 201);
    texts.length = 0;

    // the name alone: fixed in place, no text goes out
    const named = await call("PUT", `/me/admins/${hans.body.id}`, { name: "  Hans Gruber " }, O);
    assertEquals(named.status, 200, JSON.stringify(named.body));
    assertEquals(named.body.name, "Hans Gruber", "trimmed");
    assertEquals(named.body.phoneNumber, "+15125551601", "the phone is untouched");
    assertEquals(named.body.id, hans.body.id);
    assertEquals(named.body.userId, owner.body.userId, "still the owner's record");
    assertEquals(named.body.createdAt, hans.body.createdAt, "the invite date stays (the sign-in order rule)");
    assertEquals(texts.length, 0, "a name fix texts nobody");

    // the invite's checks
    for (const name of ["", "   ", "New user", "Nuevo usuario", 7]) {
      const r = await call("PUT", `/me/admins/${hans.body.id}`, { name }, O);
      assertEquals(r.status, 400, `name ${JSON.stringify(name)}`);
      assertEquals(r.body.error, "name_required");
    }
    const bad = await call("PUT", `/me/admins/${hans.body.id}`, { phoneNumber: "12" }, O);
    assertEquals([bad.status, bad.body.error], [400, "bad_phone"]);
    const own = await call("PUT", `/me/admins/${hans.body.id}`, { phoneNumber: "(512) 555-1600" }, O);
    assertEquals([own.status, own.body.error], [400, "own_number"]);
    const dup = await call("PUT", `/me/admins/${hans.body.id}`, { phoneNumber: "512-555-1602" }, O);
    assertEquals([dup.status, dup.body.error], [409, "already_invited"], "Sofia's number");
    const same = await call("PUT", `/me/admins/${hans.body.id}`, { phoneNumber: "5125551601", name: "Hans Gruber" }, O);
    assertEquals(same.status, 200, "its own number is not a duplicate of itself");
    assertEquals(texts.length, 0, "an unchanged number texts nobody");

    // the phone: re-keyed, and the new number gets the invite text
    const moved = await call("PUT", `/me/admins/${hans.body.id}`, { phoneNumber: "(512) 555-1603", name: "Hans Gruber" }, O);
    assertEquals(moved.status, 200, JSON.stringify(moved.body));
    assertEquals(moved.body.phoneNumber, "+15125551603");
    assertEquals(moved.body.texted, true);
    assertEquals(texts.length, 1, "the new number is texted the invite");
    assertEquals(texts[0].to, "+15125551603");
    assert(texts[0].body.includes("Raphael"), texts[0].body);
    const list = await call("GET", "/me/admins", undefined, O);
    assertEquals(
      list.body.map((a: { name: string; phoneNumber: string }) => [a.name, a.phoneNumber]),
      [["Hans Gruber", "+15125551603"], ["Sofia", "+15125551602"]],
      "one record each, the edit in place",
    );
    // the old number is free again: it can be invited anew
    assertEquals((await call("POST", "/me/admins", { phoneNumber: "5125551601", name: "Old" }, O)).status, 201);

    // ownership and the owner-only rule
    assertEquals((await call("PUT", "/me/admins/nope", { name: "X" }, O)).status, 404);
    const other = await signIn(call, "+15125551610");
    const X = H(other.body.sessionId);
    assertEquals((await call("PUT", `/me/admins/${hans.body.id}`, { name: "Mine now" }, X)).status, 404, "another owner's record");
    const sofiaIn = await signIn(call, "+15125551602");
    assertEquals(sofiaIn.body.userId, owner.body.userId, "Sofia acts in the owner's account");
    const S = H(sofiaIn.body.sessionId);
    const acting = await call("PUT", `/me/admins/${hans.body.id}`, { name: "Sofia was here" }, S);
    assertEquals([acting.status, acting.body.error], [403, "acting_as_admin"], "a team member cannot edit the team");
    assertEquals((await call("PUT", `/me/admins/${hans.body.id}`, { name: "Anon" })).status, 401);
    assertEquals(
      (await call("GET", "/me/admins", undefined, O)).body.find((a: { id: string }) => a.id === hans.body.id).name,
      "Hans Gruber",
      "none of the refused edits landed",
    );
  });
});

Deno.test("REQ-1252 after a phone change the new number signs in as that team member and the old number stops: the old acting session is cut at once, the old number's next sign-in is its own account, the new number lands in the owner's account under the team member's name", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125551620");
    const O = H(owner.body.sessionId);
    await call("PUT", "/me", { name: "Raphael", language: "en" }, O);
    const made = await call("POST", "/me/admins", { phoneNumber: "5125551621", name: "Hans" }, O);
    assertEquals(made.status, 201);

    // Hans already accepted: he signed in with the old number and is working in the owner's account
    const oldIn = await signIn(call, "+15125551621");
    assertEquals(oldIn.body.userId, owner.body.userId);
    const A = H(oldIn.body.sessionId);
    assertEquals((await call("GET", "/me", undefined, A)).status, 200);
    const oldSelf = (await call("GET", "/me/accounts", undefined, A)).body.actor.id;

    const moved = await call("PUT", `/me/admins/${made.body.id}`, { phoneNumber: "5125551622", name: "Hans" }, O);
    assertEquals(moved.status, 200, JSON.stringify(moved.body));

    assertEquals((await call("GET", "/me", undefined, A)).status, 401, "the old number's live session is cut");
    const oldAgain = await signIn(call, "+15125551621");
    assertEquals(oldAgain.body.userId, oldSelf, "the old number now signs into its own account only");
    assertEquals(
      (await call("GET", "/me/accounts", undefined, H(oldAgain.body.sessionId))).body.accounts.length,
      1,
      "no way back into the owner's account",
    );

    const newIn = await signIn(call, "+15125551622");
    assertEquals(newIn.status, 200, JSON.stringify(newIn.body));
    assertEquals(newIn.body.userId, owner.body.userId, "the new number signs in as the team member, in the owner's account");
    assertEquals(newIn.body.isNewUser, false);
    const me = await call("GET", "/me", undefined, H(newIn.body.sessionId));
    assertEquals(me.body.actor.name, "Hans", "greeted by the team member's name");
    assertEquals(me.body.actor.phoneNumber, "+15125551622");
  });
});
