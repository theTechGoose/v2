/**
 * REQ-1240 — GET /clients/first answers the customer `/customers` opens: the first of the left bar's
 * order (most overdue, then most owed, then by name), in ONE read however long the roster is; null
 * for an account with no customer; a session is required.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { CrmModule } from "@crm/mod-root.ts";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [UsersModule, CrmModule, PaperworkModule, AnalyticsModule] })
class TestApp {}
const PORT = 9147;
const J = { "content-type": "application/json" };
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function withServer(fn: (port: number) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try { await fn(PORT); } finally { await server.stop(); await resetKv(); }
}
async function login(port: number, phone: string): Promise<string> {
  await (await fetch(`http://localhost:${port}/auth/send-otp`, { method: "POST", headers: J, body: JSON.stringify({ phoneNumber: phone }) })).body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`http://localhost:${port}/auth/verify-otp`, { method: "POST", headers: J, body: JSON.stringify({ phoneNumber: phone, code: stored!.code }) }).then((r) => r.json());
  return v.sessionId;
}

Deno.test("REQ-1240 GET /clients/first — no customer: null; by name when nobody owes; the one who owes; the most overdue; another account's roster is its own; no session is refused", async () => {
  await withServer(async (port) => {
    const H = { ...J, "x-session-id": await login(port, "+15125551240") };
    const first = () => fetch(`http://localhost:${port}/clients/first`, { headers: H }).then((r) => r.json());
    const customer = (name: string) =>
      fetch(`http://localhost:${port}/customers`, { method: "POST", headers: H, body: JSON.stringify({ name }) }).then((r) => r.json());
    const invoice = (customerId: string, amount: number, issuedDate: string, dueDate: string) =>
      fetch(`http://localhost:${port}/invoices`, { method: "POST", headers: H, body: JSON.stringify({ customerId, jobName: "Work", amount, status: "sent", issuedDate, dueDate }) })
        .then((r) => r.json());

    assertEquals(await first(), { id: null }, "an account with no customer");

    const zoe = await customer("Zoe Last");
    const abe = await customer("Abe First");
    const mia = await customer("Mia Middle");
    assertEquals(await first(), { id: abe.id }, "nobody owes: by name");

    await invoice(zoe.id, 90000, inDays(-2), inDays(20));
    assertEquals(await first(), { id: zoe.id }, "the one who owes is first");

    await invoice(mia.id, 10000, inDays(-40), inDays(-10));
    assertEquals(await first(), { id: mia.id }, "an overdue balance comes before a larger one that is not due");

    const other = { ...J, "x-session-id": await login(port, "+15125551241") };
    assertEquals(await fetch(`http://localhost:${port}/clients/first`, { headers: other }).then((r) => r.json()), { id: null }, "another account sees its own roster");

    const anon = await fetch(`http://localhost:${port}/clients/first`);
    await anon.body?.cancel();
    assertEquals(anon.status, 401, "a session is required");
  });
});
