/**
 * REQ-1188 — Hans, 2026-11-28: "we need to capture that information whether they hit send or
 * not." The drafts on a real (in-memory) KV with a capturing mailer: saved as they come, marked
 * when the form is sent, and a draft left behind — a way to reach the person, ten minutes
 * untouched, never sent — mailed to the team exactly once.
 */
import "#reflect-metadata";
import { assert, assertEquals, assertMatch } from "#std/assert";
import type { EmailService, SendEmailInput, SendEmailResult } from "@communication/domain/data/email-service/mod.ts";
import { ALERT_TRIES_MAX, LeadDraftStore } from "@communication/domain/data/lead-draft-store/mod.ts";
import { DRAFT_IDLE_MS, leadDraftSaveOf } from "#lead-draft/mod.ts";
import { LeadDrafts } from "./mod.ts";

class MemoryStore extends LeadDraftStore {
  constructor(private db: Deno.Kv) {
    super();
  }
  protected override kv(): Promise<Deno.Kv> {
    return Promise.resolve(this.db);
  }
}
class Inbox {
  sent: SendEmailInput[] = [];
  ok = true;
  send(input: SendEmailInput): Promise<SendEmailResult> {
    this.sent.push(input);
    return Promise.resolve(this.ok ? { ok: true, messageId: `m-${this.sent.length}` } : { ok: false, reason: "postmark_down" } as unknown as SendEmailResult);
  }
}
const T0 = Date.parse("2026-12-01T15:00:00.000Z");
const MIN = 60_000;
const id = (n: number) => `draft${String(n).padStart(19, "0")}`;
const save = (n: number, over: Record<string, unknown> = {}) => leadDraftSaveOf({ id: id(n), step: 4, lang: "es", page: "/landing4", ...over })!;

async function world() {
  const db = await Deno.openKv(":memory:");
  const inbox = new Inbox();
  const store = new MemoryStore(db);
  const drafts = new LeadDrafts(store, inbox as unknown as EmailService);
  return { db, inbox, store, drafts };
}

Deno.test("REQ-1188 lead drafts int — every save is kept as typed: the first makes the draft, the next ones change it, the count and the furthest step follow", async () => {
  const { db, drafts } = await world();
  try {
    const first = await drafts.save(save(1, { step: 1, role: "owner" }), T0);
    assertEquals([first.fresh, first.draft.saves, first.draft.furthest, first.draft.role], [true, 1, 1, "owner"]);
    await drafts.save(save(1, { step: 4, role: "owner", trade: "hvac", timing: "week", name: "An" }), T0 + 1000);
    const third = await drafts.save(save(1, { step: 4, role: "owner", trade: "hvac", timing: "week", name: "Ana", phone: "512555" }), T0 + 2000);
    assertEquals([third.fresh, third.draft.saves, third.draft.furthest, third.draft.name, third.draft.phone], [false, 3, 4, "Ana", "512555"]);
    const kept = await drafts.byId(id(1));
    assertEquals([kept?.name, kept?.phone, kept?.firstAt, kept?.lastAt], ["Ana", "512555", new Date(T0).toISOString(), new Date(T0 + 2000).toISOString()]);
    assertEquals(await drafts.byId(id(99)), null);
  } finally {
    db.close();
  }
});

Deno.test("REQ-1188 lead drafts int — a draft left with a cell is mailed to the team ten minutes after its last change, once; before that, and ever after, nothing goes", async () => {
  const { db, inbox, drafts } = await world();
  try {
    await drafts.save(save(1, { role: "owner", trade: "roofing", timing: "week", name: "Luis Ortega", business: "Techos Ortega", phone: "(512) 555-0142" }), T0);
    assertEquals(await drafts.sweep(T0 + DRAFT_IDLE_MS - 1), 0, "nine minutes and 59 seconds: he may still be typing");
    assertEquals(inbox.sent.length, 0);
    // he typed again at minute 5: the ten minutes start over
    await drafts.save(save(1, { role: "owner", trade: "roofing", timing: "week", name: "Luis Ortega", business: "Techos Ortega", phone: "(512) 555-0142", email: "luis@techos" }), T0 + 5 * MIN);
    assertEquals(await drafts.sweep(T0 + 11 * MIN), 0, "six minutes after the last change");
    assertEquals(await drafts.sweep(T0 + 15 * MIN), 1);
    assertEquals(inbox.sent.length, 1);
    const mail = inbox.sent[0];
    assertEquals(mail.account, null, "the house's own mail: no account behind it");
    assertMatch(mail.to, /@/);
    assertEquals(mail.subject, "[assist · not sent] Luis Ortega · Techos Ortega — stopped at the contact details: everything filled, not sent");
    assertMatch(mail.htmlBody ?? "", /Phone:<\/strong> \(512\) 555-0142 \(\+15125550142\)/);
    assertMatch(mail.htmlBody ?? "", /call them; do not text/);
    assertEquals(await drafts.sweep(T0 + 16 * MIN), 0, "told once");
    assertEquals(await drafts.sweep(T0 + 600 * MIN), 0);
    assertEquals(inbox.sent.length, 1);
    assert((await drafts.byId(id(1)))?.alertedAt, "the draft says the team was told");
  } finally {
    db.close();
  }
});

