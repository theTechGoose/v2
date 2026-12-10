/**
 * REQ-1224 — "When assigning a task to a worker they are not receiving no tasks and no text" (client
 * issue sheet, 12/7/26). Through the booted app on an in-memory KV: every way the office assigns
 * collects into the worker's ONE pending digest, the field sweep's flush sends it as one text and one
 * email after the quiet period, the business's two switches decide which go, and a task that is no
 * longer the worker's drops out. The senders are captured by replacing `.send` on the app's own
 * SmsService / EmailService instances; time is driven by the `now` handed to the flush, never by sleeping.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { FieldModule } from "@field/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { WorkerDigest } from "@field/domain/coordinators/worker-digest/mod.ts";
import { FieldNotices } from "@field/domain/coordinators/field-notices/mod.ts";
import { fieldToday, shiftDate } from "@field/domain/business/schedule/mod.ts";

@Module({ imports: [FieldModule] })
class TestApp {}
const PORT = 9643;
const J = { "content-type": "application/json" };
const MIN = 60_000;

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any; headers: Headers };
type Call = (
  method: string,
  path: string,
  body?: unknown,
  headers?: HeadersInit,
) => Promise<Res>;

interface Ctx {
  call: Call;
  texts: SendSmsInput[];
  emails: SendEmailInput[];
  app: DanetApplication;
  digest: WorkerDigest;
  /** the field sweep's flush, `ms` after now */
  flushIn: (ms: number) => Promise<unknown>;
}

async function withServer(fn: (c: Ctx) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("DENO_DEPLOYMENT_ID");
  // APP_URL is left alone: `deno test --parallel` shares process env with the worker-welcome tests
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  const texts: SendSmsInput[] = [];
  const emails: SendEmailInput[] = [];
  app.get(SmsService).send = (input: SendSmsInput) => {
    texts.push(input);
    return Promise.resolve({ ok: true });
  };
  app.get(EmailService).send = (input: SendEmailInput) => {
    emails.push(input);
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
  const digest = app.get(WorkerDigest);
  try {
    await fn({
      call,
      texts,
      emails,
      app,
      digest,
      flushIn: (ms) => digest.flush(new Date(Date.now() + ms)),
    });
  } finally {
    await app.close();
    await resetKv();
  }
}

async function login(call: Call, phone: string, business = "A2Z Landscape") {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", {
    phoneNumber: phone,
    code: stored!.code,
  });
  const H = { "x-session-id": v.body.sessionId as string };
  await call("PUT", "/me", { name: "Raphael Castro", language: "en" }, H);
  await call("PUT", "/profile/identity", { businessName: business }, H);
  return H;
}

/** an owner with a customer and two workers (Luis with an email, Pedro without) */
async function office(c: Ctx, phone = "+15125552400") {
  const H = await login(c.call, phone);
  const customer = (await c.call("POST", "/customers", {
    name: "Ana Torres",
    address: "4601 Dick Pond Rd, Myrtle Beach, SC",
  }, H)).body;
  const luis = await c.call("POST", "/field/workers", {
    name: "Luis",
    phoneNumber: "843-555-0" + phone.slice(-3),
    pin: "1234",
    language: "en",
    email: "luis@example.com",
  }, H);
  assertEquals(luis.status, 201, JSON.stringify(luis.body));
  const pedro = (await c.call("POST", "/field/workers", {
    name: "Pedro",
    phoneNumber: "843-556-0" + phone.slice(-3),
    pin: "4321",
    language: "es",
  }, H)).body;
  c.texts.length = 0; // the welcome texts
  c.emails.length = 0;
  const task = async (
    taskTypeName: string,
    workerId: string,
    date = fieldToday(),
  ) => {
    const r = await c.call("POST", "/field/tasks", {
      customerId: customer.id,
      date,
      taskTypeName,
      priceCents: 5000,
      workerId,
    }, H);
    assertEquals(r.status, 201, JSON.stringify(r.body));
    return r.body as { id: string };
  };
  return { H, customer, luis: luis.body, pedro, task };
}

Deno.test("REQ-1224 a worker gets their own email: saved on add, changed and cleared on the row, a bad one is a 400 with a code", async () => {
  await withServer(async (c) => {
    const { H, luis, pedro } = await office(c);
    assertEquals(luis.email, "luis@example.com");
    assertEquals(pedro.email, undefined);
    const set = await c.call("PUT", `/field/workers/${pedro.id}`, {
      email: "  Pedro@Example.com ",
    }, H);
    assertEquals([set.status, set.body.email], [200, "Pedro@Example.com"]);
    assertEquals(
      set.body.language,
      "es",
      "the email alone leaves the language as it was",
    );
    const bad = await c.call("PUT", `/field/workers/${pedro.id}`, {
      email: "pedro@",
    }, H);
    assertEquals([bad.status, bad.body.code], [400, "email_invalid"]);
    const badAdd = await c.call("POST", "/field/workers", {
      name: "Ana",
      phoneNumber: "8435557777",
      pin: "1111",
      email: "not an email",
    }, H);
    assertEquals([badAdd.status, badAdd.body.code], [400, "email_invalid"]);
    const cleared = await c.call("PUT", `/field/workers/${pedro.id}`, {
      email: "",
    }, H);
    assertEquals([cleared.status, cleared.body.email], [200, undefined]);
    const list = (await c.call("GET", "/field/workers", undefined, H)).body;
    assertEquals(
      list.find((w: { id: string }) => w.id === luis.id).email,
      "luis@example.com",
      "the list carries it",
    );
  });
});

