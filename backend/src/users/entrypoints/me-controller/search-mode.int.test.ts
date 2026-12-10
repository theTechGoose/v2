/**
 * REQ-1225 — "simple search and complex search configuration in setting". PUT /me { searchMode }
 * stores the person's own choice ("full" | "simple", else a 400); while acting it is HER record,
 * never the owner's, and /me + /profile carry it on actor.searchMode. GET /search?names=1 is the
 * simple search: clients by name only, each opening the client's page.
 * In process on an in-memory KV (harness from idle-logout.int.test.ts).
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";

@Module({ imports: [UsersModule, CommunicationModule, AnalyticsModule] })
class TestApp {}
const PORT = 9225;
const J = { "content-type": "application/json" };
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
type Call = (method: string, path: string, body?: unknown, headers?: HeadersInit) => Promise<Res>;

async function withServer(fn: (call: Call) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("TWILIO_ACCOUNT_SID");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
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

async function signIn(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone, language: "en" });
  const stored = await new OtpStore().get(phone);
  const r = await call("POST", "/auth/verify", { phoneNumber: phone, code: stored!.code });
  return { ...r.body, H: { "x-session-id": r.body.sessionId as string } };
}

Deno.test("REQ-1225 PUT /me { searchMode } stores the owner's choice; /me and /profile read it back; anything else is a 400", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554100");
    assertEquals((await call("GET", "/me", undefined, owner.H)).body.searchMode, undefined, "unset: full");
    const put = await call("PUT", "/me", { searchMode: "simple" }, owner.H);
    assertEquals(put.status, 200, JSON.stringify(put.body));
    assertEquals(put.body.searchMode, "simple");
    assertEquals((await new UserStore().get(owner.userId)).searchMode, "simple");
    assertEquals((await call("GET", "/me", undefined, owner.H)).body.searchMode, "simple");
    assertEquals((await call("GET", "/profile", undefined, owner.H)).body.user.searchMode, "simple");
    for (const bad of ["complex", "", 1, null, true]) {
      const r = await call("PUT", "/me", { searchMode: bad }, owner.H);
      assertEquals(r.status, 400, `${JSON.stringify(bad)} → ${r.status} ${JSON.stringify(r.body)}`);
    }
    assertEquals((await new UserStore().get(owner.userId)).searchMode, "simple", "a refused value changes nothing");
    const back = await call("PUT", "/me", { searchMode: "full" }, owner.H);
    assertEquals(back.body.searchMode, "full");
  });
});

Deno.test("REQ-1225 an editor's choice is HERS: written to her record, on actor.searchMode; the owner's stays unset", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554110");
    await call("PUT", "/me", { name: "Alexander Jerez" }, owner.H);
    await call("PUT", "/profile/identity", { businessName: "A2Z Landscape LLC" }, owner.H);
    const inv = await call("POST", "/me/admins", { phoneNumber: "+15125554111", name: "Daughter Test" }, owner.H);
    assertEquals(inv.status, 201, JSON.stringify(inv.body));
    const her = await signIn(call, "+15125554111");
    assertEquals(her.userId, owner.userId, "she acts in the owner's account");

    const put = await call("PUT", "/me", { searchMode: "simple" }, her.H);
    assertEquals(put.status, 200, JSON.stringify(put.body));
    assertEquals(put.body.actor.searchMode, "simple");
    assertEquals(put.body.searchMode, undefined, "the owner's record is untouched");
    assertEquals((await call("GET", "/me", undefined, her.H)).body.actor.searchMode, "simple");
    assertEquals((await call("GET", "/me", undefined, owner.H)).body.searchMode, undefined);
  });
});

Deno.test("REQ-1225 GET /search?names=1 finds clients by NAME only — not by address, phone or an invoice's text — each opening the client's page; another account's clients never show", async () => {
  await withServer(async (call) => {
    const owner = await signIn(call, "+15125554120");
    const mk = async (body: unknown) => (await call("POST", "/customers", body, owner.H)).body;
    const karen = await mk({ name: "Karen Davis", address: "12 Smith St, Austin, TX", phoneNumber: "+15125550101" });
    const bob = await mk({ name: "Bob Smith" });
    const inv = await call("POST", "/invoices", {
      customerId: karen.id,
      status: "sent",
      jobName: "Smith fence repair",
      amount: 6500,
      issuedDate: "2026-12-01",
      dueDate: "2026-12-31",
    }, owner.H);
    assertEquals(typeof inv.body?.id, "string", JSON.stringify(inv.body));

    const other = await signIn(call, "+15125554121");
    await call("POST", "/customers", { name: "Smithson Elsewhere" }, other.H);

    const names = await call("GET", "/search?q=smith&names=1&limit=12", undefined, owner.H);
    assertEquals(names.status, 200, JSON.stringify(names.body));
    assertEquals(
      names.body.results.map((h: { type: string; label: string; url: string }) => [h.type, h.label, h.url]),
      [["customer", "Bob Smith", `/customers/${bob.id}`]],
    );
    assertEquals((await call("GET", "/search?q=austin&names=1", undefined, owner.H)).body.results, []);
    assertEquals((await call("GET", "/search?q=5125550101&names=1", undefined, owner.H)).body.results, []);
    const byName = await call("GET", "/search?q=davis%20karen&names=1", undefined, owner.H);
    assertEquals(byName.body.results.map((h: { url: string }) => h.url), [`/customers/${karen.id}`]);

    // the full search is unchanged: the same word finds the invoice and the address too
    const full = await call("GET", "/search?q=smith&limit=12", undefined, owner.H);
    const types = new Set(full.body.results.map((h: { type: string }) => h.type));
    assertEquals(types.has("invoice"), true, "full search still finds the invoice");
    assertEquals(full.body.results.filter((h: { type: string }) => h.type === "customer").length, 2);
  });
});
