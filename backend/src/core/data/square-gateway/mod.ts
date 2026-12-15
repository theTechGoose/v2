/**
 * REQ-803 — Square, from this app's side, always on the BUSINESS's own access token: the
 * seller's locations (the connect check, which also tells which environment the token belongs
 * to), a payment link (Square's hosted checkout) for an invoice's exact balance, and the order
 * behind it read back to learn whether it was paid. No OAuth platform app, no application fee:
 * the money settles in the business's Square balance and never touches ours.
 *
 * Off the real deploy a fake token (`EAAAfake_<name>`) talks to the in-process fake below — its
 * payment link points at a dev-only checkout page this app serves (`/api/dev/square/checkout`,
 * dev-square-controller). On the real deploy a fake token is refused before any call. A real
 * token always goes to Square: production first, the sandbox host when production says 401.
 *
 * REQ-1282 — the card fee on Square: a card the customer entered in Square's own form (a
 * single-use token) is AUTHORIZED without being charged (`autocomplete: false`, a short hold
 * that cancels by itself), which is how Square says whether it is a credit or a debit card;
 * the amount can then be raised, the payment captured, released or read back; and the token
 * says which application it belongs to (the card form is opened with that id).
 */
import { Injectable } from "#danet/core";
import {
  type EnvReader,
  onRealDeploy,
} from "@core/business/real-deploy/mod.ts";
import {
  FAKE_SQUARE_CHECKOUT,
  SQUARE_VERSION,
  squareApiBase,
  type SquareEnvironment,
  type SquareOrderLike,
  type SquarePaymentLike,
  squareTokenInfo,
} from "#payments/square.ts";

export class SquareError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** REQ-1282 — Square's error category (PAYMENT_METHOD_ERROR = the card was refused) */
    readonly category?: string,
  ) {
    super(message);
  }
}

/** REQ-1282 — how long an authorization may stand before Square releases it by itself */
export const SQUARE_AUTH_HOLD = "PT15M";
export const SQUARE_AUTH_HOLD_MS = 15 * 60_000;

/** REQ-1282 — a card payment to authorize (never captured by this call) */
export interface CardPaymentInput {
  /** the single-use token Square's card form made in the customer's browser */
  sourceId: string;
  idempotencyKey: string;
  /** INTEGER CENTS */
  amountCents: number;
  currency: string;
  locationId: string;
  /** ties the payment to the invoice in the seller's Square (max 40) */
  referenceId?: string;
  note?: string;
}
export interface PaymentAmountInput {
  /** INTEGER CENTS */
  amountCents: number;
  currency: string;
  idempotencyKey: string;
  versionToken?: string;
}

export interface SquareLocation {
  id: string;
  name: string;
  businessName?: string;
  status: string;
  currency?: string;
  merchantId?: string;
}
export interface PaymentLinkInput {
  idempotencyKey: string;
  /** what the customer reads on the checkout */
  name: string;
  /** INTEGER CENTS */
  amountCents: number;
  currency: string;
  locationId: string;
  redirectUrl: string;
  note?: string;
}
export interface SquarePaymentLink {
  id: string;
  url: string;
  orderId: string;
}

/**
 * REQ-318's real-vs-fake switch as the Square seam reads it: the process env by default. A test
 * pins its own reader here (or on one gateway's `env`) instead of flipping DENO_DEPLOY — parallel
 * test files share one process env, and a flip races every other file.
 */
export const squareEnv: { reader: EnvReader } = { reader: Deno.env };

// ---------------------------------------------------------------- the fake

export interface FakeLink extends PaymentLinkInput {
  id: string;
  orderId: string;
  /** the fake seller (the token's name) */
  account: string;
}
interface FakeOrder extends SquareOrderLike {
  id: string;
  account: string;
  linkId: string;
}

/**
 * REQ-1282 — the fake's cards. Any other number is a plain credit card. The debit, prepaid
 * and unknown numbers are the fake Stripe's (REQ-1228), so a story types the same cards on
 * either provider; the last two exist only here.
 */
