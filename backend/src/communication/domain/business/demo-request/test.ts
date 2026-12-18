/**
 * REQ-108 — Raphael, 2026-10-21, the launch checklist: "Visitors must select a specific day and
 * time, rather than a morning or afternoon window. Offer available times between 8 a.m. and
 * 8 p.m. Eastern Time. Do not allow same-day bookings. The earliest available date must be
 * tomorrow. Collect their name, phone number, and email address. … Ensure the team receives all
 * submitted information, including the selected demo date and time." The parser reads the page's
 * POST strictly: a name, a cell, an email, a day from tomorrow (Eastern) within the window, a time
 * the page offers, the consent (never optional); from the booking come the two messages — the text
 * to the person, the booking to the team with the date and the time on it. REQ-090's call with
 * just a cell is gone: the card books a demo, nothing else.
 */
import { assertEquals, assertMatch, assertThrows } from "#std/assert";
import {
  DEMO_DAY_WINDOW,
  DEMO_TIMES,
  demoTimeLabel,
  upcomingDemoDays,
} from "#demo-booking/mod.ts";
import {
  demoConfirmationSms,
  demoDayLabel,
  DemoRequestInvalid,
  demoSummary,
  demoTeamEmail,
  parseDemoRequest,
} from "./mod.ts";
import { ASSIST_ROLES, ASSIST_TIMINGS, ASSIST_TRADES, assistLeadFit } from "#assist-lead/mod.ts";

/** 11 AM Eastern on Sunday 18 Oct 2026 */
const NOW = new Date("2026-10-18T15:00:00Z");
const demo = {
  name: "  José García ",
  phone: "(512) 555-0199",
  email: "jose@tunegocio.com",
  day: "2026-10-20",
  time: "10:30",
  lang: "es",
  consent: true,
};
const field = (input: unknown, now: Date = NOW) =>
  assertThrows(() => parseDemoRequest(input, now), DemoRequestInvalid).field;

Deno.test("REQ-108 parseDemoRequest — a booking is normalised: E.164 phone, trimmed name, the email, the day, the time, the language, the consent", () => {
  assertEquals(parseDemoRequest(demo, NOW), {
    mode: "demo",
    name: "José García",
    phone: "+15125550199",
    email: "jose@tunegocio.com",
    day: "2026-10-20",
    time: "10:30",
    lang: "es",
    consent: true,
  });
});

Deno.test("REQ-108 parseDemoRequest — the name, the cell and the email are all collected: each is refused by name when missing or malformed", () => {
  assertEquals(field({ ...demo, name: "   " }), "name");
  assertEquals(field({ ...demo, name: "x".repeat(121) }), "name");
  assertEquals(field({ ...demo, phone: "12345" }), "phone");
  assertEquals(field({ ...demo, phone: "" }), "phone");
  assertEquals(field({ ...demo, email: "" }), "email"); // collected, never optional
  assertEquals(field({ ...demo, email: "not-an-email" }), "email");
  assertEquals(field({ ...demo, lang: "fr" }), "lang");
  assertEquals(field("nope"), "body");
  assertEquals(field({}), "consent");
});

Deno.test("REQ-108 parseDemoRequest — the consent box is the one field never optional: unticked, absent or anything but true is refused by name", () => {
  assertEquals(field({ ...demo, consent: false }), "consent");
  assertEquals(field({ ...demo, consent: undefined }), "consent");
  assertEquals(field({ ...demo, consent: "true" }), "consent");
  assertEquals(field({ ...demo, consent: 1 }), "consent");
});

