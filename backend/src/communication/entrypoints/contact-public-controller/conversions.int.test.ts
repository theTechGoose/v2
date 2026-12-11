/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here …
 * everything we possibly can." The contact form the server took is a Contact, sent through Meta's
 * Conversions API with the id the page's pixel fires it with (shared contactFormEvent: one per
 * address); a refused or failed form sends nothing. Booted in process over HTTP on an in-memory
 * KV; Meta's seat is the adapter's own record (`sent`, off the real deploy) — no env is set.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { CrmLeadCapture } from "@users/domain/coordinators/crm-lead-capture/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { MetaCapi } from "@communication/domain/data/meta-capi/mod.ts";
import { sha256Hex } from "@communication/domain/business/meta-capi/mod.ts";
import { contactFormEvent } from "#meta-pixel/standard-events.ts";

@Module({ imports: [UsersModule, CommunicationModule, AnalyticsModule] })
class TestApp {}
const PORT = 9277;

const HEADERS = {
  "content-type": "application/json",
  "user-agent": "Mozilla/5.0 (Android) contact",
  "x-pm-client-ip": "198.51.100.4",
  cookie:
    "_fbp=fb.1.1796999999999.9876543210; _fbc=fb.1.1796999999999.IwAR0xyz",
  referer: "https://documonster.com/contact?utm_source=facebook",
};

async function withServer(
  fn: (
    post: (body: unknown) => Promise<Record<string, unknown>>,
    capi: MetaCapi,
    mail: { ok: boolean },
  ) => Promise<void>,
) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  const mail = { ok: true };
  app.get(EmailService).send = (_input: SendEmailInput) =>
    Promise.resolve(
      mail.ok
        ? { ok: true, messageId: "m" }
        : { ok: false, reason: "postmark_down" },
    );
  const capi = app.get(MetaCapi);
  capi.realOverride = false;
  capi.sent = [];
  await app.listen(PORT);
  const post = async (body: unknown) => {
    const r = await fetch(`http://localhost:${PORT}/contact`, {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify(body),
    });
    const text = await r.text();
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { status: r.status, text } as Record<string, unknown>;
    }
  };
  try {
    await fn(post, capi, mail);
  } finally {
    await app.get(CrmLeadCapture).idle();
    await app.close();
    await resetKv();
  }
}

const form = (email: string) => ({
  name: "Hans Pedersen",
  email,
  phone: "540-333-1334",
  subject: "Pricing",
  message: "How much is Monster?",
  smsConsent: true,
  page: "/contact",
});

Deno.test("REQ-1274 contact conversions int — a form the server took is one Contact with the shared id, the person hashed and the browser's marks; the reply is unchanged", async () => {
  await withServer(async (post, capi) => {
    const res = await post(form("Hans@Example.test"));
    assertEquals(res, { ok: true }, JSON.stringify(res));
    const want = contactFormEvent({
      email: "Hans@Example.test",
      phone: "540-333-1334",
    })!;
    assertEquals(capi.sent.map((e) => [e.event_name, e.event_id]), [[
      "Contact",
      want.eventId,
    ]]);
    const ev = capi.sent[0];
    assertEquals(ev.custom_data?.contact_method, "form");
    assertEquals(ev.user_data.em, [await sha256Hex("hans@example.test")]);
    assertEquals(ev.user_data.fn, [await sha256Hex("hans")]);
    assertEquals(
      ev.user_data.ph,
      [await sha256Hex("15403331334")],
      "the number with its country code",
    );
    assertEquals(ev.user_data.client_ip_address, "198.51.100.4");
    assertEquals(ev.user_data.client_user_agent, HEADERS["user-agent"]);
    assertEquals(ev.user_data.fbp, "fb.1.1796999999999.9876543210");
    assertEquals(ev.user_data.fbc, "fb.1.1796999999999.IwAR0xyz");
    assertEquals(ev.event_source_url, HEADERS.referer);
  });
});

Deno.test("REQ-1274 contact conversions int — a form whose mail failed, or that was refused, sends nothing to Meta", async () => {
  await withServer(async (post, capi, mail) => {
    mail.ok = false;
    const failed = await post(form("down@example.test"));
    assertEquals(failed.ok, false);
    mail.ok = true;
    const invalid = await post({
      ...form("not-an-address"),
      email: "not-an-address",
    });
    assertEquals(invalid.ok === true, false);
    assertEquals(capi.sent, []);
  });
});