export const FAKE_SQUARE_CARDS = {
  debit: "4000056655665556",
  debitMastercard: "5200828282828210",
  prepaid: "5105105105105100",
  unknown: "4000000000000077",
  declined: "4000000000000002",
  /** a credit card whose authorization Square does not let be raised (no EDIT_AMOUNT_UP) */
  creditNoIncrease: "4000000000000085",
  /** a credit card that looks raisable and refuses the raise (AMOUNT_TOO_HIGH) */
  creditIncreaseRefused: "4000000000000093",
} as const;

export interface FakePayment extends SquarePaymentLike {
  id: string;
  account: string;
  number: string;
  /** the money moved (COMPLETED) — an APPROVED payment only holds it */
  captured: boolean;
}

function fakeBrand(number: string): string {
  if (/^4/.test(number)) return "VISA";
  if (/^(5[1-5]|2[2-7])/.test(number)) return "MASTERCARD";
  if (/^3[47]/.test(number)) return "AMERICAN_EXPRESS";
  if (/^6(011|5)/.test(number)) return "DISCOVER";
  return "OTHER_BRAND";
}
function fakeCard(number: string): NonNullable<
  NonNullable<SquarePaymentLike["card_details"]>["card"]
> {
  const c = FAKE_SQUARE_CARDS;
  const [card_type, prepaid_type] =
    number === c.debit || number === c.debitMastercard
      ? ["DEBIT", "NOT_PREPAID"]
      : number === c.prepaid
      ? ["CREDIT", "PREPAID"]
      : number === c.unknown
      ? ["UNKNOWN_CARD_TYPE", "UNKNOWN_PREPAID_TYPE"]
      : ["CREDIT", "NOT_PREPAID"];
  return {
    card_brand: fakeBrand(number),
    last_4: number.slice(-4),
    card_type,
    prepaid_type,
    fingerprint: `sqfp_fake_${number}`,
  };
}

/** REQ-1282 — the card-payment calls a test can break */
export type FakeSquareCall =
  | "create"
  | "update"
  | "complete"
  | "cancel"
  | "retrieve";

class FakeSquareWorld {
  links = new Map<string, FakeLink>();
  orders = new Map<string, FakeOrder>();
  /** REQ-1282 — card payments, and the single-use card tokens they are made from */
  payments = new Map<string, FakePayment>();
  private nonces = new Map<string, { account: string; number: string }>();
  private idem = new Map<string, string>();
  private n = 0;
  /**
   * REQ-1282 — fault seams for tests. `down`: Square cannot be reached for that call (503,
   * nothing happens). `lostAnswer`: the call TAKES EFFECT at Square and its answer never
   * arrives (503 after the fact) — the case a capture must never be repeated for.
   */
  down = new Set<FakeSquareCall>();
  lostAnswer = new Set<FakeSquareCall>();

  reset() {
    this.links.clear();
    this.orders.clear();
    this.payments.clear();
    this.nonces.clear();
    this.idem.clear();
    this.down.clear();
    this.lostAnswer.clear();
    this.n = 0;
  }

  /** run a card-payment call through the fault seams */
  private faulty<T>(call: FakeSquareCall, run: () => T): T {
    const unreachable = () =>
      new SquareError(
        503,
        "SERVICE_UNAVAILABLE",
        "Square could not be reached (fake fault).",
        "API_ERROR",
      );
    if (this.down.has(call)) throw unreachable();
    const out = run();
    if (this.lostAnswer.has(call)) throw unreachable();
    return out;
  }

  /** REQ-1282 — the fake seller's application id (what its card form is opened with) */
  applicationIdOf(account: string): string {
    return `sandbox-sq0idb-fake0000${account}`;
  }
  /** …and back: the seller an application id belongs to, or undefined */
  accountOfApplication(applicationId: string): string | undefined {
    const m = /^sandbox-sq0idb-fake0000(.+)$/.exec(applicationId.trim());
    return m?.[1];
  }

