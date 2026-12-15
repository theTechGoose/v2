/**
 * REQ-1282 — Raphael, 2026-12-15: "square still does not have the config for the adding of the
 * merchant credit card charge."
 *
 * The card fee on a business's OWN Square. Square says what a card is (credit, debit, prepaid)
 * only in a payment's answer, so the card is told apart WITHOUT charging it:
 *
 *   quote    the card the customer entered in Square's form (a single-use token) is AUTHORIZED
 *            for the invoice balance (`autocomplete: false`; Square releases it by itself after
 *            SQUARE_AUTH_HOLD). Square's answer carries the card's type: credit → balance + fee,
 *            anything else → the balance. The quote is kept and shown to the customer.
 *   confirm  the customer confirmed THAT total: the authorization is raised to it when a fee
 *            applies, and captured. A total that is not the quote's is refused before any
 *            capture; a balance, version or setting that moved releases the authorization.
 *   again    Square will not always raise an authorization. Then it is released — and only
 *            once Square confirms it is gone, the same card (a fresh token from the form the
 *            customer already filled in) is authorized for the confirmed total and captured.
 *            A different card at that point is released and quoted afresh, never charged.
 *   settle   no webhook (REQ-803's discipline): the next load of the invoice reads the open
 *            authorizations back — one Square captured that this app never recorded is
 *            recorded once (its fee apart); one nobody confirmed is released.
 *
 * Every hold is put on file the moment Square grants it, before anything else is tried with
 * it, so a hold this app made can always be found and released. Ten cards may be tried on one
 * invoice in ten minutes; the next is refused before Square is asked.
 *
 * Never two captures: a second authorization is made only after the first is known CANCELED,
 * and a capture whose answer was lost is read back before anything else is tried. The payment
 * is recorded through RecordCardPayment (REQ-213/803) — idempotent on the Square payment id —
 * with the invoice money as its amount and the fee apart (REQ-1228's `surchargeCents`).
 */
import { Injectable } from "#danet/core";
import {
  cardFeeQuote,
  type CardFeeSetting,
  type CardFunding,
} from "#payments/card-fee.ts";
import {
  squareCardAuthOf,
  type SquareDeclineKind,
  squareDeclineKind,
  type SquarePaymentLike,
} from "#payments/square.ts";
import {
  SQUARE_AUTH_HOLD_MS,
  SquareError,
  SquareGateway,
} from "@core/data/square-gateway/mod.ts";
import {
  ConnectSquare,
  type SquareConnection,
} from "@users/domain/coordinators/connect-square/mod.ts";
import {
  type SquareCardAuth,
  SquareCardAuthStore,
} from "@paperwork/domain/data/square-card-auth-store/mod.ts";
import { RecordCardPayment } from "@paperwork/domain/coordinators/record-card-payment/mod.ts";

/** how often a page load may re-read an open authorization (a capture in flight is left be) */
export const CARD_CHECK_EVERY_MS = 10_000;
/** a hold Square cannot be asked about this long after it was made is given up on */
export const CARD_GIVE_UP_AFTER_MS = 24 * 3_600_000;
/** a public card form is a card tester's target: this many cards may be tried on one invoice
 *  per window; the next is refused before Square is asked */
export const CARD_TRIES = 10;
export const CARD_TRIES_WINDOW_MS = 10 * 60_000;

export interface SquareChargeContext {
  invoice: { id: string; userId: string };
  /** INTEGER CENTS — the invoice's balance now */
  balanceCents: number;
  /** the invoice's version now */
  version: number;
  conn: SquareConnection;
  /** the fee as the customer meets it now (off: `enabled: false`) */
  setting: CardFeeSetting;
  /** what the seller reads on the payment in Square: the invoice's number */
  note?: string;
}

/** the quote the pay page shows and confirms */
export interface SquareCardQuoteView {
  authId: string;
  funding: CardFunding;
  percentTenths: number;
  balanceCents: number;
  feeCents: number;
  totalCents: number;
  brand: string;
  last4: string;
  version: number;
  /** the confirm step must bring the card again (a fresh token from the same form) */
  needsCard: boolean;
}

type Refusal =
  | { kind: "declined"; decline: SquareDeclineKind; message: string }
  | { kind: "square_error"; message: string };

export type SquareQuoteOutcome =
  | { kind: "quoted"; quote: SquareCardQuoteView }
  | { kind: "already_paid" }
  | Refusal;

