/**
 * REQ-1258 (REQ-1243 "edit any object") — a phone line gets a name the owner picks ("Office",
 * "Mike's truck"): PUT /communications/lines/:id {label} stores it on OUR line record only —
 * nothing is sent to the phone company, nothing is bought or released — and GET
 * /communications/line gives it back. "" clears it; over 40 characters is a 400. A line that
 * is not the signed-in account's is a 404, and its label stays.
 *
 * The line is written straight into the store (the way the communications int tests seed
 * one): no Twilio client is ever called, and no COMMS_* / TWILIO_* env is set.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { CommunicationsModule } from "@communications/mod-root.ts";
import { LineStore } from "@communications/domain/data/line-store/mod.ts";
import { HrModule } from "@hr/mod-root.ts";

@Module({ imports: [UsersModule, CommunicationsModule, HrModule] })
class TestApp {}

const PORT = 9258;
const BASE = `http://localhost:${PORT}`;

async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    await resetKv();
  }
}

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
async function call(method: string, path: string, body?: unknown, H: Record<string, string> = {}): Promise<Res> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...H },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string): Promise<{ H: Record<string, string>; userId: string }> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", { phoneNumber: phone, code: stored!.code });
  const H = { "x-session-id": v.body.sessionId as string };
  const me = await call("GET", "/me", undefined, H);
  return { H, userId: String(me.body.id ?? me.body.user?.id) };
}

/** a line of this user's, as the store keeps one (555-01xx: a fictional number) */
async function seedLine(userId: string, number: string) {
  return await new LineStore().create({
    userId,
    subaccountSid: `ACsub${number.slice(-4)}`,
    number,
    numberSid: `PN${number.slice(-4)}`,
    apiKeySid: "SKseed",
    twimlAppSid: "APseed",
    friendlyName: "documonster line",
    authToken: "seed-token",
    apiKeySecret: "seed-secret",
  });
}

Deno.test("REQ-1258 the owner names their line: PUT stores the label on our record, GET /communications/line reads it back, a rename replaces it, \"\" clears it", async () => {
  await withServer(async () => {
    const { H, userId } = await login("+15125552581");
    const line = await seedLine(userId, "+18435550161");
    const named = await call("PUT", `/communications/lines/${line.id}`, { label: "  Office line " }, H);
    assertEquals(named.status, 200, JSON.stringify(named.body));
    assertEquals(named.body.line.label, "Office line");
    assertEquals(named.body.line.number, "+18435550161", "the number is untouched");
    assertEquals(named.body.line.status, "active");
    assertEquals("authTokenSealed" in named.body.line, false, "secrets never go out");

    assertEquals((await call("GET", "/communications/line", undefined, H)).body.line.label, "Office line");
    // wherever the line is listed: Settings → Systems names it too
    const sys = await call("GET", "/me/systems", undefined, H);
    assertEquals(sys.body.line.number, "+18435550161");
    assertEquals(sys.body.line.label, "Office line");
    await call("PUT", `/communications/lines/${line.id}`, { label: "Mike's truck" }, H);
    assertEquals((await call("GET", "/communications/line", undefined, H)).body.line.label, "Mike's truck");

    const cleared = await call("PUT", `/communications/lines/${line.id}`, { label: "" }, H);
    assertEquals(cleared.status, 200);
    assertEquals(cleared.body.line.label ?? "", "");
    // the store keeps the rest of the record as it was
    const stored = await new LineStore().get(line.id);
    assertEquals(stored.numberSid, line.numberSid);
    assertEquals(stored.authTokenSealed, line.authTokenSealed);
  });
});

Deno.test("REQ-1258 a label over 40 characters or not text is a 400 and the label stays", async () => {
  await withServer(async () => {
    const { H, userId } = await login("+15125552582");
    const line = await seedLine(userId, "+18435550162");
    await call("PUT", `/communications/lines/${line.id}`, { label: "Office" }, H);
    const long = await call("PUT", `/communications/lines/${line.id}`, { label: "L".repeat(41) }, H);
    assertEquals(long.status, 400);
    const bad = await call("PUT", `/communications/lines/${line.id}`, { label: 42 }, H);
    assertEquals(bad.status, 400);
    assertEquals((await call("GET", "/communications/line", undefined, H)).body.line.label, "Office");
  });
});

Deno.test("REQ-1258 another account's line is a 404 and keeps its label; no session is a 401", async () => {
  await withServer(async () => {
    const a = await login("+15125552583");
    const b = await login("+15125552584");
    const line = await seedLine(a.userId, "+18435550163");
    await call("PUT", `/communications/lines/${line.id}`, { label: "Office" }, a.H);
    const theirs = await call("PUT", `/communications/lines/${line.id}`, { label: "Mine now" }, b.H);
    assertEquals(theirs.status, 404);
    const missing = await call("PUT", "/communications/lines/no-such-line", { label: "x" }, b.H);
    assertEquals(missing.status, 404);
    const anon = await call("PUT", `/communications/lines/${line.id}`, { label: "x" });
    assertEquals(anon.status, 401);
    assertEquals((await call("GET", "/communications/line", undefined, a.H)).body.line.label, "Office");
  });
});
