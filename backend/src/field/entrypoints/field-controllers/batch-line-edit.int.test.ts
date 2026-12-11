/**
 * REQ-1249 — "need to be able to edit any object in this application" (REQ-1243): a draft batch's
 * invoice line.
 *
 * Over HTTP, in process on an in-memory KV: `PUT /field/batches/:id/invoices/:invoiceId/lines/:index`
 * changes a DRAFT's line — its description and its price. The invoice's total, its description
 * and the line's task follow; `key` guards a stale page as the line's removal does (409
 * `stale_line`). A sent invoice stays read-only here (409 `not_draft`); another account's batch is
 * not found.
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
const PORT = 9249;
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

/** one customer's repeat visit today, both services done, pulled into a batch: one draft with two lines */
async function draftBatch(call: Call, H: HeadersInit) {
  const ana = (await call("POST", "/customers", { name: "Ana Torres" }, H)).body;
  const luis = (await call("POST", "/field/workers", { name: "Luis", phoneNumber: "843-555-0151", pin: "1234" }, H)).body;
  const today = fieldToday();
  const sub = (await call("POST", "/field/subscriptions", {
    customerId: ana.id,
    address: "4601 Dick Pond Rd, Myrtle Beach, SC",
    startDate: today,
    items: [{ taskTypeName: "Lawn cut", priceCents: 6500 }, { taskTypeName: "Hedge trim", priceCents: 4000 }],
  }, H)).body;
  await call("PUT", `/field/regions/${sub.region.id}/worker`, { workerId: luis.id }, H);
  const tasks = (await call("GET", `/field/tasks?date=${today}`, undefined, H)).body;
  for (const t of tasks) await call("PUT", `/field/tasks/${t.id}`, { status: "complete" }, H);
  const batch = (await call("POST", "/field/batches/pull", { from: today, to: today }, H)).body;
  return { ana, today, batch, inv: batch.invoices[0] };
}

const keyOf = (l: { taskId?: string; description: string }) => l.taskId || l.description;

Deno.test({
  name:
    "REQ-1249 PUT /field/batches/:id/invoices/:invoiceId/lines/:index — a draft's line takes a new description and price; the total, the invoice's text and the line's task follow; a stale page, a blank description and a bad price are refused and change nothing",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125550251");
      const { today, batch, inv } = await draftBatch(call, H);
      assertEquals(inv.lineItems.length, 2, "two lines");
      assertEquals(inv.amount, 10500);
      const i = inv.lineItems.findIndex((l: { service: string }) => l.service === "Lawn cut");
      const line = inv.lineItems[i];
      const path = `/field/batches/${batch.id}/invoices/${inv.id}/lines/${i}`;

      const r = await call("PUT", path, { key: keyOf(line), description: "Lawn cut + edging", priceCents: 7250 }, H);
      assertEquals(r.status, 200, JSON.stringify(r.body));
      const after = r.body.invoices.find((x: { id: string }) => x.id === inv.id);
      const edited = after.lineItems[i];
      assertEquals([edited.service, edited.price, edited.taskId], ["Lawn cut + edging", 7250, line.taskId], "the line says it");
      assert(edited.description.includes("Lawn cut + edging"), `the flat text follows: ${edited.description}`);
      assert(edited.description.includes("4601 Dick Pond Rd"), `the line keeps its address: ${edited.description}`);
      assertEquals(after.amount, 11250, "the total follows");
      assert(after.description.includes("Lawn cut + edging"), "the invoice's text follows");
      // the stored invoice — the one Invoices shows — says the same
      const stored = (await call("GET", `/invoices/${inv.id}`, undefined, H)).body;
      assertEquals([stored.amount, stored.lineItems[i].price, stored.status], [11250, 7250, "draft"]);
      // the task behind it is billed at the new price
      const task = (await call("GET", `/field/tasks?date=${today}`, undefined, H)).body.find((t: { id: string }) => t.id === line.taskId);
      assertEquals([task.priceCents, task.invoiceId], [7250, inv.id], "the task follows and stays on the draft");

      // refusals change nothing
      const stale = await call("PUT", path, { key: "not-the-row", description: "x", priceCents: 1 }, H);
      assertEquals([stale.status, stale.body.code], [409, "stale_line"], JSON.stringify(stale.body));
      assertEquals((await call("PUT", path, { key: keyOf(edited), description: "   ", priceCents: 100 }, H)).status, 400, "a blank description");
      assertEquals((await call("PUT", path, { key: keyOf(edited), description: "ok", priceCents: -1 }, H)).status, 400, "a bad price");
      assertEquals((await call("PUT", `/field/batches/${batch.id}/invoices/${inv.id}/lines/9`, { key: keyOf(edited), description: "ok", priceCents: 1 }, H)).status, 409, "no such line");
      const still = (await call("GET", `/invoices/${inv.id}`, undefined, H)).body;
      assertEquals([still.amount, still.lineItems[i].price, still.lineItems[i].service], [11250, 7250, "Lawn cut + edging"], "unchanged by the refusals");
    }),
});

Deno.test({
  name:
    "REQ-1249 a sent invoice of the batch stays read-only (409 not_draft); another account's batch is not found",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125550252");
      const { batch, inv } = await draftBatch(call, H);
      const line = inv.lineItems[0];
      const other = await owner(call, "+15125550253");
      const foreign = await call("PUT", `/field/batches/${batch.id}/invoices/${inv.id}/lines/0`, { key: keyOf(line), description: "x", priceCents: 1 }, other);
      assertEquals(foreign.status, 404, `another account: ${foreign.status}`);
      assertEquals((await call("PUT", `/invoices/${inv.id}`, { status: "sent" }, H)).status, 200);
      const sent = await call("PUT", `/field/batches/${batch.id}/invoices/${inv.id}/lines/0`, { key: keyOf(line), description: "x", priceCents: 1 }, H);
      assertEquals([sent.status, sent.body.code], [409, "not_draft"], JSON.stringify(sent.body));
      const stored = (await call("GET", `/invoices/${inv.id}`, undefined, H)).body;
      assertEquals([stored.amount, stored.lineItems[0].price], [inv.amount, line.price], "the sent invoice is unchanged");
    }),
});
