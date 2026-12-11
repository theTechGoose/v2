/**
 * REQ-1233 — the client's issue sheet, 12/7/26: "is not taking the dates of the days of services";
 * asked why: "Porque queremos agregar multiples dias de mowing y no nos deja."
 *
 * Over HTTP, in process on an in-memory KV: `POST /field/tasks/days` takes one service for one
 * customer and the separate days it is done on, and makes ONE one-off task per day — each its own
 * record on its own day, for the office and on the worker's screen, checked off on its own. A
 * refusal makes nothing.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { FieldModule } from "@field/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { WorkerDigest } from "@field/domain/coordinators/worker-digest/mod.ts"; // REQ-1224
import { fieldToday, shiftDate } from "@field/domain/business/schedule/mod.ts";

@Module({ imports: [FieldModule] })
class TestApp {}
const PORT = 9233;
const J = { "content-type": "application/json" };

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any; headers: Headers };
type Call = (
  method: string,
  path: string,
  body?: unknown,
  headers?: HeadersInit,
) => Promise<Res>;
type Row = Record<string, unknown> & { id: string };

async function withServer(
  fn: (
    call: Call,
    texts: SendSmsInput[],
    app: DanetApplication,
  ) => Promise<void>,
) {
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
    return { status: r.status, body: parsed, headers: r.headers };
  };
  try {
    await fn(call, texts, app);
  } finally {
    await app.close();
    await resetKv();
  }
}

/** an owner, a customer and Luis (signed in on /worker) */
async function office(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const H = { "x-session-id": v.body.sessionId as string };
  await call("PUT", "/me", { name: "Lawn Owner", language: "en" }, H);
  const me = await call("GET", "/me", undefined, H);
  await new UserStore().setFeature(me.body.id, "fieldTexts", true);
  const customer = (await call("POST", "/customers", {
    name: "Carla Fieldstone",
    address: "4601 Dick Pond Rd, Myrtle Beach, SC",
  }, H)).body;
  // a textable cell (REQ-523: never 555-01XX); the SmsService seam above keeps it in this process
  const cell = `843555${phone.slice(-2)}77`;
  const luis = (await call("POST", "/field/workers", {
    name: "Luis",
    phoneNumber: cell,
    pin: "1234",
    language: "es",
  }, H)).body;
  const login = await call("POST", "/field/worker/login", {
    phoneNumber: cell,
    pin: "1234",
  });
  assert(login.status >= 200 && login.status < 300, JSON.stringify(login.body));
  const cookie = { cookie: login.headers.get("set-cookie")!.split(";")[0] };
  return { H, customer, luis, cookie, today: fieldToday() };
}

const mowing = (customerId: string, extra: Record<string, unknown>) => ({
  customerId,
  taskTypeName: "Mowing",
  priceCents: 6500,
  ...extra,
});

