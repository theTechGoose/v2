/**
 * REQ-1188 — Hans, on the recorded call of 2026-11-28 (19:40): "if they put their name in, if they
 * put their email address, no matter what they put in that, we need to capture that information
 * whether they hit send or not." — "let's capture on keystroke, because then that way we can sort
 * of understand what's going on. Like, are they filling out their name and phone number? And then
 * that's when they stop".
 *
 * The pure half: what a draft is (shared/lead-draft) and the email the team gets about one that
 * was left.
 */
import { assert, assertEquals, assertMatch, assertNotMatch } from "#std/assert";
import {
  DRAFT_ID_RE,
  DRAFT_IDLE_MS,
  DRAFT_STEPS,
  draftFunnel,
  draftHasContent,
  draftReach,
  draftStop,
  isLeftDraft,
  type LeadDraft,
  leadDraftSaveOf,
  mergeLeadDraft,
  newDraftId,
} from "#lead-draft/mod.ts";
import { easternTime, leadDraftTeamEmail } from "./mod.ts";

const ID = "abcdefghij0123456789abcd";
const T0 = "2026-12-01T15:00:00.000Z";
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const save = (over: Record<string, unknown> = {}) =>
  leadDraftSaveOf({ id: ID, step: 1, lang: "es", page: "/landing4", ad: "Video1", ...over })!;
const draft = (over: Record<string, unknown> = {}, when = T0): LeadDraft => mergeLeadDraft(null, save(over), when);

Deno.test("REQ-1188 newDraftId — a tab's draft id is 24 letters and digits, and two are never the same", () => {
  const a = newDraftId();
  const b = newDraftId();
  assertMatch(a, /^[a-z0-9]{24}$/);
  assert(DRAFT_ID_RE.test(a));
  assert(a !== b);
  // the bytes decide it: a fixed source gives a fixed id
  assertEquals(newDraftId((bytes) => bytes.fill(35)), "z".repeat(24));
});

Deno.test("REQ-1188 leadDraftSaveOf — a draft is whatever was typed: nothing in it is refused, only a save with no readable id is no draft", () => {
  for (const bad of [null, "x", [], {}, { id: 7 }, { id: "short" }, { id: "has spaces in the middle of it" }, { id: "UPPERCASEUPPERCASE12" }, { id: "../../../etc/passwd....." }]) {
    assertEquals(leadDraftSaveOf(bad), undefined, JSON.stringify(bad));
  }
  const s = leadDraftSaveOf({
    id: ID,
    step: 4,
    role: "owner",
    trade: "roofing",
    timing: "week",
    name: "  Luis Ortega  ",
    business: "Techos Ortega",
    phone: "(512) 555-01",
    email: "luis@",
    consentBox: true,
    lang: "en",
    page: "/landing4",
    ad: "Video1",
  })!;
  assertEquals(s, {
    id: ID,
    step: 4,
    role: "owner",
    trade: "roofing",
    timing: "week",
    name: "Luis Ortega",
    business: "Techos Ortega",
    phone: "(512) 555-01", // half a number is kept as typed: that is the point
    email: "luis@",
    consentBox: true,
    lang: "en",
    origin: { page: "/landing4", ad: "video1" },
  });
  // an answer that is not an option is dropped, a step out of range is the first, a long field is cut
  const odd = leadDraftSaveOf({ id: ID, step: 9, role: "ceo", trade: "toString", timing: 5, name: "x".repeat(500), email: "e".repeat(500), consentBox: "yes", lang: "fr" })!;
  assertEquals([odd.step, odd.role, odd.trade, odd.timing, odd.name.length, odd.email.length, odd.consentBox, odd.lang, odd.origin], [1, "", "", "", 120, 200, false, "es", undefined]);
  // yesterday's grouped trade from a tab left open is the trade that holds it now (REQ-1185)
  assertEquals(leadDraftSaveOf({ id: ID, trade: "construction" })!.trade, "remodeling");
});

Deno.test("REQ-1188 draftHasContent — a save says something once there is an answer or a letter in a field; an untouched form is not a draft", () => {
  assertEquals(draftHasContent(save()), false);
  assertEquals(draftHasContent(save({ consentBox: true, step: 3 })), false, "a step and the ticked box alone are nothing typed");
  assertEquals(draftHasContent(save({ role: "owner" })), true);
  assertEquals(draftHasContent(save({ phone: "5" })), true);
});

