/**
 * REQ-090/108 — "the backend takes that booking and keeps the consent on record": the demo card on
 * /landing2 posts to POST /demo-request — a demo on a specific day and time, with the name, the
 * cell and the email (REQ-108: the call with just a cell is gone) — and a booking is three things
 * at once: the team's inbox gets it with the date, the time and the consent on record, the person
 * gets the text the page promised ("Te confirmamos por texto"), and the phone is a CRM lead
 * (REQ-060/072, carried by the outbox). A booking without the ticked box is refused and nothing is
 * sent. This drives the controller with capturing collaborators in every seat — the int lane runs
 * in one process, so nothing here touches the env.
 */
import "#reflect-metadata";
import { assertEquals, assertMatch } from "#std/assert";
import type { ExecutionContext } from "#danet/core";
import { DemoRequestController } from "./mod.ts";
import type {
  EmailService,
  SendEmailInput,
  SendEmailResult,
} from "@communication/domain/data/email-service/mod.ts";
import type {
  SendSmsInput,
  SendSmsResult,
  SmsService,
} from "@users/domain/data/sms/mod.ts";
import type { CrmLeadCapture } from "@users/domain/coordinators/crm-lead-capture/mod.ts";
import type { RateLimiter } from "@core/data/rate-limit/mod.ts";
import type { LeadDrafts } from "@communication/domain/coordinators/lead-drafts/mod.ts";
import { upcomingDemoDays } from "#demo-booking/mod.ts";
import type {
  CapiLeadInput,
  CapiResult,
  MetaCapi,
} from "@communication/domain/data/meta-capi/mod.ts";
import { leadEvent } from "#meta-pixel/pixel.ts";

class CapturingInbox {
  sent: SendEmailInput[] = [];
  send(input: SendEmailInput): Promise<SendEmailResult> {
    this.sent.push(input);
    return Promise.resolve({ ok: true, messageId: `m-${this.sent.length}` });
  }
}
class CapturingPhone {
  sent: SendSmsInput[] = [];
  send(input: SendSmsInput): Promise<SendSmsResult> {
    this.sent.push(input);
    return Promise.resolve({ ok: true, sid: `SM${this.sent.length}` });
  }
}
class CapturingLeads {
  phones: string[] = [];
  enqueue(phone: string): Promise<void> {
    this.phones.push(phone);
    return Promise.resolve();
  }
}
/** REQ-1188 — the drafts' seat: records what a sent request named as its draft */
class SentDrafts {
  ids: unknown[] = [];
  sent(id: unknown): Promise<boolean> {
    this.ids.push(id);
    return Promise.resolve(true);
  }
}
const noDrafts = () => new SentDrafts() as unknown as LeadDrafts;
/** REQ-1211 — Meta's seat: records the conversion the controller reports */
class CapturingCapi {
  leads: CapiLeadInput[] = [];
  answer: CapiResult = { ok: true, mode: "fake" };
  lead(input: CapiLeadInput): Promise<CapiResult> {
    this.leads.push(input);
    return Promise.resolve(this.answer);
  }
}
const noCapi = () => new CapturingCapi() as unknown as MetaCapi;
const openGate = {
  take: () => Promise.resolve({ allowed: true, remaining: 4, resetMs: 0 }),
} as unknown as RateLimiter;
const closedGate = {
  take: () => Promise.resolve({ allowed: false, remaining: 0, resetMs: 1234 }),
} as unknown as RateLimiter;
/** ctx.json(body) is the one thing the controller uses of the context */
function context() {
  return { ctx: { json: (v: unknown) => v } as unknown as ExecutionContext };
}

const tomorrow = () =>
  new Date(Date.now() + 36 * 3600_000).toISOString().slice(0, 10);
const demo = () => ({
  name: "José García",
  phone: "(512) 555-0199",
  email: "jose@tunegocio.com",
  day: tomorrow(),
  time: "10:30",
  lang: "es",
  consent: true,
});

function build(gate = openGate) {
  const inbox = new CapturingInbox();
  const phone = new CapturingPhone();
  const leads = new CapturingLeads();
  const controller = new DemoRequestController(
    inbox as unknown as EmailService,
    phone as unknown as SmsService,
    leads as unknown as CrmLeadCapture,
    gate,
    noDrafts(),
    noCapi(),
  );
  return { inbox, phone, leads, controller };
}
type Reply = Record<string, unknown>;