Deno.test("REQ-1224 three assignments in a row → nothing during the quiet period, then exactly ONE text and ONE email naming the three tasks", async () => {
  await withServer(async (c) => {
    const { H, luis, pedro, task } = await office(c);
    await task("Mowing", luis.id); // a new task with the worker
    await task("Edging", luis.id, shiftDate(fieldToday(), 1)); // tomorrow's is news too
    const mulch = await task("Mulch", pedro.id);
    const moved = await c.call("PUT", `/field/tasks/${mulch.id}`, {
      workerId: luis.id,
    }, H); // the task's worker changes
    assertEquals(moved.status, 200);
    assertEquals(
      c.texts.length + c.emails.length,
      0,
      "nothing is sent at assignment time",
    );
    await c.flushIn(MIN);
    assertEquals(
      c.texts.length + c.emails.length,
      0,
      "one minute after the last: still quiet",
    );
    await c.flushIn(3 * MIN);
    const toLuis = c.texts.filter((x) =>
      x.to === luis.phoneNumber || x.to.endsWith(luis.phoneNumber)
    );
    assertEquals(toLuis.length, 1, JSON.stringify(c.texts));
    const body = toLuis[0].body;
    assert(body.startsWith("3 new tasks from A2Z Landscape: "), body);
    for (
      const s of [
        "Mowing for Ana Torres",
        "Edging for Ana Torres",
        "Mulch for Ana Torres",
      ]
    ) {
      assert(body.includes(s), `${s} in ${body}`);
    }
    assert(
      / Open: https?:\/\/\S+\/worker\?lang=en$/.test(body),
      body,
    );
    const mail = c.emails.filter((e) => e.to === "luis@example.com");
    assertEquals(mail.length, 1, JSON.stringify(c.emails.map((e) => e.to)));
    assertEquals(mail[0].subject, "3 new tasks from A2Z Landscape");
    assertEquals(mail[0].account, toLuis[0].account, "sent for the business");
    assert(mail[0].htmlBody.includes("Mulch for Ana Torres"), mail[0].htmlBody);
    // Pedro had Mulch for a moment, then lost it: nothing left for him, nothing sent
    assertEquals(
      c.texts.filter((x) => x.to.endsWith(pedro.phoneNumber)).length,
      0,
      "a task taken back before the flush drops out of Pedro's digest",
    );
    await c.flushIn(20 * MIN);
    assertEquals(
      c.texts.length,
      1,
      "the digest went once: a later sweep sends nothing again",
    );
    assertEquals(c.emails.length, 1);
  });
});

Deno.test("REQ-1224 the business's switches: text off → email only; both off → nothing at all; Spanish worker reads Spanish", async () => {
  await withServer(async (c) => {
    const { H, luis, pedro, task } = await office(c);
    const off = await c.call("PUT", "/profile/identity", {
      workerNotices: { text: false, email: true },
    }, H);
    assertEquals(off.status, 200, JSON.stringify(off.body));
    assertEquals(off.body.workerNotices, { text: false, email: true });
    await task("Mowing", luis.id);
    await c.flushIn(3 * MIN);
    assertEquals(c.texts.length, 0, "text switched off");
    assertEquals(c.emails.map((e) => e.to), ["luis@example.com"]);

    await c.call("PUT", "/profile/identity", {
      workerNotices: { text: false, email: false },
    }, H);
    await task("Edging", luis.id);
    await task("Edging", pedro.id);
    await c.flushIn(3 * MIN);
    assertEquals(
      [c.texts.length, c.emails.length],
      [0, 1],
      "both off: nothing more",
    );

    await c.call("PUT", "/profile/identity", {
      workerNotices: { text: true, email: true },
    }, H);
    await task("Pruning", pedro.id);
    await c.flushIn(3 * MIN);
    assertEquals(c.texts.length, 1);
    assert(
      c.texts[0].body.startsWith(
        "1 tarea nueva de A2Z Landscape: Pruning para Ana Torres",
      ),
      c.texts[0].body,
    );
    assertEquals(
      c.emails.length,
      1,
      "Pedro has no email: the email is skipped, silently",
    );
  });
});

