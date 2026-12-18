import { Body, Context, Controller, Post } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  validateSync,
} from "#class-validator";
import { plainToInstance } from "#class-transformer";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { RateLimiter } from "@core/data/rate-limit/mod.ts";
import { teamInbox } from "@communication/domain/business/team-inbox/mod.ts";
import {
  type LeadOrigin,
  leadOriginLabel,
  leadOriginOf,
} from "#lead-origin/mod.ts";
import { MetaCapi } from "@communication/domain/data/meta-capi/mod.ts"; // REQ-1274
import { isInternalCookie } from "#meta-pixel/internal-traffic.ts"; // REQ-1286
import { visitorIdOf } from "#meta-pixel/visitor-id.ts"; // REQ-1287
import {
  clientIpOf,
  cookieValue,
  fbcOf,
  fbpOf,
} from "@communication/domain/business/meta-capi/mod.ts";
import { contactFormEvent } from "#meta-pixel/standard-events.ts";
import { absoluteUrl, SITE_ORIGIN } from "#quote-flow/site-meta.ts";
import { customerPhoneE164 } from "#quote-flow/customer-contact.ts";

const MAX_PER_WINDOW = 5;
const WINDOW_MS = 60 * 60 * 1000;

class ContactDto {
  @IsString() @MinLength(1) @MaxLength(120)
  name!: string;
  @IsEmail()
  email!: string;
  /** REQ-068 — the number the person may be texted on; optional. */
  @IsOptional() @IsString() @MaxLength(40)
  phone?: string;
  @IsString() @MinLength(1) @MaxLength(200)
  subject!: string;
  @IsString() @MinLength(1) @MaxLength(5000)
  message!: string;
  /** REQ-068 — the SMS consent box: a yes or a no, on record with the inquiry. */
  @IsOptional() @IsBoolean()
  smsConsent?: boolean;
}

function parseContact(input: unknown): ContactDto {
  const dto = plainToInstance(ContactDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid contact: ${JSON.stringify(errors)}`);
  }
  return dto;
}

/**
 * POST /contact — public, unauthenticated landing-page contact form.
 *
 * Rate-limited per email at 5 submissions per hour. The destination is
 * the team inbox (`teamInbox()`, CONTACT_INBOX to override); the mail
 * leaves from the house From (REQ-123), so no extra config is required.
 *
 * Returns `{ ok: false, reason: "too_many_attempts" }` instead of HTTP
 * 429 to match the convention used by other public endpoints in this
 * codebase (TaxIdentityPublicController). The proxy layer maps `ok:false`
 * to the appropriate status if it cares.
 *
 * REQ-1274 — a form that was taken (the team's mail went) is Meta's Contact: the server sends it
 * through the Conversions API with the id the page's pixel fires it with (shared contactFormEvent,
 * one per address), the same way the demo request reports its Lead. Never a change to the reply.
 */
@Controller("contact")
export class ContactPublicController {
  constructor(
    private email: EmailService,
    private rateLimiter: RateLimiter,
    /** REQ-1274 — optional so a test may hand the controller only the seats it reads */
    private capi?: MetaCapi,
  ) {}

  @Post()
  async submit(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const dto = parseContact(body);
    // REQ-211 — the landing page and the ad the form was on, read leniently off the raw body: junk is dropped, never a refused inquiry
    const origin = leadOriginOf(body);
    const decision = await this.rateLimiter.take(
      "contact-form",
      dto.email.toLowerCase(),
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

    const subject = `[contact] ${dto.subject}`;
    const htmlBody = renderContactHtml(dto, origin);
    // the team inboxes, the one list the demo booking reaches too (REQ-081)
    const recipient = teamInbox();

    // REQ-1180: house mail to the team — a public form has no account behind it
    const result = await this.email.send({
      account: null,
      to: recipient,
      subject,
      htmlBody,
    });
    if (result.ok) await reportContact(this.capi, ctx, dto, origin);
    return ctx.json({ ok: result.ok, reason: result.reason });
  }
}

/** REQ-1274 — the server's copy of the form's Contact; never throws. Outside the class: Danet
 *  routes every method of a controller, so an undecorated one breaks the app's boot */
async function reportContact(
  capi: MetaCapi | undefined,
  ctx: ExecutionContext,
  dto: ContactDto,
  origin?: LeadOrigin,
): Promise<void> {
  try {
    if (!capi) return;
    const event = contactFormEvent({ email: dto.email, phone: dto.phone });
    if (!event) return;
    const now = Date.now();
    // the request's headers, when there is a request to read (a direct call in a test has none)
    const header = (name: string): string | undefined =>
      (ctx as unknown as {
        req?: { header?: (n: string) => string | undefined };
      }).req
        ?.header?.(name) ?? undefined;
    const referer = header("referer") ?? "";
    await capi.track(event, {
      eventTimeMs: now,
      sourceUrl: referer.startsWith(`${SITE_ORIGIN}/`)
        ? referer
        : absoluteUrl(origin?.page ?? "/contact"),
      phone: customerPhoneE164(dto.phone ?? "") ?? undefined, // Meta hashes the number with its country code
      email: dto.email,
      name: dto.name,
      clientIp: clientIpOf(header),
      userAgent: header("user-agent"),
      fbp: fbpOf(cookieValue(header("cookie"), "_fbp")),
      fbc: fbcOf({
        cookie: cookieValue(header("cookie"), "_fbc"),
        fbclid: origin?.utm?.fbclid,
        nowMs: now,
      }),
      externalId: visitorIdOf(header("cookie")), // REQ-1287
      internal: isInternalCookie(header("cookie")), // REQ-1286
      custom: origin?.page ? { page: origin.page } : {},
    });
  } catch (e) {
    console.warn(
      `[contact] Contact not reported: ${
        e instanceof Error ? e.message : String(e)
      }`,
    );
  }
}

/**
 * REQ-068 — the phone (when given) and the SMS consent are printed with the
 * inquiry, so the team's inbox is the record of who agreed to be texted.
 */
function renderContactHtml(c: ContactDto, origin?: LeadOrigin): string {
  const phone = c.phone?.trim();
  const page = leadOriginLabel(origin); // REQ-211
  return `
<h2>New contact-form submission</h2>
<p><strong>Page:</strong> ${page ? escapeHtml(page) : "—"}</p>
<p><strong>From:</strong> ${escapeHtml(c.name)} &lt;${
    escapeHtml(c.email)
  }&gt;</p>
${
    phone
      ? `<p><strong>Phone:</strong> ${escapeHtml(phone)}</p>\n`
      : ""
  }<p><strong>SMS consent:</strong> ${c.smsConsent === true ? "yes" : "no"}</p>
<p><strong>Subject:</strong> ${escapeHtml(c.subject)}</p>
<hr/>
<pre style="white-space: pre-wrap; font-family: inherit;">${
    escapeHtml(c.message)
  }</pre>
`.trim();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}