Deno.test("REQ-108 demo-request int — a demo on a day and a time is a booking: the team's email carries the date, the time and the consent; the person is texted in their language; the phone is a lead; a booking without the ticked box is refused and nothing is sent", async () => {
  // the demo: emailed, texted in Spanish, a lead; the reply says what was done
  {
    const { inbox, phone, leads, controller } = build();
    const res = await controller.submit(
      context().ctx,
      demo(),
    ) as unknown as Reply;
    assertEquals(res.ok, true);
    assertEquals(res.emailed, true);
    assertEquals(res.texted, true);
    assertEquals(res.lead, true);
    assertEquals(res.day, tomorrow());
    assertEquals(res.time, "10:30");
    assertEquals(inbox.sent.length, 1);
    assertMatch(
      inbox.sent[0].subject,
      /^\[demo\] José García — \d{4}-\d{2}-\d{2} 10:30 AM Eastern$/,
    );
    assertMatch(inbox.sent[0].htmlBody ?? "", /\+15125550199/);
    assertMatch(inbox.sent[0].htmlBody ?? "", /jose@tunegocio\.com/);
    assertMatch(inbox.sent[0].htmlBody ?? "", /10:30 AM Eastern/);
    assertMatch(inbox.sent[0].htmlBody ?? "", /Consent:<\/strong> yes/);
    assertEquals(phone.sent.length, 1);
    assertEquals(phone.sent[0].to, "+15125550199");
    assertMatch(phone.sent[0].body, /Demo de 15 min/);
    assertMatch(phone.sent[0].body, /10:30 AM \(hora del Este\)/);
    assertEquals(leads.phones, ["+15125550199"]);
  }
  // no consent: refused by name, nothing sent
  for (
    const body of [{ ...demo(), consent: false }, {
      ...demo(),
      consent: undefined,
    }]
  ) {
    const { inbox, phone, leads, controller } = build();
    const res = await controller.submit(
      context().ctx,
      body,
    ) as unknown as Reply;
    assertEquals(res.ok, false);
    assertEquals(res.reason, "invalid");
    assertEquals(res.field, "consent");
    assertEquals(
      inbox.sent.length + phone.sent.length + leads.phones.length,
      0,
    );
  }
});

Deno.test("REQ-090 demo-request int — a malformed booking is refused by field, in the ok:false envelope the public forms use, and nothing is sent", async () => {
  const { inbox, phone, leads, controller } = build();
  const res = await controller.submit(context().ctx, {
    ...demo(),
    time: "11:00 AM",
  }) as unknown as Reply;
  assertEquals(res.ok, false);
  assertEquals(res.reason, "invalid");
  assertEquals(res.field, "time");
  assertEquals(inbox.sent.length + phone.sent.length + leads.phones.length, 0);
});

Deno.test("REQ-081 demo-request int — a flooded phone is told to wait and nothing is sent", async () => {
  const { inbox, phone, leads, controller } = build(closedGate);
  const res = await controller.submit(
    context().ctx,
    demo(),
  ) as unknown as Reply;
  assertEquals(res.ok, false);
  assertEquals(res.reason, "too_many_attempts");
  assertEquals(res.retryAfterMs, 1234);
  assertEquals(inbox.sent.length + phone.sent.length + leads.phones.length, 0);
});

Deno.test("REQ-081 demo-request int — the team still has the booking when the text cannot go out; the reply says the text did not", async () => {
  const { inbox, phone, leads, controller } = build();
  phone.send = (input: SendSmsInput) => {
    phone.sent.push(input);
    return Promise.resolve({
      ok: false,
      reason: "sms.invalidNumber",
      code: 21211,
    });
  };
  const res = await controller.submit(
    context().ctx,
    demo(),
  ) as unknown as Reply;
  assertEquals(res.ok, true);
  assertEquals(res.emailed, true);
  assertEquals(res.texted, false);
  assertEquals(inbox.sent.length, 1);
  assertEquals(leads.phones.length, 1);
});

/** REQ-102 — the picker slides past its first five days: a day on any page the picker shows is a booking */
Deno.test("REQ-102 demo-request int — a demo on a day beyond the first five — the sixth, and the last day the page offers — is a booking: emailed, texted and a lead, the reply and the team's subject naming that day", async () => {
  const offered = upcomingDemoDays("es");
  for (const day of [offered[5]?.iso, offered[offered.length - 1]?.iso]) {
    const { inbox, phone, leads, controller } = build();
    const res = await controller.submit(context().ctx, {
      ...demo(),
      day,
    }) as unknown as Reply;
    assertEquals(res.ok, true, `${day}: ${JSON.stringify(res)}`);
    assertEquals(res.day, day);
    assertEquals(res.time, "10:30");
    assertEquals(inbox.sent.length, 1);
    assertMatch(inbox.sent[0].subject, new RegExp(`— ${day} 10:30 AM Eastern$`));
    assertEquals(phone.sent.length, 1);
    assertEquals(leads.phones, ["+15125550199"]);
  }
});