export interface SquarePaidView {
  paymentId: string;
  balanceCents: number;
  chargedCents: number;
  feeCents: number;
}
export type SquareConfirmOutcome =
  | ({ kind: "paid" } & SquarePaidView)
  | { kind: "stale_total"; quote: SquareCardQuoteView }
  | { kind: "stale_card" }
  | { kind: "card_again" }
  | Refusal;

function viewOf(rec: SquareCardAuth): SquareCardQuoteView {
  return {
    authId: rec.id,
    funding: rec.funding,
    percentTenths: rec.percentTenths,
    balanceCents: rec.balanceCents,
    feeCents: rec.feeCents,
    totalCents: rec.totalCents,
    brand: rec.brand,
    last4: rec.last4,
    version: rec.version,
    needsCard: rec.status === "needs_card",
  };
}

/** a record something may still happen to at Square */
function isOpen(rec: SquareCardAuth): boolean {
  return rec.status === "authorized" || rec.status === "needs_card" ||
    rec.status === "releasing";
}

function refusalOf(e: SquareError): Refusal {
  return e.category === "PAYMENT_METHOD_ERROR"
    ? {
      kind: "declined",
      decline: squareDeclineKind(e.code),
      message: e.message,
    }
    : { kind: "square_error", message: e.message };
}

@Injectable()
export class ChargeSquareCard {
  constructor(
    private auths: SquareCardAuthStore,
    private gateway: SquareGateway,
    private square: ConnectSquare,
    private cardPayment: RecordCardPayment,
  ) {}

  /** a capture already recorded for this quote (a confirm sent twice), or null */
  async captured(
    invoice: { id: string; userId: string },
    authId: string,
  ): Promise<SquareCardAuth | null> {
    const rec = await this.auths.get(invoice.id, authId);
    return rec && rec.userId === invoice.userId && rec.status === "captured"
      ? rec
      : null;
  }

  /**
   * Count one more card tried on this invoice. False: too many in the window — the card is
   * not sent to Square (a public card form must not be a place to test stolen cards).
   */
  async mayTry(
    invoice: { id: string; userId: string },
    now = new Date(),
  ): Promise<boolean> {
    const t = await this.auths.tries(invoice.id);
    const open = t && t.userId === invoice.userId &&
      now.getTime() - Date.parse(t.windowStart) < CARD_TRIES_WINDOW_MS;
    const next = await this.auths.putTries({
      userId: invoice.userId,
      invoiceId: invoice.id,
      count: open ? t.count + 1 : 1,
      windowStart: open ? t.windowStart : now.toISOString(),
    });
    return next.count <= CARD_TRIES;
  }

  /** Authorize the card for the balance, read what it is, and keep the quote. */
  async quote(
    ctx: SquareChargeContext,
    input: { sourceId: string; payerName?: string },
  ): Promise<SquareQuoteOutcome> {
    // one card at a time: an earlier card's hold is released before another is taken
    if (await this.releaseOpen(ctx)) return { kind: "already_paid" };
    let payment: SquarePaymentLike;
    try {
      payment = await this.authorize(ctx, input.sourceId, ctx.balanceCents);
    } catch (e) {
      if (e instanceof SquareError) return refusalOf(e);
      throw e;
    }
    const auth = squareCardAuthOf(payment)!;
    const q = cardFeeQuote(ctx.balanceCents, ctx.setting, auth.funding);
    // on file BEFORE anything else is tried with it: a hold this app knows of can always be
    // released, whatever fails next
    let rec = await this.auths.put({
      id: auth.paymentId,
      userId: ctx.invoice.userId,
      invoiceId: ctx.invoice.id,
      version: ctx.version,
      paymentId: auth.paymentId,
      balanceCents: q.balanceCents,
      feeCents: q.feeCents,
      totalCents: q.totalCents,
      percentTenths: q.percentTenths,
      funding: auth.funding,
      brand: auth.brand,
      last4: auth.last4,
      ...(auth.fingerprint ? { fingerprint: auth.fingerprint } : {}),
      authorizedCents: auth.amountCents || ctx.balanceCents,
      ...(auth.versionToken ? { versionToken: auth.versionToken } : {}),
      status: "authorized",
      ...(input.payerName?.trim() ? { payerName: input.payerName.trim() } : {}),
      createdAt: new Date().toISOString(),
    });
    if (q.feeCents > 0 && !auth.canIncrease) {
      // Square says this hold cannot be raised: drop it now rather than keep a hold that
      // will never be captured; the confirm step authorizes the total
      const end = await this.endOf(ctx.conn, auth.paymentId);
      if (end.state !== "canceled") {
        // not confirmed released: it stays on file as a hold, for the next card or the next
        // load of the invoice to release
        return {
          kind: "square_error",
          message: "The card could not be checked. Try again in a moment.",
        };
      }
      rec = await this.auths.put({ ...rec, status: "needs_card" });
    }
    return { kind: "quoted", quote: viewOf(rec) };
  }

