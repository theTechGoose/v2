import { Injectable } from "#danet/core";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";
import { LogPaperworkMessage } from "@communication/domain/coordinators/log-paperwork-message/mod.ts";
import { type Lang, t } from "@core/i18n/mod.ts";
import { SITE_ORIGIN } from "#quote-flow/site-meta.ts";
import {
  customerOnDocument,
  docRef,
  docTitle,
} from "@paperwork/domain/business/doc-render/mod.ts";

const APP_URL = (() => {
  const explicit = Deno.env.get("APP_URL")?.trim() || undefined;
  const isProd = Deno.env.get("APP_ENV")?.toLowerCase() === "prod" ||
    !!Deno.env.get("DENO_DEPLOYMENT_ID");
  if (isProd) return explicit ?? SITE_ORIGIN;
  if (explicit && /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(explicit)) {
    return explicit;
  }
  return "http://localhost:5280";
})();

/** PaymentMethod → the "paid <phrase>" words /invoices already uses ("via Venmo", "by check") */
const METHOD_PHRASE_KEY: Record<string, string> = {
  ach: "invoicesPage.method.ach",
  card: "invoicesPage.method.card",
  cash: "invoicesPage.method.cash",
  cashapp: "invoicesPage.method.cashApp",
  check: "invoicesPage.method.check",
  other: "invoicesPage.method.other",
  paypal: "invoicesPage.method.paypal",
  venmo: "invoicesPage.method.venmo",
  zelle: "invoicesPage.method.zelle",
};

/** integer cents → "$65.00" / "$1,234.50": to the cent, to compare with the Venmo/Zelle/bank line */
function money(cents: number): string {
  return `$${
    (cents / 100).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  }`;
}

/**
 * SendClaimAlert — REQ-1227 ("Venmo, Zelle, or Check, they want confirmation if they paid").
 * A customer said they paid on the invoice link: the OWNER gets one text and one email, in the
 * owner's language — who, how much, how, which invoice, the reference the customer typed — with
 * a link that opens that invoice, where they confirm it or answer "Didn't get it". DocuMonster
 * never sees the money (it moves between the customer's and the business's own accounts), so
 * the alert asks the owner to check before confirming.
 *
 * Whether a claim is news is the caller's call (`claimAlertDue`). Best-effort like the other
 * owner alerts: a sender that fails or throws is logged and never fails the customer's claim.
 * The in-app bell (NotifyOnEvent) fires independently off the same domain event.
 */
@Injectable()
export class SendClaimAlert {
  constructor(
    private invoices: InvoiceStore,
    private customers: CustomerStore,
    private users: UserStore,
    private email: EmailService,
    private sms: SmsService,
    private commsLog: LogPaperworkMessage,
  ) {}