  tokenStatus(token: string): { applicationId: string; scopes: string[] } {
    const account = this.accountOf(token);
    if (account.startsWith("noapp")) {
      throw new SquareError(
        401,
        "UNAUTHORIZED",
        "This token does not say which application it belongs to.",
        "AUTHENTICATION_ERROR",
      );
    }
    return {
      applicationId: this.applicationIdOf(account),
      scopes: ["PAYMENTS_READ", "PAYMENTS_WRITE", "ORDERS_READ"],
    };
  }

  /** what the card form's tokenize() hands over: a single-use token for THIS seller's form */
  cardNonce(account: string, number: string): string {
    const id = `cnon_fake_${++this.n}_${crypto.randomUUID().slice(0, 8)}`;
    this.nonces.set(id, { account, number: number.replace(/\D/g, "") });
    return id;
  }

  private paymentOf(token: string, paymentId: string): FakePayment {
    const account = this.accountOf(token);
    const p = this.payments.get(paymentId);
    if (!p || p.account !== account) {
      throw new SquareError(
        404,
        "NOT_FOUND",
        `Payment ${paymentId} not found.`,
        "INVALID_REQUEST_ERROR",
      );
    }
    return p;
  }
  private paymentView(p: FakePayment): SquarePaymentLike {
    const { account: _a, number: _n, captured: _c, ...payment } = p;
    return structuredClone(payment);
  }

  private createCardPaymentNow(
    token: string,
    input: CardPaymentInput,
  ): SquarePaymentLike {
    const account = this.accountOf(token);
    if (!this.locations(token).some((l) => l.id === input.locationId)) {
      throw new SquareError(
        400,
        "NOT_FOUND",
        `Location \`${input.locationId}\` not found.`,
        "INVALID_REQUEST_ERROR",
      );
    }
    const nonce = this.nonces.get(input.sourceId);
    if (!nonce || nonce.account !== account) {
      throw new SquareError(
        400,
        nonce ? "CARD_TOKEN_USED" : "NOT_FOUND",
        nonce
          ? "Card nonce not usable by this application."
          : "Card nonce not found.",
        "INVALID_REQUEST_ERROR",
      );
    }
    this.nonces.set(input.sourceId, { account: "", number: nonce.number });
    if (nonce.number === FAKE_SQUARE_CARDS.declined) {
      throw new SquareError(
        400,
        "GENERIC_DECLINE",
        "Authorization error: 'GENERIC_DECLINE'",
        "PAYMENT_METHOD_ERROR",
      );
    }
    const id = `sqpay_fake_${++this.n}_${crypto.randomUUID().slice(0, 8)}`;
    const money = {
      amount: Math.round(input.amountCents),
      currency: input.currency,
    };
    const payment: FakePayment = {
      id,
      account,
      number: nonce.number,
      captured: false,
      status: "APPROVED",
      amount_money: { ...money },
      total_money: { ...money },
      approved_money: { ...money },
      capabilities: nonce.number === FAKE_SQUARE_CARDS.creditNoIncrease
        ? ["EDIT_AMOUNT_DOWN", "EDIT_DELAY_ACTION"]
        : ["EDIT_AMOUNT_UP", "EDIT_AMOUNT_DOWN", "EDIT_DELAY_ACTION"],
      version_token: `v_fake_${this.n}_1`,
      location_id: input.locationId,
      ...(input.referenceId ? { reference_id: input.referenceId } : {}),
      ...(input.note ? { note: input.note } : {}),
      card_details: { status: "AUTHORIZED", card: fakeCard(nonce.number) },
    };
    this.payments.set(id, payment);
    return this.paymentView(payment);
  }