// REQ-117 — "call me should be there": the call with just a cell is a booking again, beside the
// day-and-time demo (REQ-108).
const call = () => ({ mode: "call", name: "", phone: "(512) 555-0199", email: "", day: "", time: "", lang: "en", consent: true });

Deno.test("REQ-117 demo-request int — Call me is back: a call with just a cell is a booking as soon as possible — the team's email says [call] and as soon as possible with the consent on record, the person is texted in English, the phone is a lead, and the reply says mode call with no day and no time; a demo still answers mode demo with its day and time", async () => {
  const { inbox, phone, leads, controller } = build();
  const res = await controller.submit(context().ctx, call()) as unknown as Reply;
  assertEquals([res.ok, res.mode, res.day, res.time, res.emailed, res.texted, res.lead], [true, "call", "", "", true, true, true]);
  assertEquals(inbox.sent.length, 1);
  assertMatch(inbox.sent[0].subject, /^\[call\] \+15125550199 — as soon as possible$/);
  assertMatch(inbox.sent[0].htmlBody ?? "", /When:<\/strong> as soon as possible/);
  assertMatch(inbox.sent[0].htmlBody ?? "", /Consent:<\/strong> yes/);
  assertEquals(phone.sent.length, 1);
  assertEquals(phone.sent[0].to, "+15125550199");
  assertMatch(phone.sent[0].body, /Phone call · as soon as possible/);
  assertEquals(leads.phones, ["+15125550199"]);
  const d = await build().controller.submit(context().ctx, demo()) as unknown as Reply;
  assertEquals([d.ok, d.mode, d.day, d.time], [true, "demo", tomorrow(), "10:30"]);
});

// REQ-149 — /landing5's "Need help? We can call you" card: a call as soon as possible WITH a name
// (the mock collects name and cell). The parse already takes a name on a call; this pins what the
// team and the person get when it is there.
Deno.test("REQ-149 demo-request int — a call with a name: the team's subject and email name the person, the text greets them by name, the phone is a lead, and the reply says mode call", async () => {
  const { inbox, phone, leads, controller } = build();
  const res = await controller.submit(context().ctx, { ...call(), name: "Ana López", lang: "es" }) as unknown as Reply;
  assertEquals([res.ok, res.mode, res.day, res.time, res.emailed, res.texted, res.lead], [true, "call", "", "", true, true, true]);
  assertEquals(inbox.sent.length, 1);
  assertMatch(inbox.sent[0].subject, /^\[call\] Ana López — as soon as possible$/);
  assertMatch(inbox.sent[0].htmlBody ?? "", /Name:<\/strong> Ana López/);
  assertEquals(phone.sent.length, 1);
  assertMatch(phone.sent[0].body, /Ana López/);
  assertEquals(leads.phones, ["+15125550199"]);
});

// REQ-211 — Raphael, 2026-11-06: "There is something that says what landing page it is coming
// from?" — the booking's page and ad reach the team's email and ride the lead to the CRM.
Deno.test("REQ-211 demo-request int — the page and the ad are in the team's email and go with the lead", async () => {
  class OriginLeads {
    calls: unknown[][] = [];
    enqueue(...args: unknown[]): Promise<void> {
      this.calls.push(args);
      return Promise.resolve();
    }
  }
  const inbox = new CapturingInbox();
  const leads = new OriginLeads();
  const controller = new DemoRequestController(
    inbox as unknown as EmailService,
    new CapturingPhone() as unknown as SmsService,
    leads as unknown as CrmLeadCapture,
    openGate,
    noDrafts(),
    noCapi(),
  );
  const res = await controller.submit(context().ctx, { mode: "call", phone: "(512) 555-0211", consent: true, lang: "es", page: "/landing5", ad: "sabado" }) as unknown as Reply;
  assertEquals(res.ok, true);
  assertMatch(inbox.sent[0].htmlBody ?? "", /from \/landing5\?ad=sabado<\/h2>/);
  assertMatch(inbox.sent[0].htmlBody ?? "", /Page:<\/strong> \/landing5\?ad=sabado/);
  assertEquals(leads.calls, [["+15125550211", { page: "/landing5", ad: "sabado" }]], "the lead carries its origin");
  // without them: as before — the lead by phone, no origin
  const bare = await controller.submit(context().ctx, { mode: "call", phone: "(512) 555-0212", consent: true }) as unknown as Reply;
  assertEquals(bare.ok, true);
  assertEquals(leads.calls[1], ["+15125550212", undefined]);
});

