import { Injectable } from "#danet/core";
import { LoadBusinessLogo } from "@paperwork/domain/coordinators/load-business-logo/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";
import {
  customerSmsTarget,
  dispatchCustomerSms,
} from "@paperwork/domain/business/customer-sms/mod.ts";
import { businessFrom } from "@communication/domain/business/sender/mod.ts";
import {
  emailLogo,
  emailLogoHtml,
} from "@paperwork/domain/business/email-logo/mod.ts";
import { ShortLinkStore } from "@paperwork/domain/data/shortlink-store/mod.ts";
import { RenderReceiptPdf } from "@paperwork/domain/coordinators/render-receipt-pdf/mod.ts";
import { MarkInvoicePaid } from "@paperwork/domain/coordinators/mark-invoice-paid/mod.ts";
import { ComputeInvoiceBalance } from "@paperwork/domain/coordinators/compute-invoice-balance/mod.ts";
import { LogPaperworkMessage } from "@communication/domain/coordinators/log-paperwork-message/mod.ts";
import { EventBus } from "@core/business/events/mod.ts";
import { type Lang, t } from "@core/i18n/mod.ts";
import { outboundSenderFirstName } from "#quote-flow/outbound-identity.ts";
import { resolveCommsLanguage } from "#quote-flow/comms-language.ts"; // REQ-715
import { withSendLang } from "#quote-flow/share-link.ts"; // REQ-715
import type { PaymentMethod } from "@paperwork/dto/invoice.ts";
import type { PaymentMethod as PaymentStorageMethod } from "@paperwork/dto/payment.ts";
import { SITE_ORIGIN } from "#quote-flow/site-meta.ts";
import { percentLabel } from "#payments/card-fee.ts"; // REQ-1228
import { paymentDetailsEmailHtml } from "#documents/payment-details.ts"; // REQ-1259
import {
  DUPLICATE_REFERENCE,
  type DuplicatePayment,
} from "#documents/payment-reference.ts"; // REQ-1283
import {
  findDuplicatePayment,
  recordOnce,
} from "@paperwork/domain/coordinators/duplicate-reference/mod.ts"; // REQ-1283
import {
  customerOnDocument,
  docRef,
  docTitle,
  type RenderedCustomer,
  renderWord,
} from "@paperwork/domain/business/doc-render/mod.ts";

/**
 * ConfirmPayment — contractor-side "I got it" coordinator.
 *
 * Wires up the closing half of the manual-payment loop:
 *   1. Take the customer's existing `paymentIntent` on the invoice.
 *   2. Mint a real `Payment` row (the canonical record-of-funds-received).
 *   3. Flip the invoice to `paid`, stamp `paidAt`, clear the intent.
 *   4. Render a receipt PDF (via RenderReceiptPdf, sibling of the agreement PDF).
 *   5. Fire receipt email (to customer + CC contractor) + SMS receipt
 *      with a short-link to the public invoice page.
 *   6. Emit an `invoice:paid` domain event.
 *
 * Idempotent: if the invoice is already `paid`, the coordinator no-ops
 * and returns `{ ok: true, reason: 'already_paid' }`. Dispatch failures
 * (email/SMS) DON'T roll back the Payment row — the contractor still
 * sees it as paid; the receipt resend is a separate retry.
 */
@Injectable()
export class ConfirmPayment {
  constructor(
    private invoices: InvoiceStore,
    private payments: PaymentStore,
    private customers: CustomerStore,
    private users: UserStore,
    private identity: BusinessIdentityStore,
    private email: EmailService,
    private sms: SmsService,
    private shortlinks: ShortLinkStore,
    private receiptPdf: RenderReceiptPdf,
    private commsLog: LogPaperworkMessage,
    private bus: EventBus,
    private markPaid: MarkInvoicePaid,
    private balance: ComputeInvoiceBalance,
    private logos: LoadBusinessLogo = new LoadBusinessLogo(),
  ) {}

  private referenceStores() {
    return {
      payments: this.payments,
      invoices: this.invoices,
      customers: this.customers,
    };
  }

