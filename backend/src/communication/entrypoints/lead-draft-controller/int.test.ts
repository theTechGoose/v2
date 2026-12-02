/**
 * REQ-1188 — Hans, 2026-11-28: "no matter what they put in that, we need to capture that
 * information whether they hit send or not … capture on keystroke". POST /lead-draft over HTTP on
 * the real module (an in-memory KV): the page's saves are kept, an empty or unreadable one is
 * answered `invalid` and keeps nothing, the report is the super admin's alone, and a sent demo
 * request marks the draft it names.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { CommunicationModule } from "@communication/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import type { RateLimiter } from "@core/data/rate-limit/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { LeadDrafts } from "@communication/domain/coordinators/lead-drafts/mod.ts";
import { LeadDraftController } from "./mod.ts";

@Module({ imports: [CommunicationModule] })
class TestApp {}

const PORT = 9247;
const json = { "content-type": "application/json" };
const ID = "abcdefghij0123456789abcd";

Deno.test("REQ-1188 POST /lead-draft — what is typed is kept as it changes, sent or not; an empty or unreadable save keeps nothing; the report is the super admin's; a sent request marks its draft", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  await app.listen(PORT);
  const base = `http://localhost:${PORT}`;
  const drafts = app.get(LeadDrafts);
  const users = app.get(UserStore);
  const sessions = app.get(SessionStore);
  const call = async (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    // deno-lint-ignore no-explicit-any
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    return { status: r.status, body: parsed };
  };
  try {
    // the first answer: a draft exists
    const first = await call("POST", "/lead-draft", json, { id: ID, step: 1, role: "owner", lang: "es", page: "/landing4", ad: "video1", consentBox: true });
    assertEquals([first.status, first.body], [200, { ok: true }]);
    assertEquals((await drafts.byId(ID))?.role, "owner");
    // … then the name, letter by letter, and half a number: each save is the draft
    for (const name of ["L", "Lu", "Luis"]) {
      await call("POST", "/lead-draft", json, { id: ID, step: 4, role: "owner", trade: "roofing", timing: "week", name, phone: "(512) 555", lang: "es", page: "/landing4", ad: "video1", consentBox: true });
    }
    const kept = await drafts.byId(ID);
    assertEquals([kept?.name, kept?.phone, kept?.trade, kept?.furthest, kept?.saves, kept?.origin, kept?.sentAt], ["Luis", "(512) 555", "roofing", 4, 4, { page: "/landing4", ad: "video1" }, undefined]);

    // nothing typed, or no readable id: answered invalid, nothing kept
    for (
      const bad of [
        { id: "abcdefghij0123456789abce", step: 1, lang: "es" },
        { id: "nope", name: "Ana" },
        { name: "Ana" },
        null,
      ]
    ) {
      const r = await call("POST", "/lead-draft", json, bad);
      assertEquals([r.status, r.body], [200, { ok: false, reason: "invalid" }], JSON.stringify(bad));
    }
    assertEquals(await drafts.byId("abcdefghij0123456789abce"), null);

    // the report: nobody signed out, no plain account — the super admin alone
    assertEquals((await call("GET", "/lead-draft/report", json)).status, 401);
    const plain = await users.create({ phoneNumber: "+15408301881", name: "Alexander" });
    const rafa = await users.create({ phoneNumber: "+15125551882", name: "Rafa" });
    await users.setSuperAdmin(rafa.id, true);
    const pH = { ...json, "x-session-id": (await sessions.create(plain.id)).id };
    const rH = { ...json, "x-session-id": (await sessions.create(rafa.id)).id };
    assertEquals((await call("GET", "/lead-draft/report", pH)).status, 403);
    const report = await call("GET", "/lead-draft/report", rH);
    assertEquals(report.status, 200, JSON.stringify(report.body));
    assertEquals([report.body.days, report.body.funnel.started, report.body.funnel.contact, report.body.funnel.sent], [30, 1, 1, 0]);
    assertEquals([report.body.drafts[0].name, report.body.drafts[0].state, report.body.drafts[0].page], ["Luis", "open", "/landing4?ad=video1"]);

    // the form is sent after all: the request names the draft, and the draft reads sent
    const sent = await call("POST", "/demo-request", json, {
      mode: "assist",
      name: "Luis Ortega",
      business: "Techos Ortega",
      phone: "(512) 555-0151",
      email: "luis@techosortega.com",
      day: "",
      time: "",
      lang: "es",
      consent: true,
      role: "owner",
      trade: "roofing",
      timing: "week",
      page: "/landing4",
      draft: ID,
    });
    assertEquals([sent.status, sent.body.ok, sent.body.mode], [200, true, "assist"]);
    assertEquals(typeof (await drafts.byId(ID))?.sentAt, "string");
    const after = await call("GET", "/lead-draft/report", rH);
    assertEquals([after.body.funnel.sent, after.body.drafts[0].state, after.body.drafts[0].stop], [1, "sent", "sent"]);
  } finally {
    await app.close();
  }
});

Deno.test("REQ-1188 POST /lead-draft — a tab that saves without end is answered too_many_attempts and nothing more is kept", async () => {
  const saved: unknown[] = [];
  const closed = { take: () => Promise.resolve({ allowed: false, remaining: 0, resetMs: 1234 }) } as unknown as RateLimiter;
  const controller = new LeadDraftController(
    { byId: () => Promise.resolve(null), save: (s: unknown) => (saved.push(s), Promise.resolve({})), sweep: () => Promise.resolve(0) } as unknown as LeadDrafts,
    closed,
    {} as UserStore,
    {} as SessionStore,
  );
  const ctx = { json: (v: unknown) => v } as unknown as ExecutionContext;
  assertEquals(await controller.save(ctx, { id: ID, step: 1, role: "owner" }), { ok: false, reason: "too_many_attempts" } as unknown as Response);
  assertEquals(saved.length, 0);
});
