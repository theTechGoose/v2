/**
 * REQ-1246 (part of REQ-1243, "need to be able to edit any object in this application") — a day
 * off is edited, not removed and added again.
 *
 * Over HTTP, in process on an in-memory KV: `PUT /field/absences/:id` takes what the Mark out form
 * sets — the days, what happens to the work (cover / defer / skip), who covers, the note — with
 * the add's own checks. The absence keeps its id; the schedule it leaves is EXACTLY the one a
 * fresh absence with the new values would leave (compared day by day against delete + add): the
 * old values' covers, deferred marks and copies go, the new ones come.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { FieldModule } from "@field/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { fieldToday, shiftDate } from "@field/domain/business/schedule/mod.ts";
import { MAX_DEFER_DAYS } from "@field/domain/business/crews/mod.ts";

@Module({ imports: [FieldModule] })
class TestApp {}
const PORT = 9246;
const J = { "content-type": "application/json" };

// deno-lint-ignore no-explicit-any
type R = Record<string, any>;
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
    return { status: r.status, body: parsed };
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

/** two crews, a solo worker, a daily and a weekly visit in a zone the grass crew staffs */
async function setUp(call: Call) {
  const H = await owner(call, "+15125551247", "Crew Owner");
  const mk = async (name: string, i: number) =>
    (await call("POST", "/field/workers", { name, phoneNumber: `512555124${i}`, pin: "1234" }, H)).body;
  const [ana, luis, pedro, sol] = [await mk("Ana", 1), await mk("Luis", 2), await mk("Pedro", 3), await mk("Sol", 4)];
  const mow = (await call("POST", "/field/task-types", { name: "Lawn cut" }, H)).body;
  const mulch = (await call("POST", "/field/task-types", { name: "Mulching" }, H)).body;
  const grass = (await call("POST", "/field/crews", { name: "Grass crew", memberIds: [ana.id, luis.id], foremanId: ana.id, taskTypeIds: [mow.id] }, H)).body;
  const mulchCrew = (await call("POST", "/field/crews", { name: "Mulch crew", memberIds: [pedro.id], taskTypeIds: [mulch.id] }, H)).body;
  const today = fieldToday();
  const customer = (await call("POST", "/customers", { name: "Ana Torres", phoneNumber: "(512) 555-1248", email: "ana@blackhole.postmarkapp.com" }, H)).body;
  const daily = (await call("POST", "/field/subscriptions", { customerId: customer.id, address: "4601 Dick Pond Rd, Myrtle Beach, SC", startDate: today, days: [0, 1, 2, 3, 4, 5, 6], items: [{ taskTypeId: mow.id, priceCents: 6500 }] }, H)).body;
  const weekday = new Date(today + "T12:00:00Z").getUTCDay();
  const weekly = (await call("POST", "/field/subscriptions", { customerId: customer.id, address: "4505 Socastee Blvd, Myrtle Beach, SC", startDate: today, days: [weekday], items: [{ taskTypeId: mow.id, priceCents: 9900 }] }, H)).body;
  await call("PUT", `/field/regions/${daily.region.id}/worker`, { crewIds: [grass.id] }, H);
  return { H, ana, luis, pedro, sol, grass, mulchCrew, daily, weekly, today };
}

/** every task of the next days, as the schedule shows it (ids and the absence's own id left out) */
async function schedule(call: Call, H: HeadersInit, today: string) {
  const out: string[] = [];
  for (let i = 0; i <= MAX_DEFER_DAYS + 3; i++) {
    const d = shiftDate(today, i);
    const rows: R[] = (await call("GET", `/field/tasks?date=${d}`, undefined, H)).body;
    for (const t of rows) {
      out.push(JSON.stringify([
        d, t.subscriptionId, t.taskTypeId, t.workerId, t.crewIds ?? null, t.crewId ?? null,
        t.coverFor ?? null, t.status, t.deferredTo ?? null, t.deferredFrom ?? null,
        t.priceCents, !!t.byAbsence,
      ]));
    }
  }
  return out.sort();
}

