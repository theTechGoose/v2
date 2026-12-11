/**
 * WelcomeWizard — the first-sign-in onboarding wizard mounted at /welcome.
 *
 * One question per screen with a real typed input, saving each answer
 * immediately through the existing profile endpoints. There is NO separate
 * wizard-state persistence: the saved profile data IS the state, so a reload
 * asks what is still open.
 *
 * REQ-091: onboarding happens until every question is answered. A step is
 * skippable-or-not per its registry entry — Skip puts the question off, and
 * the wizard comes back on the next code. REQ-227: Skip saves that question's
 * "deferred" stamp, so the dashboard lets the person in once every open
 * question is deferred (its setup checklist asks for the rest). REQ-121: a
 * visit asks the open questions alone — Continue never lands on one the
 * account has already answered — while REQ-427 keeps every step in the
 * navigation, so Back reaches an answered question even after a reload, and
 * the counter is the step's place in the whole onboarding
 * (lib/welcome-steps.ts). The
 * low-key "Skip setup for now" escape (offered once the name is answered)
 * records the leave, defers every open question and lands on the dashboard,
 * whose setup checklist asks for the rest (REQ-504). Which questions are open is the one rule the backend and the
 * dashboard read too: shared/quote-flow/onboarding-questions.ts.
 *
 * The step engine here is deliberately extensible: each phase of the build
 * adds entries to STEPS without touching the engine.
 */
import type { ComponentChildren } from "preact";
import { accountLanguage, personLanguage } from "../../shared/person-name/mod.ts"; // REQ-631
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Lang, langSignal, persistLang } from "../lib/lang.ts";
import { setLang, t } from "../lib/i18n.ts";
import {
  type CommsLang,
  onboardingLanguagesSeen,
  onboardingSendLanguages,
} from "../../shared/quote-flow/comms-language.ts";
import { SUPPORT_PHONE_DISPLAY } from "../../shared/legal/contact.ts";
import {
  type BusinessAddress,
  planClient,
  profileClient,
  type ProfileSnapshot,
} from "../clients/profile.ts";
import { canSkipSetup, isAnswered } from "../../shared/quote-flow/onboarding-questions.ts";
import { isPlaceholderName } from "../../shared/quote-flow/outbound-identity.ts";
import {
  ONBOARDING_PLANS,
  PRICING_PLANS,
} from "../../shared/quote-flow/pricing-plans.ts";
import { PlanCards } from "../components/PlanCards.tsx";
import { firePixelEvent } from "../../shared/meta-pixel/pixel.ts"; // REQ-1274
import { logoEvent } from "../../shared/meta-pixel/standard-events.ts"; // REQ-1274
import { SampleQuotePreview } from "../components/SampleQuotePreview.tsx";
import { wizardBillingHow, wizardPlanNote } from "../lib/plan-pick-note.ts";
import {
  handoffPage,
  pickErrorOf,
  planViewOf,
  resumesAfterPlan,
} from "../lib/plan-return.ts";
import { nextIndex, openSteps, startIndex, stepCounter } from "../lib/welcome-steps.ts";
import { filesClient } from "../clients/files.ts";
import {
  isLogoImageType,
  LOGO_IMAGE_ACCEPT,
} from "../../shared/quote-flow/logo-image.ts"; // REQ-252
import { stateName, US_STATE_OPTIONS } from "../lib/us-states.ts";
import {
  type HandleMethod,
  insurerError,
  paymentHandleError,
  policyNumberError,
  zipError,
} from "../../shared/quote-flow/business-fields.ts"; // REQ-352, REQ-503
import {
  PAYMENT_METHOD_CATALOG,
  type PaymentMethodDef,
} from "../../shared/identity/payment-methods.ts"; // REQ-620
import { api } from "../lib/api.ts";
import { announceProfile } from "../lib/profile-events.ts";
import { type AddressSuggestion, suggestAddresses } from "../lib/mapbox.ts";

/** REQ-227 — a step's Skip: stamp the question deferred (best effort; the wizard moves on either way) */
async function deferQuestion(question: string): Promise<void> {
  await fetch("/api/me/onboarding/deferred", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ question }),
  }).then((r) => r.body?.cancel()).catch(() => {});
}

/** Mark onboarding finished (not skipped) before leaving the wizard. */
async function markOnboardedFinish(): Promise<void> {
  await fetch("/api/me/onboarded", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ skipped: false }),
  }).catch(() => {});
}

interface Props {
  snapshot: ProfileSnapshot;
  /** Phone-area-code state guess from the backend (only present when no
   *  address state is set yet). Drives the state step's tap-to-confirm. */
  suggestedState?: string;
  initialLang?: Lang;
}

// ---------------------------------------------------------------------------
// Step engine types
// ---------------------------------------------------------------------------

interface StepCtx {
  snap: ProfileSnapshot;
  suggestedState?: string;
  /** Merge freshly-saved values into the in-memory snapshot so later steps
   *  (and merge-saves) see them without a round-trip. */
  patchSnap: (partial: Partial<ProfileSnapshot>) => void;
  /** Advance to the next step (after a successful save, or a skip). */
  advance: () => void;
  /** REQ-227 — the footer's Skip: save the question's deferred stamp, then advance */
  skip: () => void;
  goBack: () => void;
  canGoBack: boolean;
  skippable: boolean;
  index: number;
  total: number;
  /** Sample-quote id pre-generated at wizard mount (empty while the request
   *  is still in flight) so the preview step renders instantly. */
  sampleQuoteId: string;
  sampleQuoteFailed: boolean;
  retrySampleQuote: () => void;
  /** REQ-498 — every language the account was in this visit (opened in, then each EN/ES switch) */
  languagesSeen: CommsLang[];
}

/** A step is a real Preact component (rendered as `<Step ctx={ctx} />` with a
 *  key) so each owns its own hook context and remounts cleanly on advance —
 *  calling them as bare functions would append their hooks to the engine's
 *  hook list and crash on any step whose hook order differs. */
type StepComponent = (props: { ctx: StepCtx }) => ComponentChildren;

interface StepDef {
  id: string;
  skippable: boolean;
  /** Read once, when the wizard opens: a step the account has answered is not asked this visit
   *  (REQ-121, lib/welcome-steps.ts); the closing screen is never complete, so it is always shown. */
  isComplete: (snap: ProfileSnapshot) => boolean;
  Component: StepComponent;
}

// ---------------------------------------------------------------------------
// Shared step chrome
// ---------------------------------------------------------------------------

