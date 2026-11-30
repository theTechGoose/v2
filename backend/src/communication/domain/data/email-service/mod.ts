import { Injectable } from "#danet/core";
import { encodeBase64 } from "#std/encoding/base64";
import {
  fromDocumonster,
  HOUSE_FROM,
  SEND_DOMAIN,
} from "@communication/domain/business/sender/mod.ts";
import {
  deliveredTo,
  deliveryEnv,
} from "@communication/domain/business/dev-recipient/mod.ts";
import { DEMO_NO_DISPATCH, isDemoAccount } from "@core/data/demo-account/mod.ts";

export interface EmailAttachment {
  /** Filename the recipient sees (e.g., "Agreement-1A0AE6B6.pdf"). */
  name: string;
  /** Raw bytes; will be base64-encoded into the Postmark payload. */
  content: Uint8Array;
  /** MIME type — e.g., "application/pdf", "image/png". */
  contentType: string;
}

export interface SendEmailInput {
  /**
   * REQ-1180 — the account this mail is sent FOR (its userId): the business whose quote, invoice,
   * receipt, alert or hire packet it is. `null` only for the house's own mail, with no account
   * behind it (a sign-in code, the sign-up notice to the team, the public contact form). Required,
   * so no send can forget to say: a demo account's mail is answered as delivered and never leaves.
   */
  account: string | null;
  to: string;
  subject: string;
  htmlBody: string;
  /** Optional From — a contractor's alias at documonster.com (REQ-123); otherwise the house From. */
  from?: string;
  /** Optional CC list — Postmark accepts a comma-separated string. */
  cc?: string[];
  /** REQ-175: where a reply should go (reply+<token>@<inbound domain>). */
  replyTo?: string;
  /** File attachments — Postmark base64-encodes them; we accept raw bytes. */
  attachments?: EmailAttachment[];
}

export interface SendEmailResult {
  ok: boolean;
  /** Postmark MessageID, when the dispatch happened. */
  messageId?: string;
  /** Reason if the send failed (or 'dev_mode_no_dispatch'). */
  reason?: string;
}

/** Postmark's /email request body (the fields this app sends). */
export interface PostmarkPayload {
  From: string;
  To: string;
  Cc?: string;
  ReplyTo?: string;
  Subject: string;
  HtmlBody: string;
  MessageStream: "outbound";
  Attachments?: { Name: string; Content: string; ContentType: string }[];
}

/** REQ-123 — the request Postmark gets: a send with no From leaves from the house address. Pure. */
export function postmarkPayload(input: Omit<SendEmailInput, "account">): PostmarkPayload {
  return {
    From: input.from ?? HOUSE_FROM,
    To: input.to,
    ...(input.cc?.length ? { Cc: input.cc.join(", ") } : {}),
    ...(input.replyTo?.trim() ? { ReplyTo: input.replyTo.trim() } : {}),
    Subject: input.subject,
    HtmlBody: input.htmlBody,
    MessageStream: "outbound",
    ...(input.attachments?.length
      ? {
        Attachments: input.attachments.map((a) => ({
          Name: a.name,
          Content: encodeBase64(a.content),
          ContentType: a.contentType,
        })),
      }
      : {}),
  };
}

/**
 * EmailService — thin wrapper over Postmark's transactional API.
 *
 * Configuration:
 *   - POSTMARK_API_KEY       (required for production)
 *   - POSTMARK_BASE_URL      (defaults to https://api.postmarkapp.com)
 *
 * The From is never configuration (REQ-123): the house From, or the alias a
 * coordinator passes — on documonster.com, or the send is refused.
 *
 * REQ-126: off the real deploy (DENO_DEPLOYMENT_ID unset) every send is addressed to
 * Raphael alone (dev-recipient), whoever the caller named — tests never mail the team.
 *
 * If POSTMARK_API_KEY is not set, the service operates in **dev mode**:
 *   - logs the email to stdout
 *   - returns `{ ok: true, reason: 'dev_mode_no_dispatch' }`
 * so local development + CI never accidentally send real email.
 *
 * Tests pass a custom `fetch` (or set POSTMARK_BASE_URL to a mock server)
 * to avoid hitting the real Postmark API.
 */
@Injectable()
export class EmailService {
  /**
   * Test seam: smoke tests assign a mock fetch here so the SDK call is
   * intercepted. Production leaves it null and EmailService uses
   * globalThis.fetch. Cannot be a constructor arg because Danet's DI
   * can't resolve plain-object params.
   */
  fetchOverride: typeof fetch | null = null;
  /** REQ-123 (the gate's find): the Postmark token a test hands in, so the
   *  test never steers the real one through process env — which `deno test
   *  --parallel` shares across modules, and other int files delete. */
  apiKeyOverride: string | null = null;
  /** REQ-1180: is the account a demo — assignable so a test can make the answer unknowable */
  demoCheck: (account: string) => Promise<boolean> = isDemoAccount;

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    const asked = postmarkPayload(input);
    if (!fromDocumonster(asked.From)) {
      return {
        ok: false,
        reason:
          `from ${asked.From} is not on ${SEND_DOMAIN}; every email leaves from ${SEND_DOMAIN} (REQ-123)`,
      };
    }
    // REQ-1180 — a demo account's mail never leaves, on any deploy, whoever it is addressed to: the
    // send is answered as delivered (the screens show their "sent"), the reason says it was not
    let demo: boolean;
    try {
      // the house's own mail (no account) asks nothing
      demo = input.account ? await this.demoCheck(input.account) : false;
    } catch (err) {
      // not knowing is not a reason to guess either way: the send fails, visibly, and nothing leaves
      return { ok: false, reason: `demo_check_failed: ${(err as Error).message}` };
    }
    if (demo) {
      console.log(
        `[email:demo] not sent (demo account ${input.account}) from=${asked.From} to=${asked.To} subject="${asked.Subject}"`,
      );
      return { ok: true, reason: DEMO_NO_DISPATCH };
    }
    // REQ-126 — off the real deploy (the gate, a box, the Mac, every test) the one recipient is
    // Raphael, whoever the caller addressed; the subject says who it was for
    const payload = deliveredTo(asked, deliveryEnv());

    const apiKey = this.apiKeyOverride ?? Deno.env.get("POSTMARK_API_KEY");
    if (!apiKey) {
      const attachLog = input.attachments?.length
        ? ` attachments=[${
          input.attachments.map((a) =>
            `${a.name} (${a.contentType}, ${a.content.byteLength}B)`
          ).join(", ")
        }]`
        : "";
      console.log(
        `[email:dev-mode] would send from=${payload.From} to=${payload.To} subject="${payload.Subject}"${attachLog}`,
      );
      return { ok: true, reason: "dev_mode_no_dispatch" };
    }

    const baseUrl = Deno.env.get("POSTMARK_BASE_URL") ??
      "https://api.postmarkapp.com";
    const f = this.fetchOverride ?? globalThis.fetch;

    try {
      const res = await f(`${baseUrl}/email`, {
        method: "POST",
        headers: {
          "Accept": "application/json",
          "Content-Type": "application/json",
          "X-Postmark-Server-Token": apiKey,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        // Drain the body so the response doesn't leak in tests.
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          reason: `postmark ${res.status}: ${text.slice(0, 200)}`,
        };
      }
      const body = await res.json() as { MessageID?: string };
      return { ok: true, messageId: body.MessageID };
    } catch (err) {
      return { ok: false, reason: (err as Error).message };
    }
  }
}