Deno.test("REQ-108 parseDemoRequest — no same-day booking: today (Eastern) is refused and tomorrow is the earliest, even late in the Eastern evening; the window's last day is a booking and the day after is refused", () => {
  assertEquals(field({ ...demo, day: "2026-10-18" }), "day"); // today
  assertEquals(field({ ...demo, day: "2026-10-17" }), "day"); // yesterday
  assertEquals(parseDemoRequest({ ...demo, day: "2026-10-19" }, NOW).day, "2026-10-19"); // tomorrow
  // 11:30 PM Eastern on the 18th is already the 19th in UTC: still today in Eastern, so still refused
  const lateEvening = new Date("2026-10-19T03:30:00Z");
  assertEquals(field({ ...demo, day: "2026-10-18" }, lateEvening), "day");
  assertEquals(parseDemoRequest({ ...demo, day: "2026-10-19" }, lateEvening).day, "2026-10-19");
  assertEquals(field({ ...demo, day: "" }), "day");
  assertEquals(field({ ...demo, day: "20/10/2026" }), "day");
  assertEquals(field({ ...demo, day: "2026-02-30" }), "day");
  // the page's days are the backend's: from tomorrow, DEMO_DAY_WINDOW of them (REQ-102)
  const offered = upcomingDemoDays("es", NOW);
  assertEquals(offered.length, DEMO_DAY_WINDOW);
  assertEquals(offered[0].iso, "2026-10-19", "the first day offered is tomorrow, Eastern");
  const sixth = offered[5].iso;
  assertEquals(parseDemoRequest({ ...demo, day: sixth }, NOW).day, sixth);
  const last = offered[offered.length - 1].iso;
  assertEquals(parseDemoRequest({ ...demo, day: last }, NOW).day, last);
  const after = new Date(Date.parse(last) + 86_400_000).toISOString().slice(0, 10);
  assertEquals(field({ ...demo, day: after }), "day");
});

Deno.test("REQ-108 parseDemoRequest — the time is one the page offers: 8:00 AM to 7:30 PM Eastern, every half hour; anything else is refused by name", () => {
  assertEquals(DEMO_TIMES.length, 24);
  assertEquals(DEMO_TIMES[0], { id: "08:00", label: "8:00 AM" });
  assertEquals(DEMO_TIMES[1], { id: "08:30", label: "8:30 AM" });
  assertEquals(DEMO_TIMES[8], { id: "12:00", label: "12:00 PM" });
  assertEquals(DEMO_TIMES[9], { id: "12:30", label: "12:30 PM" });
  assertEquals(DEMO_TIMES[23], { id: "19:30", label: "7:30 PM" });
  for (const t of DEMO_TIMES) assertEquals(parseDemoRequest({ ...demo, time: t.id }, NOW).time, t.id);
  assertEquals(field({ ...demo, time: "" }), "time");
  assertEquals(field({ ...demo, time: "morning" }), "time"); // the old windows are no time
  assertEquals(field({ ...demo, time: "07:30" }), "time"); // before 8 AM
  assertEquals(field({ ...demo, time: "20:00" }), "time"); // 8 PM is the close, not a start
  assertEquals(field({ ...demo, time: "10:15" }), "time"); // between the half hours
  assertEquals(field({ ...demo, time: "10:30 AM" }), "time"); // the id is HH:MM, Eastern
  // a demo with no email is asked for it (a call with just a cell is a booking again — REQ-117, below)
  assertEquals(field({ ...demo, email: "", day: "", time: "" }), "email");
});

Deno.test("REQ-108 demoTimeLabel + demoDayLabel — the time and the day as the page and the messages show them, in either language", () => {
  assertEquals(demoTimeLabel("10:30", "es"), "10:30 AM (hora del Este)");
  assertEquals(demoTimeLabel("19:30", "en"), "7:30 PM (Eastern)");
  assertEquals(demoTimeLabel("12:00", "en"), "12:00 PM (Eastern)");
  assertEquals(demoDayLabel("2026-10-17", "es"), "Sáb 17 Oct");
  assertEquals(demoDayLabel("2026-10-17", "en"), "Sat 17 Oct");
  assertEquals(demoDayLabel("2026-12-01", "es"), "Mar 1 Dic");
});

Deno.test("REQ-108 demoSummary + demoConfirmationSms — the booking names the day and the time; the text goes to the person in their language, by name, with the support number", () => {
  assertEquals(
    demoSummary(parseDemoRequest(demo, NOW)),
    "Demo de 15 min · Mar 20 Oct · 10:30 AM (hora del Este)",
  );
  assertEquals(
    demoSummary(parseDemoRequest({ ...demo, lang: "en", time: "19:30" }, NOW)),
    "15-min demo · Tue 20 Oct · 7:30 PM (Eastern)",
  );
  const es = demoConfirmationSms(parseDemoRequest(demo, NOW));
  assertMatch(
    es,
    /^DocuMonster: ¡listo, José García! Te llamamos — Demo de 15 min · Mar 20 Oct · 10:30 AM \(hora del Este\)\./,
  );
  assertMatch(es, /855-362-8666/);
  const en = demoConfirmationSms(parseDemoRequest({ ...demo, lang: "en" }, NOW));
  assertMatch(
    en,
    /^DocuMonster: you're booked, José García! We'll call you — 15-min demo · Tue 20 Oct · 10:30 AM \(Eastern\)\./,
  );
  assertMatch(en, /855-362-8666/);
});