// REQ-1172 — Raphael, 2026-11-25, the November 2026 creative brief: /landing4's demo request asks
// the three qualifying questions before the contact details and posts mode "assist".
Deno.test("REQ-1172 demo-request int — a Monster Assist demo request is a booking without a day: the team's email carries the business, the three answers and the form's fit, the person is thanked by text in their language, the phone is a lead carrying the page and the ad, and the reply says mode assist; a missing answer is refused by name and nothing is sent", async () => {
  class OriginLeads {
    calls: unknown[][] = [];
    enqueue(...args: unknown[]): Promise<void> {
      this.calls.push(args);
      return Promise.resolve();
    }
  }
  const assist = () => ({
    mode: "assist",
    name: "José García",
    business: "Pinturas García LLC",
    phone: "(512) 555-0172",
    email: "jose.garcia@gmail.com",
    day: "",
    time: "",
    lang: "es",
    consent: true,
    role: "admin",
    trade: "remodeling",
    timing: "month",
    page: "/landing4",
    ad: "video1",
  });
  const make = () => {
    const inbox = new CapturingInbox();
    const phone = new CapturingPhone();
    const leads = new OriginLeads();
    const controller = new DemoRequestController(
      inbox as unknown as EmailService,
      phone as unknown as SmsService,
      leads as unknown as CrmLeadCapture,
      openGate,
      noDrafts(),
      noCapi(),
    );
    return { inbox, phone, leads, controller };
  };
  {
    const { inbox, phone, leads, controller } = make();
    const res = await controller.submit(context().ctx, assist()) as unknown as Reply;
    assertEquals([res.ok, res.mode, res.day, res.time, res.emailed, res.texted, res.lead], [true, "assist", "", "", true, true, true]);
    assertEquals(inbox.sent.length, 1);
    assertEquals(inbox.sent[0].subject, "[assist] José García · Pinturas García LLC — form fit: yes");
    const body = inbox.sent[0].htmlBody ?? "";
    assertMatch(body, /<h2>New Monster Assist demo request from \/landing4\?ad=video1<\/h2>/);
    assertMatch(body, /Business:<\/strong> Pinturas García LLC/);
    assertMatch(body, /Email:<\/strong> jose\.garcia@gmail\.com/);
    assertMatch(body, /Role in the business:<\/strong> Handles the administration/);
    assertMatch(body, /What the business does:<\/strong> Remodeling/);
    assertMatch(body, /Next quote or invoice:<\/strong> In the next 30 days/);
    assertMatch(body, /Form fit:<\/strong> yes/);
    assertMatch(body, /Consent:<\/strong> yes/);
    assertEquals(phone.sent.length, 1);
    assertEquals(phone.sent[0].to, "+15125550172");
    assertMatch(phone.sent[0].body, /gracias por tu interés en Monster Assist, José García/);
    assertEquals(leads.calls, [["+15125550172", { page: "/landing4", ad: "video1" }]], "the lead carries its origin");
  }
  // an answer missing, an answer that is not an option, no business: refused by name, nothing sent
  for (
    const [body, named] of [
      [{ ...assist(), timing: undefined }, "timing"],
      [{ ...assist(), trade: "carpentry" }, "trade"],
      [{ ...assist(), role: "" }, "role"],
      [{ ...assist(), business: "" }, "business"],
    ] as const
  ) {
    const { inbox, phone, leads, controller } = make();
    const res = await controller.submit(context().ctx, body) as unknown as Reply;
    assertEquals([res.ok, res.reason, res.field], [false, "invalid", named]);
    assertEquals(inbox.sent.length + phone.sent.length + leads.calls.length, 0);
  }
});