Deno.test({
  name:
    "REQ-1246 PUT /field/absences/:id — dates, what happens to the work, who covers and the note change in one save; the absence keeps its id; the schedule is exactly the one a fresh absence with the new values leaves (cover → defer, defer → cover by a worker, moved to later days); the add's checks apply and a refused save changes nothing; another account's absence is refused",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const { H, ana, sol, grass, mulchCrew, daily, today } = await setUp(call);
      const tomorrow = shiftDate(today, 1);
      const todayTask = async () =>
        (await call("GET", `/field/tasks?date=${today}`, undefined, H)).body.find((t: R) => t.subscriptionId === daily.id);

      const made = await call("POST", "/field/absences", { crewId: grass.id, from: today, to: tomorrow, disposition: "cover", coverCrewId: mulchCrew.id, note: "Beach week" }, H);
      assertEquals(made.status, 201, JSON.stringify(made.body));
      const id = made.body.id as string;
      await schedule(call, H, today); // the cover is read and laid down before the edit
      assertEquals((await todayTask()).coverFor, grass.id, "covered before the edit");

      // the add's checks; a refused save changes nothing
      const bad = async (b: R) => (await call("PUT", `/field/absences/${id}`, b, H));
      assertEquals((await bad({ from: "2026-13-01", to: today, disposition: "skip" })).body?.code, "bad_dates");
      assertEquals((await bad({ from: tomorrow, to: today, disposition: "skip" })).body?.code, "end_before_start");
      assertEquals((await bad({ from: today, to: today, disposition: "cover" })).body?.code, "cover_required");
      assertEquals((await bad({ from: today, to: today, disposition: "cover", coverCrewId: grass.id })).body?.code, "cover_self");
      assertEquals((await bad({ from: today, to: today, disposition: "nap" })).body?.code, "bad_disposition");
      assertEquals((await bad({ from: today, to: today, disposition: "skip", note: "x".repeat(2001) })).status, 400);
      const unchanged = (await call("GET", "/field/absences", undefined, H)).body;
      assertEquals(unchanged.map((a: R) => [a.id, a.to, a.disposition, a.coverName, a.note]), [[id, tomorrow, "cover", "Mulch crew", "Beach week"]]);

      // 1 — cover by the mulch crew for two days → deferred, today only, a new note
      const edited = await call("PUT", `/field/absences/${id}`, { from: today, to: today, disposition: "defer", note: "Rain" }, H);
      assertEquals(edited.status, 200, JSON.stringify(edited.body));
      assertEquals(
        [edited.body.id, edited.body.createdAt, edited.body.crewId, edited.body.from, edited.body.to, edited.body.disposition, edited.body.coverCrewId, edited.body.coverName, edited.body.note],
        [id, made.body.createdAt, grass.id, today, today, "defer", undefined, undefined, "Rain"],
      );
      const listed = (await call("GET", "/field/absences", undefined, H)).body;
      assertEquals(listed.map((a: R) => [a.id, a.disposition, a.note]), [[id, "defer", "Rain"]], "one absence, the same id");
      const t = await todayTask();
      assertEquals([t.status, t.deferredTo, t.coverFor], ["deferred", tomorrow, undefined], "today's visit is deferred, no longer covered");
      const afterEdit = await schedule(call, H, today);
      // the same values, added fresh: the same schedule
      await call("DELETE", `/field/absences/${id}`, undefined, H);
      const fresh = await call("POST", "/field/absences", { crewId: grass.id, from: today, to: today, disposition: "defer", note: "Rain" }, H);
      assertEquals(fresh.status, 201);
      assertEquals(afterEdit, await schedule(call, H, today), "cover → defer: the schedule a fresh absence leaves");

      // 2 — deferred today → covered by Sol, tomorrow and the day after (a deferred copy must leave)
      const id2 = fresh.body.id as string;
      const moved = await call("PUT", `/field/absences/${id2}`, { from: tomorrow, to: shiftDate(today, 2), disposition: "cover", coverWorkerId: sol.id }, H);
      assertEquals(moved.status, 200, JSON.stringify(moved.body));
      assertEquals([moved.body.id, moved.body.coverWorkerId, moved.body.coverName, moved.body.note], [id2, sol.id, "Sol", undefined], "the note was cleared");
      assertEquals([(await todayTask()).status, (await todayTask()).workerId], ["assigned", ana.id], "today is back with the grass crew");
      const afterMove = await schedule(call, H, today);
      assert(afterMove.some((r) => r.includes(sol.id)), "Sol covers on the new days");
      await call("DELETE", `/field/absences/${id2}`, undefined, H);
      await call("POST", "/field/absences", { crewId: grass.id, from: tomorrow, to: shiftDate(today, 2), disposition: "cover", coverWorkerId: sol.id }, H);
      assertEquals(afterMove, await schedule(call, H, today), "defer → cover on later days: the schedule a fresh absence leaves");

      // refusals
      const H2 = await owner(call, "+15125551249", "Other Owner");
      const current = (await call("GET", "/field/absences", undefined, H)).body[0];
      const foreign = await call("PUT", `/field/absences/${current.id}`, { from: today, to: today, disposition: "skip" }, H2);
      assert(foreign.status === 403 || foreign.status === 404, `another account: ${foreign.status}`);
      assertEquals((await call("PUT", "/field/absences/nope", { from: today, to: today, disposition: "skip" }, H)).status, 404);
      assertEquals((await call("PUT", `/field/absences/${current.id}`, { from: today, to: today, disposition: "skip" })).status, 401);
      assertEquals((await call("GET", "/field/absences", undefined, H)).body[0].disposition, "cover", "untouched");
    }),
});