Deno.test("REQ-108 demoTeamEmail — the team's email carries every field of the booking, escaped, the date and the time on it, the consent on record", () => {
  const mail = demoTeamEmail(
    parseDemoRequest({ ...demo, name: "José <García>", time: "14:00" }, NOW),
  );
  assertMatch(mail.subject, /^\[demo\] José <García> — 2026-10-20 2:00 PM Eastern$/);
  assertMatch(mail.htmlBody, /15-min demo/);
  assertMatch(mail.htmlBody, /When:<\/strong> Tue 20 Oct \(2026-10-20\) · 2:00 PM Eastern/);
  assertMatch(mail.htmlBody, /Name:<\/strong> José &lt;García&gt;/);
  assertMatch(mail.htmlBody, /Phone:<\/strong> \+15125550199/);
  assertMatch(mail.htmlBody, /Email:<\/strong> jose@tunegocio\.com/);
  assertMatch(mail.htmlBody, /Consent:<\/strong> yes/);
  assertMatch(mail.htmlBody, /Language:<\/strong> Spanish/);
});

// REQ-117 — Raphael, 2026-10-21, on the pinned /landing2: "no where is the fucking component that
// was there before?" and "call me should be there but clicking the button then implements what we
// asked for." REQ-108 had taken "replace the current callback wording" for "remove the callback":
// the call with just a cell (REQ-090) is back beside the day-and-time booking.
const call = { mode: "call", name: "", phone: "(512) 555-0199", email: "", day: "", time: "", lang: "en", consent: true };

Deno.test("REQ-117 parseDemoRequest — Call me is back: a call with just a cell is a booking as soon as possible — no name, no email, no day, no time; a demo is the day and the time (REQ-108), its mode absent or demo; anything else is refused by name", () => {
  assertEquals(parseDemoRequest(call, NOW), { mode: "call", name: "", phone: "+15125550199", email: "", day: "", time: "", lang: "en", consent: true });
  assertEquals(parseDemoRequest({ mode: "call", phone: "(512) 555-0199", consent: true }, NOW).mode, "call");
  assertEquals(parseDemoRequest(demo, NOW).mode, "demo");
  assertEquals(parseDemoRequest({ ...demo, mode: "demo" }, NOW).mode, "demo");
  assertEquals(field({ ...demo, mode: "visit" }), "mode");
  // a call carries no day and no time; its cell and its consent are still the law
  assertEquals(field({ ...call, day: "2026-10-20" }), "day");
  assertEquals(field({ ...call, time: "10:30" }), "time");
  assertEquals(field({ ...call, phone: "" }), "phone");
  assertEquals(field({ ...call, phone: "555" }), "phone");
  assertEquals(field({ ...call, consent: false }), "consent");
  // a demo still needs every field (REQ-108)
  assertEquals(field({ ...demo, mode: "demo", name: "" }), "name");
  assertEquals(field({ ...demo, mode: "demo", email: "" }), "email");
});

