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
import { type LeadOrigin, leadOriginLabel, leadOriginOf } from "#lead-origin/mod.ts";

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
 */
@Controller("contact")
export class ContactPublicController {
  constructor(
    private email: EmailService,
    private rateLimiter: RateLimiter,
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
    return ctx.json({ ok: result.ok, reason: result.reason });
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