  private updatePaymentAmountNow(
    token: string,
    paymentId: string,
    input: PaymentAmountInput,
  ): SquarePaymentLike {
    const p = this.paymentOf(token, paymentId);
    if (p.status !== "APPROVED") {
      throw new SquareError(
        400,
        "BAD_REQUEST",
        `Payment ${paymentId} is ${p.status}; only an APPROVED payment can be updated.`,
        "INVALID_REQUEST_ERROR",
      );
    }
    if (input.versionToken && input.versionToken !== p.version_token) {
      throw new SquareError(
        409,
        "VERSION_MISMATCH",
        "The payment was updated since that version.",
        "INVALID_REQUEST_ERROR",
      );
    }
    const next = Math.round(input.amountCents);
    const now = Math.round(p.amount_money?.amount ?? 0);
    if (
      next > now &&
      (!p.capabilities?.includes("EDIT_AMOUNT_UP") ||
        p.number === FAKE_SQUARE_CARDS.creditIncreaseRefused)
    ) {
      throw new SquareError(
        400,
        "AMOUNT_TOO_HIGH",
        "The requested amount is more than this payment can be raised to.",
        "PAYMENT_METHOD_ERROR",
      );
    }
    p.amount_money = { amount: next, currency: input.currency };
    p.total_money = { amount: next, currency: input.currency };
    p.version_token = `${p.version_token}+`;
    return this.paymentView(p);
  }

  private completePaymentNow(
    token: string,
    paymentId: string,
  ): SquarePaymentLike {
    const p = this.paymentOf(token, paymentId);
    if (p.status === "COMPLETED") return this.paymentView(p);
    if (p.status !== "APPROVED") {
      throw new SquareError(
        400,
        "BAD_REQUEST",
        `Payment ${paymentId} is ${p.status}; it cannot be completed.`,
        "INVALID_REQUEST_ERROR",
      );
    }
    p.status = "COMPLETED";
    p.captured = true;
    p.capabilities = undefined;
    p.card_details = { ...p.card_details, status: "CAPTURED" };
    p.version_token = `${p.version_token}c`;
    return this.paymentView(p);
  }

  private cancelPaymentNow(
    token: string,
    paymentId: string,
  ): SquarePaymentLike {
    const p = this.paymentOf(token, paymentId);
    if (p.status === "CANCELED") return this.paymentView(p);
    if (p.status !== "APPROVED") {
      throw new SquareError(
        400,
        "BAD_REQUEST",
        `Payment ${paymentId} is ${p.status}; it cannot be canceled.`,
        "INVALID_REQUEST_ERROR",
      );
    }
    p.status = "CANCELED";
    p.capabilities = undefined;
    p.card_details = { ...p.card_details, status: "VOIDED" };
    p.version_token = `${p.version_token}x`;
    return this.paymentView(p);
  }

  private retrievePaymentNow(
    token: string,
    paymentId: string,
  ): SquarePaymentLike {
    return this.paymentView(this.paymentOf(token, paymentId));
  }

  // the card-payment calls as the gateway meets them: through the fault seams
  createCardPayment(token: string, input: CardPaymentInput): SquarePaymentLike {
    return this.faulty("create", () => this.createCardPaymentNow(token, input));
  }
  updatePaymentAmount(
    token: string,
    paymentId: string,
    input: PaymentAmountInput,
  ): SquarePaymentLike {
    return this.faulty(
      "update",
      () => this.updatePaymentAmountNow(token, paymentId, input),
    );
  }
  completePayment(token: string, paymentId: string): SquarePaymentLike {
    return this.faulty(
      "complete",
      () => this.completePaymentNow(token, paymentId),
    );
  }
  cancelPayment(token: string, paymentId: string): SquarePaymentLike {
    return this.faulty("cancel", () => this.cancelPaymentNow(token, paymentId));
  }
  retrievePayment(token: string, paymentId: string): SquarePaymentLike {
    return this.faulty(
      "retrieve",
      () => this.retrievePaymentNow(token, paymentId),
    );
  }

  /** `EAAAfake_acme` → "acme" */
  accountOf(token: string): string {
    const suffix = token.trim().replace(/^EAAAfake_/, "");
    if (!suffix || suffix === "bad") {
      throw new SquareError(
        401,
        "UNAUTHORIZED",
        "This request could not be authorized.",
      );
    }
    return suffix;
  }

  locations(token: string): SquareLocation[] {
    const a = this.accountOf(token);
    const cap = `${a.charAt(0).toUpperCase()}${a.slice(1)}`;
    const businessName = `${cap} (fake Square seller)`;
    return [
      {
        id: `LFAKE_${a}_closed`,
        name: `${cap} Old Shop (fake)`,
        businessName,
        status: "INACTIVE",
        currency: "USD",
        merchantId: `MFAKE_${a}`,
      },
      {
        id: `LFAKE_${a}_main`,
        name: `${cap} Main St (fake)`,
        businessName,
        status: "ACTIVE",
        currency: "USD",
        merchantId: `MFAKE_${a}`,
      },
    ];
  }