Deno.test("REQ-117 demoSummary + demoConfirmationSms + demoTeamEmail — a call says as soon as possible, in both languages, with no name; the team's subject is [call]; a demo's is [demo] with the day and the time", () => {
  assertEquals(demoSummary(parseDemoRequest(call, NOW)), "Phone call · as soon as possible");
  assertEquals(demoSummary(parseDemoRequest({ ...call, lang: "es" }, NOW)), "Llamada · lo antes posible");
  assertMatch(demoConfirmationSms(parseDemoRequest(call, NOW)), /^DocuMonster: you're booked! We'll call you — Phone call · as soon as possible\. Changes\?/);
  assertMatch(demoConfirmationSms(parseDemoRequest({ ...call, lang: "es" }, NOW)), /^DocuMonster: ¡listo! Te llamamos — Llamada · lo antes posible\. ¿Cambios\?/);
  const mail = demoTeamEmail(parseDemoRequest(call, NOW));
  assertEquals(mail.subject, "[call] +15125550199 — as soon as possible");
  assertMatch(mail.htmlBody, /<h2>New Phone call request<\/h2>/); // REQ-211 — the page is named only when the post said it
  assertMatch(mail.htmlBody, /When:<\/strong> as soon as possible/);
  assertMatch(mail.htmlBody, /Name:<\/strong> —/);
  assertMatch(mail.htmlBody, /Email:<\/strong> —/);
  assertMatch(mail.htmlBody, /Phone:<\/strong> \+15125550199/);
  assertMatch(mail.htmlBody, /Consent:<\/strong> yes/);
  assertMatch(demoTeamEmail(parseDemoRequest(demo, NOW)).subject, /^\[demo\] José García — 2026-10-20 10:30 AM Eastern$/);
});

// REQ-211 — Raphael, 2026-11-06: "There is something that says what landing page it is coming
// from?" — the booking carries the page it was made on and the ad that brought the person, and
// the team's email names them; junk in those two fields is dropped, never a refused booking.
Deno.test("REQ-211 parseDemoRequest — the page and the ad ride with the booking; junk is dropped, the booking stands", () => {
  const req = parseDemoRequest({ ...demo, page: "/landing5", ad: "Cumple" }, NOW);
  assertEquals(req.origin, { page: "/landing5", ad: "cumple" });
  assertEquals(parseDemoRequest({ ...demo, page: "/landing2" }, NOW).origin, { page: "/landing2" });
  assertEquals(parseDemoRequest(demo, NOW).origin, undefined, "a post without them: no origin, as before");
  assertEquals(parseDemoRequest({ ...demo, page: "javascript:alert(1)", ad: "<b>" }, NOW).origin, undefined, "junk is dropped");
  const call = parseDemoRequest({ mode: "call", phone: "(512) 555-0199", consent: true, page: "/landing5", ad: "sabado" }, NOW);
  assertEquals([call.mode, call.origin], ["call", { page: "/landing5", ad: "sabado" }]);
});

Deno.test("REQ-211 demoTeamEmail — the heading and a Page row name the page and the ad; without them the row says —", () => {
  const withPage = demoTeamEmail(parseDemoRequest({ ...demo, page: "/landing5", ad: "cumple" }, NOW));
  assertMatch(withPage.htmlBody, /<h2>New 15-min demo request from \/landing5\?ad=cumple<\/h2>/);
  assertMatch(withPage.htmlBody, /Page:<\/strong> \/landing5\?ad=cumple/);
  const call = demoTeamEmail(parseDemoRequest({ mode: "call", phone: "(512) 555-0199", consent: true, page: "/landing2" }, NOW));
  assertMatch(call.htmlBody, /<h2>New Phone call request from \/landing2<\/h2>/);
  const none = demoTeamEmail(parseDemoRequest(demo, NOW));
  assertMatch(none.htmlBody, /<h2>New 15-min demo request<\/h2>/, "no page known: no page named");
  assertMatch(none.htmlBody, /Page:<\/strong> —/);
});

// REQ-1172 — Raphael, 2026-11-25: "Look at the DocuMonster Creative November twenty twenty six PDF
// There are some changes that we need to make to landing page." The brief's lead form: "3 QUESTIONS
// BEFORE CONTACT DETAILS TO QUALIFY LEAD", then "Collect name, business name, phone number, and
// email. Do not require a corporate email domain." /landing4 posts it as mode "assist".
const assist = {
  mode: "assist",
  name: " José García ",
  business: " Pinturas García LLC ",
  phone: "(512) 555-0199",
  email: "jose.garcia@gmail.com",
  day: "",
  time: "",
  lang: "es",
  consent: true,
  role: "owner",
  trade: "remodeling",
  timing: "week",
};

