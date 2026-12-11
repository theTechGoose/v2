/**
 * REQ-1248 — "need to be able to edit any object in this application" (REQ-1243): a Task.
 *
 * Over HTTP, in process on an in-memory KV: `PUT /field/tasks/:id` takes everything the task was
 * made with — customer, service, address, date, price, worker, crew, office note — with the same
 * checks the create route applies (the customer, the worker and the crew must be the account's).
 * A task a repeat visit made is edited for that one occurrence: the repeat visit is unchanged, and
 * neither the next generation of the day nor a later change to the repeat visit undoes or
 * duplicates it. A task already on an invoice stays locked (409, naming the invoice).
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { FieldModule } from "@field/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { fieldToday, shiftDate } from "@field/domain/business/schedule/mod.ts";

@Module({ imports: [FieldModule] })
class TestApp {}
const PORT = 9248;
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
    await fn(call);
  } finally {
    await app.close();
    await resetKv();
  }
}

async function owner(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const H = { "x-session-id": v.body.sessionId as string };
  await call("PUT", "/me", { name: "Lawn Owner", language: "en" }, H);
  return H;
}

/** two customers, two workers, a repeat visit due today (two services) in a staffed zone */
async function world(call: Call, H: HeadersInit) {
  const ana = (await call("POST", "/customers", { name: "Ana Torres" }, H)).body;
  const bob = (await call("POST", "/customers", { name: "Bob Reyes" }, H)).body;
  const luis = (await call("POST", "/field/workers", { name: "Luis", phoneNumber: "843-555-0141", pin: "1234" }, H)).body;
  const mia = (await call("POST", "/field/workers", { name: "Mia", phoneNumber: "843-555-0142", pin: "1234" }, H)).body;
  const tom = (await call("POST", "/field/workers", { name: "Tom", phoneNumber: "843-555-0143", pin: "1234" }, H)).body;
  const today = fieldToday();
  const sub = (await call("POST", "/field/subscriptions", {
    customerId: ana.id,
    address: "4601 Dick Pond Rd, Myrtle Beach, SC",
    startDate: today,
    items: [{ taskTypeName: "Lawn cut", priceCents: 6500 }, { taskTypeName: "Hedge trim", priceCents: 4000 }],
  }, H)).body;
  await call("PUT", `/field/regions/${sub.region.id}/worker`, { workerId: luis.id }, H);
  return { ana, bob, luis, mia, tom, sub, today };
}

// deno-lint-ignore no-explicit-any
const day = async (call: Call, H: HeadersInit, date: string): Promise<any[]> =>
  (await call("GET", `/field/tasks?date=${date}`, undefined, H)).body;

Deno.test({
  name:
    "REQ-1248 PUT /field/tasks/:id — a one-off takes a new customer, service, address, days, price, worker, crew and office note in one save; the customer, worker and crew must be the account's (nothing changes otherwise)",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125550241");
      const { ana, bob, luis, mia, tom, today } = await world(call, H);
      const made = await call("POST", "/field/tasks", {
        customerId: ana.id,
        taskTypeName: "Gutter clean",
        priceCents: 9000,
        workerId: luis.id,
        date: today,
      }, H);
      assertEquals(made.status, 201, JSON.stringify(made.body));
      const id = made.body.id;
      const next = shiftDate(today, 2);
      const r = await call("PUT", `/field/tasks/${id}`, {
        customerId: bob.id,
        taskTypeName: "Pressure wash",
        address: "845 Frederick Rd, Rockingham, VA",
        date: next,
        endDate: shiftDate(next, 1),
        priceCents: 12500,
        workerId: mia.id,
        crewIds: [tom.id],
        adminNote: "Gate code 1234",
      }, H);
      assertEquals(r.status, 200, JSON.stringify(r.body));
      const got = (await day(call, H, next)).find((t) => t.id === id);
      assert(got, "the task is on its new first day");
      assertEquals(
        [got.customerId, got.customerName, got.taskTypeName, got.address, got.date, got.endDate, got.priceCents, got.workerId, got.crewIds, got.adminNote],
        [bob.id, "Bob Reyes", "Pressure wash", "845 Frederick Rd, Rockingham, VA", next, shiftDate(next, 1), 12500, mia.id, [tom.id], "Gate code 1234"],
      );
      assertEquals((await day(call, H, today)).some((t) => t.id === id), false, "it left its old day");

      // the same checks as the create route: another account's customer / worker, a bad price, a blank customer
      const other = await owner(call, "+15125550242");
      const theirs = (await call("POST", "/customers", { name: "Not Yours" }, other)).body;
      const theirWorker = (await call("POST", "/field/workers", { name: "Zed", phoneNumber: "843-555-0149", pin: "1234" }, other)).body;
      const foreignCustomer = await call("PUT", `/field/tasks/${id}`, { customerId: theirs.id }, H);
      assert(foreignCustomer.status === 403 || foreignCustomer.status === 404, `another account's customer: ${foreignCustomer.status}`);
      const foreignWorker = await call("PUT", `/field/tasks/${id}`, { workerId: theirWorker.id, priceCents: 1 }, H);
      assertEquals(foreignWorker.status, 400, "another account's worker");
      assertEquals((await call("PUT", `/field/tasks/${id}`, { crewIds: [theirWorker.id] }, H)).status, 400, "another account's worker on the crew");
      assertEquals((await call("PUT", `/field/tasks/${id}`, { priceCents: -5 }, H)).status, 400, "a bad price");
      assertEquals((await call("PUT", `/field/tasks/${id}`, { customerId: "" }, H)).status, 400, "a blank customer");
      assertEquals((await call("PUT", `/field/tasks/${id}`, { taskTypeName: "" }, H)).status, 400, "a blank service");
      const still = (await day(call, H, next)).find((t) => t.id === id);
      assertEquals([still.customerId, still.workerId, still.priceCents, still.taskTypeName], [bob.id, mia.id, 12500, "Pressure wash"], "a refused save changed nothing");
      // another account cannot touch it at all
      const foreign = await call("PUT", `/field/tasks/${id}`, { adminNote: "x" }, other);
      assert(foreign.status === 403 || foreign.status === 404, `another account's task: ${foreign.status}`);
    }),
});