  createPaymentLink(token: string, input: PaymentLinkInput): SquarePaymentLink {
    const account = this.accountOf(token);
    const idemKey = `${account}:${input.idempotencyKey}`;
    const seen = this.idem.get(idemKey);
    if (seen) return this.view(this.links.get(seen)!);
    if (!this.locations(token).some((l) => l.id === input.locationId)) {
      throw new SquareError(
        400,
        "NOT_FOUND",
        `Location \`${input.locationId}\` not found.`,
      );
    }
    const id = `sqlink_fake_${++this.n}_${crypto.randomUUID().slice(0, 8)}`;
    const orderId = `sqorder_fake_${this.n}_${crypto.randomUUID().slice(0, 8)}`;
    const link: FakeLink = { ...input, id, orderId, account };
    this.links.set(id, link);
    this.orders.set(orderId, {
      id: orderId,
      account,
      linkId: id,
      state: "OPEN",
      total_money: { amount: input.amountCents, currency: input.currency },
      net_amount_due_money: {
        amount: input.amountCents,
        currency: input.currency,
      },
      tenders: [],
    });
    this.idem.set(idemKey, id);
    return this.view(link);
  }

  private view(link: FakeLink): SquarePaymentLink {
    return {
      id: link.id,
      url: `${FAKE_SQUARE_CHECKOUT}/${link.id}`,
      orderId: link.orderId,
    };
  }

  retrieveOrder(token: string, orderId: string): SquareOrderLike {
    const account = this.accountOf(token);
    const o = this.orders.get(orderId);
    if (!o || o.account !== account) {
      throw new SquareError(404, "NOT_FOUND", `Order ${orderId} not found.`);
    }
    const { account: _a, linkId: _l, ...order } = o;
    return structuredClone(order);
  }

  /** the customer paid on the fake checkout: the order is COMPLETED with one card tender */
  pay(linkId: string): { paymentId: string; redirectUrl: string } {
    const link = this.links.get(linkId);
    if (!link) throw new Error(`fake square: no link ${linkId}`);
    const o = this.orders.get(link.orderId)!;
    if (o.state !== "COMPLETED") {
      const paymentId = `sqpay_fake_${++this.n}_${
        crypto.randomUUID().slice(0, 8)
      }`;
      o.state = "COMPLETED";
      o.net_amount_due_money = { amount: 0, currency: link.currency };
      o.tenders = [{
        id: paymentId,
        type: "CARD",
        payment_id: paymentId,
        amount_money: { amount: link.amountCents, currency: link.currency },
      }];
    }
    return {
      paymentId: String(o.tenders![0].payment_id),
      redirectUrl: link.redirectUrl,
    };
  }
}

const WORLD = new FakeSquareWorld();
export function fakeSquareWorld(): FakeSquareWorld {
  return WORLD;
}

// ---------------------------------------------------------------- the real one

async function squareFetch(
  env: SquareEnvironment,
  path: string,
  token: string,
  init: { method: "GET" | "POST" | "PUT"; body?: unknown } = { method: "GET" },
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token.trim()}`,
    "square-version": SQUARE_VERSION,
    accept: "application/json",
  };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${squareApiBase(env)}${path}`, {
    method: init.method,
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const json = await res.json().catch(() => ({})) as Record<string, unknown>;
  if (!res.ok) {
    const errs = Array.isArray(json.errors)
      ? json.errors as Array<Record<string, string | undefined>>
      : [];
    const first = errs[0] ?? {};
    throw new SquareError(
      res.status,
      first.code ?? first.category ?? "SQUARE_ERROR",
      first.detail ?? `Square answered ${res.status}`,
      first.category,
    );
  }
  return json;
}

