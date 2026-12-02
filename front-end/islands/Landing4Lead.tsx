import { useEffect, useRef, useState } from "preact/hooks";
import { formatPhoneInput } from "../../shared/quote-flow/format-helpers.ts";
import {
  assistAnswersOf,
  assistOption,
  type AssistQuestionId,
} from "../../shared/assist-lead/mod.ts";
import {
  DRAFT_ID_RE,
  draftHasContent,
  newDraftId,
} from "../../shared/lead-draft/mod.ts";
import { firePixelEvent, leadEvent } from "../../shared/meta-pixel/pixel.ts";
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
  { lang, labels, questions, smsTermsPath }: {
    lang: Lang;
    labels: Landing4LeadLabels;
    /** the three questions, worded in the page's language, in the brief's order */
    questions: Landing4LeadQuestion[];
    /** the SMS terms the consent line links to (LEGAL_LINKS, REQ-076) */
    smsTermsPath: string;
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
  /** what the fields hold now — a save made by a timer or as the tab hides reads the latest */
  const held = useRef({ step, name, business, phone, email, consent });
  held.current = { step, name, business, phone, email, consent };

  /** the draft as the form stands, or nothing when nothing was answered or typed */
  function draftNow(): LeadDraftInput | null {
    const form = formRef.current;
    if (!form || !draftId.current) return null;
    const data = new FormData(form);
    const answer = (id: AssistQuestionId) =>
      assistOption(id, data.get(`lead-${id}`)) ?? "";
    const h = held.current;
    const draft: LeadDraftInput = {
      id: draftId.current,
      step: h.step + 1,
      role: answer("role"),
      trade: answer("trade"),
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

  useEffect(() => {
    if (moved.current) stepRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);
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
    setStep(Math.max(0, Math.min(last, to)));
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
    if (byKey.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => go(i + 1), MOVE_ON_MS);
  }

  async function send() {
    setErr(null);
    if (!name.trim()) return setErr(labels.errName);
    if (!business.trim()) return setErr(labels.errBusiness);
    const e164 = toE164(phone);
    if (e164.replace(/\D/g, "").length < 10) return setErr(labels.errPhone);
    const mail = email.trim();
    if (!mail) return setErr(labels.errEmailReq);
    if (!EMAIL_RE.test(mail)) return setErr(labels.errEmailBad);
    if (!consent) return setErr(labels.errConsent);
    const read = assistAnswersOf(
      Object.fromEntries(questions.map((q, i) => [q.id, answerOf(i) ?? ""])),
    );
    if (!read.ok) {
      go(questions.findIndex((q) => q.id === read.field));
      return setErr(labels.errAnswers);
    }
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
        firePixelEvent(
          leadEvent(e164),
          globalThis as unknown as Parameters<typeof firePixelEvent>[1],
        );
        setDone(true);
      } else if (res.reason === "too_many_attempts") {
        setErr(labels.errRate);
      } else if (
        res.reason === "invalid" && "field" in res && res.field === "phone"
      ) {
        setErr(labels.errPhone);
      } else if (
        res.reason === "invalid" && "field" in res && res.field === "email"
      ) {
        setErr(labels.errEmailBad);
      } else {
        setErr(labels.errSubmit);
      }
    } catch {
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
              onInput={(e) => setName((e.target as HTMLInputElement).value)}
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
              onInput={(e) => setBusiness((e.target as HTMLInputElement).value)}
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
              onInput={(e) => setPhone((e.target as HTMLInputElement).value)}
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
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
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
