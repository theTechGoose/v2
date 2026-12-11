/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here …
 * everything we possibly can. the biggest thing is register complete that happens when the user
 * lands on the dashboard."
 *
 * The account's conversions, sent by the server through Meta's Conversions API with the SAME
 * name and id the browser's pixel fires (so Meta counts one): CompleteRegistration on the claimed
 * dashboard landing, StartTrial on a first pick of free, InitiateCheckout on a paid pick, and
 * Purchase + Subscribe when the paid plan turns active — by a read, or by the settle watch. In
 * process on an in-memory KV and the fake payments world; Meta's seat is the adapter's own record
 * (`sent`, off the real deploy) — no env is set.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { CommunicationModule } from "@communication/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { putDemoMark } from "@core/data/demo-account/mod.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { type SendSmsInput, SmsService } from "@users/domain/data/sms/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { fakePaymentsWorld } from "@users/domain/data/payments-link/mod.ts";
import { PlanStore } from "@users/domain/data/plan-store/mod.ts";
import { CrmLeadCapture } from "@users/domain/coordinators/crm-lead-capture/mod.ts";
import {
  EmailService,
  type SendEmailInput,
} from "@communication/domain/data/email-service/mod.ts";
import { MetaCapi } from "@communication/domain/data/meta-capi/mod.ts";
import { sha256Hex } from "@communication/domain/business/meta-capi/mod.ts";
import { subscribeMarker } from "#meta-pixel/pixel.ts";
import {
  checkoutEvent,
  receiptEvents,
  trialEventFrom,
  trialMarker,
} from "#meta-pixel/standard-events.ts";

@Module({ imports: [UsersModule, CommunicationModule, AnalyticsModule] })
class TestApp {}
const PORT = 9275;
const J = { "content-type": "application/json" };
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
type Call = (
  method: string,
  path: string,
  body?: unknown,
  headers?: HeadersInit,
) => Promise<Res>;
type App = { capi: MetaCapi; leads: CrmLeadCapture };

async function withServer(fn: (call: Call, app: App) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  fakePaymentsWorld().reset();
  const app = new DanetApplication();
  await app.init(TestApp);
  // the seams, never the env: no text, no mail leaves this process; Meta's copy is kept in memory
  app.get(SmsService).send = (_input: SendSmsInput) =>
    Promise.resolve({ ok: true });
  app.get(EmailService).send = (_input: SendEmailInput) =>
    Promise.resolve({ ok: true, messageId: "m" });
  const capi = app.get(MetaCapi);
  capi.realOverride = false;
  capi.sent = [];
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
  const leads = app.get(CrmLeadCapture);
  try {
    await fn(call, { capi, leads });
  } finally {
    await leads.idle();
    await app.close();
    await resetKv();
  }
}

async function signIn(call: Call, phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone, language: "en" });
  const stored = await new OtpStore().get(phone);
  const r = await call("POST", "/auth/verify", {
    phoneNumber: phone,
    code: stored!.code,
  });
  return {
    userId: r.body.userId as string,
    H: { "x-session-id": r.body.sessionId as string },
  };
}

Deno.test("REQ-1274 me conversions int — the claimed registration is one CompleteRegistration `reg:<id>`: status true, the phone hashed, the browser's fbp and user agent; junk is dropped; a second claim sends nothing", async () => {
  await withServer(async (call, { capi }) => {
    const owner = await signIn(call, "+15125557501");
    await new UserStore().update(owner.userId, {
      email: "ana@roof.test",
      name: "Ana Roof",
    });
    const ua = "Mozilla/5.0 (Macintosh) dashboard";
    const first = await call("POST", "/me/registration", {
      sourceUrl: "https://documonster.com/dashboard?welcome=1",
      userAgent: ua,
      clientIp: "203.0.113.9",
      fbp: "fb.1.1796999999999.1234567890",
      fbc: "not-a-click-id",
    }, owner.H);
    assertEquals(first.body, { eventId: `reg:${owner.userId}` });
    const regs = capi.sent.filter((e) =>
      e.event_name === "CompleteRegistration"
    );
    assertEquals(regs.length, 1);
    const reg = regs[0];
    assertEquals(reg.event_id, `reg:${owner.userId}`);
    assertEquals(reg.custom_data?.status, true);
    assertEquals(reg.user_data.ph, [await sha256Hex("15125557501")]);
    assertEquals(reg.user_data.em, [await sha256Hex("ana@roof.test")]);
    assertEquals(reg.user_data.fn, [await sha256Hex("ana")]);
    assertEquals(reg.user_data.fbp, "fb.1.1796999999999.1234567890");
    assertEquals(reg.user_data.client_user_agent, ua);
    assertEquals(reg.user_data.client_ip_address, "203.0.113.9");
    assertEquals(
      "fbc" in reg.user_data,
      false,
      "a click id not of the pixel's shape is dropped",
    );
    assertEquals(
      reg.event_source_url,
      "https://documonster.com/dashboard?welcome=1",
    );

    const second = await call(
      "POST",
      "/me/registration",
      { userAgent: ua },
      owner.H,
    );
    assertEquals(second.body, { eventId: null });
    assertEquals(
      capi.sent.filter((e) => e.event_name === "CompleteRegistration").length,
      1,
      "a reload is not a second registration",
    );
  });
});

