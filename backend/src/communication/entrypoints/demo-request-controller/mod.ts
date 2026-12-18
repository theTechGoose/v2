import { Body, Context, Controller, Post } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";
import { CrmLeadCapture } from "@users/domain/coordinators/crm-lead-capture/mod.ts";
import { RateLimiter } from "@core/data/rate-limit/mod.ts";
import { LeadDrafts } from "@communication/domain/coordinators/lead-drafts/mod.ts";
import { teamInbox } from "@communication/domain/business/team-inbox/mod.ts";
import { MetaCapi } from "@communication/domain/data/meta-capi/mod.ts";
import { isInternalCookie } from "#meta-pixel/internal-traffic.ts"; // REQ-1286
import { visitorIdOf } from "#meta-pixel/visitor-id.ts"; // REQ-1287
import {
  clientIpOf,
  cookieValue,
  fbcOf,
  fbpOf,
} from "@communication/domain/business/meta-capi/mod.ts";
import { leadEvent } from "#meta-pixel/pixel.ts";
import { demoRequestEvents } from "#meta-pixel/standard-events.ts"; // REQ-1274
import { absoluteUrl, SITE_ORIGIN } from "#quote-flow/site-meta.ts";
import { UTM_KEYS } from "#lead-origin/mod.ts";
import {
  demoConfirmationSms,
  DemoRequestInvalid,
  demoTeamEmail,
  parseDemoRequest,
} from "@communication/domain/business/demo-request/mod.ts";

const MAX_PER_WINDOW = 5;
const WINDOW_MS = 60 * 60 * 1000;

/**
 * REQ-081/108/117 — POST /demo-request: the demo booking on /landing2, public and unauthenticated —
 * a specific day and time (REQ-108), the name, the cell and the email; or a call as soon as
 * possible with just a cell (REQ-090, back by REQ-117); or /landing4's Monster Assist demo request
 * (REQ-1172): the three qualifying answers, the name, the business, the cell and the email, no day.
 *
 * A booking is three things at once, in this order: the team's inbox gets it (the same inbox
 * the contact form reaches) with the date and the time on it, the person gets the text the page
 * promised ("Te confirmamos por texto"), and the phone is a CRM lead the way a code request is
 * (REQ-060/072: the outbox carries it, never this request). The reply says what was done —
 * `emailed`, `texted`, `lead` — so a text that could not go out (a landline, an opted-out number)
 * still leaves the booking with the team and the page can say so.
 *
 * REQ-1188 — a request that names the draft the page saved while it was typed (`draft`) marks that
 * draft sent.
 *
 * REQ-1211 — a request that was taken is the campaign's conversion: the server reports the Lead to
 * Meta's Conversions API with the event id the page's pixel fires the same Lead with (one per
 * phone — shared/meta-pixel leadEvent), and answers that id (`eventId`) so the browser uses the
 * very one; `capi` says whether the server's copy went. Only after everything above succeeded —
 * a refused or rate-limited request reports nothing — and never a reason to fail the lead.
 * REQ-1274 — after the Lead, what the request is goes too (shared demoRequestEvents, keyed by the
 * Lead's id): Schedule for a demo on a day, Contact for a call, SubmitApplication for Monster Assist.
 *
 * Rate-limited per phone at 5 an hour; a malformed body answers `{ ok:false, reason:"invalid",
 * field }` in the 200 envelope the other public forms use (ContactPublicController).
 */
@Controller("demo-request")
export class DemoRequestController {
  constructor(
    private email: EmailService,
    private sms: SmsService,
    private leads: CrmLeadCapture,
    private rateLimiter: RateLimiter,
    private drafts: LeadDrafts,
    private capi: MetaCapi,
  ) {}

  @Post()
  async submit(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    let req;
    try {
      req = parseDemoRequest(body);
    } catch (e) {
      if (e instanceof DemoRequestInvalid) {
        return ctx.json({ ok: false, reason: "invalid", field: e.field });
      }
      throw e;
    }
    const decision = await this.rateLimiter.take(
      "demo-request",
      req.phone,
      MAX_PER_WINDOW,
      WINDOW_MS,
    );
    if (!decision.allowed) {
      return ctx.json({
        ok: false,
        reason: "too_many_attempts",
        retryAfterMs: decision.resetMs,
      });
    }

    const mail = demoTeamEmail(req);
    const emailed = await this.email.send({
      account: null, // REQ-1180: the house's own demo-request alert — no account behind it
      to: teamInbox(),
      subject: mail.subject,
      htmlBody: mail.htmlBody,
    });
    const texted = await this.sms.send({
      account: null, // REQ-1180: the house's confirmation to a prospect — no account behind it
      to: req.phone,
      body: demoConfirmationSms(req),
    });
    await this.leads.enqueue(req.phone, req.origin); // REQ-211 — the lead says where it came from
    // REQ-1188 — the page saved what was typed as a draft; the request it became names it, so the
    // draft reads "sent" and the team is not told about an unsent form
    await this.drafts.sent((body as Record<string, unknown> | null)?.draft);

    // REQ-1211 — the conversion, server side: the Lead the page's pixel fires, with the same id
    const eventId = leadEvent(req.phone).eventId;
    const now = Date.now();
    // the request's headers, when there is a request to read (a direct call in a test has none)
    const header = (name: string): string | undefined =>
      (ctx as unknown as {
        req?: { header?: (n: string) => string | undefined };
      }).req
        ?.header?.(name) ?? undefined;
    const page = req.origin?.page ?? "/";
    const referer = header("referer") ?? "";
    const utm = req.origin?.utm;
    const who = {
      eventTimeMs: now,
      // the page the form was on, with the tags it was opened with — when the browser says so and
      // it is this site's; else the page the form named
      sourceUrl: referer.startsWith(`${SITE_ORIGIN}/`)
        ? referer
        : absoluteUrl(page),
      phone: req.phone,
      email: req.email,
      name: req.name,
      clientIp: clientIpOf(header),
      userAgent: header("user-agent"),
      fbp: fbpOf(cookieValue(header("cookie"), "_fbp")),
      fbc: fbcOf({
        cookie: cookieValue(header("cookie"), "_fbc"),
        fbclid: utm?.fbclid,
        nowMs: now,
      }),
      // REQ-1287 — the browser's persistent id, the one its pixel sends
      externalId: visitorIdOf(header("cookie")),
      // REQ-1286 — a browser the team uses: the lead is a lead, the conversion is not reported
      internal: isInternalCookie(header("cookie")),
      custom: {
        lead_mode: req.mode,
        ...(req.origin?.page ? { page: req.origin.page } : {}),
        ...Object.fromEntries(
          UTM_KEYS.filter((k) => utm?.[k]).map((k) => [k, utm![k] as string]),
        ),
      },
    };
    const reported = await this.capi.lead({ ...who, eventId });
    // REQ-1274 — and what the request is, with the id the page's pixel fires it with: a demo on a
    // day → Schedule, a call → Contact, an assist request → SubmitApplication. Never a reason to
    // fail the lead, never a change to the reply.
    for (const ev of demoRequestEvents(req.mode, eventId, req.day)) {
      try {
        await this.capi.track(ev, who);
      } catch (e) {
        console.warn(
          `[demo-request] ${ev.name} not reported: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }

    return ctx.json({
      ok: true,
      mode: req.mode, // REQ-117 — a demo on a day and a time, or a call as soon as possible; REQ-1172 — or an assist request
      day: req.day,
      time: req.time,
      emailed: emailed.ok,
      texted: texted.ok,
      lead: true,
      eventId, // REQ-1211 — the browser fires its Lead with this id
      capi: reported.ok,
    });
  }
}