// REQ-1183 — Raphael, 2026-12-01: "landing 4 is currently for painters etc... we need to make it
// generic." What the business does is asked of every trade and counts against none.
Deno.test("REQ-1183 demo-request int — /landing4's demo request from a business of any service is taken and is a fit when the person and the 30 days are: the team's email names what it does in the generic options' words; a page opened before the release still posts one of the question's old options, which is taken and read as construction; what never was an option is refused by name and nothing is sent", async () => {
  class OriginLeads {
    calls: unknown[][] = [];
    enqueue(...args: unknown[]): Promise<void> {
      this.calls.push(args);
      return Promise.resolve();
    }
  }
  const assist = (trade: string) => ({
    mode: "assist",
    name: "Rosa Méndez",
    business: "Limpieza Total LLC",
    phone: "(512) 555-0183",
    email: "rosa@limpiezatotal.com",
    day: "",
    time: "",
    lang: "es",
    consent: true,
    role: "owner",
    trade,
    timing: "week",
    page: "/landing4",
    ad: "video1",
  });
  const make = () => {
    const inbox = new CapturingInbox();
    const phone = new CapturingPhone();
    const leads = new OriginLeads();
    const controller = new DemoRequestController(
      inbox as unknown as EmailService,
      phone as unknown as SmsService,
      leads as unknown as CrmLeadCapture,
      openGate,
      noDrafts(),
      noCapi(),
    );
    return { inbox, phone, leads, controller };
  };
  for (
    const [trade, row] of [
      // REQ-1185 — one option a trade
      ["hvac", "HVAC"],
      ["plumbing", "Plumbing"],
      ["electrical", "Electrical"],
      ["mechanical", "Mechanical"],
      ["framing", "Framing"],
      ["painting", "Painting"],
      ["landscaping", "Landscaping"],
      ["cleaning", "Cleaning"],
      ["roofing", "Roofing"],
      ["flooring", "Flooring"],
      ["remodeling", "Remodeling"],
      ["other", "Other"],
      // the grouped option the question had for a day (REQ-1183), from a tab left open
      ["construction", "Remodeling"],
    ] as const
  ) {
    const { inbox, phone, leads, controller } = make();
    const res = await controller.submit(context().ctx, assist(trade)) as unknown as Reply;
    assertEquals([trade, res.ok, res.mode, res.emailed, res.texted, res.lead], [trade, true, "assist", true, true, true]);
    assertEquals(inbox.sent[0].subject, "[assist] Rosa Méndez · Limpieza Total LLC — form fit: yes", `${trade}: a fit`);
    const body = inbox.sent[0].htmlBody ?? "";
    assertEquals(body.includes(`What the business does:</strong> ${row}</p>`), true, `${trade}: read as "${row}"`);
    assertMatch(body, /Form fit:<\/strong> yes — follow-up confirms it/);
    assertEquals([phone.sent.length, leads.calls.length], [1, 1]);
  }
  for (const never of ["carpentry", "toString", ""]) {
    const { inbox, phone, leads, controller } = make();
    const res = await controller.submit(context().ctx, assist(never)) as unknown as Reply;
    assertEquals([never, res.ok, res.reason, res.field], [never, false, "invalid", "trade"]);
    assertEquals(inbox.sent.length + phone.sent.length + leads.calls.length, 0);
  }
});

// REQ-1188 — Hans, 2026-11-28: "we need to capture that information whether they hit send or not."
Deno.test("REQ-1188 demo-request int — a sent request names the draft the page saved while it was typed, and that draft is marked sent; a request with no draft, or a refused one, marks nothing it should not", async () => {
  const drafts = new SentDrafts();
  const controller = new DemoRequestController(
    new CapturingInbox() as unknown as EmailService,
    new CapturingPhone() as unknown as SmsService,
    new CapturingLeads() as unknown as CrmLeadCapture,
    openGate,
    drafts as unknown as LeadDrafts,
    noCapi(),
  );
  const assist = {
    mode: "assist",
    name: "Luis Ortega",
    business: "Techos Ortega",
    phone: "(512) 555-0149",
    email: "luis@techosortega.com",
    day: "",
    time: "",
    lang: "es",
    consent: true,
    role: "owner",
    trade: "roofing",
    timing: "week",
    page: "/landing4",
  };
  const ok = await controller.submit(context().ctx, { ...assist, draft: "abcdefghij0123456789abcd" }) as unknown as { ok: boolean };
  assertEquals(ok.ok, true);
  assertEquals(drafts.ids, ["abcdefghij0123456789abcd"], "the draft the request named");
  // no draft on the request: the coordinator is handed nothing readable and ignores it
  await controller.submit(context().ctx, { ...assist, phone: "(512) 555-0150" });
  assertEquals(drafts.ids, ["abcdefghij0123456789abcd", undefined]);
  // a refused request marks nothing: the person has not sent the form
  const refused = await controller.submit(context().ctx, { ...assist, email: "", draft: "zzzzzzzzzzzzzzzzzzzzzzzz" }) as unknown as { ok: boolean };
  assertEquals(refused.ok, false);
  assertEquals(drafts.ids.length, 2);
});


