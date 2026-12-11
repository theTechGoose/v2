/**
 * REQ-1245 (part of REQ-1243, "need to be able to edit any object in this application") — a
 * worker is edited, not removed and added again.
 *
 * Over HTTP, in process on an in-memory KV: `PUT /field/workers/:id` takes every field the add
 * form sets — name, cell, PIN (blank keeps the current one), foreman, language, email, crew — with
 * the add form's own checks (the same `code`s). The worker keeps their id, their tasks and their
 * time punches. A new cell or PIN is what the next sign-in on /worker needs: the old cell and the
 * old PIN stop working, and a session the worker already had is signed out (so a lost phone or a
 * leaked PIN is closed off by the edit). A cell another worker holds is 409; another account's
 * worker is refused and left as it was.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { TimeclockModule } from "@timeclock/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { fieldToday } from "@field/domain/business/schedule/mod.ts";

@Module({ imports: [TimeclockModule] }) // it imports the field module
class TestApp {}
const PORT = 9245;
const J = { "content-type": "application/json" };

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any; headers: Headers };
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
  const sms = app.get(SmsService);
  sms.send = (_input: SendSmsInput) => Promise.resolve({ ok: true });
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
    return { status: r.status, body: parsed, headers: r.headers };
  };
  try {
    await fn(call);
  } finally {
    await app.close();
    await resetKv();
  }
}

async function owner(call: Call, phone: string, name: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const H = { "x-session-id": v.body.sessionId as string };
  await call("PUT", "/me", { name, language: "en" }, H);
  return H;
}

async function workerLogin(call: Call, phoneNumber: string, pin: string) {
  const r = await call("POST", "/field/worker/login", { phoneNumber, pin });
  const cookie = r.headers.get("set-cookie")?.split(";")[0] ?? "";
  return { status: r.status, W: { cookie } };
}

Deno.test({
  name:
    "REQ-1245 PUT /field/workers/:id — name, cell, PIN, foreman, language, email and crew all change in one save; the worker keeps their id, tasks and punches; the new cell + PIN sign in, the old ones do not, and a session from before is signed out; a blank PIN keeps the PIN; the add form's checks and codes apply; a cell in use is 409; another account's worker is refused",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125551245", "Edit Owner");
      const made = await call("POST", "/field/workers", {
        name: "Luis",
        phoneNumber: "5125550145",
        pin: "1111",
        language: "es",
      }, H);
      assertEquals(made.status, 201, JSON.stringify(made.body));
      const id = made.body.id as string;
      const other = await call("POST", "/field/workers", {
        name: "Pedro",
        phoneNumber: "5125550146",
        pin: "2222",
      }, H);
      assertEquals(other.status, 201);
      const crew = await call("POST", "/field/crews", { name: "Grass crew" }, H);
      assertEquals(crew.status, 201, JSON.stringify(crew.body));

      // Luis has a task and a time punch before the edit
      const today = fieldToday();
      const customer = (await call("POST", "/customers", {
        name: "Ana Torres",
        phoneNumber: "(512) 555-0147",
        email: "ana@blackhole.postmarkapp.com",
      }, H)).body;
      const task = await call("POST", "/field/tasks", {
        customerId: customer.id,
        date: today,
        taskTypeName: "Lawn cut",
        priceCents: 5000,
        workerId: id,
      }, H);
      assertEquals(task.status, 201, JSON.stringify(task.body));
      const before = await workerLogin(call, "5125550145", "1111");
      assertEquals(before.status, 200);
      const punched = await call("POST", "/timeclock/worker/punch", {}, before.W);
      assertEquals(punched.status, 201, JSON.stringify(punched.body));
      assertEquals((await call("GET", "/field/worker/me", undefined, before.W)).body?.id, id, "signed in before the edit");

      // the add form's checks, each with its code; nothing changes
      const bad = async (b: Record<string, unknown>) =>
        (await call("PUT", `/field/workers/${id}`, b, H)).body?.code;
      assertEquals(await bad({ name: "  " }), "name_required");
      assertEquals(await bad({ name: "x".repeat(301) }), "name_too_long");
      assertEquals(await bad({ phoneNumber: "512555" }), "phone_10_digits");
      assertEquals(await bad({ pin: "12a4" }), "pin_4_digits");
      assertEquals(await bad({ pin: "12345" }), "pin_4_digits");
      assertEquals(await bad({ email: "not-an-email" }), "email_invalid");
      assertEquals(await bad({ language: "fr" }), "language_invalid");
      const taken = await call("PUT", `/field/workers/${id}`, { phoneNumber: "(512) 555-0146" }, H);
      assertEquals([taken.status, taken.body?.code], [409, "worker_phone_taken"]);
      assertEquals((await call("GET", "/field/workers", undefined, H)).body.find((w: { id: string }) => w.id === id).name, "Luis", "a refused save changes nothing");

      // the whole form in one save
      const saved = await call("PUT", `/field/workers/${id}`, {
        name: "Luis Ortega",
        phoneNumber: "(512) 555-0148",
        pin: "4821",
        role: "foreman",
        language: "en",
        email: "luis@blackhole.postmarkapp.com",
        crewId: crew.body.id,
      }, H);
      assertEquals(saved.status, 200, JSON.stringify(saved.body));
      assertEquals(
        [saved.body.id, saved.body.name, saved.body.phoneNumber, saved.body.role, saved.body.language, saved.body.email, saved.body.crewId, saved.body.crewName],
        [id, "Luis Ortega", "5125550148", "foreman", "en", "luis@blackhole.postmarkapp.com", crew.body.id, "Grass crew"],
      );
      assertEquals("pin" in saved.body, false, "the PIN never comes back");
      const listed = (await call("GET", "/field/workers", undefined, H)).body;
      assertEquals(listed.length, 2, "still two workers — nobody was removed and added");
      assertEquals(listed.find((w: { id: string }) => w.id === id).name, "Luis Ortega");

      // the session from before the edit is signed out; the old cell and PIN do not sign in
      assertEquals((await call("GET", "/field/worker/me", undefined, before.W)).body, null, "the old session is signed out");
      assertEquals((await call("GET", "/timeclock/worker/status", undefined, before.W)).status, 401, "…on the clock too");
      assertEquals((await workerLogin(call, "5125550145", "1111")).status, 401, "the old cell");
      assertEquals((await workerLogin(call, "5125550148", "1111")).status, 401, "the old PIN");
      const after = await workerLogin(call, "5125550148", "4821");
      assertEquals(after.status, 200, "the new cell and PIN sign in");
      assertEquals((await call("GET", "/field/worker/me", undefined, after.W)).body?.id, id, "the same worker");
      // their task and their punch are still theirs
      const tasks = (await call("GET", `/field/worker/tasks?date=${today}`, undefined, after.W)).body;
      assertEquals(tasks.map((t: { id: string }) => t.id), [task.body.id], "the task is still theirs");
      const status = (await call("GET", "/timeclock/worker/status", undefined, after.W)).body;
      assertEquals(status.status, "in", "the punch is still theirs: still clocked in");
      assertEquals(status.worker.name, "Luis Ortega");
      // the old cell is free for someone else
      assertEquals((await call("POST", "/field/workers", { name: "Sol", phoneNumber: "5125550145", pin: "3333" }, H)).status, 201, "the old cell is free again");

      // a blank PIN keeps the PIN, and a save that touches neither cell nor PIN keeps the session
      const kept = await call("PUT", `/field/workers/${id}`, { name: "Luis O.", pin: "", phoneNumber: "5125550148" }, H);
      assertEquals([kept.status, kept.body.name], [200, "Luis O."], JSON.stringify(kept.body));
      assertEquals((await call("GET", "/field/worker/me", undefined, after.W)).body?.id, id, "same cell, no PIN: still signed in");
      assertEquals((await workerLogin(call, "5125550148", "4821")).status, 200, "the PIN is kept");
      // foreman off, email cleared, crew left
      const off = await call("PUT", `/field/workers/${id}`, { role: "worker", email: "", crewId: null }, H);
      assertEquals([off.body.role ?? "worker", off.body.email, off.body.crewId], ["worker", undefined, undefined]);
      // the row controls still work on their own (REQ-155: language alone)
      assertEquals((await call("PUT", `/field/workers/${id}`, { language: "es" }, H)).body.language, "es");

      // another account cannot edit Luis
      const H2 = await owner(call, "+15125551246", "Other Owner");
      const foreign = await call("PUT", `/field/workers/${id}`, { name: "Hacked", pin: "0000" }, H2);
      assert(foreign.status === 403 || foreign.status === 404, `another account: ${foreign.status}`);
      assertEquals((await call("PUT", "/field/workers/nope", { name: "X" }, H)).status, 404);
      assertEquals((await call("PUT", `/field/workers/${id}`, { name: "X" })).status, 401);
      assertEquals((await call("GET", "/field/workers", undefined, H)).body.find((w: { id: string }) => w.id === id).name, "Luis O.");
      assertEquals((await workerLogin(call, "5125550148", "4821")).status, 200, "the PIN is untouched");
    }),
});