  /** Capture exactly the total the customer confirmed for the quoted card. */
  async confirm(
    ctx: SquareChargeContext,
    input: {
      authId: string;
      totalCents: number;
      sourceId?: string;
      payerName?: string;
    },
  ): Promise<SquareConfirmOutcome> {
    let rec = await this.auths.get(ctx.invoice.id, input.authId);
    if (!rec || rec.userId !== ctx.invoice.userId) {
      return { kind: "stale_card" };
    }
    if (rec.status === "captured") return this.paidView(rec, ctx.balanceCents);
    if (rec.status === "canceled" || rec.status === "lost") {
      return { kind: "stale_card" };
    }
    if (rec.status === "releasing") {
      // another card's hold: only ever released, never captured
      await this.close(ctx.conn, rec);
      return { kind: "stale_card" };
    }
    // what this card would be charged NOW: a balance, version or setting that moved since the
    // quote ends it — the hold is released and the card is quoted afresh
    const live = cardFeeQuote(ctx.balanceCents, ctx.setting, rec.funding);
    if (
      rec.version !== ctx.version || rec.balanceCents !== live.balanceCents ||
      rec.feeCents !== live.feeCents || rec.totalCents !== live.totalCents
    ) {
      await this.close(ctx.conn, rec);
      return { kind: "stale_card" };
    }
    if (Math.round(input.totalCents) !== rec.totalCents) {
      return { kind: "stale_total", quote: viewOf(rec) };
    }
    const payerName = input.payerName?.trim() || rec.payerName;
    let completed: SquarePaymentLike | undefined;

    if (rec.status === "authorized") {
      // stamped first: a page load's read-back leaves a capture in flight alone
      rec = await this.auths.put({
        ...rec,
        checkedAt: new Date().toISOString(),
      });
      try {
        if (rec.totalCents !== rec.authorizedCents) {
          await this.gateway.updatePaymentAmount(
            ctx.conn.token,
            ctx.conn.environment,
            rec.paymentId,
            {
              amountCents: rec.totalCents,
              currency: "USD",
              idempotencyKey: crypto.randomUUID(),
              ...(rec.versionToken ? { versionToken: rec.versionToken } : {}),
            },
          );
        }
        completed = await this.gateway.completePayment(
          ctx.conn.token,
          ctx.conn.environment,
          rec.paymentId,
        );
      } catch (e) {
        if (!(e instanceof SquareError)) throw e;
        // the raise or the capture did not go through. Find out for certain how the payment
        // ended before anything else is tried.
        const end = await this.endOf(ctx.conn, rec.paymentId);
        if (end.state === "completed") {
          completed = end.payment;
        } else if (end.state === "canceled") {
          rec = await this.auths.put({ ...rec, status: "needs_card" });
        } else {
          return {
            kind: "square_error",
            message:
              "The payment could not be completed. Try again in a moment.",
          };
        }
      }
    }

    if (!completed && rec.status === "needs_card") {
      if (!input.sourceId?.trim()) return { kind: "card_again" };
      let again: SquarePaymentLike;
      try {
        again = await this.authorize(
          ctx,
          input.sourceId.trim(),
          rec.totalCents,
        );
      } catch (e) {
        if (e instanceof SquareError) return refusalOf(e);
        throw e;
      }
      const auth = squareCardAuthOf(again)!;
      const sameCard = auth.funding === rec.funding &&
        auth.last4 === rec.last4 &&
        (!rec.fingerprint || !auth.fingerprint ||
          auth.fingerprint === rec.fingerprint);
      // the new hold is on file before anything else is tried with it — and when it is not
      // the quoted card's, as a hold that may only ever be released
      rec = await this.auths.put({
        ...rec,
        status: sameCard ? "authorized" : "releasing",
        paymentId: auth.paymentId,
        authorizedCents: auth.amountCents || rec.totalCents,
        ...(auth.versionToken ? { versionToken: auth.versionToken } : {}),
        createdAt: new Date().toISOString(),
        checkedAt: new Date().toISOString(),
      });
      if (!sameCard) {
        // not the card that was quoted: nothing is charged; it is released (or, when Square
        // will not confirm that, left on file to be released) and quoted afresh
        await this.close(ctx.conn, rec);
        return { kind: "stale_card" };
      }
      try {
        completed = await this.gateway.completePayment(
          ctx.conn.token,
          ctx.conn.environment,
          rec.paymentId,
        );
      } catch (e) {
        if (!(e instanceof SquareError)) throw e;
        const end = await this.endOf(ctx.conn, rec.paymentId);
        if (end.state === "completed") {
          completed = end.payment;
        } else if (end.state === "canceled") {
          await this.auths.put({ ...rec, status: "needs_card" });
          return { kind: "card_again" };
        } else {
          return {
            kind: "square_error",
            message:
              "The payment could not be completed. Try again in a moment.",
          };
        }
      }
    }

    if (!completed) return { kind: "stale_card" };
    return {
      kind: "paid",
      ...(await this.recordCaptured(rec, completed, payerName)),
    };
  }

