/**
 * REQ-1247 (part of REQ-1243, "need to be able to edit any object in this application") — a time
 * punch is edited, not voided and added again.
 *
 * Over HTTP, in process on an in-memory KV: `PUT /timeclock/punches/:id` changes a punch's time,
 * type, worker and note, with a reason. A punch is a payroll record, so the punch keeps an edit
 * trail — who edited, when, why, and the values before. The edit obeys the manual punch's rules
 * (alternation with its neighbours, not in the future, not on top of another punch). A voided
 * punch is not editable. Shifts are derived from punches, so the report follows the edit; the
 * workers' clocks (`timeclock_last`) follow it too.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { TimeclockModule } from "@timeclock/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";

@Module({ imports: [TimeclockModule] })
class TestApp {}
const PORT = 9247;
const J = { "content-type": "application/json" };

// deno-lint-ignore no-explicit-any
type R = Record<string, any>;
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

const HOUR = 3_600_000;

Deno.test({
  name:
    "REQ-1247 PUT /timeclock/punches/:id — time, type, worker and note change with a reason; the punch keeps its id and an edit trail (who, when, why, the values before); the shifts and totals follow; alternation, the future, a punch at the same time and a missing reason are refused and change nothing; a voided punch is not editable; another account's punch is refused",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125551250", "Clock Owner");
      const mk = async (name: string, cell: string) =>
        (await call("POST", "/field/workers", { name, phoneNumber: cell, pin: "1234" }, H)).body;
      const luis = await mk("Luis", "5125551251");
      const pedro = await mk("Pedro", "5125551252");
      // two shifts, two and one days ago, 9 to 5 UTC
      const day = new Date();
      day.setUTCHours(0, 0, 0, 0);
      const base = day.getTime() - 2 * 24 * HOUR;
      const T = (h: number) => new Date(base + h * HOUR).toISOString();
      const s1 = await call("POST", "/timeclock/shifts", { workerId: luis.id, start: T(9), end: T(17), reason: "forgot to clock" }, H);
      const s2 = await call("POST", "/timeclock/shifts", { workerId: luis.id, start: T(33), end: T(41), reason: "forgot to clock" }, H);
      assertEquals([s1.status, s2.status], [201, 201], JSON.stringify(s1.body));
      const out1 = s1.body.out as R, in1 = s1.body.in as R;
      const range = `from=${encodeURIComponent(T(0))}&to=${encodeURIComponent(T(72))}`;
      const report = async () => (await call("GET", `/timeclock/report?${range}`, undefined, H)).body;
      const totalOf = async (id: string) => (await report()).workers.find((w: R) => w.worker.id === id).totalMs;
      assertEquals(await totalOf(luis.id), 16 * HOUR);

      // the refusals change nothing
      const put = (id: string, b: R, h: HeadersInit = H) => call("PUT", `/timeclock/punches/${id}`, b, h);
      assertEquals((await put(out1.id, { at: T(18) })).body?.code, "reason_required");
      assertEquals((await put(out1.id, { at: new Date(Date.now() + HOUR).toISOString(), reason: "x" })).body?.code, "in_the_future");
      assertEquals((await put(out1.id, { at: "yesterday-ish", reason: "x" })).body?.code, "invalid_time");
      assertEquals((await put(out1.id, { type: "sideways", reason: "x" })).body?.code, "invalid_type");
      assertEquals((await put(out1.id, { at: T(33), reason: "x" })).body?.code, "punch_exists_at_time");
      const crossed = await put(out1.id, { at: T(34), reason: "x" });
      assertEquals([crossed.status, crossed.body?.code], [409, "same_as_next"], "an out moved past the next in breaks alternation");
      assertEquals((await put(in1.id, { type: "out", reason: "x" })).body?.code, "out_without_in");
      assertEquals((await put(out1.id, { workerId: "nope", reason: "x" })).status, 404);
      assertEquals(await totalOf(luis.id), 16 * HOUR, "nothing changed");

      // the out moves to 6 pm: same id, the trail, the shift follows
      const edited = await put(out1.id, { at: T(18), reason: "stayed late to finish the hedge" });
      assertEquals(edited.status, 200, JSON.stringify(edited.body));
      assertEquals([edited.body.id, edited.body.at, edited.body.type, edited.body.workerId, edited.body.reason], [out1.id, T(18), "out", luis.id, "forgot to clock"]);
      assertEquals(edited.body.edits.length, 1);
      const e1 = edited.body.edits[0];
      assertEquals([e1.by.name, e1.reason, e1.before], ["Clock Owner", "stayed late to finish the hedge", { workerId: luis.id, type: "out", at: T(17), reason: "forgot to clock" }]);
      assert(typeof e1.by.userId === "string" && e1.by.userId.length > 0, "who edited");
      assert(Math.abs(Date.parse(e1.at) - Date.now()) < 60_000, "when");
      assertEquals(await totalOf(luis.id), 17 * HOUR, "the shift is 9 hours now");
      const shift = (await report()).workers.find((w: R) => w.worker.id === luis.id).shifts[0];
      assertEquals([shift.start, shift.end, shift.outPunchId], [T(9), T(18), out1.id]);
      const logged = (await call("GET", `/timeclock/punches?${range}`, undefined, H)).body.find((p: R) => p.id === out1.id);
      assertEquals([logged.at, logged.edits.length], [T(18), 1], "the log carries the edit");

      // the note changes, a second trail entry keeps the first
      const noted = await put(out1.id, { note: "hedge job, Ocean Blvd", reason: "the note was wrong" });
      assertEquals([noted.body.reason, noted.body.edits.length, noted.body.edits[1].before.reason], ["hedge job, Ocean Blvd", 2, "forgot to clock"]);

      // the second shift moves to Pedro, punch by punch: each worker's hours follow
      assertEquals((await put(s2.body.in.id, { workerId: pedro.id, reason: "it was Pedro" })).status, 200);
      assertEquals((await put(s2.body.out.id, { workerId: pedro.id, reason: "it was Pedro" })).status, 200);
      assertEquals([await totalOf(luis.id), await totalOf(pedro.id)], [9 * HOUR, 8 * HOUR]);
      // Luis's clock follows: his last punch is the 6 pm out, so his next tap is an "in"
      const wl = await call("POST", "/field/worker/login", { phoneNumber: "5125551251", pin: "1234" });
      const W = { cookie: wl.headers.get("set-cookie")!.split(";")[0] };
      assertEquals((await call("POST", "/timeclock/worker/punch", { type: "in" }, W)).status, 201, "Luis can clock in");

      // a voided punch is not editable
      assertEquals((await call("POST", `/timeclock/punches/${in1.id}/void`, { reason: "duplicate" }, H)).status, 201);
      const voided = await put(in1.id, { at: T(8), reason: "x" });
      assertEquals([voided.status, voided.body?.code], [409, "punch_voided"]);

      // another account
      const H2 = await owner(call, "+15125551253", "Other Owner");
      assertEquals((await put(out1.id, { at: T(19), reason: "x" }, H2)).status, 404);
      assertEquals((await put("nope", { at: T(19), reason: "x" })).status, 404);
      assertEquals((await call("PUT", `/timeclock/punches/${out1.id}`, { at: T(19), reason: "x" })).status, 401);
      assertEquals((await call("GET", `/timeclock/punches?${range}`, undefined, H)).body.find((p: R) => p.id === out1.id).at, T(18), "untouched");
    }),
});
