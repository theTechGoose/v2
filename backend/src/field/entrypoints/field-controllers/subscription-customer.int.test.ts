/**
 * REQ-1250 — "need to be able to edit any object in this application" (REQ-1243): a Repeat visit's
 * customer.
 *
 * Over HTTP, in process on an in-memory KV: `PUT /field/subscriptions/:id` takes `customerId` — the
 * account's own customer only (another account's or an unknown one is refused and changes
 * nothing). The visit's open work from today follows the new customer; a task already done or on
 * an invoice keeps the customer it was done for.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { FieldModule } from "@field/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { fieldToday } from "@field/domain/business/schedule/mod.ts";

@Module({ imports: [FieldModule] })
class TestApp {}
const PORT = 9250;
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
  app.get(SmsService).send = (_input: SendSmsInput) => Promise.resolve({ ok: true });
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

Deno.test({
  name:
    "REQ-1250 PUT /field/subscriptions/:id { customerId } — the repeat visit moves to another of the account's customers; its open work from today follows, a done or invoiced task keeps the old customer; another account's or an unknown customer is refused and changes nothing",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125550261");
      const ana = (await call("POST", "/customers", { name: "Ana Torres" }, H)).body;
      const bob = (await call("POST", "/customers", { name: "Bob Reyes" }, H)).body;
      const luis = (await call("POST", "/field/workers", { name: "Luis", phoneNumber: "843-555-0161", pin: "1234" }, H)).body;
      const today = fieldToday();
      const sub = (await call("POST", "/field/subscriptions", {
        customerId: ana.id,
        address: "4601 Dick Pond Rd, Myrtle Beach, SC",
        startDate: today,
        items: [{ taskTypeName: "Lawn cut", priceCents: 6500 }, { taskTypeName: "Hedge trim", priceCents: 4000 }],
      }, H)).body;
      await call("PUT", `/field/regions/${sub.region.id}/worker`, { workerId: luis.id }, H);
      const round = (await call("GET", `/field/tasks?date=${today}`, undefined, H)).body;
      assertEquals(round.length, 2);
      // the hedge is done and billed for Ana; the lawn is still open
      const hedge = round.find((t: { taskTypeName: string }) => t.taskTypeName === "Hedge trim");
      await call("PUT", `/field/tasks/${hedge.id}`, { status: "complete" }, H);
      const batch = await call("POST", "/field/batches/pull", { from: today, to: today }, H);
      assertEquals(batch.status, 201, JSON.stringify(batch.body));

      // refusals first: nothing changes
      const other = await owner(call, "+15125550262");
      const theirs = (await call("POST", "/customers", { name: "Not Yours" }, other)).body;
      const foreign = await call("PUT", `/field/subscriptions/${sub.id}`, { customerId: theirs.id }, H);
      assert(foreign.status === 403 || foreign.status === 404, `another account's customer: ${foreign.status}`);
      const unknown = await call("PUT", `/field/subscriptions/${sub.id}`, { customerId: "no-such-customer" }, H);
      assert(unknown.status === 403 || unknown.status === 404, `an unknown customer: ${unknown.status}`);
      assertEquals((await call("PUT", `/field/subscriptions/${sub.id}`, { customerId: "" }, H)).status, 400, "a blank customer");
      const kept = (await call("GET", "/field/subscriptions", undefined, H)).body.find((s: { id: string }) => s.id === sub.id);
      assertEquals(kept.customerId, ana.id, "still Ana's after the refusals");

      const r = await call("PUT", `/field/subscriptions/${sub.id}`, { customerId: bob.id }, H);
      assertEquals(r.status, 200, JSON.stringify(r.body));
      assertEquals([r.body.customerId, r.body.customerName], [bob.id, "Bob Reyes"], "the repeat visit is Bob's");
      const listed = (await call("GET", "/field/subscriptions", undefined, H)).body.find((s: { id: string }) => s.id === sub.id);
      assertEquals(listed.customerId, bob.id, "and stays Bob's");

      const now = (await call("GET", `/field/tasks?date=${today}`, undefined, H)).body;
      const lawn = now.filter((t: { taskTypeName: string }) => t.taskTypeName === "Lawn cut");
      assertEquals(lawn.length, 1, "the open lawn visit is there once");
      assertEquals([lawn[0].customerId, lawn[0].customerName], [bob.id, "Bob Reyes"], "open work follows the new customer");
      const billed = now.find((t: { id: string }) => t.id === hedge.id);
      assertEquals([billed.customerId, billed.status, !!billed.invoiceId], [ana.id, "complete", true], "the done, invoiced visit keeps Ana");
    }),
});
