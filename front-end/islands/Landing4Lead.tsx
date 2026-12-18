import { useEffect, useRef, useState } from "preact/hooks";
import { formatPhoneInput } from "../../shared/quote-flow/format-helpers.ts";
import {
  ASSIST_TRADE_OTHER_MAX,
  assistAnswersOf,
  assistOption,
  type AssistQuestionId,
  assistTradeOtherOf,
} from "../../shared/assist-lead/mod.ts";
import {
  DRAFT_ID_RE,
  draftHasContent,
  newDraftId,
} from "../../shared/lead-draft/mod.ts";
import { firePixelEvent, leadEvent } from "../../shared/meta-pixel/pixel.ts";
import {
  type CampaignEventId,
  type EventParams,
  trackCampaignEvent,
  type TrackTarget,
} from "../../shared/campaign-events/mod.ts";
import { landingClient, type LeadDraftInput } from "../clients/landing.ts";
import type { Lang } from "../lib/lang.ts";

/**
 * REQ-1172 — the demo request on /landing4 (Raphael, 2026-11-25, the November 2026 creative brief:
 * "3 QUESTIONS BEFORE CONTACT DETAILS TO QUALIFY LEAD" … "Collect name, business name, phone
 * number, and email." — an address on any domain). REQ-1175 — "the Monster Assist demo form needs
 * to be above the fold": it stands in the top of the page, so it is one small card at a time —
 * four steps. The first three are the questions — the person's role, what the business does (a row
 * of trades, REQ-1185: more than six options are smaller buttons that pack into rows), when the
 * next quote or invoice is needed — one on view; tapping an option moves on by itself, and
 * Continue is there for a keyboard and for an answer already given (it waits for one). The fourth
 * is the name, the business, the cell and the email, every one asked for, and the consent box,
 * ticked when the page opens (REQ-097) and holding the post while unticked. Back goes a step back.
 * It posts `POST /demo-request` as an assist request — no day, no time: the team contacts the
 * person — fires the pixel's Lead once it is in, and shows the brief's thank-you.
 *
 * REQ-1188 — Hans, 2026-11-28: "no matter what they put in that, we need to capture that
 * information whether they hit send or not" … "let's capture on keystroke". What the form holds —
 * the answers, the four fields, the step on view — is saved as a draft (`POST /lead-draft`) a
 * moment after each change, and at once when the tab is hidden or closed, so a request that is
 * never sent still tells the team who started it and where they stopped. The draft has an id of
 * its own, kept for the tab; the request names it when it is sent, and nothing is saved after.
 *
 * REQ-1209 — on the campaign's page (`track`, /try-monster-assist) the form reports itself
 * (shared/campaign-events): `form_start` at the first answer or typed character, `form_step` as it
 * moves forward to a step, `form_error` when the send button was pressed and no lead resulted (a
 * field, the server's refusal, the network), and the primary conversion, `lead`, only once the
 * server has answered ok — with the event id the server's own Conversions API copy carries
 * (REQ-1211), so Meta counts the two as one. Without `track` (/landing4, as it was tested) nothing
 * but the pixel's Lead is sent, as before.
 *
 * REQ-1285 — the meeting notes of 2026-12-16: "Fix the missing input box: for the other option on
 * the website's qualifying questions so visitors can type in a description of their business."
 * With `tradeOther` (the campaign's page), tapping Other on the trade question opens a box under
 * the buttons and waits there — the one option that does not move on by itself: the person types
 * what the business is, then Continue. The box may stay empty (it never holds a lead back); what
 * is in it rides with the draft and with the request. Without `tradeOther` (/landing4, an
 * ad-tested page) Other moves on like every other option, as it was.
 *
 * Every step stays in the form (the ones not on view are `hidden`), so going back and forth keeps
 * every entry. The answers are plain radios read off the form when they are needed, never state:
 * a tap made before the island hydrates still counts. Every string comes in as `labels` and
 * `questions` from the route, so the island renders exactly what the server did.
 */