// REQ-1210 — the launch task list of 2026-12-05: "Verify that UTM parameters are captured and
// attributed correctly. Ensure events also fire correctly when visitors arrive without UTM
// parameters." … "Confirm that campaign attribution is preserved throughout the process."
Deno.test("REQ-1210 demo-request int — the campaign the visit was tagged with is in the team's email and goes with the lead into the CRM's source; a request with none is a lead like any other", async () => {
  class OriginLeads {
    calls: unknown[][] = [];
    enqueue(...args: unknown[]): Promise<void> {
      this.calls.push(args);
      return Promise.resolve();
    }
  }
  const inbox = new CapturingInbox();
  const leads = new OriginLeads();
  const controller = new DemoRequestController(
    inbox as unknown as EmailService,
    new CapturingPhone() as unknown as SmsService,
    leads as unknown as CrmLeadCapture,
    openGate,
    noDrafts(),
    noCapi(),
  );
  const assist = (extra: Record<string, unknown>) => ({
    mode: "assist",
    name: "Marta Ruiz",
    business: "Ruiz Remodeling",
    phone: "(512) 555-0121",
    email: "marta@ruizremodeling.com",
    day: "",
    time: "",
    lang: "es",
    consent: true,
    role: "owner",
    trade: "remodeling",
    timing: "week",
    page: "/try-monster-assist",
    ...extra,
  });
  const utm = {
    utm_source: "facebook",
    utm_medium: "paid_social",
    utm_campaign: "assist_es_dec",
    utm_content: "video_1",
    fbclid: "IwAR0abc",
  };
  const res = await controller.submit(context().ctx, assist({ utm })) as unknown as Reply;
  assertEquals(res.ok, true);
  const html = inbox.sent[0].htmlBody ?? "";
  assertMatch(html, /Page:<\/strong> \/try-monster-assist/);
  assertMatch(
    html,
    /Campaign:<\/strong> utm_source=facebook, utm_medium=paid_social, utm_campaign=assist_es_dec, utm_content=video_1/,
  );
  assertEquals(leads.calls[0], ["+15125550121", { page: "/try-monster-assist", utm }]);

  // markup in a tag's value never reaches the team's email as markup
  await controller.submit(
    context().ctx,
    assist({ phone: "(512) 555-0122", utm: { utm_source: "<img src=x onerror=1>fb" } }),
  );
  assertEquals((inbox.sent[1].htmlBody ?? "").includes("<img"), false);
  assertMatch(inbox.sent[1].htmlBody ?? "", /Campaign:<\/strong> utm_source=fb/);

  // no UTM parameters: the lead is taken as before, its origin the page alone, the row a dash
  const bare = await controller.submit(context().ctx, assist({ phone: "(512) 555-0123" })) as unknown as Reply;
  assertEquals(bare.ok, true);
  assertEquals(leads.calls[2], ["+15125550123", { page: "/try-monster-assist" }]);
  assertMatch(inbox.sent[2].htmlBody ?? "", /Campaign:<\/strong> —/);
});