Deno.test("REQ-1224 staffing a zone tells the worker about the zone's visits from today; a past task and an unassigned or deleted one never notify", async () => {
  await withServer(async (c) => {
    const { H, customer, luis, pedro, task } = await office(c);
    const sub = (await c.call("POST", "/field/subscriptions", {
      customerId: customer.id,
      address: "4601 Dick Pond Rd, Myrtle Beach, SC",
      startDate: fieldToday(),
      days: [0, 1, 2, 3, 4, 5, 6],
      items: [{ taskTypeName: "Cut", priceCents: 6500 }],
    }, H)).body;
    const staffed = await c.call(
      "PUT",
      `/field/regions/${sub.region.id}/worker`,
      {
        workerId: luis.id,
      },
      H,
    );
    assertEquals(staffed.status, 200);
    await task("Old job", luis.id, shiftDate(fieldToday(), -2)); // the past is not news
    const gone = await task("Deleted job", luis.id);
    await c.call("DELETE", `/field/tasks/${gone.id}`, undefined, H);
    await c.flushIn(3 * MIN);
    assertEquals(c.texts.length, 1, JSON.stringify(c.texts));
    assert(
      c.texts[0].body.startsWith(
        "1 new task from A2Z Landscape: Cut for Ana Torres",
      ),
      c.texts[0].body,
    );
    assert(
      !c.texts[0].body.includes("Old job") &&
        !c.texts[0].body.includes("Deleted"),
      c.texts[0].body,
    );

    // the zone goes to Pedro: today's open visit moves and Pedro hears; staffing him again is not news
    await c.call("PUT", `/field/regions/${sub.region.id}/worker`, {
      workerId: pedro.id,
    }, H);
    await c.call("PUT", `/field/regions/${sub.region.id}/worker`, {
      workerId: pedro.id,
    }, H);
    await c.flushIn(3 * MIN);
    const toPedro = c.texts.filter((x) => x.to.endsWith(pedro.phoneNumber));
    assertEquals(toPedro.length, 1, JSON.stringify(c.texts));
    assert(toPedro[0].body.includes("Cut para Ana Torres"), toPedro[0].body);
  });
});

Deno.test("REQ-1224 a day handed over in bulk (reassign) collects too; only the job's NEW crew member hears about a crew change", async () => {
  await withServer(async (c) => {
    const { H, luis, pedro, task } = await office(c);
    await task("Mowing", pedro.id);
    await task("Edging", pedro.id);
    await c.flushIn(3 * MIN);
    c.texts.length = 0;
    c.emails.length = 0;
    const r = await c.call("POST", "/field/tasks/reassign", {
      date: fieldToday(),
      fromWorkerId: pedro.id,
      toWorkerId: luis.id,
    }, H);
    assertEquals(r.body.moved, 2);
    await c.flushIn(3 * MIN);
    assertEquals(c.texts.length, 1);
    assert(
      c.texts[0].body.startsWith("2 new tasks from A2Z Landscape"),
      c.texts[0].body,
    );
    c.texts.length = 0;
    const job = await task("Fence", luis.id);
    await c.flushIn(3 * MIN);
    c.texts.length = 0;
    await c.call("PUT", `/field/tasks/${job.id}`, { crewIds: [pedro.id] }, H);
    await c.flushIn(3 * MIN);
    assertEquals(c.texts.length, 1, "Luis already knew; Pedro is new on it");
    assert(c.texts[0].to.endsWith(pedro.phoneNumber), c.texts[0].to);
  });
});

Deno.test("REQ-1224 another account's worker is never touched; a refusing sender throws nothing and the assignment still succeeds; the field sweep's minute tick drains the digests", async () => {
  await withServer(async (c) => {
    const a = await office(c, "+15125552401");
    const b = await login(c.call, "+15125552402", "Other Co");
    const bCustomer =
      (await c.call("POST", "/customers", { name: "Bea" }, b)).body;
    c.texts.length = 0; // B's sign-in code
    const stolen = await c.call("POST", "/field/tasks", {
      customerId: bCustomer.id,
      date: fieldToday(),
      taskTypeName: "Mowing",
      priceCents: 100,
      workerId: a.luis.id,
    }, b);
    assertEquals(
      stolen.status,
      400,
      "account B cannot assign account A's worker",
    );
    await c.flushIn(3 * MIN);
    assertEquals([c.texts.length, c.emails.length], [0, 0]);

    // a sender that refuses (no provider) and one that throws: the assignment answers 201, the flush resolves
    c.app.get(SmsService).send = () =>
      Promise.resolve({ ok: false, reason: "TWILIO_AUTH_TOKEN not set" });
    c.app.get(EmailService).send = () =>
      Promise.reject(new Error("postmark down"));
    await a.task("Mowing", a.luis.id);
    const r = await c.flushIn(3 * MIN);
    assert(r !== undefined, "the flush resolves");

    // the tick FieldNotices registers every minute flushes the digests too
    const sent: SendSmsInput[] = [];
    c.app.get(SmsService).send = (input: SendSmsInput) => {
      sent.push(input);
      return Promise.resolve({ ok: true });
    };
    await a.task("Edging", a.luis.id);
    let tick: (() => void) | null = null;
    c.app.get(FieldNotices).registerSweep((fn) => {
      tick = fn;
      return 1;
    }, () => {});
    c.digest.clock = () => new Date(Date.now() + 3 * MIN);
    (tick as unknown as () => void)();
    for (let i = 0; i < 50 && !sent.length; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assertEquals(sent.length, 1, "the minute tick sent the due digest");
    assert(sent[0].body.includes("Edging"), sent[0].body);
  });
});