export interface Landing4LeadQuestion {
  id: AssistQuestionId;
  q: string;
  options: { id: string; label: string }[];
}

export interface Landing4LeadLabels {
  /** the step line of each step, the contact details last: "Paso 1 de 4" … "Paso 4 de 4" */
  steps: string[];
  /** the fourth step's own line, where a question's would be */
  contactH: string;
  next: string;
  back: string;
  name: string;
  namePh: string;
  business: string;
  businessPh: string;
  phone: string;
  phonePh: string;
  email: string;
  emailPh: string;
  consent: string;
  consentTerms: string;
  submit: string;
  submitting: string;
  errAnswers: string;
  errName: string;
  errBusiness: string;
  errPhone: string;
  errEmailReq: string;
  errEmailBad: string;
  errConsent: string;
  errSubmit: string;
  errRate: string;
  doneH: string;
  doneSub: string;
  /** REQ-1199 — the hook, said again beside the send button (the route's one entry) */
  offer: string;
}

/** the shape of an address — any domain */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** long enough to see the option taken before the next question takes its place */
const MOVE_ON_MS = 220;
/** REQ-1188 — a draft is saved this long after the last change: a word, not a letter, per save */
const DRAFT_SAVE_MS = 700;
/** the tab's draft id */
const DRAFT_KEY = "pm:l4-draft";

/** the tab's draft id: the one it already has, else a new one (kept when the tab's storage allows) */
function tabDraftId(): string {
  try {
    const had = sessionStorage.getItem(DRAFT_KEY) ?? "";
    if (DRAFT_ID_RE.test(had)) return had;
    const id = newDraftId();
    sessionStorage.setItem(DRAFT_KEY, id);
    return id;
  } catch {
    return newDraftId();
  }
}

function toE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (raw.trim().startsWith("+")) return "+" + digits;
  if (digits.length === 10) return "+1" + digits;
  if (digits.length === 11 && digits.startsWith("1")) return "+" + digits;
  return "+" + digits;
}

