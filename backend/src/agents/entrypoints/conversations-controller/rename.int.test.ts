/**
 * REQ-1269 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — an assistant
 * conversation can be renamed. Over HTTP, app booted:
 * PUT /agents/conversations/:id { name } keeps the name on the thread record
 * (owned by the user) and GET /agents/conversations gives it back on the row,
 * where it titles the thread over its derived title; a later first message
 * does not overwrite it; "" clears it; over 80 characters or not text is a
 * 400 that changes nothing; another account's thread is a 404 and keeps its
 * name; no session is a 401.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AgentsModule } from "@agents/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { threadTitle } from "#quote-flow/thread-title.ts";

@Module({ imports: [AgentsModule] })
class TestApp {}

const PORT = 9283;
const BASE = `http://localhost:${PORT}`;
const J = { "content-type": "application/json" };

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

async function login(phone: string): Promise<Record<string, string>> {
  await (await fetch(`${BASE}/auth/send-otp`, { method: "POST", headers: J, body: JSON.stringify({ phoneNumber: phone }) })).body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`${BASE}/auth/verify-otp`, {
    method: "POST",
    headers: J,
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  return { ...J, "x-session-id": v.sessionId };
}

// deno-lint-ignore no-explicit-any
async function call(method: string, path: string, H: Record<string, string>, body?: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${BASE}${path}`, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

// deno-lint-ignore no-explicit-any
const rowOf = async (H: Record<string, string>, id: string): Promise<any> =>
  // deno-lint-ignore no-explicit-any
  (await call("GET", "/agents/conversations", H)).body.find((r: any) => r.id === id);

Deno.test("REQ-1269 a conversation is renamed: the name is kept on the thread, titles its row over the derived title, survives a first message, and \"\" clears it", async () => {
  await withServer(async () => {
    const H = await login("+15125552691");
    const conv = (await call("POST", "/agents/conversations", H, {})).body;
    assertEquals(typeof conv.id, "string", JSON.stringify(conv));

    const named = await call("PUT", `/agents/conversations/${conv.id}`, H, { name: "  Maria's backyard " });
    assertEquals(named.status, 200, JSON.stringify(named.body));
    assertEquals(named.body.name, "Maria's backyard");
    assertEquals(named.body.userId, conv.userId, "still the user's thread");

    const row = await rowOf(H, conv.id);
    assertEquals(row.name, "Maria's backyard", "the list row carries the name");
    assertEquals(threadTitle(row, "en"), "Maria's backyard", "and it titles the row");

    // a first message titles an unnamed thread; the name stays the title
    await call("POST", `/agents/conversations/${conv.id}/draft`, H, { note: "need a quote for a patio" });
    const after = await rowOf(H, conv.id);
    assertEquals(after.name, "Maria's backyard");
    assertEquals(threadTitle(after, "en"), "Maria's backyard");

    const cleared = await call("PUT", `/agents/conversations/${conv.id}`, H, { name: "" });
    assertEquals(cleared.status, 200);
    const back = await rowOf(H, conv.id);
    assertEquals("name" in back, false, "a cleared name is gone, never a stored \"\"");
    assertEquals(threadTitle(back, "en") !== "Maria's backyard", true, "the derived title is back");
  });
});

Deno.test("REQ-1269 a name over 80 characters or not text is a 400 and the name stays", async () => {
  await withServer(async () => {
    const H = await login("+15125552692");
    const conv = (await call("POST", "/agents/conversations", H, {})).body;
    await call("PUT", `/agents/conversations/${conv.id}`, H, { name: "Patio" });
    assertEquals((await call("PUT", `/agents/conversations/${conv.id}`, H, { name: "x".repeat(81) })).status, 400);
    assertEquals((await call("PUT", `/agents/conversations/${conv.id}`, H, { name: 42 })).status, 400);
    assertEquals((await rowOf(H, conv.id)).name, "Patio");
  });
});

Deno.test("REQ-1269 another account's conversation is a 404 and keeps its name; no session is a 401", async () => {
  await withServer(async () => {
    const A = await login("+15125552693");
    const B = await login("+15125552694");
    const conv = (await call("POST", "/agents/conversations", A, {})).body;
    await call("PUT", `/agents/conversations/${conv.id}`, A, { name: "Patio" });
    const theirs = await call("PUT", `/agents/conversations/${conv.id}`, B, { name: "Mine now" });
    assertEquals(theirs.status, 404, JSON.stringify(theirs.body));
    assertEquals((await call("PUT", `/agents/conversations/${conv.id}`, J, { name: "anon" })).status, 401);
    assertEquals((await call("PUT", `/agents/conversations/does-not-exist`, A, { name: "x" })).status, 404);
    assertEquals((await rowOf(A, conv.id)).name, "Patio");
  });
});
