import { useEffect, useRef, useState } from "preact/hooks";
import type { L4Invoice, L4Quote, L4Sample } from "../lib/landing4-samples.ts";

/**
 * REQ-1186 — /landing4's sample, beside "Cómo funciona" (Hans and Raphael, on the recorded call of
 * 2026-11-28: "a little text box that gets filled, and then it shows the quote. Like they type
 * half-ass and it turns it into a professional thing" … "a simple message, and then it should show
 * our real quote"; the words in full are in lib/landing4-samples.ts).
 *
 * A message box and, under it, the quote that message became: who it is from (the visitor's own
 * business), the client with the address, the phone and the email, the job, each line with its
 * price, the total, the deposit and the balance, the line to sign on — the real document's parts,
 * worded with the real document's words (they come in as `labels.doc`, read from its dictionary).
 *
 * The server paints the first sample whole, so it is all there without a script and for a person
 * who asked for no motion. In a browser that allows motion, once the card is on view the message
 * is typed, then the quote arrives, it holds, and the next sample is typed — three jobs of three
 * trades, round and round. Hovering or focusing the card holds it on the quote in view; the
 * numbered buttons pick a sample and end the turns. Every sample's message and quote sits in the
 * same cell of the layout, so the card is as tall as the tallest and nothing below it moves.
 *
 * REQ-1201 — Hans, 2026-12-02: "for example 2 likes take example 1 quote and turn it into an
 * invoice for 50% due. For example 3 keep the quote and then add example 4 for the invoice that
 * will be a Final Invoice for quote 3. If you can make it more intuitive so they see the examples
 * then do it." Four examples — a quote, its deposit invoice, another quote, its final invoice —
 * and the numbered buttons are labelled steps across the top of the card ("1 Quote", "2 Deposit
 * invoice (50%)" …), with a line saying what the one on view is and a "Next example →" button. An
 * invoice is worded with the real invoice page's words (`labels.inv`) and is built from the quote
 * it came from: the same client, job and lines, then the payment it asks for.
 */
export interface Landing4SampleLabels {
  fromMsg: string;
  toQuote: string;
  /** the tag on the quote: "Muestra" */
  sample: string;
  yourBiz: string;
  yourBizHint: string;
  ready: string;
  /** REQ-1201 — over an invoice: "Tu factura, en inglés" */
  toInvoice: string;
  /** the group of numbered buttons */
  picker: string;
  /** one per sample: "Ejemplo 1 de 4" */
  sampleOf: string[];
  /** REQ-1201 — one per sample, the step's name: "Cotización", "Factura del depósito (50%)" … */
  steps: string[];
  /** REQ-1201 — one per sample, what the one on view is */
  caps: string[];
  /** REQ-1201 — "Siguiente ejemplo →" */
  next: string;
  /** REQ-1201 — the invoice's own words, the real invoice page's, in English */
  inv: {
    tag: string;
    billTo: string;
    /** "Invoice 1 of 2 — Deposit" */
    deposit: string;
    /** "Invoice 2 of 2 — Final payment" */
    final: string;
    paidSoFar: string;
    balanceDue: string;
    amount: string;
    paid: string;
  };
  /** the quote's own words, the real document's, in English */
  doc: {
    tag: string;
    from: string;
    to: string;
    job: string;
    description: string;
    amount: string;
    total: string;
    deposit: string;
    onSigning: string;
    balance: string;
    onCompletion: string;
    signHere: string;
  };
}

/** typing the message, the pause before the quote, the quote in view */
type Phase = "typing" | "sending" | "ready";

/** one character of the message */
const TYPE_MS = 24;
/** the message is whole; the quote is on its way */
const SEND_MS = 420;
/** long enough to read the quote */
const HOLD_MS = 6500;
/** how much of the card is on view before the first message is typed */
const ON_VIEW = 0.35;