function toLocation(j: Record<string, unknown>): SquareLocation {
  return {
    id: String(j.id),
    name: String(j.name ?? j.id),
    ...(typeof j.business_name === "string"
      ? { businessName: j.business_name }
      : {}),
    status: String(j.status ?? ""),
    ...(typeof j.currency === "string" ? { currency: j.currency } : {}),
    ...(typeof j.merchant_id === "string" ? { merchantId: j.merchant_id } : {}),
  };
}

@Injectable()
export class SquareGateway {
  /** where the real-deploy switch is read (REQ-318); unset = `squareEnv.reader` */
  env?: EnvReader;

  /** a fake token, off the real deploy: the in-process fake answers */
  isFake(token: string): boolean {
    const info = squareTokenInfo(token);
    return info.ok && info.fake && !onRealDeploy(this.env ?? squareEnv.reader);
  }

  private guard(token: string) {
    const info = squareTokenInfo(token);
    if (info.ok && info.fake && onRealDeploy(this.env ?? squareEnv.reader)) {
      throw new SquareError(
        400,
        "fake_token_refused",
        "fake Square tokens are refused on the real deploy",
      );
    }
  }

  /** The seller's locations, and the environment the token belongs to (production is asked
   *  first; a 401 there sends the same token to the sandbox host). */
  async locations(
    token: string,
  ): Promise<{ environment: SquareEnvironment; locations: SquareLocation[] }> {
    this.guard(token);
    if (this.isFake(token)) {
      return { environment: "sandbox", locations: WORLD.locations(token) };
    }
    const list = (j: Record<string, unknown>) =>
      (Array.isArray(j.locations) ? j.locations : []).map((l) =>
        toLocation(l as Record<string, unknown>)
      );
    try {
      const j = await squareFetch("production", "/v2/locations", token);
      return { environment: "production", locations: list(j) };
    } catch (e) {
      if (!(e instanceof SquareError) || e.status !== 401) throw e;
      const j = await squareFetch("sandbox", "/v2/locations", token);
      return { environment: "sandbox", locations: list(j) };
    }
  }

  async createPaymentLink(
    token: string,
    env: SquareEnvironment,
    input: PaymentLinkInput,
  ): Promise<SquarePaymentLink> {
    this.guard(token);
    if (this.isFake(token)) return WORLD.createPaymentLink(token, input);
    const j = await squareFetch(
      env,
      "/v2/online-checkout/payment-links",
      token,
      {
        method: "POST",
        body: {
          idempotency_key: input.idempotencyKey,
          quick_pay: {
            name: input.name,
            price_money: {
              amount: Math.round(input.amountCents),
              currency: input.currency,
            },
            location_id: input.locationId,
          },
          checkout_options: { redirect_url: input.redirectUrl },
          ...(input.note ? { payment_note: input.note } : {}),
        },
      },
    );
    const link = (j.payment_link ?? {}) as Record<string, unknown>;
    if (typeof link.url !== "string" || typeof link.order_id !== "string") {
      throw new SquareError(502, "bad_reply", "Square sent no checkout link");
    }
    return {
      id: String(link.id),
      url: link.url,
      orderId: link.order_id,
    };
  }

  async retrieveOrder(
    token: string,
    env: SquareEnvironment,
    orderId: string,
  ): Promise<SquareOrderLike> {
    this.guard(token);
    if (this.isFake(token)) return WORLD.retrieveOrder(token, orderId);
    const j = await squareFetch(
      env,
      `/v2/orders/${encodeURIComponent(orderId)}`,
      token,
    );
    return (j.order ?? {}) as SquareOrderLike;
  }

  // -------------------------------------------------------------- REQ-1282: card payments

  /** The application the token belongs to (`POST /oauth2/token/status` → `client_id`): the id
   *  Square's card form is opened with. Works for a personal access token and an OAuth one. */
  async tokenStatus(
    token: string,
    env: SquareEnvironment,
  ): Promise<{ applicationId: string; scopes: string[] }> {
    this.guard(token);
    if (this.isFake(token)) return WORLD.tokenStatus(token);
    const j = await squareFetch(env, "/oauth2/token/status", token, {
      method: "POST",
      body: {},
    });
    if (typeof j.client_id !== "string" || !j.client_id) {
      throw new SquareError(502, "bad_reply", "Square sent no application id");
    }
    return {
      applicationId: j.client_id,
      scopes: Array.isArray(j.scopes) ? j.scopes.map(String) : [],
    };
  }

