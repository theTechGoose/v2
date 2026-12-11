/**
 * REQ-1269 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a text conversation in
 * Communications with a number that is not one of the account's customers can
 * be given a name. Over HTTP, app booted:
 *   - GET /communications/threads names each row: a thread whose number is one
 *     of the account's customers' (first or second phone) carries that
 *     customer's id and name; another number carries no customer;
 *   - PUT /communications/threads/:id { name } keeps the name on OUR thread
 *     record (nothing goes to the phone company: no Twilio client is called,
 *     no COMMS_* / TWILIO_* env is set) and the list gives it back; a new text
 *     on the thread keeps it; "" clears it; over 80 characters is a 400;
 *   - a customer's thread is not named here (409 customer_thread: the
 *     customer's own Edit names it);
 *   - a thread on another account's line is a 404 and keeps its name; no
 *     session is a 401.
 * The line and the threads are written straight into the stores, the way the
 * communications int tests seed them (fictional 555-01xx numbers).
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
import { ThreadStore } from "@communications/domain/data/thread-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";

@Module({ imports: [UsersModule, CommunicationsModule] })
class TestApp {}

const PORT = 9284;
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

const text = (line: string, peer: string, preview: string, at = new Date().toISOString()) =>
  new ThreadStore().touch({ line, peer, at, preview, unread: true });

// deno-lint-ignore no-explicit-any
const rowOf = async (H: Record<string, string>, id: string): Promise<any> =>
  // deno-lint-ignore no-explicit-any
  (await call("GET", "/communications/threads", undefined, H)).body.find((t: any) => t.id === id);

Deno.test("REQ-1269 a number that is not a customer's is named on our thread record; the list names it; a new text keeps it; \"\" clears it", async () => {
  await withServer(async () => {
    const { H, userId } = await login("+15125552695");
    await seedLine(userId, "+18435550171");
    const stranger = await text("+18435550171", "+15125550181", "Is the job still on?");

    const before = await rowOf(H, stranger.id);
    assertEquals([before.peer, before.name ?? null, before.customerId ?? null], ["+15125550181", null, null]);

    const named = await call("PUT", `/communications/threads/${stranger.id}`, { name: "  Plumber Joe " }, H);
    assertEquals(named.status, 200, JSON.stringify(named.body));
    assertEquals(named.body.thread.name, "Plumber Joe");
    assertEquals(named.body.thread.peer, "+15125550181", "the number is untouched");
    assertEquals((await rowOf(H, stranger.id)).name, "Plumber Joe", "the list names it");

    await text("+18435550171", "+15125550181", "Running late");
    const later = await rowOf(H, stranger.id);
    assertEquals([later.name, later.lastPreview], ["Plumber Joe", "Running late"], "a new text keeps the name");

    assertEquals((await call("PUT", `/communications/threads/${stranger.id}`, { name: "x".repeat(81) }, H)).status, 400);
    assertEquals((await call("PUT", `/communications/threads/${stranger.id}`, { name: 7 }, H)).status, 400);
    assertEquals((await rowOf(H, stranger.id)).name, "Plumber Joe", "a refused name changes nothing");

    const cleared = await call("PUT", `/communications/threads/${stranger.id}`, { name: "" }, H);
    assertEquals(cleared.status, 200);
    assertEquals("name" in (await new ThreadStore().get(stranger.id)), false, "cleared means no name, never a stored \"\"");
  });
});

Deno.test("REQ-1269 a customer's thread reads the customer's name (first or second phone) and is not named here", async () => {
  await withServer(async () => {
    const { H, userId } = await login("+15125552696");
    await seedLine(userId, "+18435550172");
    const ana = await new CustomerStore().create(userId, { name: "Ana Ruiz", phoneNumber: "(512) 555-0182" });
    const bob = await new CustomerStore().create(userId, { name: "Bob Ortega", phoneNumber: "(512) 555-0190", phoneNumber2: "512.555.0183" });
    const t1 = await text("+18435550172", "+15125550182", "hi");
    const t2 = await text("+18435550172", "+15125550183", "hello");

    const r1 = await rowOf(H, t1.id);
    assertEquals([r1.customerId, r1.customerName], [ana.id, "Ana Ruiz"]);
    const r2 = await rowOf(H, t2.id);
    assertEquals([r2.customerId, r2.customerName], [bob.id, "Bob Ortega"], "a customer's second phone is theirs too");

    const refused = await call("PUT", `/communications/threads/${t1.id}`, { name: "Someone" }, H);
    assertEquals(refused.status, 409, JSON.stringify(refused.body));
    assertEquals(refused.body.code, "customer_thread");
    assertEquals("name" in (await new ThreadStore().get(t1.id)), false);
  });
});

Deno.test("REQ-1269 another account's thread is a 404 and keeps its name; another account's customer does not name my thread; no session is a 401", async () => {
  await withServer(async () => {
    const a = await login("+15125552697");
    const b = await login("+15125552698");
    await seedLine(a.userId, "+18435550173");
    await seedLine(b.userId, "+18435550174");
    // b has a customer with a's peer's number: a's row must not show b's customer
    await new CustomerStore().create(b.userId, { name: "Not yours", phoneNumber: "+15125550184" });
    const t = await text("+18435550173", "+15125550184", "hi");
    assertEquals((await rowOf(a.H, t.id)).customerId ?? null, null);
    await call("PUT", `/communications/threads/${t.id}`, { name: "Joe" }, a.H);

    const theirs = await call("PUT", `/communications/threads/${t.id}`, { name: "Mine now" }, b.H);
    assertEquals(theirs.status, 404, JSON.stringify(theirs.body));
    assertEquals((await call("PUT", "/communications/threads/no-such-thread", { name: "x" }, a.H)).status, 404);
    assertEquals((await call("PUT", `/communications/threads/${t.id}`, { name: "x" })).status, 401);
    assertEquals((await new ThreadStore().get(t.id)).name, "Joe");
  });
});