export default function Landing4Lead(
  {
    lang,
    labels,
    questions,
    smsTermsPath,
    track: tracked,
    tradeOther: otherBox,
  }: {
    lang: Lang;
    labels: Landing4LeadLabels;
    /** the three questions, worded in the page's language, in the brief's order */
    questions: Landing4LeadQuestion[];
    /** the SMS terms the consent line links to (LEGAL_LINKS, REQ-076) */
    smsTermsPath: string;
    /** REQ-1209 — the campaign page's events: what every one says it came from */
    track?: { variant: string };
    /** REQ-1285 — the box Other opens on the trade question, worded; without it there is none */
    tradeOther?: { label: string; placeholder: string };
  },
) {
  /** the contact details come after the last question */
  const last = questions.length;
  /** the step on view: a question's index, or `last` for the contact details */
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [business, setBusiness] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  /** REQ-1285 — Other is the trade question's answer (its box is on view), and what the box holds */
  const [otherOn, setOtherOn] = useState(false);
  const [otherText, setOtherText] = useState("");
  const otherRef = useRef<HTMLInputElement>(null);
  /** the box was just opened by a tap: it takes the focus once it is on view */
  const otherFocus = useRef(false);
  /** the consent box: ticked when the page opens (REQ-097); the request waits while it is unticked */
  const [consent, setConsent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const stepRef = useRef<HTMLParagraphElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  /** a step the person moved to (never the first paint): its line takes the focus, so it is read out */
  const moved = useRef(false);
  /** the last thing the person used: a key (the arrows walk a question's options) or a pointer */
  const byKey = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** REQ-1188 — the draft: its id, the save waiting to go, the last one that went, and whether the form was sent */
  const draftId = useRef("");
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const draftSaved = useRef("");
  const sent = useRef(false);
  /** REQ-1209 — what this page view already reported: the start, and each step reached */
  const reported = useRef({ start: false, steps: new Set<number>() });
  /** REQ-1209 — one event of the form, on the campaign's page only; never a reason to fail */
  function track(
    id: CampaignEventId,
    params: EventParams = {},
    eventId?: string,
  ): boolean {
    if (!tracked) return false;
    return trackCampaignEvent(
      id,
      { form_id: "monster-assist", ...params },
      globalThis as unknown as TrackTarget,
      { page_variant: tracked.variant, page_lang: lang },
      eventId ? { eventId } : {},
    );
  }
  /** the first answer or typed character of this page view */
  function started() {
    if (reported.current.start) return;
    reported.current.start = true;
    track("form_start");
  }
  /** the send button was pressed and no lead resulted */
  function failed(kind: string, field?: string) {
    track("form_error", { error_type: kind, ...(field ? { field } : {}) });
  }
  /** what the fields hold now — a save made by a timer or as the tab hides reads the latest */
  const held = useRef({
    step,
    name,
    business,
    phone,
    email,
    consent,
    otherText,
  });
  held.current = { step, name, business, phone, email, consent, otherText };

  /** the draft as the form stands, or nothing when nothing was answered or typed */
  function draftNow(): LeadDraftInput | null {
    const form = formRef.current;
    if (!form || !draftId.current) return null;
    const data = new FormData(form);
    const answer = (id: AssistQuestionId) =>
      assistOption(id, data.get(`lead-${id}`)) ?? "";
    const h = held.current;
    // REQ-1285 — the person's words beside Other, while Other is the answer
    const said = otherBox
      ? assistTradeOtherOf(answer("trade"), h.otherText)
      : "";
    const draft: LeadDraftInput = {
      id: draftId.current,
      step: h.step + 1,
      role: answer("role"),
      trade: answer("trade"),
      ...(said ? { tradeOther: said } : {}),
      timing: answer("timing"),
      name: h.name.trim(),
      business: h.business.trim(),
      phone: h.phone.trim(),
      email: h.email.trim(),
      consentBox: h.consent,
      lang,
    };
    return draftHasContent(draft) ? draft : null;
  }

  /** the draft goes to the server unless it is what went last; never after the form was sent */
  function saveDraft(leaving = false) {
    clearTimeout(draftTimer.current);
    draftTimer.current = undefined;
    if (sent.current) return;
    const draft = draftNow();
    if (!draft) return;
    const body = JSON.stringify(draft);
    if (body === draftSaved.current) return;
    draftSaved.current = body;
    // a save that fails is nothing the person should hear about: the next change saves again
    landingClient.saveLeadDraft(draft, leaving ? { keepalive: true } : {})
      .catch(() => {
        if (draftSaved.current === body) draftSaved.current = "";
      });
  }

  /** a change was made: the draft is saved a moment after the last one */
  function draftSoon() {
    if (sent.current) return;
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => saveDraft(), DRAFT_SAVE_MS);
  }

  // the tab's draft id, and the save a tab sends as it is hidden or closed
  useEffect(() => {
    draftId.current = tabDraftId();
    // REQ-1285 — Other tapped before the island hydrated: its box is on view from here on
    if (otherBox && formRef.current) {
      const trade = new FormData(formRef.current).get("lead-trade");
      if (trade === "other") setOtherOn(true);
    }
    const leaving = () => {
      if (document.visibilityState === "hidden") saveDraft(true);
    };
    const gone = () => saveDraft(true);
    document.addEventListener("visibilitychange", leaving);
    addEventListener("pagehide", gone);
    return () => {
      document.removeEventListener("visibilitychange", leaving);
      removeEventListener("pagehide", gone);
      clearTimeout(draftTimer.current);
    };
  }, []);
  // every change of a field, the consent box or the step is a change of the draft
  useEffect(() => {
    if (draftId.current) draftSoon();
  }, [step, name, business, phone, email, consent]);
  // REQ-1285 — and so is every change of what the box beside Other holds
  useEffect(() => {
    if (draftId.current) draftSoon();
  }, [otherText]);

  useEffect(() => {
    if (moved.current) stepRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);
  // REQ-1285 — the box a tap just opened takes the focus: the next thing the person does is type
  useEffect(() => {
    if (otherOn && otherFocus.current) otherRef.current?.focus();
    otherFocus.current = false;
  }, [otherOn]);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** the answer to a question as the form holds it, or nothing */
  function answerOf(i: number): string | undefined {
    const form = formRef.current;
    const q = questions[i];
    if (!form || !q) return undefined;
    return assistOption(q.id, new FormData(form).get(`lead-${q.id}`));
  }

  function go(to: number) {
    clearTimeout(timer.current);
    setErr(null);
    moved.current = true;
    const next = Math.max(0, Math.min(last, to));
    // REQ-1209 — forward to a step, once per step: "2 of 4" … "4 of 4"
    if (next > step && !reported.current.steps.has(next)) {
      reported.current.steps.add(next);
      track("form_step", {
        step: next + 1,
        step_name: next === last ? "contact" : questions[next].id,
      });
    }
    setStep(next);
  }

  /** Continue: only with an answer to the question on view */
  function advance() {
    if (!answerOf(step)) return setErr(labels.errAnswers);
    go(step + 1);
  }

  /** an option tapped or clicked: on to the next step by itself — never under the arrow keys */
  function picked(i: number) {
    setErr(null);
    draftSoon(); // REQ-1188 — an answer is a change of the draft (the radios are not state)
    started(); // REQ-1209 — and, the first time, the form's start
    // REQ-1285 — Other on the trade question opens its box and waits there for Continue; any
    // other trade closes the box and moves on as ever (the radio is already checked when its
    // click is heard, so the answer is read off the form like every other)
    if (otherBox && questions[i]?.id === "trade") {
      const other = answerOf(i) === "other";
      setOtherOn(other);
      if (other) {
        clearTimeout(timer.current);
        otherFocus.current = !byKey.current;
        if (otherOn && otherFocus.current) otherRef.current?.focus();
        return;
      }
    }
    if (byKey.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => go(i + 1), MOVE_ON_MS);
  }

  async function send() {
    setErr(null);
    /** a field stopped the request: the person is told, and the campaign page reports it (REQ-1209) */
    const refuse = (label: string, field: string) => {
      failed("validation", field);
      setErr(label);
    };
    if (!name.trim()) return refuse(labels.errName, "name");
    if (!business.trim()) return refuse(labels.errBusiness, "business");
    const e164 = toE164(phone);
    if (e164.replace(/\D/g, "").length < 10) {
      return refuse(labels.errPhone, "phone");
    }
    const mail = email.trim();
    if (!mail) return refuse(labels.errEmailReq, "email");
    if (!EMAIL_RE.test(mail)) return refuse(labels.errEmailBad, "email");
    if (!consent) return refuse(labels.errConsent, "consent");
    const read = assistAnswersOf(
      Object.fromEntries(questions.map((q, i) => [q.id, answerOf(i) ?? ""])),
    );
    if (!read.ok) {
      go(questions.findIndex((q) => q.id === read.field));
      return refuse(labels.errAnswers, read.field);
    }
    // REQ-1285 — what the person typed beside Other, when Other is the answer and anything is there
    const said = otherBox
      ? assistTradeOtherOf(read.answers.trade, otherText)
      : "";
    // REQ-1188 — what the form holds as it is sent, so the draft is whole when it is marked sent
    saveDraft();
    setBusy(true);
    try {
      const res = await landingClient.requestDemo({
        mode: "assist",
        name: name.trim(),
        business: business.trim(),
        phone: e164,
        email: mail,
        day: "",
        time: "",
        ...read.answers,
        ...(said ? { tradeOther: said } : {}),
        lang,
        consent: true,
        // REQ-1188 — the draft this request was while it was typed
        ...(draftId.current ? { draft: draftId.current } : {}),
      });
      if (res.ok) {
        // the request is in: the draft is done with, and a next one from this tab is a new draft
        sent.current = true;
        clearTimeout(draftTimer.current);
        try {
          sessionStorage.removeItem(DRAFT_KEY);
        } catch {
          // no storage: the id lived in this page only
        }
        // the ad funnel's conversion: one Lead per phone, the id a code request from it would carry
        // — REQ-1211: the id the server answered is the one its Conversions API copy was sent with
        const lead = leadEvent(e164);
        // REQ-1290 — the client told the pixel who this is (hashes of what was typed) before it
        // answered: the Lead below is about a person the pixel already knows
        if (tracked) {
          // REQ-1209 — the primary conversion, to GA4, Tag Manager and the pixel, once per id
          track("lead", {}, res.eventId || lead.eventId);
        } else {
          firePixelEvent(
            lead,
            globalThis as unknown as Parameters<typeof firePixelEvent>[1],
          );
        }
        setDone(true);
      } else if (res.reason === "too_many_attempts") {
        failed("rate_limited");
        setErr(labels.errRate);
      } else if (
        res.reason === "invalid" && "field" in res && res.field === "phone"
      ) {
        failed("server_invalid", "phone");
        setErr(labels.errPhone);
      } else if (
        res.reason === "invalid" && "field" in res && res.field === "email"
      ) {
        failed("server_invalid", "email");
        setErr(labels.errEmailBad);
      } else {
        failed("server");
        setErr(labels.errSubmit);
      }
    } catch {
      failed("network");
      setErr(labels.errSubmit);
    } finally {
      setBusy(false);
    }
  }

  /** the send button, or Enter in a field */
  function submit(e: Event) {
    e.preventDefault();
    if (busy) return;
    if (step < last) advance();
    else void send();
  }

  /** a key was used; Enter on a question is Continue (a question step has no submit button) */
  function onKey(e: KeyboardEvent) {
    byKey.current = true;
    if (e.key !== "Enter" || step >= last) return;
    if ((e.target as HTMLElement | null)?.tagName !== "INPUT") return;
    e.preventDefault();
    advance();
  }

  if (done) {
    return (
      <div
        class="l2-thanks l4-lead__done"
        data-cy="l4-lead-done"
        role="status"
        tabIndex={-1}
        ref={doneRef}
      >
        <div class="l2-tick" aria-hidden="true">
          <svg
            width="30"
            height="30"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#fff"
            stroke-width="3.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M4 12l5 5L20 6" />
          </svg>
        </div>
        <h3 class="l2-h l2-thanks__h">{labels.doneH}</h3>
        <p class="l2-thanks__sub l4-lead__doneSub">{labels.doneSub}</p>
      </div>
    );
  }

  return (
    <form
      class="l4-lead__form"
      onSubmit={submit}
      onKeyDown={onKey}
      onPointerDown={() => (byKey.current = false)}
      ref={formRef}
      noValidate
      data-cy="l4-lead-form"
      data-step={step + 1}
    >
      <p
        class="l4-lead__step"
        tabIndex={-1}
        ref={stepRef}
        data-cy="l4-lead-step"
      >
        {labels.steps[step]}
      </p>

      {/* ---- the three questions, one on view, before anything else is asked ---- */}
      {questions.map((q, i) => (
        <fieldset
          class="l4-q"
          key={q.id}
          hidden={step !== i}
          data-cy="l4-lead-q"
          data-q={q.id}
          data-many={q.options.length > 6 ? "" : undefined}
        >
          <legend class="l4-q__q">{q.q}</legend>
          <div class="l4-q__opts">
            {q.options.map((o) => (
              <label class="l4-opt" key={o.id}>
                <input
                  type="radio"
                  name={`lead-${q.id}`}
                  value={o.id}
                  onClick={() => picked(i)}
                  onChange={draftSoon}
                />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
          {/* REQ-1285 — Other's box: what the business is, in the person's words */}
          {otherBox && q.id === "trade"
            ? (
              <div
                class="l4-q__other"
                hidden={!otherOn}
                data-cy="l4-lead-trade-other-box"
              >
                <label class="l2-lbl" for="lead-trade-other">
                  {otherBox.label}
                </label>
                <input
                  id="lead-trade-other"
                  class="l2-field l2-field--sm"
                  type="text"
                  autoComplete="off"
                  maxLength={ASSIST_TRADE_OTHER_MAX}
                  placeholder={otherBox.placeholder}
                  data-cy="l4-lead-trade-other"
                  ref={otherRef}
                  value={otherText}
                  onInput={(e) => {
                    started();
                    setOtherText((e.target as HTMLInputElement).value);
                  }}
                />
              </div>
            )
            : null}
        </fieldset>
      ))}

      {/* ---- the last step: the contact details ---- */}
      <div
        class="l4-lead__pane"
        hidden={step !== last}
        data-cy="l4-lead-contact"
      >
        <p class="l4-q__q">{labels.contactH}</p>
        <div class="l4-lead__pair">
          <div>
            <label class="l2-lbl" for="lead-name">{labels.name}</label>
            <input
              id="lead-name"
              class="l2-field l2-field--sm"
              type="text"
              autoComplete="name"
              placeholder={labels.namePh}
              value={name}
              onInput={(e) => {
                started();
                setName((e.target as HTMLInputElement).value);
              }}
            />
          </div>
          <div>
            <label class="l2-lbl" for="lead-business">{labels.business}</label>
            <input
              id="lead-business"
              class="l2-field l2-field--sm"
              type="text"
              autoComplete="organization"
              placeholder={labels.businessPh}
              value={business}
              onInput={(e) => {
                started();
                setBusiness((e.target as HTMLInputElement).value);
              }}
            />
          </div>
        </div>
        <div class="l4-lead__pair">
          <div>
            <label class="l2-lbl" for="lead-phone">{labels.phone}</label>
            <input
              id="lead-phone"
              class="l2-field l2-field--sm"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder={labels.phonePh}
              value={formatPhoneInput(phone)}
              onInput={(e) => {
                started();
                setPhone((e.target as HTMLInputElement).value);
              }}
            />
          </div>
          <div>
            <label class="l2-lbl" for="lead-email">{labels.email}</label>
            <input
              id="lead-email"
              class="l2-field l2-field--sm"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder={labels.emailPh}
              value={email}
              onInput={(e) => {
                started();
                setEmail((e.target as HTMLInputElement).value);
              }}
            />
          </div>
        </div>
        <label class="l2-consent" for="lead-consent">
          <input
            id="lead-consent"
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent((e.target as HTMLInputElement).checked)}
          />
          <span>
            {labels.consent}
            <a href={smsTermsPath}>{labels.consentTerms}</a>
          </span>
        </label>
        {/* REQ-1199 — the offer, right where the person decides to send */}
        <p class="l4-lead__offer" data-cy="l4-lead-offer">{labels.offer}</p>
      </div>

      {err ? <p class="l2-error" role="alert">{err}</p> : null}
      {step < last
        ? (
          <button
            type="button"
            class="l2-btn l2-btn--dark l2-btn--full"
            data-cy="l4-lead-next"
            onClick={advance}
          >
            {labels.next}
          </button>
        )
        : (
          <button
            type="submit"
            class="l2-btn l2-btn--dark l2-btn--full"
            data-cy="l4-lead-submit"
            disabled={busy}
          >
            {busy ? labels.submitting : labels.submit}
          </button>
        )}
      {step > 0
        ? (
          <button
            type="button"
            class="l2-link-btn l2-link-btn--start"
            data-cy="l4-lead-back"
            onClick={() => go(step - 1)}
          >
            {labels.back}
          </button>
        )
        : null}
    </form>
  );
}
