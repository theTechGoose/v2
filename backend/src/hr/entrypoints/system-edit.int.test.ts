/**
 * REQ-1256 (part of REQ-1243, "need to be able to edit any object in this application") — an HR
 * system the owner added (a custom one) is edited in place: PUT /hr/systems/:id takes its name,
 * description and kind, with the add form's checks (a name, not one already attached, a kind from
 * the list). A built-in system (DocuMonster's own arms) keeps its fixed name, description and kind.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { HrModule } from "@hr/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [HrModule] })
class TestApp {}
const PORT = 9256;
const J = { "content-type": "application/json" };
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any; text: string };
type Call = (method: string, path: string, body?: unknown, headers?: HeadersInit) => Promise<Res>;

async function withServer(fn: (call: Call) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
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
    return { status: r.status, body: parsed, text };
  };
  try {
    await fn(call);
  } finally {
    await server.stop();
    await resetKv();
  }
}

async function login(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", { phoneNumber: phone, code: stored!.code });
  return { "x-session-id": v.body.sessionId as string };
}

Deno.test("REQ-1256 PUT /hr/systems/:id edits a custom system's name, description and kind; a blank or taken name and an unknown kind are refused; a built-in system's name, description and kind stay fixed; another account's system is 404", async () => {
  await withServer(async (call) => {
    const H = await login(call, "+15125551760");
    const badge = await call("POST", "/hr/systems", { name: "Bage printer", kind: "other", desc: "Lobyy" }, H);
    assertEquals(badge.status, 201, badge.text);
    const crm = await call("POST", "/hr/systems", { name: "CRM", kind: "crm" }, H);
    const worker = await call("POST", "/hr/systems", { key: "dm-worker" }, H);
    assertEquals(worker.status, 201, worker.text);

    const put = await call("PUT", `/hr/systems/${badge.body.id}`, { name: " Badge printer ", desc: "Front lobby", kind: "sso" }, H);
    assertEquals(put.status, 200, put.text);
    assertEquals([put.body.name, put.body.desc, put.body.kind, put.body.key], ["Badge printer", "Front lobby", "sso", "custom"]);
    assertEquals([put.body.id, put.body.userId, put.body.status], [badge.body.id, badge.body.userId, badge.body.status]);
    const listed = (await call("GET", "/hr/systems", undefined, H)).body.systems.find((s: { id: string }) => s.id === badge.body.id);
    assertEquals([listed.name, listed.desc, listed.kind], ["Badge printer", "Front lobby", "sso"], "saved");

    const refuse = async (id: string, body: unknown, status: number, code: string) => {
      const r = await call("PUT", `/hr/systems/${id}`, body, H);
      assertEquals([r.status, r.body?.code], [status, code], JSON.stringify(body));
    };
    await refuse(badge.body.id, { name: "  " }, 400, "name_required");
    await refuse(badge.body.id, { name: "crm" }, 409, "system_exists");
    await refuse(badge.body.id, { kind: "spaceship" }, 400, "kind_invalid");
    // the same name in another case is the system itself, not a clash
    assertEquals((await call("PUT", `/hr/systems/${badge.body.id}`, { name: "BADGE printer" }, H)).body.name, "BADGE printer");
    // DocuMonster's own arm: its words are fixed
    await refuse(worker.body.id, { name: "Workers" }, 400, "builtin_fixed");
    await refuse(worker.body.id, { desc: "mine" }, 400, "builtin_fixed");
    await refuse(worker.body.id, { kind: "other" }, 400, "builtin_fixed");
    const still = (await call("GET", "/hr/systems", undefined, H)).body.systems.find((s: { id: string }) => s.id === worker.body.id);
    assertEquals([still.name, still.kind], [worker.body.name, worker.body.kind]);
    // a built-in still connects and disconnects (REQ-888 stands)
    assertEquals((await call("PUT", `/hr/systems/${worker.body.id}`, { status: "available" }, H)).status, 200);
    assertEquals(crm.status, 201);

    const H2 = await login(call, "+15125551769");
    assertEquals((await call("PUT", `/hr/systems/${badge.body.id}`, { name: "Mine" }, H2)).status, 404);
    assertEquals((await call("PUT", `/hr/systems/${badge.body.id}`, { name: "Anon" })).status, 401);
  });
});