// REQ-1211 — "Send the agreed conversion events through both browser and server tracking.
// Configure event deduplication so conversions are not counted twice. Send Lead events only after
// successful form submission."
Deno.test("REQ-1211 demo-request int — a request that was taken sends the server's copy of the Lead with the event id the browser's pixel fires, and answers that id; one that was refused or rate-limited sends none; Meta's refusal never fails the lead", async () => {
  const headers: Record<string, string> = {
    "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    "x-pm-client-ip": "203.0.113.9",
    cookie: "pm_lang=es; _fbp=fb.1.1796999999999.1234567890",
    referer: "https://documonster.com/try-monster-assist?utm_source=facebook&fbclid=IwAR0abc",
  };
  const withReq = () => ({
    json: (v: unknown) => v,
    req: { header: (k: string) => headers[k.toLowerCase()] },
  } as unknown as ExecutionContext);
  const make = (gate = openGate) => {
    const capi = new CapturingCapi();
    const controller = new DemoRequestController(
      new CapturingInbox() as unknown as EmailService,
      new CapturingPhone() as unknown as SmsService,
      new CapturingLeads() as unknown as CrmLeadCapture,
      gate,
      noDrafts(),
      capi as unknown as MetaCapi,
    );
    return { capi, controller };
  };
  const assist = {
    mode: "assist",
    name: "Marta Ruiz",
    business: "Ruiz Remodeling",
    phone: "(512) 555-0131",
    email: "marta@ruizremodeling.com",
    day: "",
    time: "",
    lang: "es",
    consent: true,
    role: "owner",
    trade: "remodeling",
    timing: "week",
    page: "/try-monster-assist",
    utm: { utm_source: "facebook", utm_campaign: "assist_es_dec", fbclid: "IwAR0abc" },
  };

  {
    const { capi, controller } = make();
    const before = Date.now();
    const res = await controller.submit(withReq(), assist) as unknown as Reply;
    assertEquals(res.ok, true);
    // the id the browser's own Lead is fired with (shared/meta-pixel leadEvent): one per phone
    const id = leadEvent("+15125550131").eventId;
    assertEquals(res.eventId, id);
    assertEquals(res.capi, true);
    assertEquals(capi.leads.length, 1);
    const sent = capi.leads[0];
    assertEquals(sent.eventId, id);
    assertEquals(sent.phone, "+15125550131");
    assertEquals(sent.email, "marta@ruizremodeling.com");
    assertEquals(sent.name, "Marta Ruiz");
    assertEquals(sent.userAgent, headers["user-agent"]);
    assertEquals(sent.clientIp, "203.0.113.9");
    assertEquals(sent.fbp, "fb.1.1796999999999.1234567890");
    // no _fbc cookie yet: built from the link's fbclid
    assertMatch(String(sent.fbc), /^fb\.1\.\d{13}\.IwAR0abc$/);
    assertEquals(sent.sourceUrl, headers.referer);
    assertEquals(sent.eventTimeMs >= before && sent.eventTimeMs <= Date.now(), true);
    assertEquals(sent.custom, {
      lead_mode: "assist",
      page: "/try-monster-assist",
      utm_source: "facebook",
      utm_campaign: "assist_es_dec",
    });
  }
  // a request with no headers to read (and no page): still one Lead, the page's URL the site's own
  {
    const { capi, controller } = make();
    const res = await controller.submit(context().ctx, { ...assist, page: undefined, utm: undefined }) as unknown as Reply;
    assertEquals(res.ok, true);
    assertEquals(capi.leads.length, 1);
    assertEquals(capi.leads[0].sourceUrl, "https://documonster.com/");
    assertEquals(capi.leads[0].clientIp, undefined);
    assertEquals(capi.leads[0].fbc, undefined);
  }
  // a referer of another site is not the page the form was on
  {
    const { capi, controller } = make();
    const evil = { ...headers, referer: "https://evil.example/x" };
    await controller.submit(
      { json: (v: unknown) => v, req: { header: (k: string) => evil[k.toLowerCase() as keyof typeof evil] } } as unknown as ExecutionContext,
      assist,
    );
    assertEquals(capi.leads[0].sourceUrl, "https://documonster.com/try-monster-assist");
  }
  // refused by a field: nothing is reported
  {
    const { capi, controller } = make();
    const res = await controller.submit(withReq(), { ...assist, email: "nope" }) as unknown as Reply;
    assertEquals(res.ok, false);
    assertEquals(capi.leads.length, 0);
  }
  // rate-limited: nothing is reported
  {
    const { capi, controller } = make(closedGate);
    const res = await controller.submit(withReq(), assist) as unknown as Reply;
    assertEquals(res.reason, "too_many_attempts");
    assertEquals(capi.leads.length, 0);
  }
  // Meta said no: the lead is still a lead, and the reply says the server's copy did not go
  {
    const { capi, controller } = make();
    capi.answer = { ok: false, mode: "real", reason: "meta_400" };
    const res = await controller.submit(withReq(), assist) as unknown as Reply;
    assertEquals(res.ok, true);
    assertEquals(res.lead, true);
    assertEquals(res.capi, false);
    assertEquals(res.eventId, leadEvent("+15125550131").eventId);
  }
});