Deno.test("REQ-1188 mergeLeadDraft — the latest save's words, the furthest step, the first time, the count; what the team knows is kept", () => {
  const first = mergeLeadDraft(null, save({ role: "owner" }), at(0));
  assertEquals([first.furthest, first.firstAt, first.lastAt, first.saves, first.sentAt, first.alertedAt], [1, at(0), at(0), 1, undefined, undefined]);
  const on = mergeLeadDraft(first, save({ step: 4, role: "owner", trade: "hvac", timing: "week", name: "Ana", phone: "5125550142" }), at(1));
  assertEquals([on.furthest, on.firstAt, on.lastAt, on.saves, on.name, on.phone], [4, at(0), at(1), 2, "Ana", "5125550142"]);
  // she went back a step and cleared her name: the name is empty, the furthest step stays
  const back = mergeLeadDraft(on, save({ step: 3, role: "owner", trade: "hvac", timing: "week", name: "", phone: "5125550142" }), at(2));
  assertEquals([back.step, back.furthest, back.name, back.saves], [3, 4, "", 3]);
  // a save that carries no page keeps the page the draft had
  const noPage = mergeLeadDraft(on, leadDraftSaveOf({ id: ID, step: 4, name: "Ana" })!, at(3));
  assertEquals(noPage.origin, { page: "/landing4", ad: "video1" });
  // sent and told survive a late save (the one the tab sends as it closes)
  const told = mergeLeadDraft({ ...on, sentAt: at(5), alertedAt: at(4) }, save({ step: 4, name: "Ana" }), at(6));
  assertEquals([told.sentAt, told.alertedAt], [at(5), at(4)]);
});

Deno.test("REQ-1188 draftReach — a cell of ten digits (or eleven starting with 1) and a whole address are ways to reach the person; half of either is not", () => {
  assertEquals(draftReach({ phone: "(512) 555-0142", email: "" }), { phone: "+15125550142" });
  assertEquals(draftReach({ phone: "1 512 555 0142", email: "ana@gmail.com" }), { phone: "+15125550142", email: "ana@gmail.com" });
  assertEquals(draftReach({ phone: "512555", email: "ana@gmail" }), {});
  assertEquals(draftReach({ phone: "", email: "ana@negocio.com" }), { email: "ana@negocio.com" });
  assertEquals(draftReach({ phone: "512555014299", email: "" }), {});
});

Deno.test("REQ-1188 isLeftDraft — left means: not sent, the team not told, a way to reach the person, and ten minutes untouched", () => {
  const d = draft({ step: 4, name: "Ana", phone: "(512) 555-0142" });
  const t0 = Date.parse(T0);
  assertEquals(DRAFT_IDLE_MS, 10 * 60 * 1000);
  assertEquals(isLeftDraft(d, t0 + DRAFT_IDLE_MS - 1), false, "still typing, for all we know");
  assertEquals(isLeftDraft(d, t0 + DRAFT_IDLE_MS), true);
  assertEquals(isLeftDraft({ ...d, sentAt: at(1) }, t0 + DRAFT_IDLE_MS), false, "it was sent");
  assertEquals(isLeftDraft({ ...d, alertedAt: at(11) }, t0 + 3 * DRAFT_IDLE_MS), false, "the team was told");
  assertEquals(isLeftDraft(draft({ step: 4, name: "Ana", phone: "512" }), t0 + 3 * DRAFT_IDLE_MS), false, "nothing to reach her on");
  assertEquals(isLeftDraft(draft({ step: 2, role: "owner" }), t0 + 3 * DRAFT_IDLE_MS), false, "an answer alone reaches nobody");
});

Deno.test("REQ-1188 draftStop — where the person stopped, as the team reads it: the question, or on the last step which fields were filled", () => {
  assertEquals(DRAFT_STEPS, 4);
  assertEquals(draftStop(draft({ step: 1, role: "owner" })), "question 1 (role)");
  assertEquals(draftStop(draft({ step: 2, role: "owner" })), "question 2 (trade)");
  assertEquals(draftStop(draft({ step: 3, role: "owner", trade: "hvac" })), "question 3 (when)");
  assertEquals(draftStop(draft({ step: 4, role: "owner", trade: "hvac", timing: "week" })), "the contact details: nothing filled");
  assertEquals(draftStop(draft({ step: 4, name: "Ana", phone: "5125550142" })), "the contact details: name, phone filled; business, email empty");
  assertEquals(draftStop(draft({ step: 4, name: "Ana", business: "Ana LLC", phone: "5125550142", email: "a@b.co" })), "the contact details: everything filled, not sent");
  // the furthest step, not the one on view: she went back to change an answer
  const back = mergeLeadDraft(draft({ step: 4, name: "Ana" }), save({ step: 2, name: "Ana" }), at(1));
  assertEquals(draftStop(back), "the contact details: name filled; business, phone, email empty");
});