Deno.test("REQ-1188 lead drafts int — nothing is mailed about a form that was sent, a draft with nothing to reach the person on, or one still inside its ten minutes", async () => {
  const { db, inbox, drafts } = await world();
  try {
    await drafts.save(save(1, { name: "Ana", phone: "(512) 555-0143" }), T0); // sent a minute later
    await drafts.save(save(2, { name: "Sin Datos", phone: "512" }), T0); // half a number
    await drafts.save(save(3, { step: 2, role: "owner" }), T0); // an answer only
    await drafts.save(save(4, { name: "Tarde", email: "tarde@negocio.com" }), T0 + 25 * MIN); // still fresh at the sweep
    assertEquals(await drafts.sent(id(1), T0 + MIN), true);
    assertEquals(await drafts.sent(id(1), T0 + 2 * MIN), false, "already marked");
    assertEquals(await drafts.sent(id(77), T0), false, "a draft the page never saved is not made");
    for (const junk of [undefined, null, 7, "", "nope", { id: id(1) }]) assertEquals(await drafts.sent(junk, T0), false);
    assertEquals(await drafts.byId(id(77)), null);
    assertEquals(await drafts.sweep(T0 + 30 * MIN), 0);
    assertEquals(inbox.sent.length, 0);
    // forty minutes on, the late one is past its ten minutes: it alone is mailed, by its address
    assertEquals(await drafts.sweep(T0 + 40 * MIN), 1);
    assertEquals(inbox.sent.map((m) => m.subject), ["[assist · not sent] Tarde — stopped at the contact details: name, email filled; business, phone empty"]);
  } finally {
    db.close();
  }
});

Deno.test("REQ-1188 lead drafts int — two sweeps at once tell the team once; a mail that could not go out is tried again on the next sweep, five times at most", async () => {
  const { db, inbox, store, drafts } = await world();
  try {
    await drafts.save(save(1, { name: "Ana", phone: "(512) 555-0144" }), T0);
    // two isolates: each its own coordinator over the one store
    const other = new LeadDrafts(store, inbox as unknown as EmailService);
    const [a, b] = await Promise.all([drafts.sweep(T0 + 20 * MIN), other.sweep(T0 + 20 * MIN)]);
    assertEquals(a + b, 1, "one of the two mailed it");
    assertEquals(inbox.sent.length, 1);

    await drafts.save(save(2, { name: "Beto", phone: "(512) 555-0145" }), T0);
    inbox.ok = false;
    inbox.sent = [];
    for (let i = 0; i < ALERT_TRIES_MAX + 3; i++) assertEquals(await drafts.sweep(T0 + (20 + i) * MIN), 0);
    assertEquals(inbox.sent.length, ALERT_TRIES_MAX, "tried five times, then left alone");
    assertEquals((await drafts.byId(id(2)))?.alertedAt, undefined, "never marked told");
    // the mailer is back before the tries run out on another draft: it goes on the next sweep
    await drafts.save(save(3, { name: "Caro", phone: "(512) 555-0146" }), T0);
    assertEquals(await drafts.sweep(T0 + 40 * MIN), 0);
    inbox.ok = true;
    assertEquals(await drafts.sweep(T0 + 41 * MIN), 1);
    assertMatch(inbox.sent.at(-1)?.subject ?? "", /Caro/);
  } finally {
    db.close();
  }
});

Deno.test("REQ-1188 lead drafts int — the minute sweep is a timer inside the isolate, never Deno.cron, and it never throws", async () => {
  const { db, drafts } = await world();
  try {
    const ticks: Array<() => void> = [];
    const unrefd: number[] = [];
    const realCron = Deno.cron;
    let cronCalls = 0;
    (Deno as unknown as { cron: unknown }).cron = () => {
      cronCalls++;
    };
    try {
      assertEquals(drafts.registerSweep((fn, ms) => (assertEquals(ms, 60_000), ticks.push(fn), 7), (n) => unrefd.push(n)), true);
      assertEquals([ticks.length, unrefd, cronCalls], [1, [7], 0]);
      ticks[0](); // a tick sweeps; nothing to mail, nothing thrown
      await drafts.sweep();
      assertEquals(drafts.registerSweep(() => {
        throw new Error("no timers here");
      }, () => {}), false);
    } finally {
      (Deno as unknown as { cron: unknown }).cron = realCron;
    }
  } finally {
    db.close();
  }
});

Deno.test("REQ-1188 lead drafts int — the report: how far the last 30 days' drafts got, and each with where it stopped and whether it was sent or the team told", async () => {
  const { db, drafts } = await world();
  try {
    const now = T0 + 60 * MIN;
    await drafts.save(save(1, { step: 1, role: "owner" }), T0);
    await drafts.save(save(2, { step: 3, role: "owner", trade: "hvac" }), T0 + MIN);
    await drafts.save(save(3, { role: "owner", trade: "hvac", timing: "week", name: "Ana", phone: "(512) 555-0147" }), T0 + 2 * MIN);
    await drafts.save(save(4, { role: "admin", trade: "other", timing: "info", name: "Leo", business: "Leo LLC", phone: "(512) 555-0148", email: "leo@leo.co", ad: "video1" }), T0 + 3 * MIN);
    await drafts.save(save(5, { step: 1, role: "other" }), T0 - 40 * 24 * 60 * MIN); // forty days ago: out of the report
    await drafts.sent(id(4), T0 + 4 * MIN);
    await drafts.sweep(now);
    const r = await drafts.report(30, now);
    assertEquals(r.days, 30);
    assertEquals(r.funnel, { started: 4, role: 4, trade: 3, timing: 2, contact: 2, name: 2, business: 1, phone: 2, email: 1, reachable: 2, sent: 1 });
    assertEquals(r.drafts.map((d) => [d.name, d.state, d.stop, d.page, d.phone]), [
      ["Leo", "sent", "sent", "/landing4?ad=video1", "+15125550148"],
      ["Ana", "told", "the contact details: name, phone filled; business, email empty", "/landing4", "+15125550147"],
      ["", "open", "question 3 (when)", "/landing4", ""],
      ["", "open", "question 1 (role)", "/landing4", ""],
    ]);
  } finally {
    db.close();
  }
});
