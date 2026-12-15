/**
 * REQ-1282 — "Pay by card" on the pay page for a business that connected its OWN Square and
 * adds a card fee to credit cards. Square's hosted checkout cannot tell a credit card from a
 * debit one before it charges, so while the fee is on the card is entered HERE, in Square's
 * own card form (the Web Payments SDK: Square's script and iframe, opened with the business's
 * application id and location) — the card details go from this browser straight to Square,
 * never to this app's server.
 *
 *   Continue   the form hands over a single-use token; the server has Square AUTHORIZE the
 *              card for the balance (nothing charged) and reads what the card is
 *              (`POST /api/invoices/:id/square/card/quote`).
 *   the quote  "Credit card ending 4242 — card fee $1.95", the invoice balance, the fee and
 *              the total for THIS card; a debit, prepaid or unknown card shows no fee.
 *   Pay $X     the server captures exactly that total (`POST …/square/card`). A total that
 *              moved comes back with the new quote; when Square will not raise the hold the
 *              server answers `card_again` and the form's fresh token is sent — the customer
 *              types nothing twice.
 *   Use a different card   the hold is released (`…/square/card/cancel`).
 *
 * A customer is never left without a way to pay by card: when Square's form does not load, or
 * Square cannot check the card, the page offers Square's checkout page (`SquareCheckout` with
 * `fallback`) — the invoice balance, no fee — and says so.
 *
 * With a fake token (off the real deploy) there is no Square script: plain test fields stand
 * in for Square's form and a dev-only endpoint for its tokenize(). The form is chosen by the
 * config naming a script (`sdkUrl`), never by the token being fake — a fake seller named
 * `sdk…` is served a dev-only stand-in for the script, so this code runs in a browser story.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { type Lang, tFor } from "../lib/i18n.ts";
import { Icon } from "../components/ui/Icon.tsx";
import { fmtMoneyExact } from "../lib/format.ts";
import SquareCheckout from "./SquareCheckout.tsx";
import type { SquareConfig } from "../../shared/payments/square.ts";
import {
  type CardFunding,
  percentLabel,
} from "../../shared/payments/card-fee.ts";
import {
  brandOf,
  cardDraftValid,
  cvcLengthFor,
  digitsOf,
  formatCardNumber,
  formatExpiry,
} from "../../shared/payments/card-entry.ts";

/** the server's quote for the card the customer entered */
interface Quote {
  authId: string;
  funding: CardFunding;
  percentTenths: number;
  balanceCents: number;
  feeCents: number;
  totalCents: number;
  last4: string;
}

// ---- Square's Web Payments SDK, as far as this page uses it --------------------------------
interface SquareTokenResult {
  status?: string;
  token?: string;
  errors?: Array<{ message?: string; field?: string }>;
}
interface SquareCard {
  attach(selector: string): Promise<void>;
  tokenize(details?: unknown): Promise<SquareTokenResult>;
  destroy?(): Promise<unknown>;
}
interface SquareSdk {
  payments(applicationId: string, locationId: string): {
    card(): Promise<SquareCard>;
  };
}

const SQ_CONTAINER = "sq-card-container";
let squareJs: Promise<SquareSdk> | undefined;
function loadSquareJs(src: string): Promise<SquareSdk> {
  squareJs ??= new Promise((resolve, reject) => {
    const g = globalThis as unknown as { Square?: SquareSdk };
    if (g.Square) return resolve(g.Square);
    const s = document.createElement("script");
    s.src = src;
    s.onload = () =>
      g.Square ? resolve(g.Square) : reject(new Error("no Square"));
    s.onerror = () => reject(new Error("square.js failed to load"));
    document.head.appendChild(s);
  });
  return squareJs;
}