  /** "Use a different card": the hold is released; nothing was charged. */
  async cancel(
    invoice: { id: string; userId: string },
    conn: SquareConnection,
    authId: string,
  ): Promise<void> {
    const rec = await this.auths.get(invoice.id, authId);
    if (!rec || rec.userId !== invoice.userId) return;
    if (!isOpen(rec)) return;
    await this.close(conn, rec);
  }

  /** The customer is paying another way (Square's checkout page): every open hold on the
   *  invoice is released. */
  async releaseAll(
    invoice: { id: string; userId: string },
    conn: SquareConnection,
  ): Promise<void> {
    const open = (await this.auths.listByInvoice(invoice.id)).filter((r) =>
      r.userId === invoice.userId && isOpen(r)
    );
    for (const rec of open) await this.close(conn, rec);
  }

  /**
   * Read the invoice's open authorizations back on the business's token: a payment Square
   * captured that this app never recorded is recorded (returns how many); one Square already
   * dropped is closed; one left past its hold is released. A Square error never breaks the
   * page — it is tried again on a later load.
   */
  async settle(
    invoice: { id: string; userId: string },
    opts: { force?: boolean; now?: Date } = {},
  ): Promise<number> {
    const now = opts.now ?? new Date();
    const open = (await this.auths.listByInvoice(invoice.id).catch(
      () => [] as SquareCardAuth[],
    )).filter((r) => r.userId === invoice.userId && isOpen(r));
    if (!open.length) return 0;
    let conn: SquareConnection | null | undefined;
    let recorded = 0;
    for (const rec of open) {
      const expired =
        now.getTime() - Date.parse(rec.createdAt) >= SQUARE_AUTH_HOLD_MS;
      if (rec.status === "needs_card") {
        // no Square payment stands behind it: it only waits for the card to come again
        if (expired) await this.auths.put({ ...rec, status: "canceled" });
        continue;
      }
      if (
        !opts.force && rec.checkedAt &&
        now.getTime() - Date.parse(rec.checkedAt) < CARD_CHECK_EVERY_MS
      ) continue;
      if (conn === undefined) {
        conn = await this.square.tokenFor(invoice.userId).catch(() => null);
      }
      if (!conn) return recorded;
      try {
        const p = await this.gateway.retrievePayment(
          conn.token,
          conn.environment,
          rec.paymentId,
        );
        if (p.status === "COMPLETED") {
          await this.recordCaptured(rec, p, rec.payerName);
          recorded++;
        } else if (p.status === "CANCELED" || p.status === "FAILED") {
          await this.auths.put({ ...rec, status: "canceled" });
        } else if (expired || rec.status === "releasing") {
          await this.close(conn, rec);
        } else {
          await this.auths.put({ ...rec, checkedAt: now.toISOString() });
        }
      } catch (e) {
        console.error(
          `[square] reading payment ${rec.paymentId} for invoice ${rec.invoiceId} failed:`,
          e instanceof Error ? e.message : e,
        );
        // Square ended the hold by itself long ago (SQUARE_AUTH_HOLD). One it cannot be
        // asked about a day later (the seller changed accounts, say) is given up on.
        const lost =
          now.getTime() - Date.parse(rec.createdAt) >= CARD_GIVE_UP_AFTER_MS;
        await this.auths.put({
          ...rec,
          ...(lost ? { status: "lost" as const } : {}),
          checkedAt: now.toISOString(),
        }).catch(() => {});
      }
    }
    return recorded;
  }

  // ---------------------------------------------------------------------------- the parts