Deno.test({
  name:
    "REQ-1248 a repeat visit's task is edited for that one occurrence — customer, service, address, day, price, worker; the repeat visit is unchanged, and neither regenerating the day nor editing the repeat visit undoes or duplicates it",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125550243");
      const { ana, bob, mia, sub, today } = await world(call, H);
      const round = await day(call, H, today);
      assertEquals(round.length, 2, "the repeat visit's two services today");
      const lawn = round.find((t) => t.taskTypeName === "Lawn cut");
      const hedge = round.find((t) => t.taskTypeName === "Hedge trim");

      // one occurrence, edited in place (same day, same service): another customer, address, price, worker
      const inPlace = await call("PUT", `/field/tasks/${hedge.id}`, {
        customerId: bob.id,
        address: "845 Frederick Rd, Rockingham, VA",
        priceCents: 4500,
        workerId: mia.id,
        adminNote: "Bob's hedge this week",
      }, H);
      assertEquals(inPlace.status, 200, JSON.stringify(inPlace.body));

      // the other occurrence moves to another day and becomes another service
      const later = shiftDate(today, 3);
      const moved = await call("PUT", `/field/tasks/${lawn.id}`, {
        date: later,
        taskTypeName: "Leaf cleanup",
        priceCents: 7000,
      }, H);
      assertEquals(moved.status, 200, JSON.stringify(moved.body));
      assertEquals([moved.body.date, moved.body.taskTypeName, moved.body.priceCents], [later, "Leaf cleanup", 7000]);

      const check = async (why: string) => {
        const now = await day(call, H, today);
        assertEquals(now.length, 1, `${why}: today keeps only the in-place occurrence — the moved one is not made again (${JSON.stringify(now.map((t) => t.taskTypeName))})`);
        assertEquals(
          [now[0].id, now[0].customerId, now[0].address, now[0].priceCents, now[0].workerId, now[0].adminNote],
          [hedge.id, bob.id, "845 Frederick Rd, Rockingham, VA", 4500, mia.id, "Bob's hedge this week"],
          `${why}: the in-place edit holds`,
        );
        const then = (await day(call, H, later)).filter((t) => t.subscriptionId === sub.id && t.taskTypeName === "Leaf cleanup");
        assertEquals(then.length, 1, `${why}: the moved occurrence is on its new day once`);
        assertEquals([then[0].customerId, then[0].priceCents], [ana.id, 7000], `${why}: the moved occurrence keeps its edits`);
      };
      await check("after the edits");
      const gen = await call("POST", "/field/tasks/generate", { date: today }, H);
      assertEquals(gen.body.created, 0, "the day's generation makes nothing new");
      await check("after regenerating");

      // the repeat visit itself is unchanged
      const s = (await call("GET", "/field/subscriptions", undefined, H)).body.find((x: { id: string }) => x.id === sub.id);
      assertEquals(
        [s.customerId, s.address, s.items.map((i: { taskTypeName: string; priceCents: number }) => `${i.taskTypeName}:${i.priceCents}`).join()],
        [ana.id, "4601 Dick Pond Rd, Myrtle Beach, SC", "Lawn cut:6500,Hedge trim:4000"],
        "the repeat visit is untouched",
      );
      // a change to the repeat visit re-derives its open work — but never an occurrence the office edited
      const subEdit = await call("PUT", `/field/subscriptions/${sub.id}`, {
        items: [{ taskTypeName: "Lawn cut", priceCents: 6600 }, { taskTypeName: "Hedge trim", priceCents: 4100 }],
      }, H);
      assertEquals(subEdit.status, 200, JSON.stringify(subEdit.body));
      await check("after editing the repeat visit");
    }),
});

Deno.test({
  name:
    "REQ-1248 a task on an invoice stays locked — every field but the office note answers 409 naming the invoice",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125550244");
      const { bob, today } = await world(call, H);
      const [task] = await day(call, H, today);
      assertEquals((await call("PUT", `/field/tasks/${task.id}`, { status: "complete" }, H)).status, 200);
      const batch = await call("POST", "/field/batches/pull", { from: today, to: today }, H);
      assertEquals(batch.status, 201, JSON.stringify(batch.body));
      const invoiceId = batch.body.invoices[0].id;
      for (const patch of [{ customerId: bob.id }, { taskTypeName: "Other" }, { address: "x" }, { date: shiftDate(today, 1) }, { priceCents: 1 }]) {
        const r = await call("PUT", `/field/tasks/${task.id}`, patch, H);
        assertEquals(r.status, 409, `${JSON.stringify(patch)} → ${r.status}`);
        assertEquals(r.body.invoiceId ?? r.body.detail?.invoiceId, invoiceId, `the 409 names the invoice: ${JSON.stringify(r.body)}`);
      }
      const note = await call("PUT", `/field/tasks/${task.id}`, { adminNote: "billed" }, H);
      assertEquals([note.status, note.body.adminNote], [200, "billed"], "the office note still saves");
      const after = (await day(call, H, today)).find((t) => t.id === task.id);
      assertEquals([after.customerId, after.priceCents, after.invoiceId], [task.customerId, task.priceCents, invoiceId], "nothing billed changed");
    }),
});