Deno.test("REQ-1172 parseDemoRequest — a Monster Assist demo request is the name, the business, the cell, the email and the three answers, with no day and no time; any email domain is taken", () => {
  assertEquals(parseDemoRequest(assist, NOW), {
    mode: "assist",
    name: "José García",
    phone: "+15125550199",
    email: "jose.garcia@gmail.com", // "Do not require a corporate email domain."
    day: "",
    time: "",
    lang: "es",
    consent: true,
    business: "Pinturas García LLC",
    qualify: { role: "owner", trade: "remodeling", timing: "week" },
  });
  // every option the brief lists is an answer
  for (const role of ASSIST_ROLES) assertEquals(parseDemoRequest({ ...assist, role }, NOW).qualify?.role, role);
  for (const trade of ASSIST_TRADES) assertEquals(parseDemoRequest({ ...assist, trade }, NOW).qualify?.trade, trade);
  for (const timing of ASSIST_TIMINGS) assertEquals(parseDemoRequest({ ...assist, timing }, NOW).qualify?.timing, timing);
  assertEquals([ASSIST_ROLES.length, ASSIST_TRADES.length, ASSIST_TIMINGS.length], [3, 12, 4], "the brief's three roles and four timings; the trades are a dozen (REQ-1185)");
  // REQ-1183 — the trade question lists the whole field, not the painting campaign's three trades;
  // REQ-1185 — one button a trade, in the order Hans named them
  assertEquals([...ASSIST_TRADES], ["hvac", "plumbing", "electrical", "mechanical", "framing", "painting", "landscaping", "cleaning", "roofing", "flooring", "remodeling", "other"]);
  // a demo and a call are what they were: no business, no answers on them
  assertEquals(parseDemoRequest({ ...demo, business: "X", role: "owner" }, NOW).qualify, undefined);
  assertEquals(parseDemoRequest({ ...demo, business: "X" }, NOW).business, undefined);
});

Deno.test("REQ-1172 parseDemoRequest — each of the four details and each of the three answers is collected: refused by name when missing or not one of the options; an assist request carries no day and no time; the consent is still the law", () => {
  assertEquals(field({ ...assist, name: "  " }), "name");
  assertEquals(field({ ...assist, business: "  " }), "business");
  assertEquals(field({ ...assist, business: undefined }), "business");
  assertEquals(field({ ...assist, business: "x".repeat(121) }), "business");
  assertEquals(field({ ...assist, phone: "555" }), "phone");
  assertEquals(field({ ...assist, email: "" }), "email");
  assertEquals(field({ ...assist, email: "not-an-email" }), "email");
  assertEquals(field({ ...assist, role: undefined }), "role");
  assertEquals(field({ ...assist, role: "ceo" }), "role");
  assertEquals(field({ ...assist, trade: "" }), "trade");
  assertEquals(field({ ...assist, trade: "carpentry" }), "trade");
  assertEquals(field({ ...assist, timing: undefined }), "timing");
  assertEquals(field({ ...assist, timing: "tomorrow" }), "timing");
  assertEquals(field({ ...assist, day: "2026-10-20" }), "day");
  assertEquals(field({ ...assist, time: "10:30" }), "time");
  assertEquals(field({ ...assist, consent: false }), "consent");
});

Deno.test("REQ-1172 / REQ-1183 assistLeadFit — the form's fit is an owner or an administrator and a document needed within 30 days; anything else is no, with every reason named; what the business does never counts against it", () => {
  assertEquals(assistLeadFit({ role: "owner", trade: "remodeling", timing: "week" }), { fit: true, misses: [] });
  assertEquals(assistLeadFit({ role: "admin", trade: "landscaping", timing: "month" }).fit, true);
  assertEquals(assistLeadFit({ role: "admin", trade: "plumbing", timing: "week" }).fit, true);
  // REQ-1183 — "we need to make it generic": a business of another trade is as much a lead as a painter
  assertEquals(assistLeadFit({ role: "owner", trade: "other", timing: "week" }), { fit: true, misses: [] });
  assertEquals(assistLeadFit({ role: "other", trade: "remodeling", timing: "week" }).misses, ["not an owner or administrator"]);
  assertEquals(assistLeadFit({ role: "owner", trade: "remodeling", timing: "later" }).misses, ["no document needed in the next 30 days"]);
  const none = assistLeadFit({ role: "other", trade: "other", timing: "info" });
  assertEquals([none.fit, none.misses], [false, ["not an owner or administrator", "no document needed in the next 30 days"]]);
});

