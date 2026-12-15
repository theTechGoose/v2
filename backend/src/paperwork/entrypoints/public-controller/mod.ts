import { Body, Context, Controller, Get, Param, Post } from "#danet/core";
import { invoiceTerms } from "#quote-flow/invoice-terms.ts";
import type { ExecutionContext } from "#danet/core";
import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  validateSync,
} from "#class-validator";
import { plainToInstance } from "#class-transformer";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { ChangeOrderStore } from "@paperwork/domain/data/change-order-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { BusinessAddressStore } from "@profile/domain/data/business-address-store/mod.ts";
import { EventBus } from "@core/business/events/mod.ts";
import { endsWithState } from "@core/business/address-parse/mod.ts";
import { NotFoundError } from "@core/data/repository/mod.ts";
import { SendSignedConfirmation } from "@paperwork/domain/coordinators/send-signed-confirmation/mod.ts";
import { signedConfirmChannel } from "@paperwork/domain/business/customer-sms/mod.ts";
import { SendAcceptedAlert } from "@paperwork/domain/coordinators/send-accepted-alert/mod.ts";
import { SendClaimAlert } from "@paperwork/domain/coordinators/send-claim-alert/mod.ts"; // REQ-1227
import { claimAlertDue } from "#payments/claim-alert.ts"; // REQ-1227
import { InvoiceOpensStore } from "@paperwork/domain/data/invoice-opens-store/mod.ts"; // REQ-1230
import { QuoteSignedPort } from "@paperwork/domain/coordinators/quote-signed-port/mod.ts"; // REQ-563
import { SendInquiryAlert } from "@paperwork/domain/coordinators/send-inquiry-alert/mod.ts";
import { QuoteInquiryStore } from "@paperwork/domain/data/inquiry-store/mod.ts"; // REQ-701
import { RenderInvoicePdf } from "@paperwork/domain/coordinators/render-invoice-pdf/mod.ts";
import { RenderQuotePdf } from "@paperwork/domain/coordinators/render-quote-pdf/mod.ts";
import { LoadBusinessLogo } from "@paperwork/domain/coordinators/load-business-logo/mod.ts";
import { ViewStore } from "@paperwork/domain/data/view-store/mod.ts";
import { ShortLinkStore } from "@paperwork/domain/data/shortlink-store/mod.ts";
import { FileStore } from "@files/domain/data/file-store/mod.ts";
import type { Quote } from "@paperwork/dto/quote.ts";
import type { Invoice, PaymentMethod } from "@paperwork/dto/invoice.ts";
import { isAccepted } from "#quote-flow/quote-status.ts";
import { hasSignOverride } from "#quote-flow/public-doc-state.ts";
import { groupVisits, visitPeriodOf } from "#quote-flow/visit-groups.ts";
import { invoiceLineItemsByLang } from "#documents/invoice-lang.ts"; // REQ-710
import { lineDetailsOf } from "#documents/line-details.ts"; // REQ-1221
import { cleanNote, currentNoteByLang } from "#documents/invoice-note.ts"; // REQ-1177
import { sniffLogoImage } from "#quote-flow/logo-image.ts";
import { logoVersion } from "#quote-flow/public-logo-url.ts";
import {
  isValidSignerName,
  normalizeSignerName,
  signerNameOnFile,
} from "#quote-flow/signer-name.ts";
import { AcceptedPaymentMethods } from "@profile/dto/business-identity.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { fillPaidMethods } from "@paperwork/domain/coordinators/fill-paid-methods/mod.ts"; // REQ-928
import { ConnectStripe } from "@users/domain/coordinators/connect-stripe/mod.ts"; // REQ-212
import {
  STRIPE_API,
  StripeError,
  StripeGateway,
  type StripeIntent,
} from "@core/data/stripe-gateway/mod.ts"; // REQ-213
import { RecordCardPayment } from "@paperwork/domain/coordinators/record-card-payment/mod.ts"; // REQ-213
import { FAKE_STRIPE_API } from "#payments/stripe-keys.ts"; // REQ-213
import { type CardFeeQuote, cardFeeQuote } from "#payments/card-fee.ts"; // REQ-1228
import { ConnectSquare } from "@users/domain/coordinators/connect-square/mod.ts"; // REQ-803
import { SquareError, SquareGateway } from "@core/data/square-gateway/mod.ts"; // REQ-803
import { SquareCheckoutStore } from "@paperwork/domain/data/square-checkout-store/mod.ts"; // REQ-803
import { SettleSquareCheckouts } from "@paperwork/domain/coordinators/settle-square-checkouts/mod.ts"; // REQ-803
import {
  FAKE_SQUARE_CARD_NONCE,
  FAKE_SQUARE_WEB_SDK,
  fakeSquareSdkMode,
  squareCheckoutName,
  squareReturnUrl,
  squareWebSdkUrl,
} from "#payments/square.ts"; // REQ-803, REQ-1282
import { ChargeSquareCard } from "@paperwork/domain/coordinators/charge-square-card/mod.ts"; // REQ-1282
import { squareReturnOrigin } from "./square-return.ts"; // REQ-803
import {
  projectPayMethods,
  type PublicPayMethod,
} from "#payments/pay-links.ts"; // REQ-630
import type { ChangeOrder } from "@paperwork/dto/change-order.ts";
import { docNumberOf } from "#documents/numbering.ts";
import { agreedTotalCents } from "#documents/ledger.ts"; // REQ-679
import {
  invoiceBalance,
  invoiceState,
  isInvoiceIssued,
  isQuoteIssued,
  quoteSignRefusal,
  quoteState,
  versionChanges,
  versionOf,
} from "#documents/versions.ts";
import type { CustomerSnapshot } from "@core/data/numbered-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { readSessionId } from "@users/domain/coordinators/require-user/mod.ts";
import { isInternalViewer } from "@paperwork/domain/business/internal-viewer/mod.ts";
import {
  changeOrderChanges,
  changeOrderJobTotals,
} from "#quote-flow/change-order-view.ts";
import { invoiceTextByLang } from "#documents/invoice-lang.ts"; // REQ-497
import { invoiceDocLang } from "#quote-flow/share-link.ts"; // REQ-586
import { accountNetDays } from "#quote-flow/completion-schedule.ts"; // REQ-697
import {
  asCommsLang,
  clampOptionalToSendLanguages,
  type CommsLang,
  resolveCommsLanguage,
} from "#quote-flow/comms-language.ts"; // REQ-715

/**
 * Map a NotFoundError into a 404 JSON response. Public endpoints used to
 * bubble these as 500s, which the FE rendered as "(500)" on customer-
 * facing pages — see audit P0.5.
 */
function notFoundResponse(ctx: ExecutionContext, e: unknown) {
  if (e instanceof NotFoundError) {
    return ctx.json({ error: "not_found", resource: e.resource }, 404);
  }
  throw e;
}

/** REQ-398 (demo M15): a 409 owner_cannot_approve for the business's own
 *  session (owner, admin acting for them, staff impersonating) without the
 *  full in-person override `?as=customer&confirm=1`; undefined for anyone
 *  else. A module function, not a controller method (Danet routes those). */
async function ownerCannotApprove(
  ctx: ExecutionContext,
  sessions: SessionStore,
  ownerId: string,
) {
  const sessionId = readSessionId(ctx);
  const session = sessionId
    ? await sessions.get(sessionId).catch(() => null)
    : null;
  if (
    isInternalViewer(session, ownerId) &&
    !hasSignOverride(new URL(ctx.req.url).search)
  ) {
    return ctx.json({ ok: false, reason: "owner_cannot_approve" }, 409);
  }
  return undefined;
}

/** REQ-460: why an OPEN quote cannot be signed yet; undefined once signed or
 *  declined (those pages have their own state) or when it can be. */
function signRefusalOf(q: Quote) {
  if (isAccepted(q) || q.status === "lost") return undefined;
  return quoteSignRefusal(q);
}

/** REQ-479 (demo M30, cycle 3): true when this request comes from the
 *  business's own session (owner, admin acting for them, staff
 *  impersonating) — the public invoice's `internal` flag and the claim
 *  guard read the same answer. */
async function isInternalRequest(
  ctx: ExecutionContext,
  sessions: SessionStore,
  ownerId: string,
): Promise<boolean> {
  const sessionId = readSessionId(ctx);
  const session = sessionId
    ? await sessions.get(sessionId).catch(() => null)
    : null;
  return isInternalViewer(session, ownerId);
}

class AcceptQuoteDto {
  @IsOptional() @IsString()
  signature?: string;
  /** REQ-470 (demo m61): required — the typed legal name IS the signature
   *  record; its shape is checked by `isValidSignerName` in acceptQuote. */
  @IsOptional() @IsString()
  name?: string;
  @IsOptional() @IsString()
  tin?: string;
  /** REQ-203: the version the customer is looking at — a stale page cannot sign. */
  @IsOptional() @IsNumber()
  version?: number;
}

class DeclineQuoteDto {
  @IsOptional() @IsString()
  reason?: string; // chip — "price" | "timing" | "going_elsewhere" | "other"
  @IsOptional() @IsString()
  note?: string; // free-text explanation
  @IsOptional() @IsString()
  name?: string; // who clicked decline
}

class InquireQuoteDto {
  @IsString()
  question!: string; // the customer's actual question
  @IsOptional() @IsString()
  contactBack?: string; // phone or email — how the contractor should follow up
  @IsOptional() @IsString()
  name?: string;
  /** REQ-701: the language of the page the client asked from ("en" | "es") —
   *  the contractor's answer reaches them in it. */
  @IsOptional() @IsString()
  lang?: string;
}

function parseAccept(input: unknown): AcceptQuoteDto {
  const dto = plainToInstance(AcceptQuoteDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid accept body: ${JSON.stringify(errors)}`);
  }
  return dto;
}

function parseDecline(input: unknown): DeclineQuoteDto {
  const dto = plainToInstance(DeclineQuoteDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid decline body: ${JSON.stringify(errors)}`);
  }
  return dto;
}

