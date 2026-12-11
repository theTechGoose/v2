/**
 * REQ-1251 — "need to be able to edit any object in this application" (REQ-1243): a Zone.
 *
 * Over HTTP, in process on an in-memory KV: `PUT /field/regions/:id` renames a zone and changes its
 * colour. The name is the account's own (a name another of its zones has — in any case — is
 * refused), it shows wherever the zone's name is shown (the zones, the day's tasks), and it
 * survives "Re-group" for as long as the zone itself does. A zone a re-group drops (no visits left,
 * nobody staffing it) takes its name with it: a later zone gets the next "Zona" name, never the
 * custom one. Another account's zone is not found.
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
const PORT = 9251;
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

// deno-lint-ignore no-explicit-any
const zones = async (call: Call, H: HeadersInit): Promise<any[]> => (await call("GET", "/field/regions", undefined, H)).body;

Deno.test({
  name:
    "REQ-1251 PUT /field/regions/:id — a zone takes a new name and colour; the name shows on the zones and on the day's tasks and survives Re-group; a name another zone has (any case), a blank name and a bad colour are refused; another account's zone is not found",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const H = await owner(call, "+15125550271");
      const ana = (await call("POST", "/customers", { name: "Ana Torres" }, H)).body;
      const luis = (await call("POST", "/field/workers", { name: "Luis", phoneNumber: "843-555-0171", pin: "1234" }, H)).body;
      const today = fieldToday();
      const west = (await call("POST", "/field/subscriptions", {
        customerId: ana.id,
        address: "4601 Dick Pond Rd, Myrtle Beach, SC",
        startDate: today,
        items: [{ taskTypeName: "Lawn cut", priceCents: 6500 }],
      }, H)).body;
      const east = (await call("POST", "/field/subscriptions", {
        customerId: ana.id,
        address: "1200 N Ocean Blvd, Myrtle Beach, SC",
        startDate: today,
        items: [{ taskTypeName: "Lawn cut", priceCents: 5000 }],
      }, H)).body;
      assert(west.region.id !== east.region.id, "two zones");
      await call("PUT", `/field/regions/${west.region.id}/worker`, { workerId: luis.id }, H);

      const r = await call("PUT", `/field/regions/${west.region.id}`, { name: "  Socastee South  ", color: "#2d737c" }, H);
      assertEquals(r.status, 200, JSON.stringify(r.body));
      assertEquals([r.body.name, r.body.color, r.body.workerId], ["Socastee South", "#2d737c", luis.id], "renamed, recoloured, still staffed");
      const z = (await zones(call, H)).find((x) => x.id === west.region.id);
      assertEquals([z.name, z.color, z.worker?.name, z.subscriptions.length], ["Socastee South", "#2d737c", "Luis", 1]);
      const tasks = (await call("GET", `/field/tasks?date=${today}`, undefined, H)).body;
      assertEquals(tasks.filter((t: { regionId: string }) => t.regionId === west.region.id).map((t: { regionName: string }) => t.regionName), ["Socastee South"], "the day's tasks say the new name");
      const subs = (await call("GET", "/field/subscriptions", undefined, H)).body;
      assertEquals(subs.find((s: { id: string }) => s.id === west.id).region.name, "Socastee South", "the repeat visits say it");

      // the name alone, then the colour alone
      assertEquals((await call("PUT", `/field/regions/${east.region.id}`, { name: "Ocean Front" }, H)).body.name, "Ocean Front");
      const eastColour = (await zones(call, H)).find((x) => x.id === east.region.id).color;
      assertEquals((await call("PUT", `/field/regions/${east.region.id}`, { color: "#E8A33D" }, H)).body.color, "#e8a33d");
      assertEquals((await zones(call, H)).find((x) => x.id === east.region.id).name, "Ocean Front", "a colour change keeps the name");
      assert(eastColour !== "#e8a33d");

      // refusals change nothing
      const dup = await call("PUT", `/field/regions/${east.region.id}`, { name: "socastee SOUTH" }, H);
      assertEquals([dup.status, dup.body.code], [409, "zone_name_taken"], JSON.stringify(dup.body));
      assertEquals((await call("PUT", `/field/regions/${east.region.id}`, { name: "   " }, H)).status, 400, "a blank name");
      assertEquals((await call("PUT", `/field/regions/${east.region.id}`, { name: "x".repeat(81) }, H)).status, 400, "a name too long");
      assertEquals((await call("PUT", `/field/regions/${east.region.id}`, { color: "red" }, H)).status, 400, "a bad colour");
      const other = await owner(call, "+15125550272");
      const foreign = await call("PUT", `/field/regions/${west.region.id}`, { name: "Mine now" }, other);
      assert(foreign.status === 403 || foreign.status === 404, `another account's zone: ${foreign.status}`);
      assertEquals((await zones(call, H)).map((x) => x.name).sort(), ["Ocean Front", "Socastee South"], "unchanged by the refusals");

      // Re-group keeps a surviving zone's custom name and colour
      assertEquals((await call("POST", "/field/regions/regroup", {}, H)).status, 200);
      const after = await zones(call, H);
      assertEquals(
        after.map((x) => `${x.id}:${x.name}:${x.color}`).sort(),
        [`${west.region.id}:Socastee South:#2d737c`, `${east.region.id}:Ocean Front:#e8a33d`].sort(),
        "both zones survive Re-group with their names",
      );

      // a zone Re-group drops (its only visit gone, nobody staffing it) takes its name with it
      await call("DELETE", `/field/subscriptions/${east.id}`, undefined, H);
      await call("POST", "/field/regions/regroup", {}, H);
      assertEquals((await zones(call, H)).map((x) => x.name), ["Socastee South"], "the emptied, unstaffed zone is gone");
      const later = (await call("POST", "/field/subscriptions", {
        customerId: ana.id,
        address: "1200 N Ocean Blvd, Myrtle Beach, SC",
        startDate: today,
        items: [{ taskTypeName: "Lawn cut", priceCents: 5000 }],
      }, H)).body;
      assert(/^Zona [A-Z]/.test(later.region.name), `a new zone gets a Zona name, not the dropped custom one: ${later.region.name}`);
    }),
});