Deno.test("REQ-1188 draftFunnel — how many got how far: every question, the contact step, every field, reachable, sent", () => {
  const drafts: LeadDraft[] = [
    draft({ step: 1, role: "owner" }),
    draft({ step: 2, role: "owner", trade: "hvac" }),
    draft({ step: 4, role: "owner", trade: "hvac", timing: "week" }),
    draft({ step: 4, role: "owner", trade: "hvac", timing: "week", name: "Ana", phone: "5125550142" }),
    { ...draft({ step: 4, role: "admin", trade: "other", timing: "info", name: "Leo", business: "Leo LLC", phone: "5125550143", email: "leo@leo.co" }), sentAt: at(3) },
  ];
  assertEquals(draftFunnel(drafts), { started: 5, role: 5, trade: 4, timing: 3, contact: 3, name: 2, business: 1, phone: 2, email: 1, reachable: 2, sent: 1 });
  assertEquals(draftFunnel([]).started, 0);
});

Deno.test("REQ-1188 leadDraftTeamEmail — the team reads who, how to reach them, what they answered and where they stopped; it says the form was not sent and that the person is called, never texted", () => {
  const d = mergeLeadDraft(null, save({ step: 4, role: "owner", trade: "roofing", timing: "week", name: "Luis <Ortega>", business: "Techos Ortega", phone: "(512) 555-0142", email: "luis@" }), "2026-12-02T02:42:00.000Z");
  const mail = leadDraftTeamEmail(d);
  assertEquals(mail.subject, "[assist · not sent] Luis <Ortega> · Techos Ortega — stopped at the contact details: everything filled, not sent");
  assertMatch(mail.htmlBody, /<h2>A Monster Assist demo request was started on \/landing4\?ad=video1 and not sent<\/h2>/);
  assertMatch(mail.htmlBody, /The form was not sent\.<\/strong> The person agreed to nothing .* so call them; do not text\./);
  assertMatch(mail.htmlBody, /Stopped at:<\/strong> the contact details: everything filled, not sent/);
  assertMatch(mail.htmlBody, /Name:<\/strong> Luis &lt;Ortega&gt;/);
  assertMatch(mail.htmlBody, /Business:<\/strong> Techos Ortega/);
  assertMatch(mail.htmlBody, /Phone:<\/strong> \(512\) 555-0142 \(\+15125550142\)/);
  assertMatch(mail.htmlBody, /Email:<\/strong> luis@ \(not a full address\)/);
  assertMatch(mail.htmlBody, /Role in the business:<\/strong> Owner or co-owner/);
  assertMatch(mail.htmlBody, /What the business does:<\/strong> Roofing/);
  assertMatch(mail.htmlBody, /Next quote or invoice:<\/strong> This week/);
  assertMatch(mail.htmlBody, /Language:<\/strong> Spanish/);
  assertMatch(mail.htmlBody, /Started:<\/strong> Dec 1, 9:42 PM Eastern/);
  assertNotMatch(mail.htmlBody, /Consent/);
  // a draft with only an address, stopped early: no name, the answers it never gave say so
  const thin = leadDraftTeamEmail(mergeLeadDraft(null, leadDraftSaveOf({ id: ID, step: 4, email: "ana@negocio.com" })!, T0));
  assertEquals(thin.subject, "[assist · not sent] No name — stopped at the contact details: email filled; name, business, phone empty");
  assertMatch(thin.htmlBody, /<h2>A Monster Assist demo request was started and not sent<\/h2>/);
  assertMatch(thin.htmlBody, /Role in the business:<\/strong> not answered/);
  assertMatch(thin.htmlBody, /Phone:<\/strong> —/);
  assertEquals(easternTime("not a date"), "not a date");
});

// REQ-1285 — the meeting notes of 2026-12-16: the box beside Other, "so visitors can type in a
// description of their business". An unsent form tells the team what was typed there too.
Deno.test("REQ-1285 leadDraftSaveOf + leadDraftTeamEmail — what was typed beside Other is kept with the draft, beside Other only, and the team's email about an unsent form says it", () => {
  const s = save({ step: 4, role: "owner", trade: "other", tradeOther: "  Impuestos y   notaría ", name: "Ana", phone: "(512) 555-0142" });
  assertEquals([s.trade, s.tradeOther], ["other", "Impuestos y notaría"]);
  assertEquals("tradeOther" in save({ step: 2, trade: "plumbing", tradeOther: "Impuestos" }), false);
  assertEquals("tradeOther" in save({ step: 2, trade: "other" }), false);
  const kept = mergeLeadDraft(null, s, T0);
  assertEquals(kept.tradeOther, "Impuestos y notaría");
  assertMatch(leadDraftTeamEmail(kept).htmlBody, /What the business does:<\/strong> Other — Impuestos y notaría<\/p>/);
  // the person went back and picked a trade: the next save has none, and neither has the draft
  const changed = mergeLeadDraft(kept, save({ step: 2, trade: "roofing" }), T0);
  assertEquals("tradeOther" in changed, false);
  assertMatch(leadDraftTeamEmail(changed).htmlBody, /What the business does:<\/strong> Roofing<\/p>/);
});