function parseInquire(input: unknown): InquireQuoteDto {
  const dto = plainToInstance(InquireQuoteDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid inquiry body: ${JSON.stringify(errors)}`);
  }
  return dto;
}

/**
 * Public-facing paperwork endpoints.
 *
 * These are reached by the customer (the recipient of the contractor's
 * quote/invoice email) and are NOT auth-gated. Authorization is
 * implicit: knowing the unguessable record id is the capability.
 *
 * Each public read returns a "redacted" projection — fields that are safe
 * to show a customer. Internal flags + the contractor's userId never leak
 * out (the projection drops them explicitly).
 *
 * Mutations (accept, sign) annotate the record so the contractor can see
 * progress on their dashboard. They never expose the contractor's data
 * back; on success they return only `{ ok: true }`.
 */
@Controller()
export class PaperworkPublicController {
  constructor(
    private quotes: QuoteStore,
    private invoices: InvoiceStore,
    private changeOrders: ChangeOrderStore,
    private customers: CustomerStore,
    private users: UserStore,
    private identity: BusinessIdentityStore,
    private addresses: BusinessAddressStore,
    private bus: EventBus,
    private signedConfirmation: SendSignedConfirmation,
    private acceptedAlert: SendAcceptedAlert,
    private claimAlert: SendClaimAlert, // REQ-1227
    private invoiceOpens: InvoiceOpensStore, // REQ-1230
    private inquiryAlert: SendInquiryAlert,
    private views: ViewStore,
    private stripe: ConnectStripe, // REQ-212
    private gateway: StripeGateway, // REQ-213
    private cardPayment: RecordCardPayment, // REQ-213
    private square: ConnectSquare, // REQ-803
    private squareGateway: SquareGateway, // REQ-803
    private squareCheckouts: SquareCheckoutStore, // REQ-803
    private settleSquare: SettleSquareCheckouts, // REQ-803
    private chargeSquare: ChargeSquareCard, // REQ-1282
    private shortlinks: ShortLinkStore,
    private files: FileStore,
    private invoicePdf: RenderInvoicePdf,
    private quotePdf: RenderQuotePdf,
    private payments: PaymentStore,
    private sessions: SessionStore,
    private logos: LoadBusinessLogo, // REQ-628
    // REQ-563: optional so a hand-built controller (tests) needs no chat
    private signedChat?: QuoteSignedPort,
    /** REQ-701: the questions clients send (defaulted for a hand-built controller) */
    private inquiries: QuoteInquiryStore = new QuoteInquiryStore(),
  ) {}

  /**
   * GET /public-logo/:kind/:id — the contractor's business logo for a public
   * document page. Capability model matches the docs themselves: knowing the
   * unguessable quote/invoice id grants read of THAT contractor's
   * logo (an image they already brand their documents with). The file id
   * itself never leaks.
   */
  @Get("public-logo/:kind/:id")
  async publicLogo(
    @Context() ctx: ExecutionContext,
    @Param("kind") kind: string,
    @Param("id") id: string,
  ) {
    try {
      let ownerId: string;
      if (kind === "quote") ownerId = (await this.quotes.get(id)).userId;
      else if (kind === "invoice") {
        ownerId = (await this.invoices.get(id)).userId;
      } else return ctx.json({ error: "bad_kind" }, 400);
      const ident = await this.identity.get(ownerId).catch(() => null);
      const fileId = ident?.logoFileId;
      if (!fileId) return ctx.json({ error: "no_logo" }, 404);
      // REQ-252 (M30): only an image is ever served as the logo, typed by its bytes
      const type = await logoImageType(this.files, fileId, ownerId);
      if (!type) return ctx.json({ error: "no_logo" }, 404);
      // REQ-613 (M31): the pages and emails ask for ?v=<logoVersion>. That URL's bytes never
      // change (a new logo is a new version, so a new URL) → cache it for good. A bare URL or a
      // stale ?v= is revalidated on every load against the version as its ETag, so a replaced
      // logo shows at once instead of after a cache lifetime.
      const version = logoVersion(fileId);
      const etag = `"${version}"`;
      const requested = new URL(ctx.req.url).searchParams.get("v");
      const cacheControl = requested === version
        ? "public, max-age=31536000, immutable"
        : "no-cache";
      const inm = ctx.req.header("if-none-match");
      if (
        inm && inm.split(",").some((t) => t.trim().replace(/^W\//, "") === etag)
      ) {
        return new Response(null, {
          status: 304,
          headers: { etag, "cache-control": cacheControl },
        });
      }
      const bytes = await this.files.readBytes(fileId);
      return new Response(bytes as BodyInit, {
        status: 200,
        headers: {
          "content-type": type,
          "content-length": String(bytes.length),
          etag,
          "cache-control": cacheControl,
        },
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * GET /invoices/:id/pdf — stream a downloadable PDF of the invoice.
   * Same capability model as the rest of the public surface: knowing the
   * unguessable invoice id grants the download. The PDF mirrors the signed
   * agreement minus the 14 legal clauses + the signature block (see
   * RenderInvoicePdf).
   */
  @Get("invoices/:id/pdf")
  async getInvoicePdf(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    try {
      const bytes = await this.invoicePdf.run(id);
      // REQ-198: the file is named by the document number ("invoice-INV-5000.pdf")
      const named = await this.invoices.get(id).catch(() => ({ id }));
      return new Response(bytes as BodyInit, {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(bytes.length),
          "content-disposition": `inline; filename="invoice-${
            docNumberOf(named).replace(/^#/, "")
          }.pdf"`,
          "cache-control": "no-store",
        },
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * GET /quotes/:id/pdf — stream a downloadable PDF of the Quote + Agreement
   * (invoice parity, P-63). Same capability model as GET /invoices/:id/pdf:
   * knowing the unguessable quote id grants the download. Reuses the
   * RenderQuotePdf coordinator the signed-confirmation email already
   * attaches, so the download and the attachment never drift.
   */
  @Get("quotes/:id/pdf")
  async getQuotePdf(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    try {
      const quote = await this.quotes.get(id);
      const userId = quote.userId;
      const [contractor, ident, logo] = await Promise.all([
        this.users.get(userId).catch(() => undefined),
        this.identity.get(userId).catch(() => null),
        this.logos.run(userId), // REQ-628
      ]);
      const customer = quote.customerId
        ? await this.customers.getOwned(quote.customerId, userId)
          .catch(() => undefined)
        : undefined;
      const businessName = ident?.businessName ?? ident?.legalName;
      const bytes = await this.quotePdf.run({
        quote,
        customer,
        contractor,
        ...(businessName ? { businessName } : {}),
        // REQ-038 (NW-06b): the website joins the PDF's From lines.
        ...(ident?.websiteUrl?.trim()
          ? { websiteUrl: ident.websiteUrl.trim() }
          : {}),
        ...(ident?.commsLanguage ? { commsLanguage: ident.commsLanguage } : {}),
        // REQ-697 (m22): the payment term states the days to pay
        invoiceNetDays: accountNetDays(ident?.invoiceNetDays),
        ...(logo ? { logo } : {}),
      });
      return new Response(bytes as BodyInit, {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-length": String(bytes.length),
          "content-disposition": `inline; filename="agreement-${
            docNumberOf(quote).replace(/^#/, "")
          }.pdf"`,
          "cache-control": "no-store",
        },
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * GET /s/:code — resolve a shortlink code to its kind + id so the
   * front-end can issue a 302 to the canonical public surface.
   * Returns 404 when the code is unknown.
   */
  @Get("s/:code")
  async resolveShortlink(
    @Context() ctx: ExecutionContext,
    @Param("code") code: string,
  ) {
    try {
      const link = await this.shortlinks.get(code);
      return ctx.json({ kind: link.kind, id: link.id });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * GET /change-orders/:id/public — customer-facing view of a proposed
   * invoice adjustment (roadmap p.12). Returns the description, signed
   * delta, and the resulting invoice total so the customer can approve.
   *
   * Math comes from the `originalAmountCents` snapshot taken at create
   * time, so revisiting the link after approval never double-applies the
   * delta (audit: "double-delta"). Legacy rows without the snapshot derive
   * it: an approved order's live invoice total already includes the delta,
   * so original = current − delta; otherwise original = current.
   */
  @Get("change-orders/:id/public")
  async getChangeOrderPublic(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    try {
      const co = await this.changeOrders.get(id);
      // REQ-398 (demo M15): the business's own viewer (owner, admin acting
      // for them, staff impersonating) previews — /co shows the banner, not
      // the approve form, exactly like /q (REQ-306).
      const sessionId = readSessionId(ctx);
      const session = sessionId
        ? await this.sessions.get(sessionId).catch(() => null)
        : null;
      const internal = isInternalViewer(session, co.userId);
      // REQ-715 (demo-loop cycle 5, m31): the customer's own language
      const coCustomerLang = await customerLanguageOf(
        this.customers,
        co.customerId,
        co.userId,
      );
      let invoiceAmount: number | undefined;
      // REQ-398 (demo m25): the JOB's agreed total before/after this order —
      // the headline; the invoice amounts are "This invoice".
      let jobTotals: { beforeCents: number; afterCents: number } | undefined;
      let businessName: string | undefined;
      // Language the customer document should render in: REQ-715 the
      // customer's own language, else the contractor's outgoing-comms
      // language. Defaults EN if neither can be read.
      let commsLanguage: "en" | "es" = coCustomerLang ?? "en";
      // REQ-925: the contractor's send-in set — /co renders only in it
      let sendLanguages: CommsLang[] | undefined;
      // REQ-205: the documents this order belongs to, as clickable links
      let invoiceLink: {
        id: string;
        number: string;
        url: string;
        status?: string;
      } | undefined;
      let quoteLink: {
        id: string;
        number: string;
        url: string;
        accepted: boolean;
      } | undefined;
      try {
        const inv = await this.invoices.get(co.invoiceId);
        invoiceAmount = inv.amount ?? 0;
        invoiceLink = {
          id: inv.id,
          number: docNumberOf(inv),
          url: `/i/${inv.id}`,
          status: inv.status,
        };
        const ident = await this.identity.get(inv.userId).catch(() => null);
        businessName = ident?.businessName ?? ident?.legalName ?? undefined;
        sendLanguages = sendLanguagesField(ident?.commsLanguages).sendLanguages;
        commsLanguage = resolveCommsLanguage({
          customerLanguage: coCustomerLang ??
            await customerLanguageOf(this.customers, inv.customerId, co.userId),
          identityCommsLanguage: ident?.commsLanguage,
          sendLanguages: ident?.commsLanguages, // REQ-925
        });
        const quoteId = co.quoteId ?? inv.quoteId;
        if (quoteId) {
          const q = await this.quotes.get(quoteId).catch(() => undefined);
          if (q && q.userId === co.userId) {
            quoteLink = {
              id: q.id,
              number: docNumberOf(q),
              url: `/q/${q.id}`,
              accepted: isAccepted(q),
            };
            const cos = await this.changeOrders.listByQuote(co.userId, q.id)
              .catch(() => [] as ChangeOrder[]);
            jobTotals = changeOrderJobTotals(
              q,
              cos.some((c) => c.id === co.id) ? cos : [...cos, co],
              co.id,
            );
          }
        }
      } catch { /* invoice may be gone; still show the order */ }
      // REQ-685 (demo-loop cycle 5, m42): an edited order (Version 2+) says
      // what changed against the filed version before it, like /q (REQ-304).
      const filed = versionOf(co) > 1
        ? await this.changeOrders.listVersions(co.id, co.userId)
          .catch(() => [])
        : [];
      const previous = filed.find((v) => v.version === versionOf(co) - 1);
      const changesFromPrevious = previous
        ? changeOrderChanges(previous.content, co)
        : undefined;
      const originalAmount = co.originalAmountCents ??
        (invoiceAmount != null
          ? (co.status === "approved"
            ? Math.max(0, invoiceAmount - co.deltaAmountCents)
            : invoiceAmount)
          : undefined);
      return ctx.json({
        id: co.id,
        number: docNumberOf(co),
        version: versionOf(co),
        ...(invoiceLink ? { invoice: invoiceLink } : {}),
        ...(quoteLink ? { quote: quoteLink } : {}),
        ...(co.approvedName ? { approvedName: co.approvedName } : {}),
        description: co.description,
        deltaAmountCents: co.deltaAmountCents,
        ...(changesFromPrevious ? { changesFromPrevious } : {}),
        status: co.status,
        currentAmount: originalAmount,
        newAmount: originalAmount != null
          ? Math.max(0, originalAmount + co.deltaAmountCents)
          : undefined,
        ...(jobTotals
          ? {
            jobCurrentAmount: jobTotals.beforeCents,
            jobNewAmount: jobTotals.afterCents,
          }
          : {}),
        ...(internal ? { internal: true } : {}),
        businessName,
        commsLanguage,
        ...(sendLanguages ? { sendLanguages } : {}),
        decidedAt: co.decidedAt,
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /** POST /change-orders/:id/approve — customer approves; the delta is
   *  applied to the linked invoice's total and the order is closed.
   *
   *  Ordering matters: the invoice write happens FIRST, and the CO only
   *  flips to approved after it succeeds. A failed invoice update leaves
   *  the order pending and returns a 5xx the public island can surface —
   *  the customer must never see "approved" while the total didn't move. */
  @Post("change-orders/:id/approve")
  async approveChangeOrder(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body?: unknown,
  ) {
    let co;
    try {
      co = await this.changeOrders.get(id);
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
    // REQ-398 (demo M15): the business's own session cannot decide its
    // customer's change order — the in-person override (?as=customer&confirm=1)
    // the preview banner links to is the one way through (REQ-306 parity).
    const refusal = await ownerCannotApprove(ctx, this.sessions, co.userId);
    if (refusal) return refusal;
    if (co.status !== "pending") {
      return ctx.json({ ok: false, reason: `already_${co.status}` }, 409);
    }
    const approvedName =
      typeof (body as { name?: unknown } | null)?.name === "string"
        ? (body as { name: string }).name.trim().slice(0, 120)
        : "";
    // REQ-202: a paid invoice is locked — the order cannot land on it.
    let inv: Invoice;
    try {
      inv = await this.invoices.get(co.invoiceId);
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
    if (inv.status === "paid") {
      return ctx.json({ ok: false, reason: "invoice_paid" }, 409);
    }
    // REQ-200: exactly one decision wins; the loser sees already_<status>.
    const decided = await this.changeOrders.decide(
      id,
      "approved",
      approvedName ? { approvedName } : {},
    );
    if (!decided) {
      const now = await this.changeOrders.get(id);
      return ctx.json({ ok: false, reason: `already_${now.status}` }, 409);
    }
    // Apply the delta to the invoice as a published revision (REQ-201: same
    // number, same link, next version, the old one filed — the customer is
    // the publisher). Owner write — the CO carries the userId.
    let newAmount: number;
    try {
      const paidCents =
        (await this.payments.listByInvoice(inv.id, inv.userId).catch(() => []))
          .reduce((s, p) => s + (p.amount ?? 0), 0);
      newAmount = Math.max(0, (inv.amount ?? 0) + co.deltaAmountCents);
      await this.invoices.publishRevision(
        co.invoiceId,
        co.userId,
        { amount: newAmount },
        { customer: true, ...(approvedName ? { name: approvedName } : {}) },
        (next) => {
          const { overpaidCents } = invoiceBalance(
            next.amount,
            next.paidCents ?? paidCents,
          );
          const out = { ...next };
          if (overpaidCents > 0) out.overpaidCents = overpaidCents;
          else delete out.overpaidCents;
          return out;
        },
      );
    } catch (err) {
      console.error(
        `[change-orders/${id}/approve] invoice update failed:`,
        err,
      );
      // the customer must never see "approved" while the total didn't move
      await this.changeOrders.setStatus(id, "pending").catch(() => {});
      return ctx.json({ ok: false, reason: "invoice_update_failed" }, 500);
    }
    await emitChangeOrderDecision(
      this.bus,
      this.customers,
      this.users,
      co,
      "change_order_approved",
      { newAmountCents: newAmount },
    );
    return ctx.json({ ok: true });
  }

  /** POST /change-orders/:id/decline — customer rejects the adjustment. */
  @Post("change-orders/:id/decline")
  async declineChangeOrder(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    let co;
    try {
      co = await this.changeOrders.get(id);
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
    // REQ-398 (demo M15): the business's own session cannot decide its
    // customer's change order — the in-person override (?as=customer&confirm=1)
    // the preview banner links to is the one way through (REQ-306 parity).
    const refusal = await ownerCannotApprove(ctx, this.sessions, co.userId);
    if (refusal) return refusal;
    if (co.status !== "pending") {
      return ctx.json({ ok: false, reason: `already_${co.status}` }, 409);
    }
    const declined = await this.changeOrders.decide(id, "declined");
    if (!declined) {
      const now = await this.changeOrders.get(id);
      return ctx.json({ ok: false, reason: `already_${now.status}` }, 409);
    }
    await emitChangeOrderDecision(
      this.bus,
      this.customers,
      this.users,
      co,
      "change_order_declined",
      {},
    );
    return ctx.json({ ok: true });
  }

  // ---------- quotes ----------

  @Get("quotes/:id/public")
  async getQuotePublic(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    try {
      let q = await this.quotes.get(id); // no ownership gate — knowledge of id is the capability
      // REQ-225: the owner, an admin acting for them, or staff behind an
      // impersonation session (the demo replica) is not the client opening
      // the link. Serve the page, but record no open and leave the status.
      const sessionId = readSessionId(ctx);
      const session = sessionId
        ? await this.sessions.get(sessionId).catch(() => null)
        : null;
      const internal = isInternalViewer(session, q.userId);
      // REQ-396 (demo-loop c2 M13): the open /q page re-reads this every
      // 10 s with ?refresh=1 to follow a signature or a revision — a poll is
      // not the customer opening the link, so it records no open and leaves
      // the status (the page's first, plain load already did both).
      const polled = new URL(ctx.req.url).searchParams.get("refresh") === "1";
      // Record the open so the /quotes pipeline card can derive the
      // "Viewed" stage + opens count (roadmap p.13). BuildQuoteCards
      // dedupes to ≤1 open per hour, so SSR double-fetches don't inflate.
      if (!internal && !polled) {
        try {
          await this.views.create({
            paperworkType: "quote",
            paperworkId: q.id,
            viewedAt: new Date().toISOString(),
            userId: q.userId, // REQ-1229: the open belongs to the quote's account
          });
        } catch (err) {
          console.warn(`[quotes/${id}/public] view record failed:`, err);
        }
      }
      // First open flips sent → viewed so the contractor's pipeline card
      // reflects that the link actually landed.
      // Idempotent: subsequent GETs find a non-"sent" status and skip.
      if (!internal && !polled && q.status === "sent") {
        try {
          q = await this.quotes.update(id, q.userId, { status: "viewed" });
          await this.bus.emit({
            userId: q.userId,
            entityType: "quote",
            entityId: q.id,
            action: "viewed",
          });
        } catch (err) {
          console.warn(`[quotes/${id}/public] mark-viewed failed:`, err);
        }
      }
      const [contractor, customer, related, cos, filed, docLang] = await Promise
        .all([
          loadContractor(
            this.users,
            this.identity,
            this.addresses,
            this.files,
            q.userId,
          ),
          // Full public customer projection (name/phone/email) — the /q page
          // renders the agreement's To/Para contact card (P-13). REQ-204: an
          // issued quote shows the customer as they were when it was issued.
          lookupCustomerPublic(
            this.customers,
            q.customerId,
            q.userId,
            isQuoteIssued(q) ? q.customerSnapshot : undefined,
          ),
          // REQ-205: the invoices billed against this agreement, by number.
          // REQ-312 (demo m29): only the ISSUED ones — a draft or scheduled
          // invoice the contractor has not sent stays on their own ledger.
          this.invoices.listByUser(q.userId).then((all) =>
            all.filter((i) => i.quoteId === q.id && isInvoiceIssued(i))
          ).catch(() => []),
          this.changeOrders.listByQuote(q.userId, q.id).catch(() => []),
          // REQ-304 (demo M28): the version before this one, so the page can
          // say what changed.
          versionOf(q) > 1
            ? this.quotes.listVersions(q.id, q.userId).catch(() => [])
            : Promise.resolve([]),
          // REQ-715 (demo-loop cycle 5, m31): the language the customer reads
          // (live, never the issued snapshot) — /q opens in it when the
          // visitor chose none (no ?lang=, no pm_lang pick).
          customerLanguageOf(this.customers, q.customerId, q.userId),
        ]);
      const previous = filed.find((v) => v.version === versionOf(q) - 1);
      const changesFromPrevious = previous
        ? versionChanges(
          previous.content,
          q as unknown as Record<string, unknown>,
        )
        : undefined;
      const invoices = await Promise.all(
        related
          .slice()
          .sort((a, b) => {
            // number order first (INV-001 before INV-002), then the milestone order, then age
            if (a.seq != null && b.seq != null && a.seq !== b.seq) {
              return a.seq - b.seq;
            }
            const ai = a.installmentIndex ?? 99;
            const bi = b.installmentIndex ?? 99;
            if (ai !== bi) return ai - bi;
            return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
          })
          .map((i) => projectLinkedInvoice(this.payments, i)),
      );
      const signRefusal = signRefusalOf(q);
      return ctx.json({
        ...redactQuote(q),
        contractor,
        customer,
        // REQ-715: the customer's own language, when one is on file
        // REQ-925: never a language Settings → "Languages you send in" left out
        ...docLangField(docLang, contractor),
        invoices,
        changeOrders: cos.map(projectLinkedChangeOrder),
        ...(changesFromPrevious ? { changesFromPrevious } : {}),
        // REQ-403 (demo m11): the confirmation the signed page may promise —
        // a text only to a textable number whose latest text did not fail.
        confirmChannel: signedConfirmChannel(customer, q.lastDelivery),
        // REQ-306 (demo B3): tell the business's own viewer they are
        // previewing — the page swaps the pad for a banner. Absent for the
        // customer so the public shape is unchanged for them.
        ...(internal ? { internal: true } : {}),
        // REQ-460 (demo-loop cycle 3, M16): an open quote the accept would
        // refuse says why, so the page shows no pad (to anyone).
        ...(signRefusal ? { signRefusal } : {}),
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  @Post("quotes/:id/accept")
  async acceptQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const dto = parseAccept(body);
    // REQ-470 (demo m61): "x" signed a binding agreement. A missing name, or
    // one that is not two lettered words / three letters, signs nothing.
    if (!isValidSignerName(dto.name)) {
      return ctx.json({ ok: false, reason: "invalid_name" }, 400);
    }
    dto.name = normalizeSignerName(dto.name!);
    const existing = await this.quotes.get(id);
    // REQ-306 (demo B3): the business's own session — the owner on "View as
    // customer", an admin acting for them, staff behind an impersonation —
    // cannot sign its customer's agreement. The one way through is the
    // explicit in-person override (?as=customer&confirm=1) the preview
    // banner links to, for when the customer is handed the device.
    const sessionId = readSessionId(ctx);
    const session = sessionId
      ? await this.sessions.get(sessionId).catch(() => null)
      : null;
    if (
      isInternalViewer(session, existing.userId) &&
      !hasSignOverride(new URL(ctx.req.url).search)
    ) {
      return ctx.json({ ok: false, reason: "owner_cannot_sign" }, 409);
    }
    // "accepted" is the terminal signed state (roadmap p.10) — the quote IS
    // the agreement, and accepting it is the one signature ceremony.
    if (isAccepted(existing)) {
      // P-11: a second accept is a conflict, not a silent success — a stale
      // pristine form must not "accept" again as if it worked (and must
      // never overwrite who actually accepted).
      return ctx.json(
        { ok: false, reason: "already_accepted", alreadyAccepted: true },
        409,
      );
    }
    // A declined quote is terminal — don't let a stale public link silently
    // flip "lost" back to "accepted" (mirrors decline's already_accepted
    // guard). If the customer changed their mind, the contractor re-sends.
    if (existing.status === "lost") {
      return ctx.json({ ok: false, reason: "declined" }, 409);
    }
    // REQ-750 (demo-loop cycle 5v1, p18-6a): "Carmen Nunez" signing the
    // agreement made out to "Carmen Núñez" records the agreement's spelling
    // (accent/case/spacing-only differences); any other name stays as typed.
    const onFileName =
      (isQuoteIssued(existing) ? existing.customerSnapshot?.name : undefined) ??
        await lookupCustomerName(
          this.customers,
          existing.customerId,
          existing.userId,
        );
    dto.name = signerNameOnFile(dto.name, onFileName);
    // REQ-460 (demo-loop cycle 3, M16 + M15): nothing is signed before it was
    // offered with its payment terms — a locked quote whose terms wizard is
    // still asking is `not_issued` (the in-person override does not change
    // that), one with the wizard's terms but no payment terms is
    // `terms_incomplete`. Signing it billed the whole total as one invoice.
    const notReady = quoteSignRefusal(existing);
    if (notReady) return ctx.json({ ok: false, reason: notReady }, 409);
    // REQ-203: a page showing an older version cannot sign the current one.
    const expected = dto.version;
    if (expected !== undefined && expected !== versionOf(existing)) {
      return ctx.json({
        ok: false,
        reason: "stale_version",
        currentVersion: versionOf(existing),
      }, 409);
    }
    // REQ-200: compare-and-set — two concurrent signatures yield one.
    const updated = await this.quotes.updateIf(
      id,
      (q) =>
        !isAccepted(q) && q.status !== "lost" &&
        (expected === undefined || versionOf(q) === expected),
      {
        status: "accepted",
        // The accept action augments the quote with signature metadata if provided.
        // Stored on the quote itself so the contractor can see who accepted.
        ...(dto.signature ? { acceptedSignature: dto.signature } : {}),
        ...(dto.name ? { acceptedName: dto.name } : {}),
        ...(dto.tin ? { acceptedTinMasked: maskTin(dto.tin) } : {}),
        acceptedAt: new Date().toISOString(),
      },
    );
    if (!updated) {
      const now = await this.quotes.get(id);
      if (isAccepted(now)) {
        return ctx.json({
          ok: false,
          reason: "already_accepted",
          alreadyAccepted: true,
        }, 409);
      }
      if (now.status === "lost") {
        return ctx.json({ ok: false, reason: "declined" }, 409);
      }
      return ctx.json({
        ok: false,
        reason: "stale_version",
        currentVersion: versionOf(now),
      }, 409);
    }

    const customerName = await lookupCustomerName(
      this.customers,
      updated.customerId,
      existing.userId,
    );
    await this.bus.emit({
      userId: existing.userId,
      entityType: "quote",
      entityId: updated.id,
      action: "accepted",
      data: {
        ...(customerName ? { customerName } : {}),
        // UX-20: the feed event names the job, not just "tu cotización".
        ...(updated.jobName ? { jobName: updated.jobName } : {}),
        // REQ-589 (cycle 4, m15): the feed names it in the reader's language.
        ...(updated.jobNameByLang
          ? { jobNameByLang: updated.jobNameByLang }
          : {}),
      },
    });
    // Completion Text + Email to the contractor (roadmap p.10). Best-effort —
    // never fails the customer's accept; the bell notification above already
    // landed via the bus event. Awaited so the comms-trail entries exist by
    // the time the accept response lands (readers poll /messages right after).
    await this.acceptedAlert.run(updated.id).catch((err) => {
      console.error(
        `[quotes/${updated.id}/accept] accepted-alert failed:`,
        err,
      );
    });
    // The signed-confirmation flow: create the milestone invoices from the
    // quote's payment terms (accept always bills), render the agreement PDF,
    // email the customer with the PDF attached + the new invoice's pay link,
    // and text them their completion receipt (deck p.2/p.8, P-32). Awaited so
    // the invoices + comms-trail entries exist by the time the accept
    // response lands (readers poll /messages right after); at-most-once
    // because a second accept 409s before reaching here, and the coordinator
    // stamps acceptedNotifiedAt as its own replay guard. Errors MUST NOT
    // fail the customer's accept — the acceptance is captured regardless.
    const confirmed = await this.signedConfirmation.run(updated.id).catch(
      (err) => {
        console.error(
          `[quotes/${updated.id}/accept] signed-confirmation failed:`,
          err,
        );
        return undefined;
      },
    );
    // REQ-563 (demo-loop cycle 4, m3): the owner's chat says who signed and
    // the invoice that went out — after the confirmation, so it can name it.
    // Never fails the accept (the port logs its own errors).
    await this.signedChat?.run({
      userId: existing.userId,
      quoteId: updated.id,
      ...(confirmed?.invoiceId ? { invoiceId: confirmed.invoiceId } : {}),
      // REQ-697 (m22): or the completion bill it scheduled, unsent
      ...(confirmed?.scheduledInvoiceId
        ? { scheduledInvoiceId: confirmed.scheduledInvoiceId }
        : {}),
      // REQ-699: or the Field subscription that bills it each period
      ...(confirmed?.subscriptionId
        ? { subscriptionId: confirmed.subscriptionId }
        : {}),
    });
    return ctx.json({
      ok: true,
      quoteId: updated.id,
      // REQ-750: the name the signature recorded (the on-file spelling when
      // the typed one differed only by accents or case)
      acceptedName: dto.name,
    });
  }

  /** Customer declines a quote (audit P5.1).
   *
   *  Reason is one of the chip values; note is freetext. Sets the quote's
   *  terminal status to 'lost' (matches the QuoteStage union — there's no
   *  separate 'declined' state on the read side) and records who declined +
   *  why on the row, so the contractor can read it from /quotes. */
  @Post("quotes/:id/decline")
  async declineQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const dto = parseDecline(body);
    const existing = await this.quotes.get(id);
    if (isAccepted(existing)) {
      // Already accepted — don't let a stale link revoke it.
      return ctx.json({ ok: false, reason: "already_accepted" }, 409);
    }
    if (existing.status === "lost") {
      return ctx.json({ ok: true, alreadyDeclined: true });
    }
    const updated = await this.quotes.update(id, existing.userId, {
      status: "lost",
      lostAt: new Date().toISOString(),
      ...(dto.reason ? { declineReason: dto.reason } : {}),
      ...(dto.note ? { declineNote: dto.note } : {}),
      ...(dto.name ? { declinedName: dto.name } : {}),
    });

    const customerName = await lookupCustomerName(
      this.customers,
      updated.customerId,
      existing.userId,
    );
    await this.bus.emit({
      userId: existing.userId,
      entityType: "quote",
      entityId: updated.id,
      action: "declined",
      data: {
        ...(customerName ? { customerName } : {}),
        reason: dto.reason,
        note: dto.note,
      },
    });
    return ctx.json({ ok: true, quoteId: updated.id });
  }

  /** Customer asks a question on a quote (audit P5.1).
   *
   *  This is a one-shot inbound message — the customer doesn't have a chat
   *  thread of their own. It lands as a notification on the contractor's
   *  bell + activity feed, and (REQ-701) is KEPT on its quote: the panel the
   *  notice opens lists it under "Questions from the client" and answers it.
   *  No quote-status change. */
  @Post("quotes/:id/inquiry")
  async inquireQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const dto = parseInquire(body);
    const existing = await this.quotes.get(id);
    // REQ-701 (demo-loop cycle 5, M21): the question is stored on its quote,
    // owned by the contractor — pair 9's notice opened a panel that had no
    // question and no reply box. Best-effort: a failed write never stops the
    // notification and the alert below.
    const stored = await this.inquiries.create({
      quoteId: existing.id,
      userId: existing.userId,
      ...(existing.customerId ? { customerId: existing.customerId } : {}),
      question: dto.question,
      ...(dto.contactBack ? { contactBack: dto.contactBack } : {}),
      ...(dto.name ? { name: dto.name } : {}),
      ...(dto.lang ? { lang: dto.lang } : {}),
    }).catch((err) => {
      console.error(
        `[quotes/${existing.id}/inquiry] storing the question failed:`,
        err,
      );
      return null;
    });
    const customerName = await lookupCustomerName(
      this.customers,
      existing.customerId,
      existing.userId,
    );
    await this.bus.emit({
      userId: existing.userId,
      // Emit as a quote-scoped event so the topbar bell can link back to the
      // quote. The notification type ("customer_replied") is decided by the
      // mapper based on the action verb.
      entityType: "quote",
      entityId: existing.id,
      action: "inquiry",
      data: {
        ...(customerName ? { customerName } : {}),
        question: dto.question,
        ...(dto.contactBack ? { contactBack: dto.contactBack } : {}),
        ...(dto.name ? { askName: dto.name } : {}),
        quoteId: existing.id,
        ...(stored ? { inquiryId: stored.id } : {}),
      },
    });
    // REQ-031 (NW-26): the contractor gets the full question + contactBack
    // by email and text (logged in the comms trail). Best-effort — never
    // fails the customer's request; awaited so the trail exists by the time
    // the response lands (readers poll /messages right after).
    await this.inquiryAlert.run(existing.id, {
      question: dto.question,
      ...(dto.contactBack ? { contactBack: dto.contactBack } : {}),
      ...(dto.name ? { name: dto.name } : {}),
    }).catch((err) => {
      console.error(
        `[quotes/${existing.id}/inquiry] inquiry-alert failed:`,
        err,
      );
    });
    return ctx.json({ ok: true });
  }

  // ---------- invoices ----------

  @Get("invoices/:id/public")
  async getInvoicePublic(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    try {
      let i = await this.invoices.get(id);
      // REQ-803 — a Square checkout the customer started is read back on the business's token:
      // always on the way back from Square (?square=return), else at most every few seconds
      const recorded = await this.settleSquare.run(i, {
        force: new URL(ctx.req.url).searchParams.get("square") === "return",
      }).catch(() => 0);
      // REQ-1282 — and a card authorized on Square's card form (the card fee): a capture this
      // app never recorded is recorded, an authorization nobody confirmed is released
      const cardRecorded = await this.chargeSquare.settle(i).catch(() => 0);
      if (recorded || cardRecorded) i = await this.invoices.get(id);
      const [contractor, customer, quote, siblings, cos, payments] =
        await Promise
          .all([
            loadContractor(
              this.users,
              this.identity,
              this.addresses,
              this.files,
              i.userId,
            ),
            // REQ-204: an issued invoice shows the customer as they were when it was issued
            lookupCustomerPublic(
              this.customers,
              i.customerId,
              i.userId,
              isInvoiceIssued(i) ? (i.billTo ?? i.customerSnapshot) : i.billTo,
            ),
            // The public page surfaces job context (the linked quote's
            // summary + jobName) so the customer sees what they're
            // paying for. Best-effort — a missing quote shouldn't 404.
            i.quoteId
              ? this.quotes.get(i.quoteId).catch(() => undefined)
              : Promise.resolve(undefined),
            // Sibling invoices for the same quote — used to render the
            // "Invoice X of Y" framing and the "What you've paid so far"
            // strip on the public page. REQ-312 (demo m29): issued ones only;
            // an unsent draft is never shown to the customer.
            i.quoteId
              ? this.invoices.listByUser(i.userId).then((all) =>
                all.filter((row) =>
                  row.quoteId === i.quoteId && isInvoiceIssued(row)
                )
              ).catch(() => [])
              : Promise.resolve([]),
            // REQ-205: this invoice's change orders, by number
            this.changeOrders.listByInvoice(i.userId, i.id).catch(() =>
              [] as ChangeOrder[]
            ),
            this.payments.listByInvoice(i.id, i.userId).catch(() => []),
          ]);
      const paidCents = typeof i.paidCents === "number"
        ? i.paidCents
        : payments.reduce((s, p) => s + (p.amount ?? 0), 0);
      const balance = invoiceBalance(i.amount, paidCents);
      // Resolve the linked quote for jobName/summary/lineItems projection.
      let jobDetails: {
        summary?: string;
        jobName?: string;
        description?: string;
        descriptionByLang?: Record<string, string>;
        jobNameByLang?: Record<string, string>;
        summaryByLang?: Record<string, string>;
        lineItems?: Quote["lineItems"];
      } | undefined;
      // The full agreement value (the whole job) — distinct from this
      // invoice's `amount`, which may be a single milestone. Lets the public
      // page mirror the signed agreement's itemized total alongside the
      // amount due. Absent for standalone invoices.
      let agreementTotal: number | undefined;
      if (quote && quote.userId === i.userId) {
        jobDetails = {
          summary: quote.summary,
          jobName: quote.jobName,
          description: quote.description,
          descriptionByLang: quote.descriptionByLang,
          jobNameByLang: quote.jobNameByLang,
          summaryByLang: quote.summaryByLang,
          lineItems: quote.lineItems,
        };
        // REQ-679 (cycle 5, M18): the agreement is the quote PLUS its
        // approved change orders — approving one revises only its invoice.
        const quoteCos = await this.changeOrders.listByQuote(
          i.userId,
          quote.id,
        ).catch(() => [] as ChangeOrder[]);
        const agreed = agreedTotalCents(quote, quoteCos);
        agreementTotal = typeof quote.estimatedTotal === "number"
          ? agreed
          : agreed || undefined;
      }
      // Standalone invoices (no quote) carry their own jobName +
      // description — the assistant's "Job done, need to invoice." flow and
      // the /invoices "New invoice" modal write them directly (roadmap p.3).
      // REQ-497 (demo m23): plus their per-language text (TranslateInvoice),
      // while it still matches what was typed — /i reads map[lang] ?? jobName.
      // REQ-487 (demo m58): its OWN line items fill the itemized table too —
      // except a batch invoice, whose visits render grouped by address.
      // REQ-710 (cycle 5, M4): each with its per-language text while it
      // still describes the line — /i?lang=en kept "Retiro de refrigerador y
      // lavadora" under an English title.
      const ownItems = !jobDetails && i.lineItems?.length &&
          !groupVisits(i.lineItems, visitPeriodOf(i))
        ? invoiceLineItemsByLang(i, i.lineItems).map((li) => ({
          description: li.description,
          ...(li.descriptionByLang
            ? { descriptionByLang: li.descriptionByLang }
            : {}),
          // REQ-1221: the line's own description, under the service on /i
          ...(lineDetailsOf(li) ? { details: lineDetailsOf(li) } : {}),
          quantity: li.quantity,
          unit: li.unit,
          price: li.price,
        }))
        : undefined;
      if (!jobDetails && (i.jobName || i.description || ownItems)) {
        jobDetails = {
          ...(i.jobName ? { jobName: i.jobName } : {}),
          ...(i.description ? { description: i.description } : {}),
          ...invoiceTextByLang(i),
          ...(ownItems ? { lineItems: ownItems } : {}),
        };
      }
      // Project sibling invoices into a public-safe shape, sorted by
      // installmentIndex (or createdAt as fallback).
      const sortedSiblings = (await fillPaidMethods(this.payments, siblings)) // REQ-928
        .slice()
        .sort((a, b) => {
          if (a.seq != null && b.seq != null && a.seq !== b.seq) {
            return a.seq - b.seq;
          }
          const ai = a.installmentIndex ?? 99;
          const bi = b.installmentIndex ?? 99;
          if (ai !== bi) return ai - bi;
          return (a.createdAt ?? "").localeCompare(b.createdAt ?? "");
        })
        .map((row) => ({
          id: row.id,
          number: docNumberOf(row),
          url: `/i/${row.id}`,
          amount: row.amount,
          status: row.status,
          paidAt: row.paidAt,
          paidMethods: row.paidMethods, // REQ-928
          installmentIndex: row.installmentIndex,
          installmentTotal: row.installmentTotal,
        }));
      // REQ-523 (demo m16): the channel the payment receipt can arrive on.
      // ConfirmPayment emails the customer's CURRENT record and texts it only
      // when the number can take a text — REQ-403's rule, so the claim page
      // never promises "we'll text you a receipt" to a 555-01XX number.
      const receiptTo = i.customerId
        ? await this.customers.getOwned(i.customerId, i.userId).catch(() =>
          undefined
        )
        : undefined;
      const receiptChannel = signedConfirmChannel(receiptTo);
      // Method config drives the public page's "How would you like to
      // pay?" buttons. We surface only methods the contractor has
      // explicitly enabled (handles non-empty).
      let acceptedMethods = projectAcceptedMethods(contractor);
      // REQ-213 — while Stripe is on, the card is the widget, not a manual chip
      // REQ-803 — and while the business's own Square is on, the card is Square's checkout
      if (
        await this.stripe.isConnected(i.userId).catch(() => false) ||
        await this.square.isConnected(i.userId).catch(() => false)
      ) {
        acceptedMethods = acceptedMethods.filter((m) => m.method !== "card");
      }
      // REQ-173: a batch invoice's visits, grouped under their address
      const visits = groupVisits(i.lineItems, visitPeriodOf(i));
      const docLang = invoiceDocLang(
        i,
        quote && quote.userId === i.userId ? quote : undefined,
        receiptTo, // REQ-715: the customer's own language first
      );
      // REQ-479 (demo M30): the business's own viewer previews the claim
      const internal = await isInternalRequest(ctx, this.sessions, i.userId);
      return ctx.json({
        ...redactInvoice((await fillPaidMethods(this.payments, [i]))[0]),
        ...(internal ? { internal: true } : {}),
        // REQ-202: one current balance, whatever page is open
        paidCents: balance.paidCents,
        balanceCents: balance.balanceCents,
        ...(balance.overpaidCents > 0
          ? { overpaidCents: balance.overpaidCents }
          : {}),
        contractor,
        customer,
        jobDetails,
        // REQ-586 (cycle 4, M11): the document's language — /i reads it
        // ahead of the contractor's default commsLanguage (REQ-715: the
        // customer's own language first).
        // REQ-925: never a language Settings → "Languages you send in" left out
        ...docLangField(docLang, contractor),
        ...(visits ? { visits } : {}),
        siblings: sortedSiblings,
        changeOrders: cos.map(projectLinkedChangeOrder),
        // REQ-205: the agreement this bill belongs to, as a clickable number
        ...(quote && quote.userId === i.userId
          ? {
            quote: {
              id: quote.id,
              number: docNumberOf(quote),
              url: `/q/${quote.id}`,
              version: versionOf(quote),
              accepted: isAccepted(quote),
              ...(quote.acceptedAt ? { signedAt: quote.acceptedAt } : {}),
            },
          }
          : {}),
        acceptedMethods,
        receiptChannel,
        // Agreement context mirrored from the linked quote so the invoice
        // renders the same itemized job + term grid as the signed agreement
        // (minus the legal clauses + signature block). Omitted for standalone
        // invoices, which keep the lightweight amount-only document.
        ...(agreementTotal != null ? { agreementTotal } : {}),
        // Roadmap p.6: the invoice mirrors the quote's information but NOT
        // the numbered Terms (and never a signature block) — those live on
        // the agreement (the quote), which is linked instead once accepted.
        ...(quote && quote.userId === i.userId
          ? {
            startDate: quote.startDate,
            estimatedCompletionDate: quote.estimatedCompletionDate,
            effectiveDate: quote.effectiveDate ?? quote.createdAt,
            // The wizard-captured term grid (start / time-to-complete /
            // payment split / warranty) — feeds the invoice's TermGrid and
            // the payment-schedule milestones. This is NOT the numbered
            // legal clauses, which stay on the signed agreement only.
            // REQ-659 (cycle 5, m53): minus a relative start ("Next
            // week") the bill has outlived — counted from the quote's send.
            terms: invoiceTerms(quote.terms, {
              quotedAt: quote.sentAt ?? quote.createdAt,
              issuedAt: i.issuedDate ?? i.sentAt ?? i.createdAt,
            }),
            // "View the signed agreement" link target — only once actually
            // accepted (the user's "link to the signed quote if one exists").
            ...(isAccepted(quote)
              ? {
                signedQuoteUrl: `/q/${quote.id}`,
                signedAgreement: {
                  id: quote.id,
                  signedAt: quote.acceptedAt,
                },
              }
              : {}),
          }
          : {}),
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * Customer-side "I'm paying you by X" claim.
   *
   * Records a PaymentIntent on the invoice and flips status to
   * `claimed`. No auth — knowledge of the invoice id is the capability,
   * matching the rest of the public surface — except that the business's
   * own session is refused (REQ-479, 409 owner_cannot_claim).
   *
   * Idempotent: replaying the same body just overwrites the existing
   * intent; we don't keep a history (the contractor confirms or rejects
   * in one step, so there's no audit need beyond that).
   */
  @Post("invoices/:id/claim-payment")
  async claimInvoicePayment(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    // Bad/unknown method is a client error → 400, not a 500. The public UI
    // only ever sends enabled methods, but a hand-rolled request shouldn't
    // crash the endpoint.
    let dto: ClaimPaymentDto;
    try {
      dto = parseClaim(body);
    } catch {
      return ctx.json({ ok: false, reason: "invalid_method" }, 400);
    }
    try {
      const invoice = await this.invoices.get(id);
      // REQ-479 (demo M30, cycle 3): the business's own session — the owner
      // on her own invoice link, an admin acting for her, staff behind an
      // impersonation — cannot file "the customer paid" on its own invoice
      // (REQ-306's accept guard, applied to the claim). A payment she got is
      // recorded from /invoices; the in-person override (?as=customer&
      // confirm=1) is for the customer handed her device.
      if (
        await isInternalRequest(ctx, this.sessions, invoice.userId) &&
        !hasSignOverride(new URL(ctx.req.url).search)
      ) {
        return ctx.json({ ok: false, reason: "owner_cannot_claim" }, 409);
      }
      if (invoice.status === "paid") {
        return ctx.json({ ok: false, reason: "already_paid" }, 409);
      }
      if (invoice.status === "void") {
        return ctx.json({ ok: false, reason: "void" }, 409);
      }
      // REQ-203: before taking payment, check the CURRENT balance even if
      // an older page is open — a stale version or a stale amount is refused
      // with what the balance is now.
      const paidCents = typeof invoice.paidCents === "number"
        ? invoice.paidCents
        : (await this.payments.listByInvoice(invoice.id, invoice.userId).catch(
          () => [],
        ))
          .reduce((s, p) => s + (p.amount ?? 0), 0);
      const balance = invoiceBalance(invoice.amount, paidCents);
      if (balance.balanceCents <= 0) {
        return ctx.json(
          { ok: false, reason: "already_paid", balanceCents: 0 },
          409,
        );
      }
      const staleVersion = dto.version !== undefined &&
        dto.version !== versionOf(invoice);
      const staleAmount = dto.amountCents !== undefined &&
        Math.round(dto.amountCents) !== balance.balanceCents;
      if (staleVersion || staleAmount) {
        return ctx.json(
          {
            ok: false,
            reason: "stale_balance",
            balanceCents: balance.balanceCents,
            version: versionOf(invoice),
          },
          409,
        );
      }
      // REQ-1227: is this claim news for the owner's phone and inbox? (A replay is not; a
      // changed claim is, once per quiet window — anyone holding the link can post here.)
      const claimedAt = new Date();
      const tellOwner = claimAlertDue({
        before: invoice,
        claim: {
          method: dto.method,
          amountCents: balance.balanceCents,
          reference: dto.reference,
        },
        now: claimedAt.getTime(),
      });
      const updated = await this.invoices.update(id, invoice.userId, {
        status: "claimed",
        paymentIntent: {
          method: dto.method as PaymentMethod,
          amount: balance.balanceCents,
          ...(dto.reference ? { reference: dto.reference } : {}),
          claimedAt: claimedAt.toISOString(),
          ...(dto.claimedBy ? { claimedBy: dto.claimedBy } : {}),
        },
        // REQ-488: a new claim replaces any earlier "not received" note.
        claimRejectedAt: null,
        claimRejectedMethod: null,
        ...(tellOwner ? { claimAlertedAt: claimedAt.toISOString() } : {}),
      });
      // Fire a domain event so the contractor's bell + activity feed
      // surface the claim ("you got a payment — confirm it"). customerName
      // mirrors the sign/accept handlers so the notification title reads well.
      const customerName = await lookupCustomerName(
        this.customers,
        updated.customerId,
        invoice.userId,
      );
      await this.bus.emit({
        userId: invoice.userId,
        entityType: "invoice",
        entityId: updated.id,
        action: "claimed",
        data: {
          method: dto.method,
          reference: dto.reference ?? "",
          ...(customerName ? { customerName } : {}),
          ...(dto.claimedBy ? { claimedBy: dto.claimedBy } : {}),
        },
      });
      // REQ-1227: "they want confirmation if they paid" — the owner's text + email. Awaited so
      // it is on its way before the response (as the accepted alert is); never fails the claim.
      if (tellOwner) {
        await this.claimAlert.run(updated.id).catch((err) => {
          console.error(
            `[invoices/${updated.id}/claim-payment] claim-alert failed:`,
            err,
          );
        });
      }
      return ctx.json({ ok: true, invoiceId: updated.id });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * POST /invoices/:id/opened — REQ-1230 ("they want to know if their customer viewed their
   * … invoice"). The customer's invoice page reports, from the browser, that it is on screen.
   * Counted: at most once an hour, nothing inside a minute of the last (`nextOpens`). Not
   * counted: the business's own session (owner, an invited person, staff — REQ-225's rule),
   * and an invoice the customer does not have yet (a draft, a scheduled one). The first open
   * raises an invoice `opened` event (the owner's bell). Always answers ok for an invoice that
   * exists — the page has nothing to do with the result.
   */
  @Post("invoices/:id/opened")
  async invoiceOpened(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    try {
      const invoice = await this.invoices.get(id);
      if (
        !isInvoiceIssued(invoice) || invoice.status === "void" ||
        await isInternalRequest(ctx, this.sessions, invoice.userId)
      ) {
        return ctx.json({ ok: true, counted: false });
      }
      const res = await this.invoiceOpens.record({
        invoiceId: invoice.id,
        userId: invoice.userId,
        now: Date.now(),
      });
      if (res.first) {
        const customerName = await lookupCustomerName(
          this.customers,
          invoice.customerId,
          invoice.userId,
        );
        await this.bus.emit({
          userId: invoice.userId,
          entityType: "invoice",
          entityId: invoice.id,
          action: "opened",
          data: {
            doc: invoice.number ?? "",
            ...(customerName ? { customerName } : {}),
          },
        }).catch((err) => {
          console.warn(`[invoices/${id}/opened] event failed:`, err);
        });
      }
      return ctx.json({ ok: true, counted: res.counted });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  // ------------------------------------------------------------ REQ-213: pay by card

  /**
   * GET /invoices/:id/card — whether the business takes cards (REQ-212), and what the page
   * needs to take one: the business's PUBLISHABLE key, where the browser tokenizes (Stripe, or
   * the in-process fake for a fake key), the merchant's name and logo, and the balance.
   */
  @Get("invoices/:id/card")
  async cardConfig(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    try {
      const i = await this.invoices.get(id);
      const conn = await this.stripe.secretFor(i.userId).catch(() => null);
      if (!conn || i.status === "paid" || i.status === "void") {
        return ctx.json({ available: false });
      }
      const balance = await currentBalance(this.payments, i);
      if (balance.balanceCents <= 0) return ctx.json({ available: false });
      const merchant = await this.stripe.merchant(i.userId);
      // REQ-1228 — a card fee the business adds to CREDIT cards: the page must quote the
      // customer's card before charging. Off → no key at all (the config is as it was).
      const fee = await this.stripe.cardFee(i.userId);
      return ctx.json({
        available: true,
        provider: "stripe", // REQ-216 — the gateway the widget is configured with
        publishableKey: conn.publishableKey,
        mode: conn.mode,
        fake: conn.fake,
        apiBase: conn.fake ? FAKE_STRIPE_API : STRIPE_API,
        merchantName: merchant.name,
        logoUrl: merchant.hasLogo ? `/api/public-logo/invoice/${i.id}` : null,
        amountCents: balance.balanceCents,
        currency: "usd",
        version: versionOf(i),
        ...(fee.enabled
          ? { cardFee: { percentTenths: fee.percentTenths } }
          : {}),
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * POST /invoices/:id/card/quote { paymentMethodId } — REQ-1228: what THIS card will be
   * charged, before anything is charged. The card the browser tokenized is read on the
   * business's secret key; its funding (credit | debit | prepaid | unknown) decides the card
   * fee — credit only. Answers the balance, the fee, the total and the version to confirm.
   */
  @Post("invoices/:id/card/quote")
  async quoteCard(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const b = (body && typeof body === "object" ? body : {}) as Record<
      string,
      unknown
    >;
    const pmId = typeof b.paymentMethodId === "string"
      ? b.paymentMethodId.trim()
      : "";
    if (!pmId) return ctx.json({ ok: false, reason: "invalid_body" }, 400);
    try {
      const invoice = await this.invoices.get(id);
      if (invoice.status === "paid") {
        return ctx.json({ ok: false, reason: "already_paid" }, 409);
      }
      if (invoice.status === "void") {
        return ctx.json({ ok: false, reason: "void" }, 409);
      }
      const balance = await currentBalance(this.payments, invoice);
      if (balance.balanceCents <= 0) {
        return ctx.json(
          { ok: false, reason: "already_paid", balanceCents: 0 },
          409,
        );
      }
      const conn = await this.stripe.secretFor(invoice.userId).catch(() =>
        null
      );
      if (!conn) {
        return ctx.json({ ok: false, reason: "card_unavailable" }, 404);
      }
      const q = await quoteForCard(
        this.gateway,
        this.stripe,
        conn.secretKey,
        invoice.userId,
        pmId,
        balance.balanceCents,
      );
      return ctx.json({
        ok: true,
        ...q.quote,
        brand: q.brand,
        last4: q.last4,
        version: versionOf(invoice),
      });
    } catch (e) {
      if (e instanceof StripeError) {
        return ctx.json({
          ok: false,
          reason: e.status === 404 || e.status === 400
            ? "invalid_card"
            : "stripe_error",
          message: e.message,
        }, e.status === 404 || e.status === 400 ? 400 : 502);
      }
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * POST /invoices/:id/card — charge the balance on the business's own Stripe: a PaymentIntent
   * created and confirmed with the business's secret key for the PaymentMethod the browser made
   * with its publishable key. The balance and version the page showed must still hold (REQ-203's
   * rule). Succeeded → recorded like the contractor's confirmation; requires_action → the client
   * secret for Stripe.js's challenge; declined → 402 with Stripe's words.
   */
  @Post("invoices/:id/card")
  async chargeCard(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    let dto: ChargeCardDto;
    try {
      dto = parseChargeCard(body);
    } catch {
      return ctx.json({ ok: false, reason: "invalid_body" }, 400);
    }
    try {
      const invoice = await this.invoices.get(id);
      if (invoice.status === "paid") {
        return ctx.json({ ok: false, reason: "already_paid" }, 409);
      }
      if (invoice.status === "void") {
        return ctx.json({ ok: false, reason: "void" }, 409);
      }
      const balance = await currentBalance(this.payments, invoice);
      if (balance.balanceCents <= 0) {
        return ctx.json(
          { ok: false, reason: "already_paid", balanceCents: 0 },
          409,
        );
      }
      const staleVersion = dto.version !== undefined &&
        dto.version !== versionOf(invoice);
      const staleAmount = dto.amountCents !== undefined &&
        Math.round(dto.amountCents) !== balance.balanceCents;
      if (staleVersion || staleAmount) {
        return ctx.json(
          {
            ok: false,
            reason: "stale_balance",
            balanceCents: balance.balanceCents,
            version: versionOf(invoice),
          },
          409,
        );
      }
      const conn = await this.stripe.secretFor(invoice.userId).catch(() =>
        null
      );
      if (!conn) {
        return ctx.json({ ok: false, reason: "card_unavailable" }, 404);
      }
      // REQ-1228 — with the card fee on (or a confirmed total sent), the server recomputes
      // what THIS card is charged and refuses a total the customer did not confirm, before
      // anything is charged. Off with no total sent: today's path, untouched.
      let fee: CardFeeQuote | undefined;
      const feeSetting = await this.stripe.cardFee(invoice.userId);
      if (feeSetting.enabled || dto.totalCents !== undefined) {
        let q;
        try {
          q = await quoteForCard(
            this.gateway,
            this.stripe,
            conn.secretKey,
            invoice.userId,
            dto.paymentMethodId,
            balance.balanceCents,
          );
        } catch (e) {
          if (e instanceof StripeError) {
            return ctx.json({
              ok: false,
              reason: e.status === 404 || e.status === 400
                ? "invalid_card"
                : "stripe_error",
              message: e.message,
            }, e.status === 404 || e.status === 400 ? 400 : 502);
          }
          throw e;
        }
        const confirmed = dto.totalCents === undefined
          ? (q.quote.feeCents > 0 ? undefined : q.quote.totalCents)
          : Math.round(dto.totalCents);
        if (confirmed !== q.quote.totalCents) {
          return ctx.json(
            {
              ok: false,
              reason: "stale_total",
              quote: { ...q.quote, brand: q.brand, last4: q.last4 },
              balanceCents: balance.balanceCents,
              version: versionOf(invoice),
            },
            409,
          );
        }
        fee = q.quote;
      }
      const chargeCents = fee ? fee.totalCents : balance.balanceCents;
      const merchant = await this.stripe.merchant(invoice.userId);
      let pi;
      try {
        pi = await this.gateway.createPaymentIntent(conn.secretKey, {
          amountCents: chargeCents,
          currency: "usd",
          paymentMethodId: dto.paymentMethodId,
          description: `${docNumberOf(invoice)}${
            merchant.name ? ` · ${merchant.name}` : ""
          }`,
          metadata: {
            invoiceId: invoice.id,
            userId: invoice.userId,
            app: "documonster",
            // REQ-1228 — the fee rides the intent (read back on the business's key at
            // settlement, the 3-D Secure completion included): never trusted from the browser
            ...(fee && fee.feeCents > 0
              ? {
                invoiceCents: String(fee.balanceCents),
                surchargeCents: String(fee.feeCents),
                surchargePercentTenths: String(fee.percentTenths),
              }
              : {}),
          },
          ...(dto.payerEmail?.trim()
            ? { receiptEmail: dto.payerEmail.trim() }
            : {}),
          idempotencyKey: `${invoice.id}:${
            versionOf(invoice)
          }:${dto.paymentMethodId}${fee ? `:${fee.totalCents}` : ""}`,
        });
      } catch (e) {
        if (e instanceof StripeError) {
          if (e.status === 402) {
            return ctx.json({
              ok: false,
              reason: "declined",
              message: e.message,
            }, 402);
          }
          return ctx.json({
            ok: false,
            reason: "stripe_error",
            message: e.message,
          }, 502);
        }
        throw e;
      }
      return ctx.json(
        await settleIntent(
          this.cardPayment,
          invoice.id,
          invoice.userId,
          pi,
          dto.payerName,
        ),
      );
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * POST /invoices/:id/card/complete — after Stripe.js's 3-D Secure challenge: the intent is
   * RE-READ on the business's key (never trusted from the browser) and, succeeded, recorded.
   */
  @Post("invoices/:id/card/complete")
  async completeCard(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const b = (body && typeof body === "object" ? body : {}) as Record<
      string,
      unknown
    >;
    const intentId = typeof b.paymentIntentId === "string"
      ? b.paymentIntentId.trim()
      : "";
    if (!intentId) return ctx.json({ ok: false, reason: "invalid_body" }, 400);
    try {
      const invoice = await this.invoices.get(id);
      const conn = await this.stripe.secretFor(invoice.userId).catch(() =>
        null
      );
      if (!conn) {
        return ctx.json({ ok: false, reason: "card_unavailable" }, 404);
      }
      let pi;
      try {
        pi = await this.gateway.retrievePaymentIntent(conn.secretKey, intentId);
      } catch (e) {
        if (e instanceof StripeError) {
          return ctx.json({
            ok: false,
            reason: "stripe_error",
            message: e.message,
          }, 502);
        }
        throw e;
      }
      if (pi.metadata?.invoiceId !== invoice.id) {
        return ctx.json({ ok: false, reason: "intent_mismatch" }, 409);
      }
      return ctx.json(
        await settleIntent(this.cardPayment, invoice.id, invoice.userId, pi),
      );
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  // ------------------------------------------------------------ REQ-803: pay by card on Square

  /**
   * GET /invoices/:id/square — whether the business takes cards on its OWN Square (REQ-803),
   * and what the "Pay by card" button needs: the merchant's name, the balance and the version
   * the checkout will be asked for. Never the token.
   */
  @Get("invoices/:id/square")
  async squareConfig(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    try {
      const i = await this.invoices.get(id);
      if (i.status === "paid" || i.status === "void") {
        return ctx.json({ available: false });
      }
      const conn = await this.square.tokenFor(i.userId).catch(() => null);
      if (!conn) return ctx.json({ available: false });
      const balance = await currentBalance(this.payments, i);
      if (balance.balanceCents <= 0) return ctx.json({ available: false });
      const merchant = await this.square.merchant(i.userId);
      // REQ-1282 — a card fee the business adds to CREDIT cards: the card is entered on the
      // pay page (Square's own card form, opened with these public ids) so it can be told
      // apart before it is charged. Off → none of these keys (the config is as it was).
      const fee = await this.square.effectiveCardFee(i.userId);
      return ctx.json({
        available: true,
        provider: "square",
        environment: conn.environment,
        fake: conn.fake,
        merchantName: merchant.name || conn.sellerName,
        amountCents: balance.balanceCents,
        currency: "usd",
        version: versionOf(i),
        ...(fee
          ? {
            cardFee: { percentTenths: fee.percentTenths },
            applicationId: fee.applicationId,
            locationId: conn.locationId,
            // a real token: Square's own script. A fake one: plain test fields and a
            // dev-only tokenize — or, for a fake seller named sdk…, a dev-only stand-in for
            // the script, so the page runs the code it runs with a real token.
            ...(!conn.fake
              ? { sdkUrl: squareWebSdkUrl(conn.environment) }
              : fakeSquareSdkMode(conn.locationId)
              ? { sdkUrl: FAKE_SQUARE_WEB_SDK }
              : { nonceUrl: FAKE_SQUARE_CARD_NONCE }),
          }
          : {}),
      });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * POST /invoices/:id/square/checkout — a Square payment link (Square's hosted checkout) for
   * the invoice's CURRENT balance, made on the business's own token and location, that sends
   * the customer back to /i/:id?square=return. The balance and version the page showed must
   * still hold (REQ-203's rule): else 409 with the current ones, before Square is asked. The
   * same balance at the same version reuses the link already made. Answers the URL to go to.
   */
  @Post("invoices/:id/square/checkout")
  async squareCheckout(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    let dto: SquareCheckoutDto;
    try {
      dto = parseSquareCheckout(body);
    } catch {
      return ctx.json({ ok: false, reason: "invalid_body" }, 400);
    }
    try {
      const invoice = await this.invoices.get(id);
      if (invoice.status === "paid") {
        return ctx.json({ ok: false, reason: "already_paid" }, 409);
      }
      if (invoice.status === "void") {
        return ctx.json({ ok: false, reason: "void" }, 409);
      }
      const conn = await this.square.tokenFor(invoice.userId).catch(() => null);
      if (!conn) {
        return ctx.json({ ok: false, reason: "card_unavailable" }, 404);
      }
      // REQ-1282 — while the card fee is on, the card is entered on the pay page: a hosted
      // checkout cannot tell a credit card from a debit one, so it is not opened (a page
      // loaded before the fee was turned on is sent to the card form) — unless that form
      // cannot be used (`fallback`)
      if (await this.square.effectiveCardFee(invoice.userId)) {
        if (dto.fallback !== true) {
          return ctx.json({
            ok: false,
            reason: "card_form",
            href: `/i/${encodeURIComponent(invoice.id)}/pay`,
          }, 409);
        }
        // the pay page says Square's card form cannot be used (its script did not load, or
        // Square would not check the card): a customer is never left without a way to pay
        // by card, so the checkout page is opened for the balance — no fee is added there.
        // A hold the form had taken is released first.
        console.warn(
          `[square] invoice ${invoice.id}: the card form could not be used; hosted checkout without the card fee`,
        );
        await this.chargeSquare.releaseAll(invoice, conn).catch(() => {});
      }
      const balance = await currentBalance(this.payments, invoice);
      if (balance.balanceCents <= 0) {
        return ctx.json(
          { ok: false, reason: "already_paid", balanceCents: 0 },
          409,
        );
      }
      const version = versionOf(invoice);
      const staleVersion = dto.version !== undefined &&
        dto.version !== version;
      const staleAmount = Math.round(dto.amountCents) !== balance.balanceCents;
      if (staleVersion || staleAmount) {
        return ctx.json(
          {
            ok: false,
            reason: "stale_balance",
            balanceCents: balance.balanceCents,
            version,
          },
          409,
        );
      }
      const redirectUrl = squareReturnUrl(
        squareReturnOrigin(ctx.req.header("origin")),
        invoice.id,
      );
      const reuse = (await this.squareCheckouts.listByInvoice(invoice.id))
        .find((c) =>
          c.status === "pending" && c.userId === invoice.userId &&
          c.version === version && c.amountCents === balance.balanceCents &&
          c.redirectUrl === redirectUrl
        );
      if (reuse) return ctx.json({ ok: true, url: reuse.url });
      const merchant = await this.square.merchant(invoice.userId);
      const number = docNumberOf(invoice);
      let link;
      try {
        link = await this.squareGateway.createPaymentLink(
          conn.token,
          conn.environment,
          {
            idempotencyKey: `${invoice.id}:${version}:${balance.balanceCents}:${
              crypto.randomUUID().slice(0, 8)
            }`,
            name: squareCheckoutName(
              number,
              merchant.name || conn.sellerName,
            ),
            amountCents: balance.balanceCents,
            currency: "USD",
            locationId: conn.locationId,
            redirectUrl,
            ...(number ? { note: number } : {}),
          },
        );
      } catch (e) {
        if (e instanceof SquareError) {
          return ctx.json({
            ok: false,
            reason: "square_error",
            message: e.message,
          }, 502);
        }
        throw e;
      }
      await this.squareCheckouts.put({
        userId: invoice.userId,
        invoiceId: invoice.id,
        version,
        amountCents: balance.balanceCents,
        paymentLinkId: link.id,
        orderId: link.orderId,
        url: link.url,
        redirectUrl,
        status: "pending",
        createdAt: new Date().toISOString(),
      });
      return ctx.json({ ok: true, url: link.url });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  // ------------------------------------------- REQ-1282: the card fee on the business's Square

  /**
   * POST /invoices/:id/square/card/quote { sourceId, payerName? } — what THIS card will be
   * charged, before anything is charged. `sourceId` is the single-use token Square's card form
   * made in the customer's browser. The card is AUTHORIZED for the balance on the business's
   * own token (not captured; Square releases it by itself after a short hold) and Square's
   * answer says what it is: credit → balance + fee, debit / prepaid / unknown → the balance.
   * Answers the quote and its `authId` to confirm. More than ten cards tried on one invoice
   * in ten minutes → 429 `too_many`, before Square is asked.
   */
  @Post("invoices/:id/square/card/quote")
  async squareCardQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const b = bodyOf(body);
    const sourceId = textOf(b.sourceId);
    if (!sourceId) return ctx.json({ ok: false, reason: "invalid_body" }, 400);
    try {
      let invoice = await this.invoices.get(id);
      const conn = await this.square.tokenFor(invoice.userId).catch(() => null);
      const fee = conn
        ? await this.square.effectiveCardFee(invoice.userId)
        : null;
      if (!conn || !fee) {
        return ctx.json({ ok: false, reason: "card_unavailable" }, 404);
      }
      // a capture this app never recorded is recorded before another card is authorized
      if (await this.chargeSquare.settle(invoice, { force: true }) > 0) {
        invoice = await this.invoices.get(id);
      }
      if (invoice.status === "paid") {
        return ctx.json({ ok: false, reason: "already_paid" }, 409);
      }
      if (invoice.status === "void") {
        return ctx.json({ ok: false, reason: "void" }, 409);
      }
      const balance = await currentBalance(this.payments, invoice);
      if (balance.balanceCents <= 0) {
        return ctx.json(
          { ok: false, reason: "already_paid", balanceCents: 0 },
          409,
        );
      }
      if (!(await this.chargeSquare.mayTry(invoice))) {
        return ctx.json({ ok: false, reason: "too_many" }, 429);
      }
      const out = await this.chargeSquare.quote({
        invoice,
        balanceCents: balance.balanceCents,
        version: versionOf(invoice),
        conn,
        setting: { enabled: true, percentTenths: fee.percentTenths },
        note: docNumberOf(invoice),
      }, { sourceId, payerName: textOf(b.payerName) });
      switch (out.kind) {
        case "quoted":
          return ctx.json({ ok: true, ...out.quote });
        case "already_paid":
          return ctx.json({ ok: false, reason: "already_paid" }, 409);
        case "declined":
          return ctx.json({
            ok: false,
            reason: "declined",
            kind: out.decline,
            message: out.message,
          }, 402);
        default:
          return ctx.json({
            ok: false,
            reason: "square_error",
            message: out.message,
          }, 502);
      }
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * POST /invoices/:id/square/card { authId, totalCents, sourceId?, payerName? } — capture
   * exactly the total the customer confirmed for the quoted card. A total that is not the
   * quote's is 409 `stale_total` with the quote; a balance, version or fee that moved since
   * the quote is 409 `stale_card` (the hold is released; the card is quoted afresh); when
   * Square would not raise the hold it is released and the answer is 409 `card_again` — the
   * page sends the same card's fresh token as `sourceId`. Nothing is captured in any of them.
   */
  @Post("invoices/:id/square/card")
  async squareCardConfirm(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const b = bodyOf(body);
    const authId = textOf(b.authId);
    const totalCents = typeof b.totalCents === "number" &&
        Number.isFinite(b.totalCents)
      ? Math.round(b.totalCents)
      : undefined;
    if (!authId || totalCents === undefined) {
      return ctx.json({ ok: false, reason: "invalid_body" }, 400);
    }
    try {
      const invoice = await this.invoices.get(id);
      const balance = await currentBalance(this.payments, invoice);
      // the same confirm sent twice: charged once, answered the same
      const done = await this.chargeSquare.captured(invoice, authId);
      if (done) {
        return ctx.json({
          ok: true,
          status: "succeeded",
          paymentId: done.paymentId,
          balanceCents: balance.balanceCents,
          chargedCents: done.chargedCents ?? done.totalCents,
          feeCents: done.chargedFeeCents ?? 0,
        });
      }
      if (invoice.status === "paid") {
        return ctx.json({ ok: false, reason: "already_paid" }, 409);
      }
      if (invoice.status === "void") {
        return ctx.json({ ok: false, reason: "void" }, 409);
      }
      if (balance.balanceCents <= 0) {
        return ctx.json(
          { ok: false, reason: "already_paid", balanceCents: 0 },
          409,
        );
      }
      const conn = await this.square.tokenFor(invoice.userId).catch(() => null);
      if (!conn) {
        return ctx.json({ ok: false, reason: "card_unavailable" }, 404);
      }
      const fee = await this.square.effectiveCardFee(invoice.userId);
      const out = await this.chargeSquare.confirm({
        invoice,
        balanceCents: balance.balanceCents,
        version: versionOf(invoice),
        conn,
        setting: fee
          ? { enabled: true, percentTenths: fee.percentTenths }
          : { enabled: false, percentTenths: 0 },
        note: docNumberOf(invoice),
      }, {
        authId,
        totalCents,
        sourceId: textOf(b.sourceId),
        payerName: textOf(b.payerName),
      });
      switch (out.kind) {
        case "paid":
          return ctx.json({
            ok: true,
            status: "succeeded",
            paymentId: out.paymentId,
            balanceCents: out.balanceCents,
            chargedCents: out.chargedCents,
            feeCents: out.feeCents,
          });
        case "stale_total":
          return ctx.json({
            ok: false,
            reason: "stale_total",
            quote: out.quote,
            balanceCents: balance.balanceCents,
            version: versionOf(invoice),
          }, 409);
        case "stale_card":
          return ctx.json({
            ok: false,
            reason: "stale_card",
            balanceCents: balance.balanceCents,
            version: versionOf(invoice),
          }, 409);
        case "card_again":
          return ctx.json({ ok: false, reason: "card_again" }, 409);
        case "declined":
          return ctx.json({
            ok: false,
            reason: "declined",
            kind: out.decline,
            message: out.message,
          }, 402);
        default:
          return ctx.json({
            ok: false,
            reason: "square_error",
            message: out.message,
          }, 502);
      }
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }

  /**
   * POST /invoices/:id/square/card/cancel { authId } — "Use a different card": the hold on
   * the quoted card is released. Nothing was charged.
   */
  @Post("invoices/:id/square/card/cancel")
  async squareCardCancel(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const authId = textOf(bodyOf(body).authId);
    if (!authId) return ctx.json({ ok: false, reason: "invalid_body" }, 400);
    try {
      const invoice = await this.invoices.get(id);
      const conn = await this.square.tokenFor(invoice.userId).catch(() => null);
      if (conn) await this.chargeSquare.cancel(invoice, conn, authId);
      return ctx.json({ ok: true });
    } catch (e) {
      return notFoundResponse(ctx, e);
    }
  }
}

/** REQ-1282 — a JSON body read as a plain record; a text field trimmed ("" when not text) */
function bodyOf(body: unknown): Record<string, unknown> {
  return body && typeof body === "object"
    ? body as Record<string, unknown>
    : {};
}
function textOf(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** REQ-803 — the public Square checkout's body: the balance and version the page showed. */
class SquareCheckoutDto {
  @IsNumber()
  amountCents!: number;
  @IsOptional() @IsNumber()
  version?: number;
  /** REQ-1282 — the pay page could not use Square's card form: the checkout page instead */
  @IsOptional() @IsBoolean()
  fallback?: boolean;
}

function parseSquareCheckout(input: unknown): SquareCheckoutDto {
  const dto = plainToInstance(SquareCheckoutDto, input ?? {});
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid square checkout body: ${JSON.stringify(errors)}`);
  }
  return dto;
}

/** REQ-1228 — the quote for the card the customer entered: read on the business's secret key,
 *  its funding decides the fee. A free function (Danet routes every controller method). */
async function quoteForCard(
  gateway: StripeGateway,
  stripe: ConnectStripe,
  secretKey: string,
  userId: string,
  paymentMethodId: string,
  balanceCents: number,
): Promise<{ quote: CardFeeQuote; brand: string; last4: string }> {
  const [pm, setting] = await Promise.all([
    gateway.retrievePaymentMethod(secretKey, paymentMethodId),
    stripe.cardFee(userId),
  ]);
  return {
    quote: cardFeeQuote(balanceCents, setting, pm.funding),
    brand: pm.brand,
    last4: pm.last4,
  };
}

/** REQ-213 — what a Stripe intent means for the invoice: succeeded is recorded (RecordCardPayment),
 *  requires_action hands the client secret to Stripe.js, anything else is reported as is. */
async function settleIntent(
  cardPayment: RecordCardPayment,
  invoiceId: string,
  userId: string,
  pi: StripeIntent,
  payerName?: string,
) {
  if (pi.status === "succeeded") {
    // REQ-1228 — the card fee, from the intent's own metadata (set by the charge route on
    // the business's key): the invoice is credited the charge LESS the fee
    const surcharge = Math.max(
      0,
      Math.round(Number(pi.metadata?.surchargeCents ?? 0)) || 0,
    );
    const fee = surcharge > 0 && surcharge < pi.amount ? surcharge : 0;
    const rec = await cardPayment.run(userId, invoiceId, {
      id: pi.id,
      amount: pi.amount - fee,
      ...(fee > 0
        ? {
          surchargeCents: fee,
          surchargePercentTenths:
            Math.round(Number(pi.metadata?.surchargePercentTenths ?? 0)) || 0,
        }
        : {}),
      ...(payerName ? { payerName } : {}),
    });
    return {
      ok: true,
      status: "succeeded",
      paymentIntentId: pi.id,
      balanceCents: rec.balanceCents,
      ...(fee > 0 ? { chargedCents: pi.amount, feeCents: fee } : {}),
    };
  }
  if (pi.status === "requires_action") {
    return {
      ok: false,
      status: "requires_action",
      paymentIntentId: pi.id,
      clientSecret: pi.clientSecret ?? "",
    };
  }
  return { ok: false, status: pi.status, paymentIntentId: pi.id };
}

/** REQ-202/203 — the invoice balance now, from the ledger when the invoice carries no total. */
async function currentBalance(payments: PaymentStore, invoice: Invoice) {
  const paidCents = typeof invoice.paidCents === "number"
    ? invoice.paidCents
    : (await payments.listByInvoice(invoice.id, invoice.userId).catch(() => []))
      .reduce((s, p) => s + (p.amount ?? 0), 0);
  return invoiceBalance(invoice.amount, paidCents);
}

/** REQ-213 — the public card charge's body. */
class ChargeCardDto {
  @IsString()
  paymentMethodId!: string;
  /** the balance the customer saw — must still be the balance (REQ-203) */
  @IsOptional() @IsNumber()
  amountCents?: number;
  @IsOptional() @IsNumber()
  version?: number;
  @IsOptional() @IsString()
  payerName?: string;
  @IsOptional() @IsString()
  payerEmail?: string;
  /** REQ-1228: the total the customer confirmed for THEIR card (balance + any card fee) */
  @IsOptional() @IsNumber()
  totalCents?: number;
}

function parseChargeCard(input: unknown): ChargeCardDto {
  const dto = plainToInstance(ChargeCardDto, input);
  const errors = validateSync(dto);
  if (errors.length || !dto.paymentMethodId.trim()) {
    throw new Error(`invalid card body: ${JSON.stringify(errors)}`);
  }
  return dto;
}

/** Validation DTO for the public claim endpoint. */
class ClaimPaymentDto {
  @IsString()
  method!: string;
  @IsOptional() @IsString()
  reference?: string;
  @IsOptional() @IsString()
  claimedBy?: string;
  /** REQ-203: the balance the customer saw — must still be the balance. */
  @IsOptional() @IsNumber()
  amountCents?: number;
  /** REQ-203: the version the customer saw. */
  @IsOptional() @IsNumber()
  version?: number;
}

function parseClaim(input: unknown): ClaimPaymentDto {
  const dto = plainToInstance(ClaimPaymentDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid claim body: ${JSON.stringify(errors)}`);
  }
  const allowed = new Set([
    "check",
    "venmo",
    "zelle",
    "cashapp",
    "paypal",
    "cash",
    "ach",
    "card",
    "other",
  ]);
  if (!allowed.has(dto.method)) {
    throw new Error(`invalid method: ${dto.method}`);
  }
  return dto;
}

/** Project the contractor's accepted-payment methods (set in their
 *  business-identity settings) into the shape the public page consumes:
 *  one row per enabled method with the handle/address to display.
 *
 *  We never expose ACH routing/account numbers in clear text — the
 *  public page renders a "Ask the contractor for ACH details" stub for
 *  ACH instead, with the real numbers only surfaced via a separate
 *  authenticated request flow (out of v1 scope). */
function projectAcceptedMethods(
  contractor: { acceptedPaymentMethods?: AcceptedPaymentMethods } | undefined,
): PublicPayMethod[] {
  // REQ-630 — the shared projection: the old { method, handle } rows unchanged, then one
  // { method: "link", id, name, url } row per enabled https payment link
  return projectPayMethods(contractor?.acceptedPaymentMethods);
}

interface PublicContractor {
  /** REQ-697 (demo-loop cycle 5, m22): the days the customer has to pay an
   *  invoice (Settings, default 30) — the agreement's "Payment upon
   *  completion" term states it. */
  invoiceNetDays?: number;
  name?: string;
  businessName?: string;
  phoneNumber?: string;
  email?: string;
  /** REQ-038 (NW-06b): the business website, when the contractor gave one. */
  websiteUrl?: string;
  /** Single-line address ("123 Main St, Austin, TX 78701") composed from
   *  the BusinessAddress record. Omitted when the contractor hasn't filled
   *  in any street/city fields. Surfaces under the eyebrow on public docs. */
  addressLine?: string;
  /** 2-letter state code (e.g. "CA"). Drives the public agreement's
   *  "Governing law" + "State notices" copy. */
  state?: string;
  /** Per-method payment config from business-identity. Used by the
   *  invoice public page to render the "How would you like to pay?"
   *  buttons. ACH routing/account numbers are stripped here — only the
   *  enabled flag survives onto the public surface. */
  acceptedPaymentMethods?: AcceptedPaymentMethods;
  /** Outgoing-comms language (roadmap p.13) — the public pages render copy
   *  in this language so the customer reads everything in their language.
   *  Defaults to "en". */
  commsLanguage?: string;
  /** REQ-925: Settings → "Languages you send in". The public pages render
   *  only in these and show no EN | ES toggle when there is one. */
  sendLanguages?: CommsLang[];
  /** True when the contractor uploaded a business logo. Public doc pages
   *  use it to render GET /public-logo/:kind/:id (roadmap p.2 — the logo
   *  shows on quotes & invoices). */
  hasLogo?: boolean;
  /** REQ-613 (M31): a short tag of the current logo file (never the file id). Pages render
   *  GET /public-logo/:kind/:id?v=<logoVersion>, so a replaced logo is a new URL. Present
   *  only with hasLogo. */
  logoVersion?: string;
}

/** Public-safe contractor projection — never returns internal IDs or
 *  private profile fields (insurance/tax/etc.). */
/** REQ-252 (M30) — the logo's image type when the file is the owner's and its bytes are an
 *  image; null otherwise (a file the old unchecked path let through, or one that is gone). */
async function logoImageType(
  files: FileStore,
  fileId: string,
  ownerId: string,
): Promise<string | null> {
  try {
    await files.getOwnedMeta(fileId, ownerId);
    return sniffLogoImage(await files.readHead(fileId));
  } catch {
    return null;
  }
}

async function loadContractor(
  users: UserStore,
  identity: BusinessIdentityStore,
  addresses: BusinessAddressStore,
  files: FileStore,
  ownerId: string,
): Promise<PublicContractor | undefined> {
  try {
    const [user, ident, addr] = await Promise.all([
      users.get(ownerId).catch(() => undefined),
      identity.get(ownerId).catch(() => null),
      addresses.get(ownerId).catch(() => null),
    ]);
    if (!user && !ident && !addr) return undefined;
    return {
      name: user?.name,
      businessName: ident?.businessName ?? ident?.legalName,
      phoneNumber: user?.phoneNumber,
      email: user?.email,
      ...(ident?.websiteUrl?.trim()
        ? { websiteUrl: ident.websiteUrl.trim() }
        : {}),
      addressLine: composeAddressLine(addr),
      state: addr?.state?.trim() || undefined,
      acceptedPaymentMethods: redactAcceptedMethods(
        ident?.acceptedPaymentMethods,
      ),
      commsLanguage: ident?.commsLanguage === "es" ? "es" : "en",
      ...sendLanguagesField(ident?.commsLanguages), // REQ-925
      invoiceNetDays: accountNetDays(ident?.invoiceNetDays), // REQ-697
      // REQ-252: no <img> for a logo that would not draw; REQ-613: its version rides along
      ...(ident?.logoFileId &&
          (await logoImageType(files, ident.logoFileId, ownerId)) !== null
        ? { hasLogo: true, logoVersion: logoVersion(ident.logoFileId) }
        : { hasLogo: false }),
    };
  } catch {
    return undefined;
  }
}

/** REQ-925: `docLang`, clamped to the contractor's send-in set; nothing when absent. */
function docLangField(
  docLang: string | null | undefined,
  contractor: PublicContractor | undefined,
): { docLang?: CommsLang } {
  const l = clampOptionalToSendLanguages(docLang, contractor?.sendLanguages);
  return l ? { docLang: l } : {};
}

/** REQ-925: the stored send-in set, en/es only, or nothing when none is stored. */
function sendLanguagesField(
  list: string[] | null | undefined,
): { sendLanguages?: CommsLang[] } {
  const out: CommsLang[] = [];
  for (const v of list ?? []) {
    const l = asCommsLang(v);
    if (l && !out.includes(l)) out.push(l);
  }
  return out.length ? { sendLanguages: out } : {};
}

/** Strip ACH routing/account numbers from the public projection — the
 *  customer page should only know that ACH is *offered*, not how to
 *  reach the bank account. Other methods pass through unchanged. */
function redactAcceptedMethods(
  m: AcceptedPaymentMethods | undefined,
): AcceptedPaymentMethods | undefined {
  if (!m) return undefined;
  return {
    ...m,
    // Drop raw routing/account, but keep the contractor-authored direct-deposit
    // instructions — those are written to be shown to the customer.
    ach: m.ach
      ? { enabled: m.ach.enabled, instructions: m.ach.instructions }
      : undefined,
  };
}

export function composeAddressLine(
  addr:
    | { street?: string; city?: string; state?: string; postal?: string }
    | null
    | undefined,
): string | undefined {
  if (!addr) return undefined;
  const street = addr.street?.trim();
  const city = addr.city?.trim();
  const state = addr.state?.trim();
  const postal = addr.postal?.trim();
  // REQ-610 (demo m51): a state and/or ZIP with no street or city is not a
  // mailing address — onboarding's state step saves `{ state }` alone, and the
  // client's quote printed the business address as just "FL". No line at all.
  if (!street && !city) return undefined;
  // REQ-420 (demo m28): a row saved before the address save path split
  // one-line streets can hold the whole "street, City, ST ZIP" in `street`.
  // Don't repeat what the street already ends with ("…, TX 78702, TX").
  const tailState = !!street && street.includes(",") && !!state &&
    endsWithState(street, state);
  const tailZip = !!street && street.includes(",") &&
    /\b\d{5}(?:-?\d{4})?$/.test(street);
  if (tailState || tailZip) {
    const lower = street!.toLowerCase();
    const keepCity = city &&
      !new RegExp(
        `,\\s*${
          city.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        }\\s*(?:,|\\s|$)`,
      )
        .test(lower);
    const keepState = state && !tailState;
    const keepPostal = postal && !tailZip &&
      !lower.includes(postal.toLowerCase());
    const rest = [
      keepCity ? city : undefined,
      [keepState ? state : undefined, keepPostal ? postal : undefined]
        .filter(Boolean).join(" ").trim(),
    ].filter(Boolean).join(", ");
    return [street, rest].filter(Boolean).join(", ");
  }
  // City + ST [postal] is the canonical second half. Skip the second half
  // entirely if neither city nor state is set so we don't render a stray comma.
  const cityState = [city, [state, postal].filter(Boolean).join(" ").trim()]
    .filter(Boolean).join(", ");
  const out = [street, cityState].filter(Boolean).join(", ");
  return out.length ? out : undefined;
}

/**
 * Redaction projections.
 *
 * Drop the owner's userId, internal status flags that aren't customer-relevant,
 * timestamps that customers don't care about. This is the place to add new
 * "safe-for-customer" fields when the DTOs grow.
 */
function redactQuote(q: Quote) {
  return {
    id: q.id,
    // REQ-198/201: the document's number, version and headline state
    number: docNumberOf(q),
    version: versionOf(q),
    state: quoteState(q),
    publishedAt: q.publishedAt,
    summary: q.summary,
    description: q.description,
    descriptionByLang: q.descriptionByLang,
    lang: q.lang, // REQ-333 (M24): the base text's language
    jobName: q.jobName,
    jobNameByLang: q.jobNameByLang,
    summaryByLang: q.summaryByLang,
    // REQ-263: where the job is
    serviceAddress: q.serviceAddress,
    customerId: q.customerId,
    lineItems: q.lineItems,
    estimatedTotal: q.estimatedTotal,
    status: q.status,
    // REQ-256: the onboarding sample — the page shows it as a sample to a
    // placeholder customer, not a numbered document addressed to nobody.
    isSample: q.isSample === true || undefined,
    createdAt: q.createdAt,
    // The agreement half of the document: the wizard-captured terms + the
    // schedule dates, rendered as the numbered Terms grid on /q.
    terms: q.terms ?? [],
    effectiveDate: q.effectiveDate,
    startDate: q.startDate,
    estimatedCompletionDate: q.estimatedCompletionDate,
    // P-11: the persisted accepted state — who accepted and when — so a
    // reloaded /q/:id can render the confirmation without an in-session
    // acceptance.
    acceptedName: q.acceptedName,
    acceptedAt: q.acceptedAt,
    // P-40: the captured signature mark (a compact data-URL PNG drawn or
    // typed by the customer themselves) is safe to render back on the
    // accepted public page — it's the customer's own signature.
    acceptedSignature: q.acceptedSignature,
    // omit: userId, updatedAt, acceptedTinMasked
  };
}

/** REQ-1177: what the customer's page gets of the invoice's description. */
function publicNote(
  i: Invoice,
): { note?: string; noteByLang?: Record<string, string> } {
  const note = cleanNote(i.note);
  if (!note) return {};
  const noteByLang = currentNoteByLang(i);
  return { note, ...(noteByLang ? { noteByLang } : {}) };
}

function redactInvoice(i: Invoice) {
  return {
    id: i.id,
    // REQ-198/201: the document's number, version and headline state
    number: docNumberOf(i),
    version: versionOf(i),
    state: invoiceState(i),
    publishedAt: i.publishedAt,
    // REQ-206: a standalone invoice is complete on its own
    subtotalCents: i.subtotalCents,
    taxRateBp: i.taxRateBp,
    taxCents: i.taxCents,
    serviceAddress: i.serviceAddress,
    serviceDateFrom: i.serviceDateFrom,
    serviceDateTo: i.serviceDateTo,
    paymentInstructions: i.paymentInstructions,
    netDays: i.netDays,
    // REQ-1177: the invoice's own description, with its per-language text
    // while that still belongs to what was typed
    ...publicNote(i),
    quoteId: i.quoteId,
    customerId: i.customerId,
    amount: i.amount,
    issuedDate: i.issuedDate,
    dueDate: i.dueDate,
    status: i.status,
    paidAt: i.paidAt,
    // REQ-928: how it was paid (Electronic / Other) — the customer's own payment
    paidMethods: i.paidMethods ?? undefined,
    // REQ-556 (demo-loop cycle 4, M7): where the paid receipt actually went
    receiptSentVia: i.receiptSentVia,
    // REQ-627: when it was cancelled (who and why stay with the business)
    ...(i.status === "void" && i.voidedAt ? { voidedAt: i.voidedAt } : {}),
    createdAt: i.createdAt,
    installmentIndex: i.installmentIndex,
    installmentTotal: i.installmentTotal,
    scheduledFor: i.scheduledFor,
    // The paymentIntent is safe to surface so the public page can render
    // a "you said you paid by X on Y" confirmation strip after the
    // customer submits a claim.
    paymentIntent: i.paymentIntent,
    // REQ-488 (demo m56): the contractor said the last claim never arrived —
    // /i tells the customer and where to check.
    claimRejectedAt: i.claimRejectedAt,
    claimRejectedMethod: i.claimRejectedMethod,
    // Quote parity (roadmap p.6): the bill itself carries the job identity
    // and itemization the quote had.
    jobName: i.jobName,
    description: i.description,
    lineItems: i.lineItems,
    discountCents: i.discountCents,
    discountReason: i.discountReason,
    // omit: userId, updatedAt, remindersMuted, reminderHistory (internal)
  };
}

/** Best-effort customer name lookup for notification copy. */
async function lookupCustomerName(
  customers: CustomerStore,
  customerId: string | undefined,
  ownerId: string,
): Promise<string | undefined> {
  if (!customerId) return undefined;
  try {
    const c = await customers.getOwned(customerId, ownerId);
    return c.name;
  } catch {
    return undefined;
  }
}

/**
 * REQ-715 (demo-loop cycle 5, m31): the language a document's customer reads
 * (Customer.language), read live — an issued document's snapshot (REQ-204)
 * is who they were, not the language they read today. Undefined when the
 * customer has none or can't be read. Module-level: Danet routes every
 * controller method.
 */
async function customerLanguageOf(
  customers: CustomerStore,
  customerId: string | undefined,
  ownerId: string,
): Promise<CommsLang | undefined> {
  if (!customerId) return undefined;
  const c = await customers.getOwned(customerId, ownerId).catch(() =>
    undefined
  );
  return asCommsLang(c?.language);
}

/** Safe-to-expose customer projection for public preview "To:" block.
 *  Returns name + phone + email; intentionally omits anything internal. */
async function lookupCustomerPublic(
  customers: CustomerStore,
  customerId: string | undefined,
  ownerId: string,
  snapshot?: CustomerSnapshot,
): Promise<
  | {
    name?: string;
    phoneNumber?: string;
    email?: string;
    address?: string;
    businessName?: string;
    number?: string;
  }
  | undefined
> {
  // REQ-204: an issued document shows the customer as they were — a later
  // CRM edit never rewrites it. The customer's own number travels along.
  if (snapshot && (snapshot.name || snapshot.businessName)) {
    return {
      name: snapshot.name,
      phoneNumber: snapshot.phoneNumber,
      email: snapshot.email,
      ...(snapshot.address ? { address: snapshot.address } : {}),
      ...(snapshot.businessName ? { businessName: snapshot.businessName } : {}),
      ...(snapshot.number ? { number: snapshot.number } : {}),
    };
  }
  if (!customerId) return undefined;
  try {
    const c = await customers.getOwned(customerId, ownerId);
    return {
      name: c.name,
      phoneNumber: c.phoneNumber,
      email: c.email,
      ...(c.address ? { address: c.address } : {}),
      ...(c.businessName ? { businessName: c.businessName } : {}),
      ...(c.number ? { number: c.number } : {}),
    };
  } catch {
    return undefined;
  }
}

/** REQ-205: an invoice as a linked record on another document — number, balance, link. */
async function projectLinkedInvoice(payments: PaymentStore, i: Invoice) {
  const paidCents = typeof i.paidCents === "number"
    ? i.paidCents
    : (await payments.listByInvoice(i.id, i.userId).catch(() => [])).reduce(
      (s, p) => s + (p.amount ?? 0),
      0,
    );
  const bal = invoiceBalance(i.amount, paidCents);
  const [filled] = await fillPaidMethods(payments, [i]); // REQ-928
  return {
    id: i.id,
    number: docNumberOf(i),
    version: versionOf(i),
    url: `/i/${i.id}`,
    status: i.status,
    state: invoiceState(i),
    amountCents: bal.amountCents,
    paidCents: bal.paidCents,
    balanceCents: bal.balanceCents,
    dueDate: i.dueDate,
    paidAt: i.paidAt,
    paidMethods: filled.paidMethods, // REQ-928
    installmentIndex: i.installmentIndex,
    installmentTotal: i.installmentTotal,
  };
}

/** REQ-205: a change order as a linked record — number, status, delta, link. */
function projectLinkedChangeOrder(co: ChangeOrder) {
  return {
    id: co.id,
    number: docNumberOf(co),
    version: versionOf(co),
    url: `/co/${co.id}`,
    status: co.status,
    description: co.description,
    deltaAmountCents: co.deltaAmountCents,
    invoiceId: co.invoiceId,
    decidedAt: co.decidedAt,
    ...(co.approvedName ? { approvedName: co.approvedName } : {}),
  };
}

/** Fire the contractor-facing bus event for a CO decision so the bell
 *  picks it up (the decline copy promises "we've let your contractor
 *  know" — this is what makes that true). Best-effort lookups mirror the
 *  sign/accept handlers: customerName for readable copy, the contractor's
 *  UI language so the notification renders in their language.
 *
 *  Module-level on purpose: Danet registers EVERY prototype method of a
 *  controller as a route, so an undecorated private method crashes boot. */
async function emitChangeOrderDecision(
  bus: EventBus,
  customers: CustomerStore,
  users: UserStore,
  co: {
    userId: string;
    invoiceId: string;
    customerId?: string;
    description: string;
    deltaAmountCents: number;
  },
  action: "change_order_approved" | "change_order_declined",
  extra: Record<string, unknown>,
) {
  const [customerName, contractor] = await Promise.all([
    lookupCustomerName(customers, co.customerId, co.userId),
    users.get(co.userId).catch(() => undefined),
  ]);
  await bus.emit({
    userId: co.userId,
    entityType: "invoice",
    entityId: co.invoiceId,
    action,
    data: {
      ...(customerName ? { customerName } : {}),
      ...(contractor?.language ? { language: contractor.language } : {}),
      description: co.description,
      // REQ-717: raw cents only — NotifyOnEvent formats it ("+$1,600").
      deltaAmountCents: co.deltaAmountCents,
      ...extra,
    },
  });
}

/** Mask TIN to last-4 (e.g. "123-45-6789" → "***-**-6789"). */
function maskTin(tin: string): string {
  const digits = tin.replace(/\D/g, "");
  if (digits.length < 4) return "***-**-****";
  return `***-**-${digits.slice(-4)}`;
}