function joinOr(items: string[], or: string): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${or} ${items[items.length - 1]}`;
}

function TextField(
  { id, label, input }: {
    id: string;
    label: string;
    input: preact.JSX.Element;
  },
) {
  return (
    <div class="pc-field">
      <div class="pc-field-shell">
        <div class="pc-field-box">
          {input}
          <label for={id} class="pc-field-label" data-label={label}>
            {label}
          </label>
        </div>
      </div>
    </div>
  );
}

export default function SquareCardPay(
  { invoiceId, config, lang = "en", business, noFeeMethods = [] }: {
    invoiceId: string;
    config: SquareConfig;
    lang?: Lang;
    business: string;
    /** the other ways this business takes money (no card fee), already labelled */
    noFeeMethods?: string[];
  },
) {
  // Square's form whenever a script is named; otherwise the fake's plain test fields
  const useSdk = !!config.sdkUrl;
  const api = `/api/invoices/${encodeURIComponent(invoiceId)}/square/card`;
  const [ready, setReady] = useState<"loading" | "ready" | "failed">(
    useSdk ? "loading" : "ready",
  );
  const [holder, setHolder] = useState("");
  // the fake's stand-in fields (a real token never shows these: Square's form takes the card)
  const [number, setNumber] = useState("");
  const [expiry, setExpiry] = useState("");
  const [cvc, setCvc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [amount, setAmount] = useState(config.amountCents ?? 0);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [paid, setPaid] = useState<number | undefined>(undefined);
  const [paidFee, setPaidFee] = useState<
    { feeCents: number; amountCents: number } | null
  >(null);
  // Square would not check the card (not a decline): its checkout page is offered as well
  const [checkFailed, setCheckFailed] = useState(false);
  const cardRef = useRef<SquareCard | null>(null);
  const percent = percentLabel(config.cardFee?.percentTenths ?? 0);

  // Square's card form: its script, then its iframe attached to this page's container
  useEffect(() => {
    if (!useSdk) return;
    if (!config.sdkUrl || !config.applicationId || !config.locationId) {
      setReady("failed");
      return;
    }
    let gone = false;
    loadSquareJs(config.sdkUrl)
      .then(async (Square) => {
        const card = await Square.payments(
          config.applicationId!,
          config.locationId!,
        ).card();
        if (gone) {
          await card.destroy?.();
          return;
        }
        await card.attach(`#${SQ_CONTAINER}`);
        cardRef.current = card;
        setReady("ready");
      })
      .catch(() => {
        if (!gone) setReady("failed");
      });
    return () => {
      gone = true;
      cardRef.current?.destroy?.().catch(() => {});
      cardRef.current = null;
    };
  }, []);

  function markPaid(charged: number) {
    setPaid(charged);
    // the SSR chrome outside this island follows without a reload (UX-35's rule)
    try {
      const pill = document.querySelector<HTMLElement>("[data-status-pill]");
      if (pill) {
        pill.textContent = tFor(lang, "status.paid");
        pill.style.background = "rgba(81,152,67,0.15)";
        pill.style.color = "#519843";
      }
    } catch { /* decorative */ }
  }

  /** the card → Square (its form), or → the dev-only fake; never this app's own server */
  async function tokenize(): Promise<{ token: string } | { error: string }> {
    const failed = tFor(lang, "publicCardPay.err.failed");
    if (!useSdk) {
      const v = cardDraftValid({ number, holder, expiry, cvc });
      if (!v.ok) return { error: tFor(lang, `publicCardPay.err.${v.field}`) };
      const r = await fetch(config.nonceUrl ?? "", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          locationId: config.locationId,
          number: digitsOf(number),
        }),
      });
      const b = await r.json().catch(() => ({})) as { token?: string };
      return r.ok && b.token ? { token: b.token } : { error: failed };
    }
    if (holder.trim().length < 2) {
      return { error: tFor(lang, "publicCardPay.err.holder") };
    }
    const card = cardRef.current;
    if (!card) return { error: tFor(lang, "publicSquareCard.loadFailed") };
    const [givenName, ...rest] = holder.trim().split(/\s+/);
    let r: SquareTokenResult;
    try {
      // the buyer details Square's form asks for alongside the card
      r = await card.tokenize({
        amount: (amount / 100).toFixed(2),
        currencyCode: "USD",
        intent: "CHARGE",
        customerInitiated: true,
        sellerKeyedIn: false,
        billingContact: { givenName, familyName: rest.join(" ") },
      });
    } catch {
      try {
        r = await card.tokenize();
      } catch {
        return { error: failed };
      }
    }
    if (r.status === "OK" && r.token) return { token: r.token };
    return {
      error: r.errors?.[0]?.message || tFor(lang, "publicSquareCard.err.card"),
    };
  }

  function declineText(kind: unknown, message: unknown): string {
    if (kind === "cvc") return tFor(lang, "publicCardPay.err.cvc");
    if (kind === "expiry") return tFor(lang, "publicCardPay.err.expiry");
    if (kind === "postal") return tFor(lang, "publicSquareCard.err.postal");
    return kind === "declined" || !message
      ? tFor(lang, "publicCardPay.declined")
      : String(message);
  }

  /** Continue: the card is checked (authorized, not charged) and quoted */
  async function quoteCard() {
    if (busy || ready !== "ready") return;
    setError(undefined);
    setBusy(true);
    try {
      const tok = await tokenize();
      if ("error" in tok) {
        setError(tok.error);
        return;
      }
      const res = await fetch(`${api}/quote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceId: tok.token,
          payerName: holder.trim(),
        }),
      });
      const body = await res.json().catch(() => ({})) as
        & Partial<Quote>
        & { ok?: boolean; reason?: string; kind?: string; message?: string };
      if (res.status === 409 && body.reason === "already_paid") {
        markPaid(0);
        return;
      }
      if (res.status === 404 && body.reason === "card_unavailable") {
        // the business changed how it takes cards since this page loaded
        location.reload();
        return;
      }
      if (res.status === 402) {
        setError(declineText(body.kind, body.message));
        return;
      }
      if (res.status === 429) {
        setError(tFor(lang, "publicSquareCard.tooMany"));
        return;
      }
      if (!res.ok || body.ok !== true || !body.authId) {
        setError(tFor(lang, "publicCardPay.err.failed"));
        if (res.status >= 500) setCheckFailed(true);
        return;
      }
      setCheckFailed(false);
      setQuote({
        authId: body.authId,
        funding: body.funding ?? "unknown",
        percentTenths: body.percentTenths ?? 0,
        balanceCents: body.balanceCents ?? amount,
        feeCents: body.feeCents ?? 0,
        totalCents: body.totalCents ?? amount,
        last4: body.last4 ?? "",
      });
      setAmount(body.balanceCents ?? amount);
    } catch {
      setError(tFor(lang, "publicCardPay.err.failed"));
    } finally {
      setBusy(false);
    }
  }

  /** Pay $X: exactly the confirmed total is captured for the quoted card */
  async function confirmQuoted() {
    if (busy || !quote) return;
    setError(undefined);
    setBusy(true);
    try {
      let sourceId: string | undefined;
      // at most one silent second pass: Square would not raise the hold, so the same card's
      // fresh token is sent and it is authorized for the confirmed total
      for (let pass = 0; pass < 2; pass++) {
        const res = await fetch(api, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            authId: quote.authId,
            totalCents: quote.totalCents,
            payerName: holder.trim(),
            ...(sourceId ? { sourceId } : {}),
          }),
        });
        const body = await res.json().catch(() => ({})) as {
          ok?: boolean;
          reason?: string;
          kind?: string;
          message?: string;
          chargedCents?: number;
          feeCents?: number;
          balanceCents?: number;
          quote?: Quote;
        };
        if (res.ok && body.ok) {
          const charged = body.chargedCents ?? quote.totalCents;
          const fee = body.feeCents ?? 0;
          if (fee > 0) {
            setPaidFee({ feeCents: fee, amountCents: charged - fee });
          }
          markPaid(charged);
          return;
        }
        if (body.reason === "card_again" && pass === 0) {
          const tok = await tokenize();
          if ("error" in tok) {
            // the form could not hand the card over again: it is shown, to be entered once more
            setQuote(null);
            setError(tFor(lang, "publicSquareCard.cardAgain"));
            return;
          }
          sourceId = tok.token;
          continue;
        }
        if (body.reason === "already_paid") {
          markPaid(0);
          return;
        }
        if (body.reason === "stale_total" && body.quote) {
          // the amount for this card changed: show the new breakdown; nothing was charged
          setQuote({ ...quote, ...body.quote });
          setAmount(body.quote.balanceCents);
          setError(
            tFor(lang, "publicCardPay.feeChanged", {
              amount: fmtMoneyExact(body.quote.totalCents),
            }),
          );
          return;
        }
        if (body.reason === "stale_card") {
          // the balance (or the fee) moved: the hold was released; the card is checked again
          setQuote(null);
          if (typeof body.balanceCents === "number") {
            setAmount(body.balanceCents);
          }
          setError(
            tFor(lang, "publicSquareCard.staleCard", {
              amount: fmtMoneyExact(body.balanceCents ?? amount),
            }),
          );
          return;
        }
        if (res.status === 402) {
          setError(declineText(body.kind, body.message));
          return;
        }
        setError(tFor(lang, "publicCardPay.err.failed"));
        return;
      }
    } catch {
      setError(tFor(lang, "publicCardPay.err.failed"));
    } finally {
      setBusy(false);
    }
  }

  /** Use a different card: the hold on this one is released */
  async function changeCard() {
    if (busy || !quote) return;
    setBusy(true);
    try {
      await fetch(`${api}/cancel`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ authId: quote.authId }),
      }).then((r) => r.body?.cancel()).catch(() => {});
    } finally {
      setQuote(null);
      setError(undefined);
      setBusy(false);
    }
  }

  if (paid !== undefined) {
    return (
      <section class="cp-paid" data-cy="card-paid">
        <div class="cp__eyebrow">{tFor(lang, "publicCardPay.paid")}</div>
        <p>
          {paidFee
            ? tFor(lang, "publicCardPay.feePaidBody", {
              total: fmtMoneyExact(paid),
              amount: fmtMoneyExact(paidFee.amountCents),
              fee: fmtMoneyExact(paidFee.feeCents),
            })
            : tFor(lang, "publicCardPay.paidBody", {
              amount: fmtMoneyExact(paid),
            })}
        </p>
      </section>
    );
  }

  const brand = brandOf(digitsOf(number));
  return (
    <section
      class="cp"
      data-cy="card-pay"
      data-provider="square"
      data-mode={config.environment ?? ""}
      data-ready={ready}
    >
      <div class="cp__eyebrow">{tFor(lang, "publicCardPay.heading")}</div>
      <div class="cp-merchant" data-cy="card-merchant">
        <span class="cp-merchant__mark" aria-hidden="true">
          <Icon name="receipt" size={18} />
        </span>
        <div>
          <b>{business}</b>
          <small>
            {tFor(lang, "publicSquareCard.secure", { merchant: business })}
          </small>
        </div>
      </div>

      <div class="cp-form" data-kbd-group>
        {
          /* the card entry is put away while its quote is on screen — still rendered (clipped,
            not display:none), so Square's form can hand the same card over again */
        }
        <div
          data-cy="square-card-entry"
          aria-hidden={quote ? "true" : undefined}
          {...(quote ? { inert: true } : {})}
          style={quote
            ? "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);opacity:0;pointer-events:none"
            : "display:grid;gap:14px"}
        >
          {ready !== "failed"
            ? (
              <TextField
                id="sq-holder"
                label={tFor(lang, "publicCardPay.holder")}
                input={
                  <input
                    id="sq-holder"
                    class="pc-input"
                    type="text"
                    autocomplete="cc-name"
                    placeholder={tFor(lang, "publicCardPay.fullName")}
                    maxLength={60}
                    value={holder}
                    data-cy="card-holder"
                    onInput={(e) =>
                      setHolder((e.target as HTMLInputElement).value)}
                  />
                }
              />
            )
            : null}
          {!useSdk
            ? (
              <div data-cy="fake-square-card" style="display:grid;gap:14px">
                <p
                  data-cy="fake-square-tag"
                  style="margin:0;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#a06800"
                >
                  {tFor(lang, "publicSquareCard.fakeTag")}
                </p>
                <TextField
                  id="sq-number"
                  label={tFor(lang, "publicCardPay.number")}
                  input={
                    <input
                      id="sq-number"
                      class="pc-input"
                      type="tel"
                      inputMode="numeric"
                      autocomplete="cc-number"
                      placeholder="0000 0000 0000 0000"
                      maxLength={19}
                      value={number}
                      data-cy="card-number"
                      onInput={(e) =>
                        setNumber(
                          formatCardNumber(
                            (e.target as HTMLInputElement).value,
                          ),
                        )}
                    />
                  }
                />
                <div class="cp-row">
                  <TextField
                    id="sq-expiry"
                    label={tFor(lang, "publicCardPay.expiry")}
                    input={
                      <input
                        id="sq-expiry"
                        class="pc-input"
                        type="tel"
                        inputMode="numeric"
                        autocomplete="cc-exp"
                        maxLength={5}
                        placeholder="MM/YY"
                        value={expiry}
                        data-cy="card-expiry"
                        onInput={(e) =>
                          setExpiry(
                            formatExpiry((e.target as HTMLInputElement).value),
                          )}
                      />
                    }
                  />
                  <TextField
                    id="sq-cvc"
                    label={tFor(lang, "publicCardPay.cvc")}
                    input={
                      <input
                        id="sq-cvc"
                        class="pc-input"
                        type="tel"
                        inputMode="numeric"
                        autocomplete="cc-csc"
                        placeholder="123"
                        maxLength={cvcLengthFor(brand)}
                        value={cvc}
                        data-cy="card-cvc"
                        onInput={(e) =>
                          setCvc(
                            digitsOf((e.target as HTMLInputElement).value)
                              .slice(0, 4),
                          )}
                      />
                    }
                  />
                </div>
              </div>
            )
            : (
              <div>
                {ready !== "failed"
                  ? (
                    <>
                      <div
                        style="font-size:12px;font-weight:700;color:var(--muted,#6b7560);margin:0 0 6px"
                        id="sq-card-label"
                      >
                        {tFor(lang, "publicSquareCard.cardLabel")}
                      </div>
                      {
                        /* Square's own card form mounts here (its iframe; the card goes to Square) */
                      }
                      <div
                        id={SQ_CONTAINER}
                        data-cy="square-card-form"
                        aria-labelledby="sq-card-label"
                        style="min-height:89px"
                      />
                    </>
                  )
                  : null}
                {ready === "loading"
                  ? (
                    <p
                      data-cy="square-card-loading"
                      style="margin:6px 0 0;font-size:13px;color:var(--muted,#6b7560)"
                    >
                      {tFor(lang, "publicSquareCard.loading")}
                    </p>
                  )
                  : null}
                {ready === "failed"
                  ? (
                    <p
                      role="alert"
                      data-cy="square-card-load-failed"
                      class="charge-submit-msg"
                    >
                      {tFor(lang, "publicSquareCard.loadFailed")}
                    </p>
                  )
                  : null}
              </div>
            )}
        </div>

        {/* before the card: credit adds the fee, debit / prepaid do not; the other ways carry none */}
        {!quote && ready !== "failed"
          ? (
            <div class="cp-fee-intro" data-cy="card-fee-intro">
              <p>{tFor(lang, "publicCardPay.feeIntro", { percent })}</p>
              {noFeeMethods.length > 0
                ? (
                  <p data-cy="card-fee-other">
                    {tFor(lang, "publicCardPay.feeOther", {
                      methods: joinOr(
                        noFeeMethods,
                        tFor(lang, "publicCardPay.feeOrWord"),
                      ),
                    })}
                  </p>
                )
                : null}
              <p data-cy="card-fee-hold">
                {tFor(lang, "publicSquareCard.holdNote")}
              </p>
            </div>
          )
          : null}

        {/* the quote for THIS card: balance, fee, total — confirmed, then charged */}
        {quote
          ? (
            <div
              class="cp-fee"
              data-cy="card-fee-breakdown"
              data-funding={quote.funding}
            >
              <p class="cp-fee__card" data-cy="card-fee-card">
                {tFor(
                  lang,
                  quote.feeCents > 0 || quote.funding === "credit"
                    ? "publicCardPay.feeCredit"
                    : quote.funding === "debit"
                    ? "publicCardPay.feeDebit"
                    : quote.funding === "prepaid"
                    ? "publicCardPay.feePrepaid"
                    : "publicCardPay.feeUnknown",
                  {
                    last4: quote.last4,
                    fee: fmtMoneyExact(quote.feeCents),
                  },
                )}
              </p>
              <dl class="cp-fee__rows">
                <div class="cp-fee__row">
                  <dt>{tFor(lang, "publicCardPay.feeBalance")}</dt>
                  <dd data-cy="card-fee-balance">
                    {fmtMoneyExact(quote.balanceCents)}
                  </dd>
                </div>
                {quote.feeCents > 0
                  ? (
                    <div class="cp-fee__row" data-cy="card-fee-line">
                      <dt>
                        {tFor(lang, "publicCardPay.feeLine", {
                          percent: percentLabel(quote.percentTenths),
                        })}
                      </dt>
                      <dd>{fmtMoneyExact(quote.feeCents)}</dd>
                    </div>
                  )
                  : null}
                <div class="cp-fee__row cp-fee__row--total">
                  <dt>{tFor(lang, "publicCardPay.feeTotal")}</dt>
                  <dd data-cy="card-fee-total">
                    {fmtMoneyExact(quote.totalCents)}
                  </dd>
                </div>
              </dl>
              {noFeeMethods.length > 0 && quote.feeCents > 0
                ? (
                  <p class="cp-fee__other" data-cy="card-fee-other">
                    {tFor(lang, "publicCardPay.feeOther", {
                      methods: joinOr(
                        noFeeMethods,
                        tFor(lang, "publicCardPay.feeOrWord"),
                      ),
                    })}
                  </p>
                )
                : null}
            </div>
          )
          : null}

        {error
          ? (
            <p class="charge-submit-msg" role="alert" data-cy="card-error">
              {error}
            </p>
          )
          : null}

        {
          /* Square's form cannot be used: its checkout page, for the balance, with no fee */
        }
        {!quote && (ready === "failed" || checkFailed)
          ? (
            <div
              data-cy="square-card-fallback"
              style="display:grid;gap:10px;background:rgba(20,72,82,.05);border-radius:12px;padding:14px"
            >
              <p style="margin:0;font-size:13.5px;line-height:1.5;color:var(--ink,#1d2b2e)">
                {tFor(lang, "publicSquareCard.fallback")}
              </p>
              <div>
                <SquareCheckout
                  invoiceId={invoiceId}
                  lang={lang}
                  amountCents={amount}
                  version={config.version}
                  business={business}
                  fallback
                />
              </div>
            </div>
          )
          : null}

        {quote
          ? (
            <>
              <button
                type="button"
                class="pay-submit-btn"
                data-cy="card-fee-confirm"
                disabled={busy}
                aria-busy={busy ? "true" : "false"}
                onClick={confirmQuoted}
              >
                {busy
                  ? <span class="pay-submit-spinner" aria-hidden="true" />
                  : null}
                {busy
                  ? tFor(lang, "publicCardPay.paying")
                  : tFor(lang, "publicCardPay.feeConfirm", {
                    amount: fmtMoneyExact(quote.totalCents),
                  })}
              </button>
              <button
                type="button"
                class="cp-fee__change"
                data-cy="card-fee-change"
                disabled={busy}
                onClick={changeCard}
              >
                {tFor(lang, "publicCardPay.feeChange")}
              </button>
            </>
          )
          : ready === "failed"
          ? null
          : (
            <button
              type="button"
              class="pay-submit-btn"
              data-cy="card-pay-submit"
              disabled={busy || ready !== "ready"}
              aria-busy={busy ? "true" : "false"}
              onClick={quoteCard}
            >
              {busy
                ? <span class="pay-submit-spinner" aria-hidden="true" />
                : null}
              {/* never the lower amount before the card is known */}
              {busy
                ? tFor(lang, "publicSquareCard.checking")
                : tFor(lang, "publicCardPay.feeContinue")}
            </button>
          )}
        <p class="charge-secure-note">
          {tFor(lang, "publicCardPay.secureCheckout")}
          {" · "}
          {config.environment === "sandbox" ? "TEST MODE · " : ""}Square
        </p>
      </div>
    </section>
  );
}