// REQ-1183 — Raphael, 2026-12-01: "landing 4 is currently for painters etc... we need to make it
// generic." REQ-1185 — Hans, 2026-11-28: "it should probably just have a bunch of trades there …
// it's just buttons." A page opened before the release still posts the options the question had.
Deno.test("REQ-1185 parseDemoRequest — every trade is an option by its own name; yesterday's grouped option (construction) from a tab left open is taken and read as remodeling; anything that never was an option is refused by name", () => {
  for (const trade of ["hvac", "plumbing", "electrical", "mechanical", "framing", "painting", "landscaping", "cleaning", "roofing", "flooring", "remodeling", "other"]) {
    assertEquals(parseDemoRequest({ ...assist, trade }, NOW).qualify?.trade, trade, trade);
  }
  assertEquals(parseDemoRequest({ ...assist, trade: "construction" }, NOW).qualify?.trade, "remodeling");
  assertEquals(field({ ...assist, trade: "carpentry" }), "trade");
  assertEquals(field({ ...assist, trade: "toString" }), "trade");
  assertEquals(field({ ...assist, trade: "constructor" }), "trade");
  // the old option is the trade question's only: no other question takes it
  assertEquals(field({ ...assist, role: "construction" }), "role");
  assertEquals(field({ ...assist, timing: "construction" }), "timing");
});

Deno.test("REQ-1183 / REQ-1185 demoTeamEmail — the team reads what the business does as the trade's own name, and a business of another service is a fit when the person and the 30 days are", () => {
  const said = (trade: string) => demoTeamEmail(parseDemoRequest({ ...assist, trade }, NOW));
  assertMatch(said("hvac").htmlBody, /What the business does:<\/strong> HVAC<\/p>/);
  assertMatch(said("roofing").htmlBody, /What the business does:<\/strong> Roofing<\/p>/);
  assertMatch(said("landscaping").htmlBody, /What the business does:<\/strong> Landscaping<\/p>/);
  const other = said("other");
  assertMatch(other.htmlBody, /What the business does:<\/strong> Other<\/p>/);
  assertEquals(other.subject, "[assist] José García · Pinturas García LLC — form fit: yes");
  assertMatch(other.htmlBody, /Form fit:<\/strong> yes — follow-up confirms it/);
  // yesterday's page's answer, from a tab left open: the trade that holds it now
  assertMatch(said("construction").htmlBody, /What the business does:<\/strong> Remodeling<\/p>/);
});

Deno.test("REQ-1172 demoTeamEmail — an assist request reaches the team with the business, the three answers in English, the form's fit and the page and ad it came from; nothing on it is scheduled", () => {
  const mail = demoTeamEmail(parseDemoRequest({ ...assist, business: "Pinturas <García>", page: "/landing4", ad: "Video1" }, NOW));
  assertEquals(mail.subject, "[assist] José García · Pinturas <García> — form fit: yes");
  assertMatch(mail.htmlBody, /<h2>New Monster Assist demo request from \/landing4\?ad=video1<\/h2>/);
  assertMatch(mail.htmlBody, /Page:<\/strong> \/landing4\?ad=video1/);
  assertMatch(mail.htmlBody, /When:<\/strong> not scheduled — the team contacts them/);
  assertMatch(mail.htmlBody, /Name:<\/strong> José García/);
  assertMatch(mail.htmlBody, /Business:<\/strong> Pinturas &lt;García&gt;/);
  assertMatch(mail.htmlBody, /Phone:<\/strong> \+15125550199/);
  assertMatch(mail.htmlBody, /Email:<\/strong> jose\.garcia@gmail\.com/);
  assertMatch(mail.htmlBody, /Role in the business:<\/strong> Owner or co-owner/);
  assertMatch(mail.htmlBody, /What the business does:<\/strong> Remodeling/);
  assertMatch(mail.htmlBody, /Next quote or invoice:<\/strong> This week/);
  assertMatch(mail.htmlBody, /Form fit:<\/strong> yes — follow-up confirms it/);
  assertMatch(mail.htmlBody, /Consent:<\/strong> yes/);
  assertMatch(mail.htmlBody, /Language:<\/strong> Spanish/);
  // not a fit: the subject and the row say so, with the reasons
  const off = demoTeamEmail(parseDemoRequest({ ...assist, role: "other", timing: "info" }, NOW));
  assertEquals(off.subject, "[assist] José García · Pinturas García LLC — form fit: no");
  assertMatch(off.htmlBody, /Role in the business:<\/strong> Another role/);
  assertMatch(off.htmlBody, /Next quote or invoice:<\/strong> Only looking for information/);
  assertMatch(off.htmlBody, /Form fit:<\/strong> no — not an owner or administrator; no document needed in the next 30 days/);
  // a demo's and a call's email carry none of these rows
  assertEquals(/Business:|Form fit:/.test(demoTeamEmail(parseDemoRequest(demo, NOW)).htmlBody), false);
});

