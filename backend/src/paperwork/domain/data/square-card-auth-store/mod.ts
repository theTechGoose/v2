/**
 * REQ-1282 — the cards a customer had checked on an invoice while the business's Square card
 * fee is on: the Square payment that AUTHORIZED the card (nothing charged), what Square said
 * the card is, and the quote the customer was shown for it (balance, fee, total). The record
 * is what the confirm step captures against, and what the next load of the invoice reads back
 * to repair a capture this app never recorded or to release an authorization nobody confirmed.
 * User-owned: every record carries the business's userId. Keyed by invoice, then quote id.
 */
import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import type { CardFunding } from "#payments/card-fee.ts";

const PREFIX = "square_card_auth";

export interface SquareCardAuth {
  /** the quote's id (the first Square payment's id) — what the page confirms */
  id: string;
  userId: string;
  invoiceId: string;
  /** the invoice's version when the card was quoted */
  version: number;
  /** the Square payment that holds (or captured) the money now */
  paymentId: string;
  /** INTEGER CENTS — what the customer was shown */
  balanceCents: number;
  feeCents: number;
  totalCents: number;
  /** tenths of a percent applied (0 when the setting was off) */
  percentTenths: number;
  funding: CardFunding;
  brand: string;
  last4: string;
  fingerprint?: string;
  /** INTEGER CENTS — what the Square payment was authorized for */
  authorizedCents: number;
  versionToken?: string;
  /**
   * authorized — a Square payment holds the card;
   * needs_card — the hold was released (Square would not raise it): the confirm step must
   *              bring the card again and it is authorized for the total;
   * captured   — charged and recorded on the invoice;
   * releasing  — a hold that must only ever be released (the card that came again was not
   *              the quoted one) and whose release Square has not confirmed yet;
   * canceled   — released; nothing was charged;
   * lost       — Square could not be asked about it for a day after its hold ended by
   *              itself: given up on, never asked about again.
   */
  status:
    | "authorized"
    | "needs_card"
    | "releasing"
    | "captured"
    | "canceled"
    | "lost";
  payerName?: string;
  /** when the CURRENT authorization was made (Square releases it after its hold) */
  createdAt: string;
  /** the last time the payment was read back (or the capture began) */
  checkedAt?: string;
  /** INTEGER CENTS — what Square captured, once captured */
  chargedCents?: number;
  /** INTEGER CENTS — the fee kept apart from the invoice money in that capture */
  chargedFeeCents?: number;
}

/** the cards tried on one invoice in the current window (a public card form is a card
 *  tester's target). User-owned like every record. */
export interface SquareCardTries {
  userId: string;
  invoiceId: string;
  count: number;
  windowStart: string;
}
const TRIES_PREFIX = "square_card_tries";

@Injectable()
export class SquareCardAuthStore {
  async tries(invoiceId: string): Promise<SquareCardTries | null> {
    const kv = await getKv();
    const r = await kv.get<SquareCardTries>([TRIES_PREFIX, invoiceId]);
    return r.value ?? null;
  }

  async putTries(t: SquareCardTries): Promise<SquareCardTries> {
    const kv = await getKv();
    await kv.set([TRIES_PREFIX, t.invoiceId], t);
    return t;
  }

  async put(a: SquareCardAuth): Promise<SquareCardAuth> {
    const kv = await getKv();
    await kv.set([PREFIX, a.invoiceId, a.id], a);
    return a;
  }

  async get(invoiceId: string, id: string): Promise<SquareCardAuth | null> {
    const kv = await getKv();
    const r = await kv.get<SquareCardAuth>([PREFIX, invoiceId, id]);
    return r.value ?? null;
  }

  async listByInvoice(invoiceId: string): Promise<SquareCardAuth[]> {
    const kv = await getKv();
    const out: SquareCardAuth[] = [];
    for await (
      const e of kv.list<SquareCardAuth>({ prefix: [PREFIX, invoiceId] })
    ) {
      out.push(e.value);
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}