Deno.test("REQ-1233 mowing on three separate days, posted once, is three tasks — each on its own day for the office and the worker, none on the days between, each checked off on its own", async () => {
  await withServer(async (call, texts, app) => {
    const { H, customer, luis, cookie, today } = await office(
      call,
      "+15125551233",
    );
    const before = texts.length;
    const d = (n: number) => shiftDate(today, n);
    const made = await call(
      "POST",
      "/field/tasks/days",
      // out of order and one day twice: the office's clicks, not a contract
      mowing(customer.id, {
        dates: [d(14), d(0), d(7), d(7)],
        workerId: luis.id,
        address: "4601 Dick Pond Rd, Myrtle Beach, SC",
      }),
      H,
    );
    assertEquals(made.status, 201, JSON.stringify(made.body));
    const tasks = made.body.tasks as Row[];
    assertEquals(tasks.map((t) => t.date), [d(0), d(7), d(14)]);
    assertEquals(new Set(tasks.map((t) => t.id)).size, 3, "three records");

    // REQ-1224: three days of mowing are ONE text to the worker, not three
    assertEquals(made.body.queued, true);
    assertEquals(texts.length, before, "nothing at assignment time");
    await app.get(WorkerDigest).flush(new Date(Date.now() + 3 * 60_000));
    assertEquals(
      texts.slice(before).map((x) => x.to),
      ["+1" + luis.phoneNumber],
      "one digest for the three days",
    );
    for (const t of tasks) {
      assertEquals(
        [
          t.oneOff,
          t.endDate,
          t.workerId,
          t.customerId,
          t.taskTypeName,
          t.priceCents,
          t.status,
        ],
        [true, undefined, luis.id, customer.id, "Mowing", 6500, "assigned"],
      );
    }

    const officeOn = async (day: string) =>
      ((await call("GET", `/field/tasks?date=${day}`, undefined, H))
        .body as Row[]).filter((t) => t.taskTypeName === "Mowing");
    const workerOn = async (day: string) =>
      (await call("GET", `/field/worker/tasks?date=${day}`, undefined, cookie))
        .body as Row[];
    for (const [i, n] of [0, 7, 14].entries()) {
      const mine = await officeOn(d(n));
      assertEquals(mine.map((t) => t.id), [tasks[i].id], `office, day +${n}`);
      assertEquals(
        (await workerOn(d(n))).map((t) => t.id),
        [tasks[i].id],
        `Luis's screen, day +${n}`,
      );
    }
    for (const n of [1, 6, 8, 13, 15]) {
      assertEquals((await officeOn(d(n))).length, 0, `nothing on day +${n}`);
      assertEquals((await workerOn(d(n))).length, 0, `Luis: nothing +${n}`);
    }

    // one mowing day done: the other two still to do
    const done = await call(
      "PUT",
      `/field/tasks/${tasks[0].id}`,
      { status: "complete" },
      H,
    );
    assertEquals(done.status, 200, JSON.stringify(done.body));
    assertEquals((await officeOn(d(0)))[0].status, "complete");
    assertEquals((await officeOn(d(7)))[0].status, "assigned");
    assertEquals((await officeOn(d(14)))[0].status, "assigned");

    // one service in the catalogue, not three
    const types = (await call("GET", "/field/task-types", undefined, H))
      .body as Row[];
    assertEquals(types.filter((t) => t.name === "Mowing").length, 1);
  });
});

Deno.test("REQ-1233 a refusal names what is wrong and makes nothing: no days, a bad day, more than 31, a last day with separate days, a stranger", async () => {
  await withServer(async (call) => {
    const { H, customer, luis, today } = await office(call, "+15125551234");
    const d = (n: number) => shiftDate(today, n);
    const post = (extra: Record<string, unknown>, headers: HeadersInit = H) =>
      call(
        "POST",
        "/field/tasks/days",
        mowing(customer.id, { workerId: luis.id, ...extra }),
        headers,
      );
    const refused = async (
      extra: Record<string, unknown>,
      code: string,
    ) => {
      const r = await post(extra);
      assertEquals(
        [r.status, r.body?.code],
        [400, code],
        JSON.stringify(r.body),
      );
    };
    await refused({}, "no_days");
    await refused({ dates: [] }, "no_days");
    await refused({ dates: [d(0), "12/17/2026"] }, "bad_dates");
    await refused(
      { dates: Array.from({ length: 32 }, (_, i) => d(i)) },
      "too_many_days",
    );
    // a last day belongs to ONE job of several days in a row — never to separate days
    await refused({ dates: [d(0), d(7)], endDate: d(9) }, "days_not_a_span");
    await refused({ dates: [d(0), d(7)], days: 3 }, "days_not_a_span");
    assertEquals(
      (await post({ dates: [d(0), d(7)], priceCents: -5 })).status,
      400,
      "a bad price",
    );

    assertEquals(
      (await call(
        "POST",
        "/field/tasks/days",
        mowing(customer.id, {
          dates: [d(0)],
        }),
      )).status,
      401,
      "signed out",
    );

    for (const n of [0, 7, 9]) {
      const day = (await call("GET", `/field/tasks?date=${d(n)}`, undefined, H))
        .body as Row[];
      assertEquals(day.length, 0, `nothing was made on day +${n}`);
    }
    assertEquals(
      ((await call("GET", "/field/task-types", undefined, H)).body as Row[])
        .filter((t) => t.name === "Mowing").length,
      0,
      "a refused post does not even add the service to the catalogue",
    );

    // one day through the same door is one task
    const one = await post({ dates: [d(3)] });
    assertEquals(one.status, 201, JSON.stringify(one.body));
    assertEquals((one.body.tasks as Row[]).map((t) => t.date), [d(3)]);
  });
});