Deno.test("REQ-1172 demoSummary + demoConfirmationSms — the person is thanked in their language, by name, and told the team will contact them; no day, no time and no turnaround is promised", () => {
  const es = parseDemoRequest(assist, NOW);
  const en = parseDemoRequest({ ...assist, lang: "en" }, NOW);
  assertEquals(demoSummary(es), "Demostración de Monster Assist · nuestro equipo te contactará");
  assertEquals(demoSummary(en), "Monster Assist demo · our team will contact you");
  assertMatch(demoConfirmationSms(es), /^DocuMonster: gracias por tu interés en Monster Assist, José García\. Nuestro equipo te contactará para mostrarte cómo funciona el servicio\. ¿Preguntas\? Llámanos o escríbenos al /);
  assertMatch(demoConfirmationSms(en), /^DocuMonster: thank you for your interest in Monster Assist, José García\. Our team will contact you to show you how the service works\. Questions\? Call or text us at /);
  for (const sms of [demoConfirmationSms(es), demoConfirmationSms(en)]) {
    assertEquals(/hoy|today|lo antes posible|as soon as possible|minut/i.test(sms), false, "no turnaround is promised");
  }
});

// REQ-1285 — the meeting notes of 2026-12-16: "Fix the missing input box: for the other option on
// the website's qualifying questions so visitors can type in a description of their business."
Deno.test("REQ-1285 parseDemoRequest + demoTeamEmail — what a person typed beside Other rides with the request, read leniently, and the team reads it beside Other; no other trade carries it and nothing typed there ever refuses a request", () => {
  const typed = parseDemoRequest({ ...assist, trade: "other", tradeOther: "  Impuestos y   notaría " }, NOW);
  assertEquals(typed.qualify?.trade, "other");
  assertEquals(typed.tradeOther, "Impuestos y notaría");
  assertMatch(demoTeamEmail(typed).htmlBody, /What the business does:<\/strong> Other — Impuestos y notaría<\/p>/);
  // it is a person's own words: escaped like every other field
  const tag = demoTeamEmail(parseDemoRequest({ ...assist, trade: "other", tradeOther: "<b>Tax</b> & notary" }, NOW)).htmlBody;
  assertMatch(tag, /What the business does:<\/strong> Other — &lt;b&gt;Tax&lt;\/b&gt; &amp; notary<\/p>/);
  // nothing typed: Other, as before
  const bare = parseDemoRequest({ ...assist, trade: "other" }, NOW);
  assertEquals("tradeOther" in bare, false);
  assertMatch(demoTeamEmail(bare).htmlBody, /What the business does:<\/strong> Other<\/p>/);
  assertEquals("tradeOther" in parseDemoRequest({ ...assist, trade: "other", tradeOther: "   " }, NOW), false);
  // a trade of its own: the box was not on view, so what a stale page posts is dropped
  const roofer = parseDemoRequest({ ...assist, trade: "roofing", tradeOther: "Impuestos" }, NOW);
  assertEquals("tradeOther" in roofer, false);
  assertMatch(demoTeamEmail(roofer).htmlBody, /What the business does:<\/strong> Roofing<\/p>/);
  // never a reason to refuse: too long is cut, what is not text is dropped
  assertEquals(parseDemoRequest({ ...assist, trade: "other", tradeOther: "a".repeat(300) }, NOW).tradeOther, "a".repeat(80));
  assertEquals("tradeOther" in parseDemoRequest({ ...assist, trade: "other", tradeOther: 7 }, NOW), false);
  // a demo and a call never carry it
  assertEquals("tradeOther" in parseDemoRequest({ mode: "call", phone: "(512) 555-0100", consent: true, tradeOther: "x" }, NOW), false);
});