  /** AUTHORIZE a card for an amount without charging it (delayed capture): the payment comes
   *  back APPROVED with the card's type; Square releases it by itself after SQUARE_AUTH_HOLD
   *  unless it is completed first. */
  async createCardPayment(
    token: string,
    env: SquareEnvironment,
    input: CardPaymentInput,
  ): Promise<SquarePaymentLike> {
    this.guard(token);
    if (this.isFake(token)) return WORLD.createCardPayment(token, input);
    const j = await squareFetch(env, "/v2/payments", token, {
      method: "POST",
      body: {
        source_id: input.sourceId,
        idempotency_key: input.idempotencyKey,
        amount_money: {
          amount: Math.round(input.amountCents),
          currency: input.currency,
        },
        autocomplete: false,
        delay_duration: SQUARE_AUTH_HOLD,
        delay_action: "CANCEL",
        location_id: input.locationId,
        ...(input.referenceId ? { reference_id: input.referenceId } : {}),
        ...(input.note ? { note: input.note } : {}),
      },
    });
    return paymentOf(j);
  }

  /** Change an APPROVED payment's amount (`PUT /v2/payments/{id}`). Raising it is not
   *  guaranteed: Square may refuse, and the unmodified payment then still stands. */
  async updatePaymentAmount(
    token: string,
    env: SquareEnvironment,
    paymentId: string,
    input: PaymentAmountInput,
  ): Promise<SquarePaymentLike> {
    this.guard(token);
    if (this.isFake(token)) {
      return WORLD.updatePaymentAmount(token, paymentId, input);
    }
    const j = await squareFetch(
      env,
      `/v2/payments/${encodeURIComponent(paymentId)}`,
      token,
      {
        method: "PUT",
        body: {
          idempotency_key: input.idempotencyKey,
          payment: {
            amount_money: {
              amount: Math.round(input.amountCents),
              currency: input.currency,
            },
            ...(input.versionToken
              ? { version_token: input.versionToken }
              : {}),
          },
        },
      },
    );
    return paymentOf(j);
  }

  /** CAPTURE an APPROVED payment for the amount it stands at. */
  async completePayment(
    token: string,
    env: SquareEnvironment,
    paymentId: string,
  ): Promise<SquarePaymentLike> {
    this.guard(token);
    if (this.isFake(token)) return WORLD.completePayment(token, paymentId);
    const j = await squareFetch(
      env,
      `/v2/payments/${encodeURIComponent(paymentId)}/complete`,
      token,
      { method: "POST", body: {} },
    );
    return paymentOf(j);
  }

  /** RELEASE an APPROVED payment: the hold on the card is dropped, nothing is charged. */
  async cancelPayment(
    token: string,
    env: SquareEnvironment,
    paymentId: string,
  ): Promise<SquarePaymentLike> {
    this.guard(token);
    if (this.isFake(token)) return WORLD.cancelPayment(token, paymentId);
    const j = await squareFetch(
      env,
      `/v2/payments/${encodeURIComponent(paymentId)}/cancel`,
      token,
      { method: "POST", body: {} },
    );
    return paymentOf(j);
  }

  async retrievePayment(
    token: string,
    env: SquareEnvironment,
    paymentId: string,
  ): Promise<SquarePaymentLike> {
    this.guard(token);
    if (this.isFake(token)) return WORLD.retrievePayment(token, paymentId);
    const j = await squareFetch(
      env,
      `/v2/payments/${encodeURIComponent(paymentId)}`,
      token,
    );
    return paymentOf(j);
  }
}

function paymentOf(j: Record<string, unknown>): SquarePaymentLike {
  const p = (j.payment ?? {}) as SquarePaymentLike;
  if (typeof p.id !== "string" || !p.id) {
    throw new SquareError(502, "bad_reply", "Square sent no payment");
  }
  return p;
}