  /**
   * REQ-1283: the payment that already has this reference number, were a
   * payment of `method` recorded on the invoice — asked by the chat, voice
   * and photo recorders BEFORE they stamp a claim on it. Null: none.
   */
  async duplicateOf(
    userId: string,
    invoiceId: string,
    entry: { reference?: string; method: PaymentMethod },
  ): Promise<DuplicatePayment | null> {
    if (!entry.reference) return null;
    const invoice = await this.invoices.getOwned(invoiceId, userId);
    return await findDuplicatePayment(this.referenceStores(), userId, {
      reference: entry.reference,
      method: mapMethod(entry.method),
      customerId: invoice.customerId,
    });
  }

  async run(
    userId: string,
    invoiceId: string,
    /** REQ-930: the reference the owner typed in the "Mark as paid" modal.
     *  When given it replaces the customer's claimed one (trimmed; empty =
     *  no reference). Omitted (voice, card) keeps the claim's. */
    opts: {
      reference?: string;
      /** REQ-1215: a processor's card charge (RecordCardPayment) — stamped on
       *  the payment so its amount, method and invoice stay as charged. */
      processor?: "stripe" | "square";
    } = {},
  ): Promise<{
    ok: boolean;
    reason?: string;
    paymentId?: string;
    /** REQ-1283: with reason `duplicate_reference` — the payment that
     *  already has the number; nothing was recorded, the claim stays */
    duplicate?: DuplicatePayment;
  }> {
    const invoice = await this.invoices.getOwned(invoiceId, userId);
    if (invoice.status === "paid") {
      return { ok: true, reason: "already_paid" };
    }
    const claim = invoice.paymentIntent;
    if (!claim) {
      return { ok: false, reason: "no_payment_intent" };
    }
    const intent = withOwnerReference(claim, opts.reference);
    // REQ-1228: a card fee rode the charge — kept on the payment, apart from
    // the invoice money (`amount`), and shown on the receipt as its own line
    const cardFee = cardFeeOf(intent);

    // 1. Mint the Payment row.
    const row = {
      invoiceId: invoice.id,
      amount: intent.amount,
      method: mapMethod(intent.method),
      receivedAt: new Date().toISOString(),
      ...(intent.reference ? { reference: intent.reference } : {}),
      ...(opts.processor ? { processor: opts.processor } : {}), // REQ-1215
      ...(cardFee
        ? {
          surchargeCents: cardFee.feeCents,
          surchargePercentTenths: cardFee.percentTenths,
        }
        : {}), // REQ-1228
    };
    // REQ-1283: a reference number already on a payment is refused before
    // anything is written — the claim stays for the owner to correct or turn
    // down. A processor's own charge id is not a number anybody typed, and
    // RecordCardPayment already records a charge once.
    const minted = opts.processor
      ? { value: await this.payments.create(userId, row) }
      : await recordOnce(
        this.referenceStores(),
        userId,
        {
          reference: row.reference,
          method: row.method,
          customerId: invoice.customerId,
        },
        () => this.payments.create(userId, row),
      );
    if (minted.duplicate) {
      return {
        ok: false,
        reason: DUPLICATE_REFERENCE,
        duplicate: minted.duplicate,
      };
    }
    const payment = minted.value;

    // 2. REQ-202: one bill, one balance. The ledger decides whether this
    // payment closes the invoice (status paid; the balance coordinator sends
    // the invoice stamped PAID, REQ-020) or leaves a balance (a partial
    // payment: the invoice reopens for the rest). The claim is consumed
    // either way.
    await this.balance.run(invoice.id, userId);
    const paidAt = new Date().toISOString();
    const updated = await this.invoices.update(invoice.id, userId, {
      paymentIntent: null,
    });

    // REQ-224: the feed line names the client as the bill shows them.
    let customerName: string | undefined;
    // REQ-556 (demo-loop cycle 4, M7): what this receipt actually reached.
    let receiptEmailed = false;
    let receiptTexted = false;

    // 3. Best-effort receipt dispatch.
    try {
      const [customer, contractor, biz] = await Promise.all([
        invoice.customerId
          ? this.customers.getOwned(invoice.customerId, userId).catch(() =>
            undefined
          )
          : Promise.resolve(undefined),
        this.users.get(userId).catch(() => undefined),
        this.identity.get(userId).catch(() => null),
      ]);
      const onBill = customerOnDocument(updated, customer);
      customerName = (onBill?.name ?? onBill?.businessName)?.trim() ||
        undefined;
      const businessName = biz?.businessName?.trim() ||
        biz?.legalName?.trim() || contractor?.name?.trim();
      // REQ-715 (demo-loop cycle 5, m31): the receipt — email, text and its
      // PDF — speaks the customer's own language, else the business's send
      // default, else en.
      const lang: Lang = resolveCommsLanguage({
        customerLanguage: customer?.language,
        identityCommsLanguage: biz?.commsLanguage,
        sendLanguages: biz?.commsLanguages, // REQ-925
      });
      const pdfBytes = await this.receiptPdf.run({
        invoice: updated,
        customer,
        contractor,
        ...(businessName ? { businessName } : {}),
        method: intent.method,
        ...(intent.reference ? { reference: intent.reference } : {}),
        confirmedAt: paidAt,
        lang,
        // REQ-628: the business's logo heads the receipt
        logo: await this.logos.run(userId),
        ...(cardFee ? { cardFee } : {}), // REQ-1228
      });

      if (customer?.email) {
        // REQ-204: "Receipt for INV-5000" — the receipt names the bill by number
        const subject = renderReceiptSubject(updated, lang);
        const htmlBody = renderReceiptHtml({
          invoice: updated,
          customer,
          contractor,
          businessName,
          intent,
          amount: intent.amount,
          receivedAt: payment.receivedAt, // REQ-1259
          ...(cardFee ? { cardFee } : {}), // REQ-1228
          lang,
          // REQ-628: headed by the business's own logo, or its name as a wordmark
          logoHtml: emailLogoHtml(emailLogo({
            appUrl: Deno.env.get("APP_URL") ?? SITE_ORIGIN,
            kind: "invoice",
            id: updated.id,
            biz,
            ...(businessName ? { fallbackName: businessName } : {}),
          })),
        });
        const mailed = await this.email.send({
          account: userId,
          to: customer.email,
          subject,
          htmlBody,
          // REQ-628: under the business's name, never DocuMonster
          from: businessFrom({ alias: biz?.emailAlias, name: businessName }),
          ...(contractor?.email ? { cc: [contractor.email] } : {}),
          attachments: [{
            name: t(lang, "confirmPayment.email.attachmentName", {
              id: docRef(updated).replace(/^#/, ""),
            }),
            content: pdfBytes,
            contentType: "application/pdf",
          }],
        });
        receiptEmailed = mailed.ok;
        // REQ-784 (demo-loop dv1, d12): the receipt is a customer message —
        // the outbox lists it, sent or not, with the email as sent.
        await this.commsLog.outbox({
          userId,
          channel: "email",
          kind: "receipt",
          language: lang,
          ok: mailed.ok,
          ...(mailed.ok ? {} : { reason: mailed.reason }),
          customerId: invoice.customerId,
          customerName,
          to: customer.email,
          docId: invoice.id,
          docRef: docRef(updated),
          subject,
          body: htmlBody,
        });
        // UX-30: the promised receipt must be auditable in the comms trail,
        // like every other outbound paperwork dispatch.
        await this.commsLog.run({
          userId,
          customerId: invoice.customerId,
          channel: "email",
          content: t(lang, "confirmPayment.email.body", {
            amount: fmtUSD(intent.amount),
            ref: "",
          }),
          subject,
          htmlBody,
          toAddress: customer.email,
          paperworkId: invoice.id,
          paperworkType: "invoice",
        });
      }
      // REQ-523 (demo m16): only a number that can take a text gets the
      // receipt text — a missing, invalid or fictional one is skipped.
      const smsTo = customerSmsTarget(customer?.phoneNumber);
      if (!smsTo.ok && smsTo.failureCode !== "missing") {
        // REQ-784: a phone on file that can't take the text — "not texted" and why
        await this.commsLog.outbox({
          userId,
          channel: "text",
          kind: "receipt",
          language: lang,
          ok: false,
          reasonCode: smsTo.failureCode,
          customerId: invoice.customerId,
          customerName,
          to: "e164" in smsTo ? smsTo.e164 : customer?.phoneNumber ?? "",
          docId: invoice.id,
          docRef: docRef(updated),
        });
      }
      if (smsTo.ok) {
        // Mint a shortlink back to the public invoice page so the SMS
        // receipt is a single short line.
        let shortUrl = "";
        try {
          const link = await this.shortlinks.findOrCreate(
            userId,
            "invoice",
            invoice.id,
          );
          const appUrl = Deno.env.get("APP_URL") ??
            SITE_ORIGIN;
          // REQ-715 (REQ-342 parity): opens the invoice in the receipt's language
          shortUrl = withSendLang(`${appUrl}/s/${link.code}`, lang);
        } catch { /* fall through to no-url body */ }
        // REQ-204: greet the customer as snapshotted on the bill
        const shownCustomer = customerOnDocument(updated, customer);
        const customerFirst =
          (shownCustomer?.name ?? shownCustomer?.businessName)?.trim().split(
            /\s+/,
          )[0];
        // UX-26: the receipt sender token goes through the shared identity
        // helper — the seeded placeholder ("Nuevo"/"New") never leaks out.
        const senderFirst = outboundSenderFirstName(contractor?.name);
        const lead = customerFirst
          ? t(lang, "confirmPayment.sms.lead", { name: customerFirst })
          : "";
        const tail = senderFirst
          ? t(lang, "confirmPayment.sms.tail", { name: senderFirst })
          : "";
        // REQ-204: the text names the bill — "… Receipt: <url> (INV-5000)"
        // REQ-1228: a card fee is named in the text too (what the card was charged)
        const feeNote = cardFee
          ? t(lang, "confirmPayment.fee.smsSuffix", {
            fee: fmtCents(cardFee.feeCents),
            total: fmtCents(cardFee.chargedCents),
          })
          : "";
        const body = `${
          t(lang, "confirmPayment.sms.body", {
            lead,
            amount: fmtUSD(intent.amount),
            url: shortUrl,
            tail,
          })
        } (${docRef(updated)})${feeNote}`;
        // REQ-523: the same guarded dispatch as every other customer text.
        const res = await dispatchCustomerSms(this.sms, {
          account: userId,
          to: smsTo.e164,
          body,
          uiLang: lang,
        });
        // REQ-784: the receipt text, in the outbox, sent or not and why
        await this.commsLog.outbox({
          userId,
          channel: "text",
          kind: "receipt",
          language: lang,
          ok: res.ok,
          ...(res.ok
            ? {}
            : { reasonCode: res.failureCode, reason: res.reason }),
          customerId: invoice.customerId,
          customerName,
          to: res.to,
          docId: invoice.id,
          docRef: docRef(updated),
          body,
        });
        // UX-30: log the receipt SMS to the comms trail — REQ-523: only a
        // text the provider accepted, never a refused or rejected one.
        if (res.ok) {
          receiptTexted = true;
          await this.commsLog.run({
            userId,
            customerId: invoice.customerId,
            channel: "text",
            content: body,
            toAddress: res.to,
            paperworkId: invoice.id,
            paperworkType: "invoice",
          });
        } else {
          console.warn(
            `[confirm-payment] receipt text to ${res.to} not sent: ${
              res.detail ?? res.reason
            }`,
          );
        }
      }
    } catch (err) {
      console.error("[confirm-payment] receipt dispatch failed:", err);
    }

    // REQ-556 (demo-loop cycle 4, M7): record where the receipt went, so the
    // paid card and /i never say "sent" / "in your inbox" when it went
    // nowhere. MarkInvoicePaid recorded its PAID-invoice email; an email
    // either one delivered wins, then a delivered text, else "none".
    try {
      const current = await this.invoices.getOwned(invoice.id, userId);
      if (current.status === "paid") {
        const via = receiptEmailed || current.receiptSentVia === "email"
          ? "email"
          : receiptTexted
          ? "text"
          : "none";
        if (current.receiptSentVia !== via) {
          await this.invoices.update(invoice.id, userId, {
            receiptSentVia: via,
          });
        }
      }
    } catch (err) {
      console.error(
        "[confirm-payment] could not record the receipt delivery:",
        err,
      );
    }

    // 4. Emit event for activity feed + dashboard counters.
    try {
      await this.bus.emit({
        userId,
        entityType: "invoice",
        entityId: invoice.id,
        action: "paid",
        data: {
          // REQ-224 (demo M36): integer cents, named as such — the notifier
          // formats the money per viewer. Never the bare number as `amount`.
          amountCents: intent.amount,
          ...(cardFee ? { surchargeCents: cardFee.feeCents } : {}), // REQ-1228
          method: intent.method,
          ...(customerName ? { customerName } : {}),
          ...(intent.reference ? { reference: intent.reference } : {}),
        },
      });
    } catch (err) {
      console.error("[confirm-payment] event emit failed:", err);
    }

    return { ok: true, paymentId: payment.id };
  }
}

/** REQ-1228: the card fee a claim carries (RecordCardPayment sets it), or
 *  undefined — with what the card was charged in all. */
export function cardFeeOf(
  claim: {
    amount: number;
    surchargeCents?: number;
    surchargePercentTenths?: number;
  },
):
  | { feeCents: number; percentTenths: number; chargedCents: number }
  | undefined {
  const fee = Math.round(claim.surchargeCents ?? 0);
  if (!(fee > 0)) return undefined;
  return {
    feeCents: fee,
    percentTenths: Math.round(claim.surchargePercentTenths ?? 0),
    chargedCents: Math.round(claim.amount) + fee,
  };
}

/** REQ-930: the claim with the owner's entered reference in place of the
 *  customer's — trimmed, and dropped when empty. `undefined` keeps it. */
export function withOwnerReference<T extends { reference?: string }>(
  claim: T,
  reference: string | undefined,
): T {
  if (reference === undefined) return claim;
  const { reference: _claimed, ...rest } = claim;
  const ref = reference.trim();
  return (ref ? { ...rest, reference: ref } : rest) as T;
}

/** Map the invoice payment-intent method to the stored Payment method. The
 *  Payment DTO now carries the peer-to-peer wallets too, so we preserve HOW
 *  the customer paid (Zelle/Venmo/Cash App/PayPal) instead of flattening to
 *  "other". Anything unrecognised still falls back to "other". */
function mapMethod(m: PaymentMethod): PaymentStorageMethod {
  switch (m) {
    case "cash":
      return "cash";
    case "check":
      return "check";
    case "ach":
      return "ach";
    case "venmo":
      return "venmo";
    case "zelle":
      return "zelle";
    case "cashapp":
      return "cashapp";
    case "paypal":
      return "paypal";
    case "card":
      return "card";
    default:
      return "other";
  }
}

/** REQ-1228: money to the cent ("$1.95", "$65.00") — the fee breakdown */
function fmtCents(cents: number): string {
  return `$${
    (cents / 100).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  }`;
}

function fmtUSD(cents: number): string {
  return `$${
    (cents / 100).toLocaleString("en-US", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  }`;
}

/** REQ-204: "Receipt for INV-5000" / "Recibo de INV-5000" — the receipt names the invoice. */
export function renderReceiptSubject(
  invoice: { id: string; number?: string },
  lang: Lang,
): string {
  return renderWord(lang, "receiptFor", { number: docRef(invoice) });
}

export function renderReceiptHtml(opts: {
  /** REQ-204: the bill the receipt is for — named by number, customer as snapshotted */
  invoice: {
    id: string;
    number?: string;
    version?: number;
    status?: string;
    sentAt?: string;
    publishedAt?: string;
    billTo?: RenderedCustomer;
    customerSnapshot?: RenderedCustomer;
  };
  customer?: RenderedCustomer;
  contractor?: { name?: string };
  businessName?: string;
  intent: { method: PaymentMethod; reference?: string };
  amount: number;
  /** REQ-1259: the day the payment was received — the Payment details' date */
  receivedAt?: string;
  /** REQ-1228: the card fee on top of `amount` — its own lines in the receipt */
  cardFee?: { feeCents: number; percentTenths: number; chargedCents: number };
  lang: Lang;
  /** REQ-628: the business's logo (or wordmark) heading the receipt */
  logoHtml?: string;
}): string {
  const { lang } = opts;
  const businessLabel = opts.businessName ?? opts.contractor?.name ??
    t(lang, "paperworkEmail.senderFallback");
  const shown = customerOnDocument(opts.invoice, opts.customer);
  const customerFirst = (shown?.name ?? shown?.businessName)?.trim().split(
    /\s+/,
  )[0];
  const headline = customerFirst
    ? t(lang, "confirmPayment.email.headline", {
      name: escapeHtml(customerFirst),
    })
    : t(lang, "confirmPayment.email.headlineNoName");
  const ref = opts.intent.reference
    ? t(lang, "confirmPayment.email.refSuffix", {
      reference: escapeHtml(opts.intent.reference),
    })
    : "";
  return `<!doctype html>
<html><body style="margin:0;padding:32px 16px;background:#f7f6f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1c2c30">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:18px;padding:28px 32px;box-shadow:0 8px 32px rgba(20,72,82,0.08)">
    ${
    opts.logoHtml ??
      `<div style="font-size:11px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:#d94e4e">${
        escapeHtml(businessLabel)
      }</div>`
  }
    <div data-doc-ref style="margin-top:10px;font-size:12px;font-weight:800;color:#6b7a7e">${
    escapeHtml(docTitle("invoice", opts.invoice, lang))
  }</div>
    <div style="margin-top:18px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-weight:900;font-size:24px;letter-spacing:-0.02em;color:#144852">${headline}</div>
    <p style="margin:14px 0 0;color:#1c2c30;font-size:15px;line-height:1.55">
      ${
    t(lang, "confirmPayment.email.body", { amount: fmtUSD(opts.amount), ref })
  }
    </p>${
    // REQ-1259: how it was paid — the method, the reference number, the
    // amount and the day, in the email itself (not only in the PDF)
    paymentDetailsEmailHtml((k, v) => t(lang, k, v), lang, [{
      method: opts.intent.method,
      reference: opts.intent.reference,
      amount: opts.amount,
      receivedAt: opts.receivedAt,
    }])}${opts.cardFee ? cardFeeHtml(opts.amount, opts.cardFee, lang) : ""}
  </div>
</body></html>`;
}

/** REQ-1228: the receipt's fee breakdown — the invoice money, the card fee
 *  (its percent), and what the card was charged. */
function cardFeeHtml(
  amount: number,
  fee: { feeCents: number; percentTenths: number; chargedCents: number },
  lang: Lang,
): string {
  const row = (label: string, value: string, strong = false) =>
    `<tr><td style="padding:4px 0;color:${
      strong ? "#1c2c30" : "#6b7a7e"
    };font-size:14px${strong ? ";font-weight:800" : ""}">${
      escapeHtml(label)
    }</td><td style="padding:4px 0;text-align:right;color:#1c2c30;font-size:14px${
      strong ? ";font-weight:800" : ""
    }">${value}</td></tr>`;
  return `
    <table data-card-fee role="presentation" style="margin-top:16px;width:100%;border-collapse:collapse;border-top:1px solid #e3e8e6">
      ${row(t(lang, "confirmPayment.fee.invoicePart"), fmtCents(amount))}
      ${
    row(
      t(lang, "confirmPayment.fee.line", {
        percent: percentLabel(fee.percentTenths),
      }),
      fmtCents(fee.feeCents),
    )
  }
      ${
    row(t(lang, "confirmPayment.fee.charged"), fmtCents(fee.chargedCents), true)
  }
    </table>`;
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