export default function Landing4Sample(
  { samples, labels, lang }: {
    samples: readonly L4Sample[];
    labels: Landing4SampleLabels;
    /** the page's language: the words around the quote; the message is Spanish, the quote English */
    lang: string;
  },
) {
  const [at, setAt] = useState(0);
  const [phase, setPhase] = useState<Phase>("ready");
  /** how many characters of the message on view are typed */
  const [typed, setTyped] = useState(samples[0]?.msg.length ?? 0);
  /** the turns run: the card is on view, motion is allowed, nobody picked a sample */
  const [running, setRunning] = useState(false);
  /** a held card re-arms its wait instead of moving on */
  const [beat, setBeat] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const started = useRef(false);
  const picked = useRef(false);

  // the turns start when the card comes on view, and only where motion is welcome
  useEffect(() => {
    const el = card.current;
    if (!el || samples.length === 0) return;
    if (
      typeof globalThis.matchMedia === "function" &&
      globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) return;
    if (typeof IntersectionObserver !== "function") return;
    const io = new IntersectionObserver((entries) => {
      const seen = entries.some((e) =>
        e.isIntersecting && e.intersectionRatio >= ON_VIEW
      );
      if (picked.current) return;
      if (seen && !started.current) {
        // the first time: the message the server painted whole is typed from its first letter
        started.current = true;
        setTyped(0);
        setPhase("typing");
      }
      setRunning(seen);
    }, { threshold: [0, ON_VIEW, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [samples.length]);

  // one step of the turn: a letter, the pause, the wait, the next sample
  useEffect(() => {
    if (!running) return;
    const msg = samples[at]?.msg ?? "";
    let id: ReturnType<typeof setTimeout>;
    if (phase === "typing") {
      id = typed < msg.length
        ? setTimeout(() => setTyped((n) => n + 1), TYPE_MS)
        : setTimeout(() => setPhase("sending"), 0);
    } else if (phase === "sending") {
      id = setTimeout(() => setPhase("ready"), SEND_MS);
    } else {
      id = setTimeout(() => {
        if (held.current) return setBeat((b) => b + 1);
        setAt((n) => (n + 1) % samples.length);
        setTyped(0);
        setPhase("typing");
      }, HOLD_MS);
    }
    return () => clearTimeout(id);
  }, [running, phase, typed, at, beat, samples]);

  /** a numbered button: that sample, whole, and the turns end */
  function pick(n: number) {
    picked.current = true;
    setRunning(false);
    setAt(n);
    setTyped(samples[n].msg.length);
    setPhase("ready");
  }

  const d = labels.doc;
  const iv = labels.inv;
  const quoteOf = (inv: L4Invoice): L4Quote | undefined =>
    samples.find((x): x is L4Quote => x.kind === "quote" && x.id === inv.quote);
  const current = samples[at];
  return (
    <div
      class="l2-card l4-sample"
      data-cy="l4-sample"
      data-phase={phase}
      data-sample={current?.id}
      ref={card}
      onPointerEnter={() => (held.current = true)}
      onPointerLeave={() => (held.current = false)}
      onFocusIn={() => (held.current = true)}
      onFocusOut={() => (held.current = false)}
    >
      {/* REQ-1201 — the examples, named, all on view: the person sees there are four and what each is */}
      <div class="l4-sample__steps" role="group" aria-label={labels.picker}>
        {samples.map((s, n) => (
          <button
            type="button"
            class="l4-sample__step"
            key={s.id}
            data-cy="l4-sample-step"
            data-kind={s.kind}
            aria-pressed={n === at}
            title={labels.sampleOf[n]}
            onClick={() => pick(n)}
          >
            <span class="l4-sample__stepN" aria-hidden="true">{n + 1}</span>
            <span class="l4-sample__stepT">{labels.steps[n]}</span>
          </button>
        ))}
      </div>
      {/* every example's line in one cell too, so a longer line never moves the card */}
      <div class="l4-sample__stack">
        {samples.map((s, n) => (
          <p
            class="l4-sample__cap"
            key={s.id}
            aria-hidden={n === at ? undefined : "true"}
            data-off={n === at ? undefined : ""}
            data-cy={n === at ? "l4-sample-cap" : undefined}
          >
            {labels.caps[n]}
          </p>
        ))}
      </div>
      <span class="l2-eyebrow">{labels.fromMsg}</span>
      {/* the text box: every sample's message in one cell, the one in turn on view */}
      <div class="l4-sample__box">
        <div class="l4-sample__stack">
          {samples.map((s, n) => {
            const on = n === at;
            const cut = on ? typed : s.msg.length;
            return (
              <p
                class="l4-sample__msg"
                lang="es"
                key={s.id}
                aria-hidden={on ? undefined : "true"}
                data-off={on ? undefined : ""}
                data-cy={on ? "l4-sample-msg" : undefined}
                data-typed={on ? cut : undefined}
              >
                <span class="l4-sample__typed">{s.msg.slice(0, cut)}</span>
                <span class="l4-sample__caret" aria-hidden="true" />
                {/* the letters still to come: they hold the box's height and are read out with the rest */}
                <span class="l4-sample__rest">{s.msg.slice(cut)}</span>
              </p>
            );
          })}
        </div>
        <span class="l4-sample__send" aria-hidden="true">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </span>
      </div>
      <div class="l4-sample__arrow" aria-hidden="true">↓</div>
      <span class="l2-eyebrow">
        {current?.kind === "invoice" ? labels.toInvoice : labels.toQuote}
      </span>
      {/* the document: every sample's in one cell too */}
      <div class="l4-sample__doc">
        <span class="l4-sample__tag">{labels.sample}</span>
        <div class="l4-sample__stack">
          {samples.map((s, n) => {
            const on = n === at;
            const q = s.kind === "quote" ? s : quoteOf(s);
            if (!q) return null;
            const inv = s.kind === "invoice" ? s : null;
            return (
              <article
                class={inv ? "l4-doc l4-doc--inv" : "l4-doc"}
                lang="en"
                key={s.id}
                aria-hidden={on ? undefined : "true"}
                data-off={on ? undefined : ""}
                data-cy={on ? "l4-sample-doc" : undefined}
                data-on={on && phase === "ready" ? "" : undefined}
              >
                <header class="l4-doc__head">
                  <span class="l2-h l4-doc__tag">{inv ? iv.tag : d.tag}</span>
                  <span class="l4-doc__no">{inv ? inv.number : q.number}</span>
                </header>
                {inv
                  ? (
                    <div class="l4-doc__inv">
                      <span
                        class="l4-doc__ms"
                        data-cy={on ? "l4-inv-milestone" : undefined}
                      >
                        {inv.milestone === "deposit" ? iv.deposit : iv.final}
                      </span>
                      <span
                        class="l4-doc__ref"
                        data-cy={on ? "l4-inv-quote" : undefined}
                      >
                        {d.tag} {q.number} · {d.total} {q.total}
                      </span>
                    </div>
                  )
                  : null}
                <div class="l4-doc__parties">
                  <div class="l4-doc__party" data-cy="l4-doc-from">
                    <span class="l4-doc__lbl">{d.from}</span>
                    <strong lang={lang}>{labels.yourBiz}</strong>
                    <span class="l4-doc__hint" lang={lang}>
                      {labels.yourBizHint}
                    </span>
                  </div>
                  <div class="l4-doc__party" data-cy="l4-doc-to">
                    <span class="l4-doc__lbl">{inv ? iv.billTo : d.to}</span>
                    <strong>{q.client.name}</strong>
                    <span>{q.client.street}</span>
                    <span>{q.client.city}</span>
                    <span>{q.client.phone}</span>
                    <span>{q.client.email}</span>
                  </div>
                </div>
                <p class="l4-doc__job">
                  <span class="l4-doc__lbl">{d.job}</span>
                  {q.job}
                </p>
                <table class="l4-doc__table">
                  <thead>
                    <tr>
                      <th scope="col">{d.description}</th>
                      <th scope="col">{d.amount}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.lines.map((l, k) => (
                      <tr key={l.d} style={`--l4-row:${k}`}>
                        <td>{l.d}</td>
                        <td>{l.amount}</td>
                      </tr>
                    ))}
                  </tbody>
                  {/* an invoice says the agreement's value on its line under the milestone */}
                  {inv ? null : (
                    <tfoot>
                      <tr>
                        <th scope="row">{d.total}</th>
                        <td data-cy="l4-doc-total">{q.total}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
                {inv
                  ? (
                    <>
                      {inv.paid.length > 0
                        ? (
                          <div
                            class="l4-doc__paid"
                            data-cy={on ? "l4-inv-paid" : undefined}
                          >
                            <span class="l4-doc__lbl">{iv.paidSoFar}</span>
                            {inv.paid.map((p) => (
                              <span class="l4-doc__chip" key={p.number}>
                                {p.number} · {p.amount}
                              </span>
                            ))}
                          </div>
                        )
                        : null}
                      <div
                        class="l4-doc__due"
                        data-cy={on ? "l4-inv-due" : undefined}
                      >
                        <div class="l4-doc__dueHead">
                          <span class="l4-doc__lbl">{iv.balanceDue}</span>
                          <span class="l4-doc__when">
                            {inv.milestone === "deposit"
                              ? d.onSigning
                              : d.onCompletion}
                          </span>
                        </div>
                        <strong class="l2-h l4-doc__dueAmt">
                          {inv.amount}
                        </strong>
                        <span class="l4-doc__dueLine">
                          {iv.amount} {inv.amount} · {iv.paid} {inv.received}
                        </span>
                      </div>
                    </>
                  )
                  : (
                    <>
                      <dl class="l4-doc__pay">
                        <div>
                          <dt>{d.deposit} · {d.onSigning}</dt>
                          <dd>{q.deposit}</dd>
                        </div>
                        <div>
                          <dt>{d.balance} · {d.onCompletion}</dt>
                          <dd>{q.balance}</dd>
                        </div>
                      </dl>
                      <div class="l4-doc__sign">
                        <span>{d.signHere}</span>
                        <span class="l4-doc__line" aria-hidden="true" />
                      </div>
                    </>
                  )}
              </article>
            );
          })}
        </div>
      </div>
      <div class="l4-sample__foot">
        <span class="l4-sample__ready">{labels.ready}</span>
        <button
          type="button"
          class="l4-sample__next"
          data-cy="l4-sample-next"
          onClick={() => pick((at + 1) % samples.length)}
        >
          {labels.next}
        </button>
      </div>
    </div>
  );
}
