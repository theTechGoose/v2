/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here …
 * everything we possibly can." A demo request the server took is the Lead (REQ-1211) AND what the
 * request is: a demo on a day → Schedule, a call as soon as possible → Contact, a Monster Assist
 * request → SubmitApplication — each sent through Meta's Conversions API with the id the page's
 * pixel fires it with (shared demoRequestEvents, keyed by the Lead's id). A refused request sends
 * nothing. Booted in process over HTTP on an in-memory KV; Meta's seat is the adapter's own record
 * (`sent`, off the real deploy) — no env is set.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { CrmLeadCapture } from "@users/domain/coordinators/crm-lead-capture/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { MetaCapi } from "@communication/domain/data/meta-capi/mod.ts";
import { sha256Hex } from "@communication/domain/business/meta-capi/mod.ts";
import { leadEvent } from "#meta-pixel/pixel.ts";
import { demoRequestEvents } from "#meta-pixel/standard-events.ts";
import { upcomingDemoDays } from "#demo-booking/mod.ts";

@Module({ imports: [UsersModule, CommunicationModule, AnalyticsModule] })
class TestApp {}
const PORT = 9276;

const HEADERS = {
  "content-type": "application/json",
  "user-agent": "Mozilla/5.0 (iPhone) demo",
  "x-pm-client-ip": "203.0.113.7",
  cookie: "_fbp=fb.1.1796999999999.1234567890",
  referer: "https://documonster.com/landing2?utm_source=facebook",
};

async function withServer(
  fn: (
    post: (body: unknown) => Promise<Record<string, unknown>>,
    capi: MetaCapi,
  ) => Promise<void>,
) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  app.get(SmsService).send = (_input: SendSmsInput) =>
    Promise.resolve({ ok: true });
  app.get(EmailService).send = (_input: SendEmailInput) =>
    Promise.resolve({ ok: true, messageId: "m" });
  const capi = app.get(MetaCapi);
  capi.realOverride = false;
  capi.sent = [];
  await app.listen(PORT);
  const post = async (body: unknown) => {
    const r = await fetch(`http://localhost:${PORT}/demo-request`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify(body),
    });
    return await r.json() as Record<string, unknown>;
  };
  try {
    await fn(post, capi);
  } finally {
    await app.get(CrmLeadCapture).idle();
    await app.close();
    await resetKv();
  }
}

const day = () => upcomingDemoDays("en")[0].iso;
const demo = (phone: string) => ({
  name: "José García",
  phone,
  email: "jose@tunegocio.com",
  day: day(),
  time: "10:30",
  lang: "es",
  consent: true,
  page: "/landing2",
});
const call = (phone: string) => ({
  mode: "call",
  name: "",
  phone,
  email: "",
  day: "",
  time: "",
  lang: "en",
  consent: true,
});
const assist = (phone: string) => ({
  mode: "assist",
  name: "Marta Ruiz",
  business: "Ruiz Remodeling",
  phone,
  email: "marta@ruizremodeling.com",
  day: "",
  time: "",
  lang: "es",
  consent: true,
  role: "owner",
  trade: "remodeling",
  timing: "week",
  page: "/landing4",
});

Deno.test("REQ-1274 demo-request conversions int — each mode is the Lead plus its own event, with the shared ids: demo → Schedule, call → Contact, assist → SubmitApplication", async () => {
  await withServer(async (post, capi) => {
    const cases = [
      {
        body: demo("(512) 555-0161"),
        phone: "+15125550161",
        mode: "demo" as const,
        name: "Schedule",
      },
      {
        body: call("(512) 555-0162"),
        phone: "+15125550162",
        mode: "call" as const,
        name: "Contact",
      },
      {
        body: assist("(512) 555-0163"),
        phone: "+15125550163",
        mode: "assist" as const,
        name: "SubmitApplication",
      },
    ];
    for (const c of cases) {
      capi.sent = [];
      const res = await post(c.body);
      assertEquals(res.ok, true, JSON.stringify(res));
      const lead = leadEvent(c.phone).eventId;
      assertEquals(res.eventId, lead);
      const extra = demoRequestEvents(
        c.mode,
        lead,
        c.mode === "demo" ? day() : "",
      );
      assertEquals(extra.map((e) => e.name), [c.name]);
      assertEquals(
        capi.sent.map((e) => [e.event_name, e.event_id]),
        [["Lead", lead], ...extra.map((e) => [e.name, e.eventId])],
        c.mode,
      );
      const [l, ev] = capi.sent;
      // the same person, page and browser as the Lead
      assertEquals(ev.user_data, l.user_data);
      assertEquals(ev.user_data.ph, [
        await sha256Hex(c.phone.replace(/\D/g, "")),
      ]);
      assertEquals(ev.user_data.fbp, "fb.1.1796999999999.1234567890");
      assertEquals(ev.user_data.client_user_agent, HEADERS["user-agent"]);
      assertEquals(ev.event_source_url, l.event_source_url);
      // the lead's custom data, with the event's own params
      assertEquals(ev.custom_data?.lead_mode, c.mode);
      for (const [k, v] of Object.entries(extra[0].params ?? {})) {
        assertEquals(ev.custom_data?.[k], v, k);
      }
    }
  });
});

Deno.test("REQ-1274 demo-request conversions int — a refused request (no consent, malformed) sends nothing to Meta", async () => {
  await withServer(async (post, capi) => {
    const refused = await post({ ...demo("(512) 555-0164"), consent: false });
    assertEquals(refused.ok, false);
    const malformed = await post({
      mode: "call",
      phone: "nope",
      consent: true,
    });
    assertEquals(malformed.ok, false);
    assertEquals(capi.sent, []);
  });
});