// REQ-1285 — the meeting notes of 2026-12-16: "Fix the missing input box: for the other option on
// the website's qualifying questions so visitors can type in a description of their business."
Deno.test("REQ-1285 demo-request int — a request from a business of another service says what it is: the team's email reads Other and the person's own words, the request is a lead like any other; without the words it reads Other, as before", async () => {
  const assist = (over: Record<string, unknown>) => ({
    mode: "assist",
    name: "Rosa Méndez",
    business: "Méndez Tax Services",
    phone: "(512) 555-0185",
    email: "rosa@mendeztax.example",
    day: "",
    time: "",
    lang: "es",
    consent: true,
    role: "owner",
    trade: "other",
    timing: "week",
    page: "/try-monster-assist",
    ...over,
  });
  const typed = build();
  const res = await typed.controller.submit(context().ctx, assist({ tradeOther: "  Impuestos y   notaría " })) as unknown as Reply;
  assertEquals([res.ok, res.mode, res.emailed, res.texted, res.lead], [true, "assist", true, true, true]);
  assertEquals(typed.inbox.sent.length, 1);
  assertMatch(typed.inbox.sent[0].htmlBody ?? "", /What the business does:<\/strong> Other — Impuestos y notaría<\/p>/);
  assertEquals(typed.inbox.sent[0].subject, "[assist] Rosa Méndez · Méndez Tax Services — form fit: yes");
  assertEquals(typed.leads.phones, ["+15125550185"]);
  const bare = build();
  await bare.controller.submit(context().ctx, assist({}));
  assertMatch(bare.inbox.sent[0].htmlBody ?? "", /What the business does:<\/strong> Other<\/p>/);
});

// REQ-1286 — the meeting notes of 2026-12-16: "Remove the tracking pixel … to avoid capturing
// internal demo noise in the analytics data."   REQ-1287 — "Implement a persistent ID …".
Deno.test("REQ-1286 REQ-1287 demo-request int — a request from a browser the team uses is a lead like any other (the email, the text, the CRM) whose conversion is marked internal, so Meta is never told; a visitor's request carries the browser's persistent id to the server's copy", async () => {
  const VID = "c4".repeat(32);
  const run = async (cookie: string) => {
    const inbox = new CapturingInbox();
    const phone = new CapturingPhone();
    const leads = new CapturingLeads();
    const capi = new CapturingCapi();
    const tracked: { name: string; who: Record<string, unknown> }[] = [];
    (capi as unknown as { track: (e: { name: string }, w: Record<string, unknown>) => Promise<CapiResult> }).track = (e, w) => {
      tracked.push({ name: e.name, who: w });
      return Promise.resolve({ ok: true, mode: "fake" });
    };
    const controller = new DemoRequestController(
      inbox as unknown as EmailService,
      phone as unknown as SmsService,
      leads as unknown as CrmLeadCapture,
      openGate,
      noDrafts(),
      capi as unknown as MetaCapi,
    );
    const headers: Record<string, string> = { "user-agent": "Mozilla/5.0", cookie };
    const ctx = { json: (v: unknown) => v, req: { header: (k: string) => headers[k.toLowerCase()] } } as unknown as ExecutionContext;
    const res = await controller.submit(ctx, {
      mode: "assist",
      name: "Rosa Méndez",
      business: "Limpieza Total LLC",
      phone: "(512) 555-0186",
      email: "rosa@limpiezatotal.example",
      day: "",
      time: "",
      lang: "es",
      consent: true,
      role: "owner",
      trade: "cleaning",
      timing: "week",
      page: "/try-monster-assist",
    }) as unknown as Reply;
    return { res, inbox, phone, leads, capi, tracked };
  };
  // the team's own browser: everything a lead does, and the conversion marked internal
  const team = await run(`pm_lang=es; pm_internal=1; pm_vid=${VID}`);
  assertEquals([team.res.ok, team.res.emailed, team.res.texted, team.res.lead], [true, true, true, true]);
  assertEquals([team.inbox.sent.length, team.phone.sent.length, team.leads.phones], [1, 1, ["+15125550186"]]);
  assertEquals(team.capi.leads.length, 1);
  assertEquals((team.capi.leads[0] as unknown as { internal?: boolean }).internal, true);
  assertEquals(team.tracked.map((t) => t.who.internal), team.tracked.map(() => true));
  // a visitor: not internal, and the browser's id rides the Lead and the event beside it
  const visitor = await run(`pm_lang=es; pm_vid=${VID}`);
  const lead = visitor.capi.leads[0] as unknown as { internal?: boolean; externalId?: string };
  assertEquals([lead.internal, lead.externalId], [false, VID]);
  assertEquals(visitor.tracked.length > 0, true);
  assertEquals(visitor.tracked.map((t) => t.who.externalId), visitor.tracked.map(() => VID));
  // a cookie that is not an id is not passed on
  const junk = await run("pm_vid=<script>");
  assertEquals((junk.capi.leads[0] as unknown as { externalId?: string }).externalId, undefined);
});