  private authorize(
    ctx: SquareChargeContext,
    sourceId: string,
    amountCents: number,
  ): Promise<SquarePaymentLike> {
    return this.gateway.createCardPayment(
      ctx.conn.token,
      ctx.conn.environment,
      {
        sourceId,
        idempotencyKey: crypto.randomUUID(),
        amountCents,
        currency: "USD",
        locationId: ctx.conn.locationId,
        // ties the payment to the invoice in the seller's Square (Square allows 40 characters)
        ...(ctx.invoice.id.length <= 40 ? { referenceId: ctx.invoice.id } : {}),
        ...(ctx.note ? { note: ctx.note.slice(0, 500) } : {}),
      },
    );
  }

  /**
   * Release a payment and say FOR CERTAIN how it ended. "canceled": Square confirms nothing
   * will be charged. "completed": it was captured after all (a capture whose answer was
   * lost). "unknown": Square could not be asked — the caller must not authorize again.
   */
  private async endOf(
    conn: SquareConnection,
    paymentId: string,
  ): Promise<
    | { state: "canceled" }
    | { state: "completed"; payment: SquarePaymentLike }
    | { state: "unknown" }
  > {
    try {
      const p = await this.gateway.cancelPayment(
        conn.token,
        conn.environment,
        paymentId,
      );
      if (p.status === "CANCELED") return { state: "canceled" };
    } catch { /* read it back below */ }
    try {
      const p = await this.gateway.retrievePayment(
        conn.token,
        conn.environment,
        paymentId,
      );
      if (p.status === "CANCELED" || p.status === "FAILED") {
        return { state: "canceled" };
      }
      if (p.status === "COMPLETED") return { state: "completed", payment: p };
    } catch { /* unknown */ }
    return { state: "unknown" };
  }

  /** Release an open record. A payment found captured after all is recorded instead. Returns
   *  true when that happened. An unknown end is left open for the next read-back. */
  private async close(
    conn: SquareConnection,
    rec: SquareCardAuth,
  ): Promise<boolean> {
    if (rec.status === "needs_card") {
      await this.auths.put({ ...rec, status: "canceled" });
      return false;
    }
    const end = await this.endOf(conn, rec.paymentId);
    if (end.state === "completed") {
      await this.recordCaptured(rec, end.payment, rec.payerName);
      return true;
    }
    if (end.state === "canceled") {
      await this.auths.put({ ...rec, status: "canceled" });
    }
    return false;
  }

  /** Before another card is authorized: every open hold on this invoice is released. True
   *  when one of them turned out to be captured (the invoice may be paid now). */
  private async releaseOpen(ctx: SquareChargeContext): Promise<boolean> {
    const open = (await this.auths.listByInvoice(ctx.invoice.id)).filter((r) =>
      r.userId === ctx.invoice.userId && isOpen(r)
    );
    let capturedOne = false;
    for (const rec of open) {
      if (await this.close(ctx.conn, rec)) capturedOne = true;
    }
    return capturedOne;
  }

  /**
   * A captured Square payment becomes the invoice's payment: the invoice money as its amount,
   * the fee apart. Recorded FIRST (idempotent on the Square payment id), marked captured
   * after — a crash in between is repaired by the next read-back. Should Square report an
   * amount other than the quote's total, the whole charge is credited to the invoice (the
   * customer is never short-changed for money they paid).
   */
  private async recordCaptured(
    rec: SquareCardAuth,
    payment: SquarePaymentLike,
    payerName?: string,
  ): Promise<SquarePaidView> {
    const charged = Math.round(
      payment.amount_money?.amount ?? payment.total_money?.amount ?? 0,
    ) || rec.totalCents;
    // a hold that was only ever to be released is not the quoted card's: no fee is claimed
    const fee = rec.status !== "releasing" && charged === rec.totalCents
      ? rec.feeCents
      : 0;
    const r = await this.cardPayment.run(rec.userId, rec.invoiceId, {
      id: rec.paymentId,
      amount: charged - fee,
      ...(fee > 0
        ? { surchargeCents: fee, surchargePercentTenths: rec.percentTenths }
        : {}),
      ...(payerName ? { payerName } : {}),
      processor: "square",
    });
    await this.auths.put({
      ...rec,
      status: "captured",
      chargedCents: charged,
      chargedFeeCents: fee,
      checkedAt: new Date().toISOString(),
    });
    return {
      paymentId: rec.paymentId,
      balanceCents: r.balanceCents,
      chargedCents: charged,
      feeCents: fee,
    };
  }

  private paidView(
    rec: SquareCardAuth,
    balanceCents: number,
  ): SquareConfirmOutcome {
    return {
      kind: "paid",
      paymentId: rec.paymentId,
      balanceCents,
      chargedCents: rec.chargedCents ?? rec.totalCents,
      feeCents: rec.chargedFeeCents ?? 0,
    };
  }
}