function StepBody(
  { question, why, children, noForm }: {
    question: string;
    why?: string;
    children: ComponentChildren;
    /** REQ-257: a step whose body carries its own <form>s (the plan cards) can't sit in the step's
     *  form — HTML does not nest forms — so it opts out. It has no text field to press Enter in. */
    noForm?: boolean;
  },
) {
  // On each step mount (every advance remounts the keyed step component) move
  // focus to the step's first input so the user can just start typing. Every
  // input carries an aria-label equal to the question, so screen readers still
  // announce it. Steps with no input (the education screens) fall back to
  // focusing the heading so the new screen is still announced.
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const fieldRef = useRef<HTMLElement | null>(null);
  const setField = (el: HTMLElement | null) => {
    fieldRef.current = el;
  };
  useEffect(() => {
    const focusable = fieldRef.current?.querySelector<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled])',
    );
    if (focusable) focusable.focus();
    else headingRef.current?.focus();
  }, []);
  return (
    <div class="welcome__step">
      <h1 class="welcome__question" tabIndex={-1} ref={headingRef}>
        {question}
      </h1>
      {why ? <p class="welcome__why">{why}</p> : null}
      {noForm ? <div class="welcome__field" ref={setField}>{children}</div> : (
        // REQ-257 (demo onboarding-dashboard-settings-p3): the step's fields sit in a form whose
        // default button is the footer's Continue (type="submit"), so Enter in any field does what
        // Continue does — and nothing while Continue is disabled. Continue's own onClick saves;
        // the submit itself never navigates.
        <form
          class="welcome__field"
          ref={setField}
          noValidate
          onSubmit={(e) => e.preventDefault()}
        >
          {children}
        </form>
      )}
    </div>
  );
}