Deno.test("REQ-1274 me conversions int — a registration posted with no body, or garbage, still counts; the page is the dashboard's", async () => {
  await withServer(async (call, { capi }) => {
    const owner = await signIn(call, "+15125557502");
    const r = await fetch(`http://localhost:${PORT}/me/registration`, {
      method: "POST",
      headers: owner.H,
    });
    assertEquals(await r.json(), { eventId: `reg:${owner.userId}` });
    const other = await signIn(call, "+15125557503");
    assertEquals(
      (await call("POST", "/me/registration", "garbage", other.H)).body,
      {
        eventId: `reg:${other.userId}`,
      },
    );
    const regs = capi.sent.filter((e) =>
      e.event_name === "CompleteRegistration"
    );
    assertEquals(regs.map((e) => e.event_id), [
      `reg:${owner.userId}`,
      `reg:${other.userId}`,
    ]);
    assertEquals(regs.map((e) => e.event_source_url), [
      "https://documonster.com/dashboard",
      "https://documonster.com/dashboard",
    ]);
  });
});

Deno.test("REQ-1274 me conversions int — the first pick of free is a StartTrial `trial:<id>`; free again, or free after a paid pick, is none", async () => {
  await withServer(async (call, { capi, leads }) => {
    const owner = await signIn(call, "+15125557504");
    await new UserStore().update(owner.userId, {
      email: "bo@roof.test",
      name: "Bo",
    });
    const first =
      (await call("POST", "/me/plan", { planId: "free" }, owner.H)).body;
    assertEquals(first.status, "free");
    // the reply tells the page the pick lands on: this one is the trial (the browser's copy)
    assertEquals(first.trialStarted, true);
    const want = trialEventFrom(trialMarker(owner.userId))!;
    const trials = capi.sent.filter((e) => e.event_name === "StartTrial");
    assertEquals(trials.map((e) => e.event_id), [want.eventId]);
    assertEquals(trials[0].custom_data?.value, 0);
    assertEquals(
      trials[0].event_source_url.startsWith("https://documonster.com/"),
      true,
    );

    const again =
      (await call("POST", "/me/plan", { planId: "free" }, owner.H)).body;
    assertEquals(again.trialStarted, undefined, "free again is no start");
    const paid =
      (await call("POST", "/me/plan", { planId: "monster" }, owner.H)).body;
    assertEquals(paid.status, "pending");
    assertEquals(paid.trialStarted, undefined);
    await leads.idle();
    const back =
      (await call("POST", "/me/plan", { planId: "free" }, owner.H)).body;
    assertEquals(back.status, "free");
    assertEquals(
      back.trialStarted,
      undefined,
      "free after a paid pick is no start",
    );
    assertEquals(
      capi.sent.filter((e) => e.event_name === "StartTrial").length,
      1,
      "only the first plan is the trial",
    );
    // the stored plan never carries the flag: it is the reply's alone
    assertEquals(
      (await call("GET", "/me/plan", undefined, owner.H)).body.trialStarted,
      undefined,
    );
  });
});

Deno.test("REQ-1274 me conversions int — a paid pick is an InitiateCheckout with the shared id and a numeric value; the same pending pick again is no new checkout", async () => {
  await withServer(async (call, { capi, leads }) => {
    const owner = await signIn(call, "+15125557505");
    await new UserStore().update(owner.userId, {
      email: "cy@roof.test",
      name: "Cy",
    });
    const picked = await call(
      "POST",
      "/me/plan",
      { planId: "monster" },
      owner.H,
    );
    assertEquals(picked.body.status, "pending");
    const want = checkoutEvent("monster", owner.userId, Date.now())!;
    const checkouts = capi.sent.filter((e) =>
      e.event_name === "InitiateCheckout"
    );
    assertEquals(checkouts.map((e) => e.event_id), [want.eventId]);
    assertEquals(checkouts[0].custom_data?.value, 99);
    assertEquals(typeof checkouts[0].custom_data?.value, "number");
    assertEquals(checkouts[0].custom_data?.content_ids, ["monster"]);
    assertEquals(checkouts[0].user_data.ph, [await sha256Hex("15125557505")]);
    assertEquals(
      capi.sent.some((e) => e.event_name === "StartTrial"),
      false,
      "a paid first pick is no trial",
    );
    await leads.idle();
    await call("POST", "/me/plan", { planId: "monster" }, owner.H);
    assertEquals(
      capi.sent.filter((e) => e.event_name === "InitiateCheckout").length,
      1,
    );
  });
});