  async run(invoiceId: string): Promise<{ ok: boolean; reason?: string }> {
    const invoice = await this.invoices.get(invoiceId);
    const claim = invoice.paymentIntent;
    if (invoice.status !== "claimed" || !claim) {
      return { ok: false, reason: "not_claimed" };
    }
    const [owner, customer] = await Promise.all([
      this.users.get(invoice.userId).catch(() => undefined),
      invoice.customerId
        ? this.customers.getOwned(invoice.customerId, invoice.userId).catch(() =>
          undefined
        )
        : Promise.resolve(undefined),
    ]);
    if (!owner) return { ok: false, reason: "no_owner" };

    const lang: Lang = owner.language === "es" ? "es" : "en";
    const shown = customerOnDocument(invoice, customer);
    const name = shown?.name?.trim() || shown?.businessName?.trim() ||
      claim.claimedBy?.trim() || t(lang, "notify.fallbackClient");
    const methodKey = METHOD_PHRASE_KEY[claim.method] ?? METHOD_PHRASE_KEY.other;
    const vars = {
      name,
      amount: money(claim.amount),
      method: t(lang, methodKey),
      doc: docTitle("invoice", invoice, lang),
      url: `${APP_URL}/invoices?open=${invoice.id}`,
    };
    const reference = claim.reference?.trim();
    const refLine = reference ? t(lang, "claimAlert.ref", { reference }) : "";
    const subject = `${t(lang, "claimAlert.email.subject", vars)} · ${docRef(invoice)}`;
    const body = [t(lang, "claimAlert.sms", vars), refLine].filter(Boolean).join("\n");

    let sentAny = false;
    const to = owner.email?.trim();
    if (to) {
      try {
        const res = await this.email.send({
          account: invoice.userId,
          to,
          subject,
          htmlBody: renderHtml({ ...vars, lang, refLine }),
        });
        console.log(
          `[send-claim-alert] invoice ${invoiceId} email → ${to}: ok=${res.ok}${
            res.reason ? ` (${res.reason})` : ""
          }`,
        );
        if (res.ok) {
          // a note to the owner, not a delivery to the customer: no paperworkId tag (P-32)
          await this.commsLog.run({
            userId: invoice.userId,
            customerId: invoice.customerId,
            channel: "email",
            content: `invoice ${invoiceId} claimed — alert email to ${to}: ${body}`,
            subject,
            toAddress: to,
          });
        }
        sentAny = sentAny || res.ok;
      } catch (err) {
        console.error("[send-claim-alert] email failed:", err);
      }
    }
    const phone = owner.phoneNumber?.trim();
    if (phone) {
      try {
        const res = await this.sms.send({ account: invoice.userId, to: phone, body });
        console.log(
          `[send-claim-alert] invoice ${invoiceId} sms → ${phone}: ok=${res.ok}${
            res.reason ? ` (${res.reason})` : ""
          }`,
        );
        if (res.ok) {
          await this.commsLog.run({
            userId: invoice.userId,
            customerId: invoice.customerId,
            channel: "text",
            content: `invoice ${invoiceId} claimed — alert text: ${body}`,
            toAddress: phone,
          });
        }
        sentAny = sentAny || res.ok;
      } catch (err) {
        console.error("[send-claim-alert] sms failed:", err);
      }
    }
    return sentAny ? { ok: true } : { ok: false, reason: "not_sent" };
  }
}

function renderHtml(o: {
  name: string;
  amount: string;
  method: string;
  doc: string;
  url: string;
  lang: Lang;
  refLine: string;
}): string {
  const { lang } = o;
  const headline = t(lang, "claimAlert.email.headline", {
    name: escapeHtml(o.name),
    amount: escapeHtml(o.amount),
    method: escapeHtml(o.method),
  });
  return `<!doctype html>
<html><body style="margin:0;padding:32px 16px;background:#f7f6f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1c2c30">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:18px;padding:28px 32px;box-shadow:0 8px 32px rgba(20,72,82,0.08)">
    <div style="font-size:11px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:#d94e4e">${
    escapeHtml(t(lang, "brand.name"))
  }</div>
    <div data-doc-ref style="margin-top:10px;font-size:12px;font-weight:800;color:#6b7a7e">${
    escapeHtml(o.doc)
  }</div>
    <div style="margin-top:18px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-weight:900;font-size:24px;letter-spacing:-0.02em;color:#144852">${headline}</div>${
    o.refLine
      ? `\n    <p data-claim-ref style="margin:12px 0 0;color:#1c2c30;font-size:15px;line-height:1.55;font-weight:700">${
        escapeHtml(o.refLine)
      }</p>`
      : ""
  }
    <p style="margin:14px 0 0;color:#1c2c30;font-size:15px;line-height:1.55">${
    escapeHtml(t(lang, "claimAlert.email.body"))
  }</p>
    <a href="${
    escapeHtml(o.url)
  }" style="display:inline-block;margin-top:20px;background:#519843;color:#fff;font-weight:800;font-size:14px;padding:12px 22px;border-radius:12px;text-decoration:none">${
    escapeHtml(t(lang, "claimAlert.email.cta"))
  }</a>
  </div>
</body></html>`;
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