function StepFooter(
  { ctx, valid, busy, onContinue, hideContinue }: {
    ctx: StepCtx;
    valid: boolean;
    busy: boolean;
    onContinue: () => void;
    /** UX-11: a step whose card already offers its own solid primary (the
     *  state tap-to-confirm banner) drops the footer Continue — one primary
     *  action per card, per the app's action-row rule. */
    hideContinue?: boolean;
  },
) {
  return (
    <div class="welcome__footer">
      {ctx.canGoBack
        ? (
          <button
            type="button"
            class="welcome__btn welcome__btn--ghost"
            onClick={ctx.goBack}
            disabled={busy}
          >
            {t("welcome.back")}
          </button>
        )
        : <span />}
      <div class="welcome__footer-right">
        {ctx.skippable
          ? (
            <button
              type="button"
              class="welcome__btn welcome__btn--ghost"
              data-cy="welcome-skip"
              onClick={ctx.skip}
              disabled={busy}
            >
              {t("welcome.skip")}
            </button>
          )
          : null}
        {!hideContinue && (
          <button
            type="submit"
            class="welcome__btn welcome__btn--primary"
            data-cy="welcome-continue"
            onClick={() => onContinue()}
            disabled={!valid || busy}
          >
            {t("welcome.continue")}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Concrete steps
// ---------------------------------------------------------------------------

function NameStep({ ctx }: { ctx: StepCtx }) {
  const initial = isPlaceholderName(ctx.snap.user.name)
    ? ""
    : (ctx.snap.user.name ?? "");
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const valid = value.trim().length > 0;
  // REQ-390 (demo m18): spaces alone disabled Continue without a word
  const blank = value.length > 0 && !valid;

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setErr("");
    try {
      const updated = await profileClient.updateUser({ name: value.trim() });
      ctx.patchSnap({ user: { ...ctx.snap.user, name: updated.name } });
      // REQ-836 (demo-loop cycle dm2, m1) — told to the page, as Settings does: a demo's stage
      // names the customer by it at once (the overlay relays it), not on its next 15 s ask
      announceProfile({ name: updated.name ?? value.trim() });
      ctx.advance();
    } catch {
      setErr(t("welcome.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody question={t("welcome.name.question")} why={t("welcome.name.why")}>
      <input
        class="welcome__input"
        type="text"
        autoComplete="name"
        enterKeyHint="go"
        aria-label={t("welcome.name.question")}
        placeholder={t("welcome.name.placeholder")}
        aria-invalid={blank ? "true" : undefined}
        aria-describedby={blank ? "welcome-name-blank" : undefined}
        value={value}
        // deno-lint-ignore no-explicit-any
        onInput={(e: any) =>
          setValue(e.currentTarget.value)}
        // deno-lint-ignore no-explicit-any
        onKeyDown={(e: any) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
      />
      {blank
        ? (
          <p id="welcome-name-blank" class="welcome__error" role="alert">
            {t("welcome.nameBlank")}
          </p>
        )
        : null}
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      <StepFooter ctx={ctx} valid={valid} busy={busy} onContinue={save} />
    </StepBody>
  );
}

function BusinessNameStep({ ctx }: { ctx: StepCtx }) {
  const [value, setValue] = useState(ctx.snap.identity?.businessName ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const valid = value.trim().length > 0;
  // REQ-390 (demo m18): spaces alone disabled Continue without a word
  const blank = value.length > 0 && !valid;
  // REQ-348 (demo m34): the languages the business sends in, shown here so a Spanish signup sees
  // English AND Spanish picked (the one rule, shared/quote-flow/comms-language.ts). REQ-498 (demo
  // m42, cycle 3): until the person touches a box the default comes from EVERY language the
  // account was in this visit — the one it was created/opened in included — not the live switch,
  // so a Spanish signup who taps EN still keeps Spanish ticked.
  const [picked, setPicked] = useState<CommsLang[] | null>(null);
  const sendIn = picked ??
    onboardingSendLanguages(ctx.snap.identity, ctx.languagesSeen);
  function toggleSendIn(code: CommsLang, on: boolean) {
    const set = new Set(sendIn);
    if (on) set.add(code);
    else set.delete(code);
    // always at least one language — REQ-390 (m18): the last box on is also
    // disabled (below), so the controlled box can never show unticked while
    // the old language is what gets saved
    if (set.size === 0) return;
    setPicked((["en", "es"] as const).filter((c) => set.has(c)));
  }

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setErr("");
    try {
      const updated = await profileClient.updateIdentity({
        businessName: value.trim(),
        commsLanguages: sendIn,
        // the default send language must be one of the set (Settings' rule); English stays the
        // unset default so the first send's adopt-the-pick rule still runs
        ...(sendIn.includes("en") ? {} : { commsLanguage: sendIn[0] }),
      });
      ctx.patchSnap({
        identity: { ...(ctx.snap.identity ?? {}), ...updated },
      });
      ctx.advance();
    } catch {
      setErr(t("welcome.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      question={t("welcome.businessName.question")}
      why={t("welcome.businessName.why")}
    >
      <input
        class="welcome__input"
        type="text"
        autoComplete="organization"
        enterKeyHint="go"
        aria-label={t("welcome.businessName.question")}
        placeholder={t("welcome.businessName.placeholder")}
        aria-invalid={blank ? "true" : undefined}
        aria-describedby={blank ? "welcome-biz-blank" : undefined}
        value={value}
        // deno-lint-ignore no-explicit-any
        onInput={(e: any) => setValue(e.currentTarget.value)}
        // deno-lint-ignore no-explicit-any
        onKeyDown={(e: any) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
      />
      {blank
        ? (
          <p id="welcome-biz-blank" class="welcome__error" role="alert">
            {t("welcome.nameBlank")}
          </p>
        )
        : null}
      <fieldset class="welcome__send-in">
        <legend class="welcome__send-in-label">{t("settings.commsLang")}</legend>
        <div class="welcome__send-in-options">
          {([["en", "settings.english"], ["es", "settings.spanish"]] as const)
            .map(([code, key]) => (
              <label key={code} class="welcome__send-in-option">
                <input
                  type="checkbox"
                  data-cy={`welcome-comms-${code}`}
                  checked={sendIn.includes(code)}
                  disabled={busy ||
                    (sendIn.length === 1 && sendIn[0] === code)}
                  // deno-lint-ignore no-explicit-any
                  onChange={(e: any) =>
                    toggleSendIn(code, e.currentTarget.checked)}
                />
                <span>{t(key)}</span>
              </label>
            ))}
        </div>
        {sendIn.length === 1
          ? (
            <p class="welcome__hint" data-cy="welcome-comms-keep-one">
              {t("welcome.commsLangKeepOne")}
            </p>
          )
          : null}
      </fieldset>
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      <StepFooter ctx={ctx} valid={valid} busy={busy} onContinue={save} />
    </StepBody>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function EmailStep({ ctx }: { ctx: StepCtx }) {
  const [value, setValue] = useState(ctx.snap.user.email ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const trimmed = value.trim();
  const formatBad = trimmed.length > 0 && !EMAIL_RE.test(trimmed);
  const valid = EMAIL_RE.test(trimmed);

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setErr("");
    try {
      const updated = await profileClient.updateUser({ email: trimmed });
      ctx.patchSnap({ user: { ...ctx.snap.user, email: updated.email } });
      ctx.advance();
    } catch {
      setErr(t("welcome.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      question={t("welcome.email.question")}
      why={t("welcome.email.why")}
    >
      <input
        class="welcome__input"
        type="email"
        autoComplete="email"
        inputMode="email"
        enterKeyHint="go"
        aria-label={t("welcome.email.question")}
        placeholder={t("welcome.email.placeholder")}
        aria-invalid={formatBad}
        value={value}
        // deno-lint-ignore no-explicit-any
        onInput={(e: any) => setValue(e.currentTarget.value)}
        // deno-lint-ignore no-explicit-any
        onKeyDown={(e: any) => {
          if (e.key === "Enter") {
            e.preventDefault();
            save();
          }
        }}
      />
      {formatBad
        ? (
          <p class="welcome__error" role="alert">
            {t("welcome.email.invalid")}
          </p>
        )
        : null}
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      <StepFooter ctx={ctx} valid={valid} busy={busy} onContinue={save} />
    </StepBody>
  );
}

function StateStep({ ctx }: { ctx: StepCtx }) {
  const current = ctx.snap.address?.state ?? "";
  const suggestion = ctx.suggestedState ?? "";
  const [selected, setSelected] = useState(current || suggestion);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Show the tap-to-confirm banner when we have a guess and the user hasn't
  // yet picked past it. Once they open the picker, show the full grid.
  const [picking, setPicking] = useState(!suggestion && !current);
  const [query, setQuery] = useState("");
  const valid = Boolean(selected);

  const filtered = US_STATE_OPTIONS.filter((o) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return o.name.toLowerCase().includes(q) || o.code.toLowerCase() === q;
  });

  async function save(code: string = selected) {
    if (!code || busy) return;
    setBusy(true);
    setErr("");
    try {
      // Merge into the existing address — read current values, send them back
      // with the new state so street/city/zip are never clobbered.
      const cur = ctx.snap.address ?? ({} as BusinessAddress);
      const updated = await profileClient.updateAddress({
        street: cur.street,
        unit: cur.unit,
        city: cur.city,
        postal: cur.postal,
        country: cur.country,
        state: code,
      });
      ctx.patchSnap({ address: { ...(ctx.snap.address ?? {}), ...updated } });
      ctx.advance();
    } catch {
      setErr(t("welcome.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      question={t("welcome.state.question")}
      why={t("welcome.state.why")}
    >
      {suggestion && !picking
        ? (
          <div class="welcome__confirm">
            <p class="welcome__confirm-lede">
              {t("welcome.state.guess", { stateName: stateName(suggestion) })}
            </p>
            <div class="welcome__confirm-actions">
              <button
                type="button"
                class="welcome__btn welcome__btn--primary"
                disabled={busy}
                onClick={() => {
                  setSelected(suggestion);
                  // Save with the explicit code — `selected` state hasn't
                  // flushed yet, so pass the suggestion directly.
                  save(suggestion);
                }}
              >
                {t("welcome.state.confirm", {
                  stateName: stateName(suggestion),
                })}
              </button>
              <button
                type="button"
                class="welcome__btn welcome__btn--ghost"
                disabled={busy}
                onClick={() => setPicking(true)}
              >
                {t("welcome.state.pickAnother")}
              </button>
            </div>
          </div>
        )
        : (
          <>
            <input
              class="welcome__input"
              type="text"
              enterKeyHint="search"
              // REQ-1274 — the ads' Search: what is typed here is a state's name, never a person's
              data-px-search="state"
              aria-label={t("welcome.state.searchLabel")}
              placeholder={t("welcome.state.searchLabel")}
              value={query}
              // deno-lint-ignore no-explicit-any
              onInput={(e: any) => setQuery(e.currentTarget.value)}
            />
            <div class="welcome__chip-grid" role="listbox">
              {filtered.map((o) => (
                <button
                  key={o.code}
                  type="button"
                  role="option"
                  aria-selected={selected === o.code}
                  class={"welcome__chip" +
                    (selected === o.code ? " welcome__chip--on" : "")}
                  onClick={() => setSelected(o.code)}
                >
                  {o.name}
                </button>
              ))}
            </div>
          </>
        )}
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      {
        /* P-54: the footer (Back + Skip) renders in BOTH the tap-to-confirm
          banner mode and the full picker mode — the state step offers Back
          and Skip like every other step. UX-11: in banner mode the "Sí,
          {state}" button IS the primary, so the footer Continue steps aside
          (one solid primary per card). */
      }
      <StepFooter
        ctx={ctx}
        valid={valid}
        busy={busy}
        onContinue={save}
        hideContinue={Boolean(suggestion) && !picking}
      />
    </StepBody>
  );
}

function AddressStep({ ctx }: { ctx: StepCtx }) {
  const a = ctx.snap.address ?? ({} as BusinessAddress);
  const [street, setStreet] = useState(a.street ?? "");
  const [unit, setUnit] = useState(a.unit ?? "");
  const [city, setCity] = useState(a.city ?? "");
  const [postal, setPostal] = useState(a.postal ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // REQ-352 (demo M38): a ZIP is 5 digits (or ZIP+4) — "7870" is named
  // in-app once the field is left (a stored value counts as left).
  const [zipTouched, setZipTouched] = useState(Boolean(a.postal));
  const zipErr = zipError(postal);
  const showZipErr = zipTouched && zipErr !== null;
  // REQ-390 (demo m18): while the ZIP is still being typed, the same reason
  // shows as a neutral hint, so a disabled Continue is never unexplained
  const showZipHint = !zipTouched && zipErr !== null;
  const valid = (street.trim().length > 0 || city.trim().length > 0 ||
    postal.trim().length > 0) && zipErr === null;

  // Mapbox autocomplete on the street input. The typed text is ALWAYS the
  // first option so a PO box, "misma dirección que arriba", or any address
  // Mapbox doesn't know stays enterable. Suggestions are a convenience —
  // failures just mean an empty list.
  const [sugs, setSugs] = useState<AddressSuggestion[]>([]);
  const [acOpen, setAcOpen] = useState(false);
  const acTimer = useRef<number | undefined>(undefined);
  const acAbort = useRef<AbortController | null>(null);

  function onStreetInput(value: string) {
    setStreet(value);
    clearTimeout(acTimer.current);
    if (value.trim().length < 3) {
      acAbort.current?.abort();
      setSugs([]);
      setAcOpen(false);
      return;
    }
    setAcOpen(true);
    acTimer.current = setTimeout(async () => {
      // Abort the previous fetch only NOW, when a newer one replaces it.
      // Aborting on every keystroke starved the list: a steady typist
      // killed each request mid-flight and never saw a single suggestion.
      acAbort.current?.abort();
      const ac = new AbortController();
      acAbort.current = ac;
      try {
        // P-38: bias + filter suggestions to the state the user confirmed
        // one step earlier (PUT /profile/address) so "1600 Congress" with
        // TX on record suggests Austin, not Chicago.
        const found = await suggestAddresses(value, {
          lang: langSignal.value,
          state: ctx.snap.address?.state,
          signal: ac.signal,
        });
        if (!ac.signal.aborted) setSugs(found);
      } catch {
        // Aborted by newer keystroke — the newer request owns the list.
      }
    }, 250) as unknown as number;
  }

  function pickSuggestion(s: AddressSuggestion) {
    setStreet(s.street);
    if (s.city) setCity(s.city);
    if (s.postal) setPostal(s.postal);
    setSugs([]);
    setAcOpen(false);
  }

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setErr("");
    try {
      const cur = ctx.snap.address ?? ({} as BusinessAddress);
      const updated = await profileClient.updateAddress({
        state: cur.state,
        country: cur.country,
        street: street.trim() || undefined,
        unit: unit.trim() || undefined,
        city: city.trim() || undefined,
        postal: postal.trim() || undefined,
      });
      ctx.patchSnap({ address: { ...(ctx.snap.address ?? {}), ...updated } });
      ctx.advance();
    } catch {
      setErr(t("welcome.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      question={t("welcome.address.question")}
      why={t("welcome.address.why")}
    >
      <div class="welcome__ac">
        <input
          class="welcome__input"
          type="text"
          autoComplete="off"
          role="combobox"
          aria-expanded={acOpen}
          aria-controls="welcome-ac-list"
          aria-label={t("welcome.address.street")}
          placeholder={t("welcome.address.street")}
          value={street}
          // deno-lint-ignore no-explicit-any
          onInput={(e: any) => onStreetInput(e.currentTarget.value)}
          // deno-lint-ignore no-explicit-any
          onKeyDown={(e: any) => {
            if (e.key === "Escape") setAcOpen(false);
          }}
          onBlur={() => setAcOpen(false)}
        />
        {acOpen && street.trim().length >= 3
          ? (
            <ul
              id="welcome-ac-list"
              class="welcome__ac-list"
              role="listbox"
              // Options select on mousedown-preventDefault + click so the
              // input's blur (which closes the list) never wins the race.
              // deno-lint-ignore no-explicit-any
              onMouseDown={(e: any) => e.preventDefault()}
            >
              <li role="option" aria-selected={false}>
                <button
                  type="button"
                  class="welcome__ac-opt welcome__ac-opt--custom"
                  onClick={() => {
                    setSugs([]);
                    setAcOpen(false);
                  }}
                >
                  <span class="welcome__ac-text">{street.trim()}</span>
                  <span class="welcome__ac-hint">
                    {t("welcome.address.useTyped")}
                  </span>
                </button>
              </li>
              {sugs.map((s) => (
                <li key={s.label} role="option" aria-selected={false}>
                  <button
                    type="button"
                    class="welcome__ac-opt"
                    onClick={() =>
                      pickSuggestion(s)}
                  >
                    <span class="welcome__ac-text">{s.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          )
          : null}
      </div>
      <input
        class="welcome__input"
        type="text"
        autoComplete="address-line2"
        aria-label={t("welcome.address.unit")}
        placeholder={t("welcome.address.unit")}
        value={unit}
        // deno-lint-ignore no-explicit-any
        onInput={(e: any) => setUnit(e.currentTarget.value)}
      />
      <div class="welcome__row">
        <input
          class="welcome__input"
          type="text"
          autoComplete="address-level2"
          aria-label={t("welcome.address.city")}
          placeholder={t("welcome.address.city")}
          value={city}
          // deno-lint-ignore no-explicit-any
          onInput={(e: any) => setCity(e.currentTarget.value)}
        />
        <input
          class="welcome__input welcome__input--zip"
          type="text"
          inputMode="numeric"
          autoComplete="postal-code"
          aria-label={t("welcome.address.zip")}
          placeholder={t("welcome.address.zip")}
          maxLength={10}
          aria-invalid={showZipErr ? "true" : undefined}
          aria-describedby={showZipErr
            ? "welcome-zip-err"
            : showZipHint
            ? "welcome-zip-hint"
            : undefined}
          value={postal}
          // deno-lint-ignore no-explicit-any
          onInput={(e: any) => setPostal(e.currentTarget.value)}
          onBlur={() => setZipTouched(true)}
        />
      </div>
      {showZipErr && zipErr
        ? (
          <p id="welcome-zip-err" class="welcome__error" role="alert">
            {t(zipErr)}
          </p>
        )
        : showZipHint && zipErr
        ? (
          <p id="welcome-zip-hint" class="welcome__hint">
            {t(zipErr)}
          </p>
        )
        : null}
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      <StepFooter ctx={ctx} valid={valid} busy={busy} onContinue={save} />
    </StepBody>
  );
}

/** REQ-620 (cycle 4, p4-p6b): the step offers every method in the shared
 *  catalogue — the same list, order and labels as Settings' Payments card.
 *  Only a money-routing handle (Venmo / Cash App / Zelle / PayPal) is asked
 *  for here; the optional notes (check address, ACH / card) live in Settings. */
const asksHandle = (m: PaymentMethodDef) =>
  m.handleField !== null && !m.optional;

function PaymentStep({ ctx }: { ctx: StepCtx }) {
  const cur = ctx.snap.identity?.acceptedPaymentMethods ?? {};
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => {
    const o: Record<string, boolean> = {};
    for (const m of PAYMENT_METHOD_CATALOG) {
      o[m.id] = Boolean(cur[m.id]?.enabled);
    }
    return o;
  });
  const [handles, setHandles] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = {};
    for (const m of PAYMENT_METHOD_CATALOG) {
      const entry = cur[m.id] as Record<string, unknown> | undefined;
      const v = asksHandle(m) ? entry?.[m.handleField!] : "";
      o[m.id] = typeof v === "string" ? v : "";
    }
    return o;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // REQ-352 (demo M38): a handle a customer could pay to — Zelle a phone or
  // email, Venmo also an @username, Cash App a $cashtag. Named in-app once the
  // field is left (a stored handle counts as left).
  const [touched, setTouched] = useState<Record<string, boolean>>(() => {
    const o: Record<string, boolean> = {};
    for (const m of PAYMENT_METHOD_CATALOG) {
      o[m.id] = handles[m.id].trim().length > 0;
    }
    return o;
  });
  const handleErr = (id: string) =>
    paymentHandleError(id as HandleMethod, handles[id] ?? "");

  // Valid when at least one method is on, and every handle-requiring method
  // that's on has a non-empty, well-formed handle.
  const anyOn = PAYMENT_METHOD_CATALOG.some((m) => enabled[m.id]);
  const handlesOk = PAYMENT_METHOD_CATALOG.every((m) =>
    !asksHandle(m) || !enabled[m.id] ||
    (handles[m.id].trim().length > 0 && handleErr(m.id) === null)
  );
  const valid = anyOn && handlesOk;

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setErr("");
    try {
      // Read-modify-write the whole map so keys set elsewhere (other, a
      // check's mailing address from Settings, ...) survive.
      const next: Record<string, unknown> = {
        ...(ctx.snap.identity?.acceptedPaymentMethods ?? {}),
      };
      for (const m of PAYMENT_METHOD_CATALOG) {
        if (enabled[m.id]) {
          const entry: Record<string, unknown> = {
            ...((next[m.id] as object | undefined) ?? {}),
            enabled: true,
          };
          if (asksHandle(m) && handles[m.id].trim()) {
            entry[m.handleField!] = handles[m.id].trim();
          }
          next[m.id] = entry;
        } else if (next[m.id]) {
          next[m.id] = { ...(next[m.id] as object), enabled: false };
        }
      }
      const updated = await profileClient.updateIdentity({
        acceptedPaymentMethods: next,
      });
      ctx.patchSnap({ identity: { ...(ctx.snap.identity ?? {}), ...updated } });
      ctx.advance();
    } catch {
      setErr(t("welcome.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      question={t("welcome.payment.question")}
      why={t("welcome.payment.why")}
    >
      <div class="welcome__pay">
        {PAYMENT_METHOD_CATALOG.map((m) => (
          <div key={m.id} class="welcome__pay-method" data-pay-method={m.id}>
            <button
              type="button"
              class={"welcome__chip" +
                (enabled[m.id] ? " welcome__chip--on" : "")}
              aria-pressed={enabled[m.id]}
              onClick={() =>
                setEnabled((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
            >
              {t(m.labelKey)}
            </button>
            {asksHandle(m) && enabled[m.id]
              ? (() => {
                const err = touched[m.id] ? handleErr(m.id) : null;
                const errId = `welcome-handle-${m.id}-err`;
                // REQ-390 (demo m18): a handle still being typed gets the same
                // reason as a neutral hint — Continue is never off unexplained
                const hint = !touched[m.id] &&
                    handles[m.id].trim().length > 0
                  ? handleErr(m.id)
                  : null;
                const hintId = `welcome-handle-${m.id}-hint`;
                return (
                  <>
                    <input
                      class="welcome__input welcome__input--handle"
                      type="text"
                      aria-label={t(`welcome.payment.handle.${m.id}`)}
                      placeholder={t(`welcome.payment.handle.${m.id}`)}
                      aria-invalid={err ? "true" : undefined}
                      aria-describedby={err ? errId : hint ? hintId : undefined}
                      value={handles[m.id]}
                      // deno-lint-ignore no-explicit-any
                      onInput={(e: any) =>
                        setHandles((prev) => ({
                          ...prev,
                          [m.id]: e.currentTarget.value,
                        }))}
                      onBlur={() =>
                        setTouched((prev) => ({ ...prev, [m.id]: true }))}
                    />
                    {err
                      ? (
                        <p id={errId} class="welcome__error" role="alert">
                          {t(err)}
                        </p>
                      )
                      : hint
                      ? <p id={hintId} class="welcome__hint">{t(hint)}</p>
                      : null}
                  </>
                );
              })()
              : null}
          </div>
        ))}
      </div>
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      <StepFooter ctx={ctx} valid={valid} busy={busy} onContinue={save} />
    </StepBody>
  );
}

function LogoStep({ ctx }: { ctx: StepCtx }) {
  const [preview, setPreview] = useState<string>(
    ctx.snap.identity?.logoUrl ?? "",
  );
  const [fileId, setFileId] = useState<string>(
    ctx.snap.identity?.logoFileId ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const valid = Boolean(fileId);

  async function onFile(file: File | undefined) {
    if (!file || busy) return;
    // REQ-252 (M30): only an image is a logo — refused here, before any upload
    if (!isLogoImageType(file.type)) {
      setErr(t("welcome.logo.notImage"));
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const rec = await filesClient.uploadBlob(file, file.name);
      setFileId(rec.id);
      setPreview(URL.createObjectURL(file));
    } catch {
      setErr(t("welcome.logo.error"));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setErr("");
    try {
      const updated = await profileClient.updateIdentity({
        logoFileId: fileId,
      });
      // REQ-1274 — the account's paperwork now carries its own logo: the ads' CustomizeProduct
      firePixelEvent(
        logoEvent(ctx.snap.user.id),
        globalThis as unknown as Parameters<typeof firePixelEvent>[1],
      );
      ctx.patchSnap({ identity: { ...(ctx.snap.identity ?? {}), ...updated } });
      ctx.advance();
    } catch (e) {
      // REQ-252: the server refuses a logo that is not an image (422 logo_not_image)
      setErr(
        (e as { status?: number })?.status === 422
          ? t("welcome.logo.notImage")
          : t("welcome.saveError"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      question={t("welcome.logo.question")}
      why={t("welcome.logo.why")}
    >
      <label class="welcome__upload">
        {preview
          ? (
            <img
              class="welcome__logo-preview"
              src={preview}
              alt={t("welcome.logo.previewAlt")}
            />
          )
          : <span class="welcome__upload-cta">{t("welcome.logo.choose")}</span>}
        <input
          class="welcome__file-input"
          type="file"
          accept={LOGO_IMAGE_ACCEPT}
          // deno-lint-ignore no-explicit-any
          onChange={(e: any) => onFile(e.currentTarget.files?.[0])}
        />
      </label>
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      <StepFooter ctx={ctx} valid={valid} busy={busy} onContinue={save} />
    </StepBody>
  );
}

/** REQ-503: a field's format message — a hint while typing, an alert once left. */
function FieldMessage(
  { id, msgKey, touched }: {
    id: string;
    msgKey: string | null;
    touched: boolean;
  },
) {
  if (!msgKey) return null;
  return touched
    ? <p id={id} class="welcome__error" role="alert">{t(msgKey)}</p>
    : <p id={id} class="welcome__hint">{t(msgKey)}</p>;
}

function InsuranceStep({ ctx }: { ctx: StepCtx }) {
  const [provider, setProvider] = useState(ctx.snap.insurance?.provider ?? "");
  const [policyNumber, setPolicyNumber] = useState(
    ctx.snap.insurance?.policyNumber ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // REQ-503 (demo m62, cycle 3): insurer "!!!" and a 120-character policy
  // number were accepted. Both get a format rule; like the ZIP (REQ-390) the
  // reason shows as a hint while typing and as an error once the field is left.
  const [providerTouched, setProviderTouched] = useState(
    Boolean(ctx.snap.insurance?.provider),
  );
  const [policyTouched, setPolicyTouched] = useState(
    Boolean(ctx.snap.insurance?.policyNumber),
  );
  const providerErr = insurerError(provider);
  const policyErr = policyNumberError(policyNumber);
  const valid = provider.trim().length > 0 && providerErr === null &&
    policyErr === null;

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    setErr("");
    try {
      const updated = await profileClient.updateInsurance({
        provider: provider.trim(),
        policyNumber: policyNumber.trim() || undefined,
      });
      ctx.patchSnap({
        insurance: { ...(ctx.snap.insurance ?? {}), ...updated },
      });
      ctx.advance();
    } catch {
      setErr(t("welcome.saveError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <StepBody
      question={t("welcome.insurance.question")}
      why={t("welcome.insurance.why")}
    >
      <input
        class="welcome__input"
        type="text"
        aria-label={t("welcome.insurance.provider")}
        placeholder={t("welcome.insurance.provider")}
        aria-invalid={providerTouched && providerErr ? "true" : undefined}
        aria-describedby={providerErr ? "welcome-insurer-msg" : undefined}
        value={provider}
        // deno-lint-ignore no-explicit-any
        onInput={(e: any) => setProvider(e.currentTarget.value)}
        onBlur={() => setProviderTouched(true)}
      />
      <FieldMessage
        id="welcome-insurer-msg"
        msgKey={providerErr}
        touched={providerTouched}
      />
      <input
        class="welcome__input"
        type="text"
        aria-label={t("welcome.insurance.policy")}
        placeholder={t("welcome.insurance.policy")}
        aria-invalid={policyTouched && policyErr ? "true" : undefined}
        aria-describedby={policyErr ? "welcome-policy-msg" : undefined}
        value={policyNumber}
        // deno-lint-ignore no-explicit-any
        onInput={(e: any) => setPolicyNumber(e.currentTarget.value)}
        onBlur={() => setPolicyTouched(true)}
      />
      <FieldMessage
        id="welcome-policy-msg"
        msgKey={policyErr}
        touched={policyTouched}
      />
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      <StepFooter ctx={ctx} valid={valid} busy={busy} onContinue={save} />
    </StepBody>
  );
}

// ---------------------------------------------------------------------------
// Step registry — build order lives here. Add steps without touching the
// engine below.
// ---------------------------------------------------------------------------

function SampleQuoteStep({ ctx }: { ctx: StepCtx }) {
  const [busy, setBusy] = useState(false);
  const quoteId = ctx.sampleQuoteId;
  // REQ-256: the sample opens in the wizard's language — the quote stores its
  // content in both, so the inline preview and the full-size link follow the
  // EN | ES toggle.
  const sampleHref = `/q/${quoteId}?lang=${langSignal.value}`;

  // Final step: Continue marks onboarding finished and lands the user on the
  // assistant's NEW-chat view (/assistant renders an empty conversation) —
  // deliberately NOT a pre-seeded conversation, so their first message starts
  // a fresh thread.
  async function finish() {
    if (busy) return;
    setBusy(true);
    await markOnboardedFinish();
    globalThis.location.href = "/assistant";
  }

  return (
    <StepBody
      question={t("welcome.sample.question")}
      why={t("welcome.sample.why")}
    >
      {quoteId
        ? (
          <>
            {
              /* REQ-433 (demo M13, cycle 3): the sample is rendered inline,
                not embedded as a frame — the demo stage's mirror never
                carries an embedded page (REQ-242), so a frame was an empty
                grey box there. */
            }
            <SampleQuotePreview quoteId={quoteId} lang={langSignal.value} />
            <a
              class="welcome__sample-link"
              href={sampleHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t("welcome.sample.openFull")} ↗
            </a>
          </>
        )
        : ctx.sampleQuoteFailed
        ? (
          <>
            <p class="welcome__error" role="alert">
              {t("welcome.sample.error")}
            </p>
            <button
              type="button"
              class="welcome__btn welcome__btn--outline"
              onClick={ctx.retrySampleQuote}
            >
              {t("welcome.sample.retry")}
            </button>
          </>
        )
        : (
          <p class="welcome__sample-loading">
            {t("welcome.sample.loading")}
          </p>
        )}
      <StepFooter ctx={ctx} valid busy={busy} onContinue={finish} />
    </StepBody>
  );
}

// REQ-054 — "in onboarding a user can pick their plan": the public monthly plans of the one
// pricing module (ONBOARDING_PLANS), as cards like the ones /settings shows (PlanCards) — though
// not the hidden Monster Assist+, which is settings' alone (REQ-119). A card is a form (REQ-059): a
// paid pick is REDIRECTED to the CRM's pay page in this tab — the receipt brings the person back
// to /plan/return, which reads the plan active, and the wizard resumes past this step; free is
// stored and the wizard resumes at the next step. A pick still waiting on its page resumes
// here, with the way back to it. Skippable: no pick reads as free. REQ-104/121: once a plan is
// on record — Monster Free picked here or in settings, or a paid plan active — the question is
// answered and this step is not asked again (lib/welcome-steps.ts): the person is never shown
// the cards, or the pay page behind the paid ones, twice; the upgrade is in settings. REQ-120:
// nothing from /landing2 reaches this step — the code names no
// plan, so every new account meets the cards here and picks; a pick made here reads as it stands
// (plan-return's rule: its page, or the page being prepared — the sweep mints it after the reply,
// REQ-106: read every second until it is there).
function PlanStep({ ctx }: { ctx: StepCtx }) {
  const plan = ctx.snap.plan ?? null;
  const lang = langSignal.value;
  const hasEmail = Boolean(ctx.snap.user.email?.trim());
  const plans = ONBOARDING_PLANS; // REQ-119 — the public monthly plans; the hidden Monster Assist+ is settings' alone
  const nameOf = (id: string) =>
    PRICING_PLANS.find((p) => p.id === id)?.name ?? id; // REQ-064 — the test tier has a name too
  // a pick the backend refused came back here saying why (/plan/pick)
  const [err, setErr] = useState("");
  useEffect(() => {
    const why = pickErrorOf(location.search);
    if (why) {
      setErr(t(
        why === "email-required"
          ? "welcome.plan.emailFirst"
          : why === "merchant-unknown"
          ? "plan.merchantUnknown"
          : "plan.error",
      ));
    }
  }, []);

  const settled = plan?.status === "active" || plan?.status === "free";
  // REQ-106 — a pending pick is its page, or the page being prepared (the hand-off page), or —
  // refused by name — the cards again; nothing on record is the cards (REQ-120)
  const view = plan ? planViewOf(plan) : "cards";
  useEffect(() => {
    if (view !== "preparing") return;
    let stopped = false;
    let timer: number | undefined;
    async function poll() {
      if (stopped) return;
      try {
        const read = await planClient.get();
        if (stopped) return;
        ctx.patchSnap({ plan: read ?? null }); // its page, a refusal, or still being prepared: the view follows the record
      } catch {
        // a blip on the way: ask again
      }
      timer = setTimeout(poll, 1000) as unknown as number;
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [view]);
  // the words: Pick your plan over the cards; Your plan over a pick in flight or made
  const cards = view === "cards";
  const question = cards ? t("welcome.plan.question") : t("welcome.plan.yours");
  const why = cards ? t("welcome.plan.why") : t("welcome.plan.yoursWhy");

  return (
    <StepBody question={question} why={why} noForm>
      {view === "pay" && plan
        ? (
          <div class="welcome__plan-pending" data-cy="plan-pending">
            <p class="welcome__plan-pending-lede">
              <b>{nameOf(plan.planId)}</b> · {t("plan.pending")}
            </p>
            <div class="welcome__plan-actions">
              <a
                class="welcome__btn welcome__btn--primary"
                data-cy="plan-pay-link"
                href={plan.payUrl}
              >
                {t("plan.continue")} →
              </a>
            </div>
          </div>
        )
        : view === "preparing" && plan
        ? (
          <div class="welcome__plan-pending" data-cy="plan-preparing">
            <p class="welcome__plan-pending-lede">
              <b>{nameOf(plan.planId)}</b> · {t("plan.preparing")}
            </p>
            <div class="welcome__plan-actions">
              <a
                class="welcome__btn welcome__btn--primary"
                data-cy="plan-handoff-link"
                href={handoffPage("/welcome")}
              >
                {t("plan.preparingOpen")} →
              </a>
            </div>
          </div>
        )
        : (
          <div class="welcome__plan-step">
            <PlanCards
              plans={plans}
              lang={lang}
              featuredId="monster"
              disabled={(p) => p.priceCents > 0 && !hasEmail}
              back="/welcome"
              pxUser={ctx.snap.user.id}
              // REQ-356 — a card IS the pick: its line says what pressing it does
              note={(p) =>
                wizardPlanNote(t, plan, p.id, new Date().toISOString(), lang)}
            />
            {/* REQ-725 — the card says one plain line; the dated first-pick schedule (REQ-129) is here, asked for */}
            <details class="welcome__plan-how" data-cy="plan-billing-how">
              <summary>{t("welcome.plan.billingHow.title")}</summary>
              <p>
                {wizardBillingHow(
                  t,
                  "monster",
                  new Date().toISOString(),
                  lang,
                )}
              </p>
            </details>
            <p class="welcome__plan-custom">
              {t("welcome.plan.custom", { phone: SUPPORT_PHONE_DISPLAY })}
            </p>
            {!hasEmail
              ? <p class="welcome__plan-note">{t("welcome.plan.emailFirst")}</p>
              : null}
          </div>
        )}
      {err ? <p class="welcome__error" role="alert">{err}</p> : null}
      {/* REQ-725 — a card IS the pick: no dead Continue under the cards until a plan is settled */}
      <StepFooter
        ctx={ctx}
        valid={settled}
        busy={false}
        onContinue={ctx.advance}
        hideContinue={cards && !settled}
      />
    </StepBody>
  );
}

function buildSteps(): StepDef[] {
  return [
    {
      id: "name",
      skippable: false,
      isComplete: (s) => isAnswered("name", s),
      Component: NameStep,
    },
    {
      id: "businessName",
      skippable: true,
      isComplete: (s) => isAnswered("businessName", s),
      Component: BusinessNameStep,
    },
    {
      id: "email",
      skippable: true,
      isComplete: (s) => isAnswered("email", s),
      Component: EmailStep,
    },
    {
      // REQ-054 — the plan, right after the email a paid pick needs. REQ-059: a pick still
      // waiting on its pay page resumes HERE (the way back to the page); once the receipt has
      // brought the person back with the plan active, the wizard moves on
      id: "plan",
      skippable: true,
      isComplete: (s) => isAnswered("plan", s),
      Component: PlanStep,
    },
    {
      id: "state",
      // P-54: skippable like every other data step — skip advances without
      // saving a state, exactly like skipping business name or email.
      skippable: true,
      isComplete: (s) => isAnswered("state", s),
      Component: StateStep,
    },
    {
      id: "address",
      skippable: true,
      isComplete: (s) => isAnswered("address", s),
      Component: AddressStep,
    },
    {
      id: "payment",
      skippable: true,
      isComplete: (s) => isAnswered("payment", s),
      Component: PaymentStep,
    },
    {
      id: "logo",
      skippable: true,
      isComplete: (s) => isAnswered("logo", s),
      Component: LogoStep,
    },
    {
      id: "insurance",
      skippable: true,
      isComplete: (s) => isAnswered("insurance", s),
      Component: InsuranceStep,
    },
    // Education — always shown (isComplete: false) so a data-complete user
    // still gets the teach screen. The sample-quote step is the last one:
    // its Continue finishes onboarding and hands off to the assistant chat.
    {
      id: "sampleQuote",
      skippable: false,
      isComplete: () => false,
      Component: SampleQuoteStep,
    },
  ];
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export default function WelcomeWizard(
  { snapshot, suggestedState, initialLang }: Props,
) {
  const registry = useMemo(() => buildSteps(), []);
  // REQ-121 — the steps this visit asks: the questions with no answer on record when the wizard
  // opens, and the closing screen; going forward, a question answered on an earlier visit is
  // never shown again
  const open = useMemo(() => openSteps(registry, snapshot), [registry]);
  const [snap, setSnap] = useState<ProfileSnapshot>(snapshot);
  // REQ-498 — the languages this visit has seen, starting with the account's own
  const [languagesSeen, setLanguagesSeen] = useState<CommsLang[]>(() =>
    onboardingLanguagesSeen(
      onboardingLanguagesSeen([], accountLanguage(snapshot.user)),
      initialLang,
    )
  );
  // REQ-427 (demo p13-s) — the index is a place in the WHOLE registry, so after a reload Back
  // still reaches the answered question before the current one. It opens at the first open step;
  // REQ-059 — back from a pick (free stored, or the receipt with the plan active): PAST the
  // plan's slot, at the first open step after it — not at an earlier question the person skipped
  // on the way to the plan
  const [index, setIndex] = useState(() =>
    startIndex(
      registry,
      open,
      typeof location !== "undefined" && resumesAfterPlan(location.search),
    )
  );
  // REQ-427 — the furthest step this visit reached: Continue after Back retraces up to it
  const reached = useRef(index);
  reached.current = Math.max(reached.current, index);
  const [, force] = useState(0);

  // REQ-256: the sample quote is made when its step comes up — not at
  // mount — so it is cut from the business the wizard just learned (its trade
  // is read off the business name). Idempotent server-side (per-user flag),
  // and the public page loads branding live.
  const [sampleQuoteId, setSampleQuoteId] = useState("");
  const [sampleQuoteFailed, setSampleQuoteFailed] = useState(false);
  const samplePending = useRef(false);
  function ensureSampleQuote() {
    if (samplePending.current || sampleQuoteId) return;
    samplePending.current = true;
    setSampleQuoteFailed(false);
    api.post<{ quoteId: string; created: boolean }>(
      "/agents/conversations/sample-quote",
      {},
    )
      .then((r) => setSampleQuoteId(r.quoteId))
      .catch(() => setSampleQuoteFailed(true))
      .finally(() => {
        samplePending.current = false;
      });
  }

  // Seed the client language, then re-render whenever the language toggles.
  //
  // `initialLang` is authoritative here: welcome.tsx derives it SSR-side from
  // the account's saved `user.language` first (then a deliberate pm_lang
  // cookie, then Accept-Language), so it already reflects any real prior
  // choice. It MUST win over localStorage["pm:lang"] — lib/lang.ts's
  // module-load seed writes a *defaulted* "en" there on a fresh session (no
  // ?lang=, no prior storage), and reading that back first would clobber an
  // es-language account's wizard into English. Persist the resolved value so
  // the cookie/localStorage agree and other pages render the same language.
  useEffect(() => {
    const stored = globalThis.localStorage?.getItem("pm:lang") as Lang | null;
    const resolved = initialLang ?? personLanguage(snapshot.user, snapshot.actor) ?? stored ?? "en"; // REQ-631
    langSignal.value = resolved;
    persistLang(resolved);
    const unsub = langSignal.subscribe(() => force((n) => n + 1));
    return () => unsub();
  }, []);

  // the whole registry is the navigation (REQ-427); the counter counts the whole onboarding, so
  // the plan pick's reload goes on to "Step 5 of 10", never "Step 1 of 6" (REQ-253)
  const total = registry.length;
  const progress = stepCounter(registry, index);
  const step = registry[index];
  const [skipping, setSkipping] = useState(false);
  const StepComp = step.Component;
  useEffect(() => {
    if (step.id === "sampleQuote") ensureSampleQuote();
  }, [step.id]);

  const ctx: StepCtx = {
    snap,
    suggestedState,
    patchSnap: (partial) => setSnap((prev) => ({ ...prev, ...partial })),
    // REQ-121 / REQ-427: forward stops only on the steps open when the wizard opened
    advance: () => setIndex((i) => nextIndex(registry, open, i, reached.current)),
    skip: () => {
      if (skipping) return;
      setSkipping(true);
      deferQuestion(step.id).finally(() => {
        setSkipping(false);
        setIndex((i) => nextIndex(registry, open, i, reached.current));
      });
    },
    goBack: () => setIndex((i) => Math.max(i - 1, 0)),
    canGoBack: index > 0,
    skippable: step.skippable,
    index,
    total,
    sampleQuoteId,
    sampleQuoteFailed,
    retrySampleQuote: ensureSampleQuote,
    languagesSeen,
  };

  const [leaving, setLeaving] = useState(false);
  async function skipSetup() {
    if (leaving) return;
    setLeaving(true);
    // REQ-504 (demo M37): record the leave and defer every open question on the
    // server; the dashboard's setup checklist asks for the rest. REQ-797: the
    // person lands on the assistant, like finishing setup. The wizard still
    // returns at the first open question on the next code (REQ-091).
    await fetch("/api/me/onboarded", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ skipped: true, deferAll: true }),
    }).then((r) => r.body?.cancel()).catch(() => {});
    globalThis.location.href = "/assistant";
  }

  // REQ-348 (demo m34): the EN/ES switch, in the wizard itself — /welcome mounts no app topbar,
  // so onboarding had no way to change language. The topbar's behaviour: flip the signal at once,
  // persist locally + the cookie (setLang), save the account's language (best effort).
  const lang = langSignal.value;
  function switchLang(code: Lang) {
    if (langSignal.value === code) return;
    setLang(code);
    setSnap((prev) => ({ ...prev, user: { ...prev.user, language: code } }));
    // REQ-498 — remember it: the send-in default keeps every language seen
    setLanguagesSeen((prev) => onboardingLanguagesSeen(prev, code));
    profileClient.updateUser({ language: code }).catch(() => {
      /* best effort — the UI already flipped */
    });
  }

  return (
    <div class="welcome">
      <div
        class="welcome__lang"
        role="group"
        aria-label={t("dashTopbar.language")}
      >
        {(["en", "es"] as const).map((code) => (
          <button
            key={code}
            type="button"
            class={`welcome__lang-btn ${
              lang === code ? "welcome__lang-btn--on" : ""
            }`}
            aria-pressed={lang === code ? "true" : "false"}
            data-cy={`welcome-lang-${code}`}
            onClick={() => switchLang(code)}
          >
            {code.toUpperCase()}
          </button>
        ))}
      </div>
      <div class="welcome__progress-wrap">
        <div
          class="welcome__progressbar"
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={progress.total}
          aria-valuenow={progress.current}
          aria-valuetext={t("welcome.stepOf", progress)}
          aria-label={t("welcome.progressAria")}
        >
          <div
            class="welcome__progressbar-fill"
            style={{ width: `${(progress.current / progress.total) * 100}%` }}
          />
        </div>
        <span class="welcome__step-count">
          {t("welcome.stepOf", progress)}
        </span>
      </div>

      <div class="welcome__card">
        <StepComp key={step.id} ctx={ctx} />
      </div>

      {
        /* REQ-504: the name cannot be deferred, so the escape waits for it */
        canSkipSetup(snap) && (
          <button
            type="button"
            class="welcome__escape"
            onClick={skipSetup}
            disabled={leaving}
          >
            {t("welcome.skipSetup")}
          </button>
        )
      }
    </div>
  );
}