Deno.test("REQ-1274 me conversions int — the paid plan turning active on a read is exactly one Purchase and one Subscribe with the receipt's ids; a second read sends nothing more", async () => {
  await withServer(async (call, { capi, leads }) => {
    const owner = await signIn(call, "+15125557506");
    await new UserStore().update(owner.userId, {
      email: "di@roof.test",
      name: "Di Roof",
    });
    await call("POST", "/me/plan", { planId: "monster" }, owner.H);
    await leads.idle(); // the pay page is minted by the sweep
    const paid = await call("POST", "/me/plan/fake-paid", {}, owner.H);
    assertEquals(paid.body.status, "active", JSON.stringify(paid.body));
    const want = receiptEvents(subscribeMarker(paid.body))
      .filter((e) => e.name !== "AddPaymentInfo")
      .map((e) => [e.name, e.eventId]);
    assertEquals(want.length, 2);
    const receipt = () =>
      capi.sent.filter((e) =>
        ["Purchase", "Subscribe", "AddPaymentInfo"].includes(e.event_name)
      )
        .map((e) => [e.event_name, e.event_id]);
    assertEquals(receipt(), want);
    const purchase = capi.sent.find((e) => e.event_name === "Purchase")!;
    assertEquals(purchase.custom_data?.value, 99);
    assertEquals(purchase.custom_data?.currency, "USD");
    assertEquals(purchase.event_source_url, "https://documonster.com/settings");
    assertEquals(purchase.user_data.em, [await sha256Hex("di@roof.test")]);
    await leads.idle();
    assertEquals(
      (await call("GET", "/me/plan", undefined, owner.H)).body.status,
      "active",
    );
    await leads.idle();
    assertEquals(receipt(), want, "a later read is not a second purchase");
  });
});

Deno.test("REQ-1274 me conversions int — the plan turning active by the settle watch (the receipt tab closed) is exactly one Purchase and one Subscribe; a read afterwards sends nothing more", async () => {
  await withServer(async (call, { capi, leads }) => {
    const owner = await signIn(call, "+15125557507");
    await new UserStore().update(owner.userId, {
      email: "ed@roof.test",
      name: "Ed",
    });
    await call("POST", "/me/plan", { planId: "monster" }, owner.H);
    await leads.idle();
    const quiet = await call(
      "POST",
      "/me/plan/fake-paid",
      { quiet: true },
      owner.H,
    );
    assertEquals(quiet.body.status, "pending", "the app was not told");
    assertEquals(capi.sent.some((e) => e.event_name === "Purchase"), false);
    assertEquals(
      await leads.lookNow(quiet.body.dueId),
      true,
      "the watch names the due",
    );
    await leads.idle();
    const receipt = () =>
      capi.sent.filter((e) =>
        ["Purchase", "Subscribe", "AddPaymentInfo"].includes(e.event_name)
      )
        .map((e) => [e.event_name, e.event_id]);
    // the watch, not a read, made it active: the record as stored says so, and Meta was told
    const stored = await new PlanStore().get(owner.userId);
    assertEquals(stored?.status, "active", JSON.stringify(stored));
    const want = receiptEvents(subscribeMarker(stored!))
      .filter((e) => e.name !== "AddPaymentInfo")
      .map((e) => [e.name, e.eventId]);
    assertEquals(want.length, 2);
    assertEquals(receipt(), want);
    assertEquals(
      (await call("GET", "/me/plan", undefined, owner.H)).body.status,
      "active",
    );
    await leads.idle();
    assertEquals(receipt(), want, "a read afterwards is not a second purchase");
  });
});

Deno.test("REQ-1274 me conversions int — the demo account's picks report nothing to Meta", async () => {
  await withServer(async (call, { capi }) => {
    const owner = await signIn(call, "+15125557508");
    await putDemoMark({
      userId: owner.userId,
      email: "hello@documonster.com",
      createdAt: "x",
      seededAt: "x",
      seeds: 1,
    });
    await call("POST", "/me/plan", { planId: "free" }, owner.H);
    await call("POST", "/me/plan", { planId: "monster" }, owner.H);
    assertEquals(capi.sent.map((e) => e.event_name), []);
  });
});
