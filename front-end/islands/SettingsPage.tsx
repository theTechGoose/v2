/**
 * Top-level data island for /settings. Fetches the composite profile from
 * the backend (user + business identity + address + insurance + tax +
 * contract defaults) and lets the contractor edit it in place.
 *
 * Roadmap p.2/p.3: the mailing address, insurance (incl. file upload),
 * W-9 upload, and accepted payment methods are all editable here. Each
 * card owns its own save state and bubbles the saved value up via onSaved
 * so neighbouring cards stay in sync without a full refetch.
 */
import Backdrop from "../components/Backdrop.tsx";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { adminsClient, isActing } from "../clients/admins.ts";
import {
  type NumberingView,
  profileClient,
  type ProfileSnapshot,
} from "../clients/profile.ts";
import { announceProfile } from "../lib/profile-events.ts";
import {
  revealSettingsAnchor,
  SETTINGS_ANCHORS,
  settingsAnchorOf,
} from "../lib/settings-anchors.ts"; // REQ-513
import { DOC_KINDS, type DocKind } from "../../shared/documents/numbering.ts";
import {
  formOf,
  invalidStartKinds,
  lockedKindsMessage,
  lockNote,
  nextLabel,
  type NumberingForm,
  numberingPatch,
} from "../../shared/documents/numbering-settings.ts";
import {
  PRICING_PLANS,
  type PricingPlan,
  UPGRADE_PLANS,
} from "../../shared/quote-flow/pricing-plans.ts";
import { switchQuote } from "../../shared/quote-flow/plan-switch.ts";
import { accountNetDays } from "../../shared/quote-flow/completion-schedule.ts"; // REQ-411
import {
  PAYMENT_METHOD_CATALOG,
  type PaymentMethodDef,
} from "../../shared/identity/payment-methods.ts"; // REQ-620
import {
  insurerError,
  policyNumberError,
} from "../../shared/quote-flow/business-fields.ts"; // REQ-503
import { dollars, PlanCards } from "../components/PlanCards.tsx";
import { firstPickNote } from "../lib/plan-pick-note.ts";
import {
  handoffOf,
  handoffPage,
  pickErrorOf,
  planViewOf,
  type SettingsTab,
  settingsTabOf,
} from "../lib/plan-return.ts";
import { filesClient } from "../clients/files.ts";
import {
  isLogoImageType,
  LOGO_IMAGE_ACCEPT,
} from "../../shared/quote-flow/logo-image.ts"; // REQ-252
import {
  type CardFeeView,
  stripeClient,
  type StripeStatus,
} from "../clients/stripe.ts"; // REQ-212
import {
  cardFeeCents,
  parseCardFeeSetting,
  percentLabel,
} from "../../shared/payments/card-fee.ts"; // REQ-1228
import { checkKeyPair, maskSecret } from "../../shared/payments/stripe-keys.ts"; // REQ-212
import { squareClient, type SquareStatus } from "../clients/square.ts"; // REQ-803
import { squareTokenInfo } from "../../shared/payments/square.ts"; // REQ-803
import SystemsTab from "../components/SystemsTab.tsx"; // REQ-912

/** REQ-803 — one card provider at a time: the Stripe and Square cards tell each other when
 *  either connects or disconnects, so the other one re-reads its status. */
const CARD_PROVIDER_EVENT = "pm:card-provider";
function announceCardProvider() {
  globalThis.dispatchEvent?.(new CustomEvent(CARD_PROVIDER_EVENT));
}
import {
  checkCardPayUrl,
  checkPayLinks,
  hasCardPayLink,
  projectPayMethods,
  venmoRecipient,
} from "../../shared/payments/pay-links.ts"; // REQ-630, REQ-782, REQ-808, REQ-1219
import {
  CARD_SECTION_ANCHOR,
  CARD_TAB_ANCHOR,
  CARD_TABS,
  type CardTab,
  cardTabAfterKey,
  cardTabOfHash,
  customButtonNote,
  openingCardTab,
} from "../lib/card-pay-tabs.ts"; // REQ-808
import { ApiError } from "../lib/api.ts";
import { fmtMoneyExact, fmtPhone } from "../lib/format.ts";
import { TransferAccount } from "../components/TransferAccount.tsx"; // REQ-220
import {
  accountLanguage,
  editableName,
  personName,
} from "../../shared/person-name/mod.ts"; // REQ-624
import { refreshDash } from "../lib/dash-cache.ts";
import { type Lang, langSignal, setLang, tFor } from "../lib/i18n.ts";
import { normalizeWebsiteUrl } from "../../shared/quote-flow/format-helpers.ts";
import {
  accountEmailError,
  businessNameError,
} from "../../shared/quote-flow/settings-fields.ts"; // REQ-501
import {
  businessTimezone,
  PICKER_TIMEZONES,
  timezoneLabelKey,
} from "../../shared/quote-flow/business-timezone.ts";
import {
  isLastSendLanguage,
  sendLanguagesOf,
  toggleSendLanguage,
} from "../../shared/quote-flow/comms-language.ts";
import {
  isLastReminderDay,
  REMINDER_DAY_CHOICES,
  reminderDayLabel,
  type ReminderSettings,
  reminderSettingsOf,
  toggleReminderDay,
} from "../../shared/quote-flow/reminder-settings.ts"; // REQ-623
import {
  type WorkerNotices,
  workerNoticesOf,
} from "../../shared/field/worker-notices.ts"; // REQ-1224
import { Icon } from "../components/ui/Icon.tsx";
import AddressAutocomplete from "../components/AddressAutocomplete.tsx"; // REQ-861
import { addressPick, type AddressSuggestion } from "../lib/mapbox.ts"; // REQ-861
import { type LegalField, legalFieldPatch } from "../lib/identity-legal.ts"; // REQ-1254
import { payLinkEditError, replacePayLink } from "../lib/pay-link-edit.ts"; // REQ-1255
import {
  accountIdleMinutes,
  IDLE_LOGOUT_CHOICES,
  IDLE_MINUTES_EVENT,
  idleMinutesOf,
  ownIdleMinutes,
} from "../../shared/idle-logout/mod.ts"; // REQ-929, REQ-1226
import {
  isSearchMode,
  SEARCH_MODE_EVENT,
  SEARCH_MODES,
  type SearchMode,
  searchModeOf,
} from "../../shared/search-mode/mod.ts"; // REQ-1225
import { writeSearchModeOnPage } from "../lib/search-mode-page.ts"; // REQ-1225
import {
  isTextSize,
  TEXT_SIZES,
  type TextSize,
  textSizeOf,
} from "../../shared/text-size/mod.ts"; // REQ-1239
import { applyTextSizeOnPage } from "../lib/text-size-page.ts"; // REQ-1239
import {
  CardGridSkeleton,
  PageHeaderSkeleton,
  ShimmerStyle,
} from "../components/Skeletons.tsx";

interface State {
  loading: boolean;
  error: string | null;
  profile: ProfileSnapshot | null;
}

const INITIAL: State = { loading: true, error: null, profile: null };

const inputStyle =
  "width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border, #d8dcd5);border-radius:8px;font:inherit;font-size:13.5px;background:#fff;color:var(--fg)";
const labelStyle =
  "display:block;font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--fg-muted, #6b7560);margin-bottom:4px";
const btnSecondary =
  "padding:8px 14px;border-radius:8px;border:1px solid var(--border, #d8dcd5);background:#fff;color:var(--fg);cursor:pointer;font:inherit;font-weight:600";
const btnPrimary =
  "padding:9px 16px;border-radius:8px;border:0;background:var(--brand-green,#519843);color:#fff;cursor:pointer;font:inherit;font-weight:700";

/**
 * Map a file-upload failure to a friendly, localized message. The raw error
 * is always logged for debugging, so users never see "POST /files failed:
 * 500". A structured "file_too_large" signal from the backend (413) surfaces
 * the specific too-large copy; everything else falls back to the generic
 * per-card message.
 */
/**
 * PUT JSON with `keepalive` so the instant-save model survives navigation:
 * the /settings header promises "changes save as you go", and a blur/change
 * save fired right before a page switch must still reach the backend.
 */
function putKeepalive(path: string, body: unknown): Promise<Response> {
  return fetch(`/api${path}`, {
    method: "PUT",
    credentials: "include",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function uploadErrorMessage(
  ex: unknown,
  tooLarge: string,
  fallback: string,
): string {
  console.error("file upload failed", ex);
  if (ex instanceof ApiError) {
    const body = ex.body as { code?: unknown } | null;
    if (body && typeof body === "object" && body.code === "file_too_large") {
      return tooLarge;
    }
  }
  return fallback;
}

/** Roadmap p.13: neutral Latin-American Spanish for the Settings UI, keyed
 *  off `langSignal` (REQ-254 — never the fetched `user.language`). One
 *  dictionary so the whole screen flips together (no mixed-language state). */
function tr(es: boolean) {
  const lang: Lang = es ? "es" : "en";
  return {
    heroSub: tFor(lang, "settings.heroSub"),
    saving: tFor(lang, "settings.saving"),
    saved: tFor(lang, "settings.saved"),
    saveFailed: tFor(lang, "settings.saveFailed"),
    logoUploadFailed: tFor(lang, "settings.logoUploadFailed"),
    logoNotImage: tFor(lang, "settings.logoNotImage"),
    uploadFailed: tFor(lang, "settings.uploadFailed"),
    uploadTooLarge: tFor(lang, "settings.uploadTooLarge"),
    nothingSet: tFor(lang, "settings.nothingSet"),
    // Card titles
    account: tFor(lang, "common.account"),
    businessIdentity: tFor(lang, "settings.businessIdentity"),
    mailingAddress: tFor(lang, "settings.mailingAddress"),
    insurance: tFor(lang, "settings.insurance"),
    tax: tFor(lang, "settings.tax"),
    payments: tFor(lang, "settings.payments"),
    editDetails: tFor(lang, "settings.editDetails"),
    // Account / identity rows + fields
    name: tFor(lang, "settings.name"),
    phone: tFor(lang, "settings.phone"),
    email: tFor(lang, "settings.email"),
    language: tFor(lang, "settings.language"),
    spanish: tFor(lang, "settings.spanish"),
    english: tFor(lang, "settings.english"),
    legalName: tFor(lang, "settings.legalName"),
    license: tFor(lang, "settings.license"),
    businessName: tFor(lang, "settings.businessName"),
    website: tFor(lang, "settings.website"),
    netDays: tFor(lang, "settings.netDays"),
    netDaysHint: tFor(lang, "settings.netDaysHint"),
    overhead: tFor(lang, "settings.overhead"),
    overheadHint: tFor(lang, "settings.overheadHint"),
    chargebackFee: tFor(lang, "settings.chargebackFee"), // REQ-926
    chargebackFeeHint: tFor(lang, "settings.chargebackFeeHint"),
    overheadFlat: tFor(lang, "settings.overheadFlat"),
    overheadPercent: tFor(lang, "settings.overheadPercent"),
    // Address
    street: tFor(lang, "settings.street"),
    city: tFor(lang, "settings.city"),
    state: tFor(lang, "settings.state"),
    zip: tFor(lang, "settings.zip"),
    country: tFor(lang, "settings.country"),
    // Logo
    uploadLogo: tFor(lang, "settings.uploadLogo"),
    replaceLogo: tFor(lang, "settings.replaceLogo"),
    uploading: tFor(lang, "settings.uploading"),
    logoSet: tFor(lang, "settings.logoSet"),
    logoHint: tFor(lang, "settings.logoHint"),
    // Contractor's own UI language (the app + assistant they see).
    appLang: tFor(lang, "settings.appLang"),
    appLangHint: tFor(lang, "settings.appLangHint"),
    // Outgoing-comms languages (what the contractor can SEND quotes in).
    commsLang: tFor(lang, "settings.commsLang"),
    commsLangHint: tFor(lang, "settings.commsLangHint"),
    // REQ-500: the wizard's own keep-one line
    commsLangKeepOne: tFor(lang, "welcome.commsLangKeepOne"),
    timezone: tFor(lang, "field.settings.timezone"),
    timezoneHint: tFor(lang, "field.settings.timezoneHint"),
    // Insurance
    provider: tFor(lang, "settings.provider"),
    policyNumber: tFor(lang, "settings.policyNumber"),
    coverage: tFor(lang, "settings.coverage"),
    expires: tFor(lang, "settings.expires"),
    uploadCert: tFor(lang, "settings.uploadCert"),
    replaceCert: tFor(lang, "settings.replaceCert"),
    certOnFile: tFor(lang, "settings.certOnFile"),
    certHint: tFor(lang, "settings.certHint"),
    // Tax
    tinLabel: tFor(lang, "settings.tinLabel"),
    onFile: tFor(lang, "settings.onFile"),
    enterToReplace: tFor(lang, "settings.enterToReplace"),
    uploadW9: tFor(lang, "settings.uploadW9"),
    replaceW9: tFor(lang, "settings.replaceW9"),
    uploaded: tFor(lang, "settings.uploaded"),
    w9Hint: tFor(lang, "settings.w9Hint"),
    // Contract defaults
    // Payments
    paymentsIntro: tFor(lang, "settings.paymentsIntro"),
    yourHandle: tFor(lang, "settings.yourHandle"),
    mailingOptional: tFor(lang, "settings.mailingOptional"),
    instructionsOptional: tFor(lang, "settings.instructionsOptional"),
    retypeConfirm: tFor(lang, "settings.retypeConfirm"),
    noMatch: tFor(lang, "settings.noMatch"),
    savePayments: tFor(lang, "settings.savePayments"),
    enterHandle: (m: string) =>
      tFor(lang, "settings.payments.enterHandle", { m }),
    handleMismatch: (m: string) =>
      tFor(lang, "settings.payments.handleMismatch", { m }),
    // Danger zone
    dangerZone: tFor(lang, "settings.dangerZone"),
    wipeIntro: tFor(lang, "settings.wipeIntro"),
    wipeConfirmLabel: tFor(lang, "settings.wipeConfirmLabel"),
    wipeButton: tFor(lang, "settings.wipeButton"),
    wiping: tFor(lang, "settings.wiping"),
    wipeFailed: tFor(lang, "settings.wipeFailed"),
    // REQ-198/199 — document numbering (the "{number}" / "{kinds}" templates
    // are left raw here and filled by the shared pure helpers)
    numberingTitle: tFor(lang, "settings.numbering.title"),
    numberingIntro: tFor(lang, "settings.numbering.intro"),
    numberingAccount: tFor(lang, "settings.numbering.accountNumber"),
    numberingAccountHint: tFor(lang, "settings.numbering.accountNumberHint"),
    numberingStart: tFor(lang, "settings.numbering.start"),
    numberingSave: tFor(lang, "settings.numbering.save"),
    numberingNext: tFor(lang, "settings.numbering.next"),
    numberingLockNote: tFor(lang, "settings.numbering.lockNote"),
    numberingLocked: tFor(lang, "settings.numbering.locked"),
    numberingStartInvalid: tFor(lang, "settings.numbering.startInvalid"),
    numberingLoadFailed: tFor(lang, "settings.numbering.loadFailed"),
    numberingKind: Object.fromEntries(
      DOC_KINDS.map((k) => [k, tFor(lang, `settings.numbering.kind.${k}`)]),
    ) as Record<DocKind, string>,
    // REQ-199 — reset test data
    resetButton: tFor(lang, "settings.reset.button"),
    resetTitle: tFor(lang, "settings.reset.title"),
    resetIntro: tFor(lang, "settings.reset.intro"),
    resetModalBody: tFor(lang, "settings.reset.modalBody"),
    resetConfirmLabel: tFor(lang, "settings.reset.confirmLabel"),
    resetConfirm: tFor(lang, "settings.reset.confirm"),
    resetCancel: tFor(lang, "settings.reset.cancel"),
    resetWorking: tFor(lang, "settings.reset.working"),
    resetDone: tFor(lang, "settings.reset.done"),
    resetFailed: tFor(lang, "settings.reset.failed"),
    // Aria labels
    ariaEditName: tFor(lang, "settings.aria.editName"),
    ariaEditEmail: tFor(lang, "settings.aria.editEmail"),
    ariaEditBusinessName: tFor(lang, "settings.aria.editBusinessName"),
    ariaEditWebsite: tFor(lang, "settings.aria.editWebsite"),
    ariaUploadLogo: tFor(lang, "settings.aria.uploadLogo"),
    ariaLogoFile: tFor(lang, "settings.aria.logoFile"),
    ariaInsuranceCertFile: tFor(lang, "settings.aria.insuranceCertFile"),
    ariaW9File: tFor(lang, "settings.aria.w9File"),
    ariaWipeConfirm: tFor(lang, "settings.aria.wipeConfirm"),
    // Placeholders
    phStreet: tFor(lang, "settings.ph.street"),
    phState: tFor(lang, "settings.ph.state"),
    phCoverage: tFor(lang, "settings.ph.coverage"),
    phTin: tFor(lang, "settings.ph.tin"),
  };
}

function Card(
  { title, rows, empty = tFor("en", "settings.nothingSet") }: {
    title: string;
    // REQ-220: a value may be a node (the phone and its "Transfer account" button)
    rows: Array<[string, ComponentChildren | undefined | null]>;
    empty?: string;
  },
) {
  const filled = rows.filter(([, v]) =>
    v !== undefined && v !== null && v !== ""
  );
  return (
    <div class="panel" style="padding:18px 20px">
      <div class="panel__head" style="margin-bottom:12px">
        <h3 class="panel__title">{title}</h3>
      </div>
      {filled.length === 0
        ? (
          <div style="color:var(--fg-muted, #6b7560);font-size:13px">
            {empty}
          </div>
        )
        : (
          <div style="display:grid;grid-template-columns:max-content 1fr;gap:8px 18px;font-size:13.5px">
            {filled.map(([k, v]) => (
              <>
                <div key={`k-${k}`} style="color:var(--fg-muted, #6b7560)">
                  {k}
                </div>
                <div key={`v-${k}`} style="color:var(--fg)">{v}</div>
              </>
            ))}
          </div>
        )}
    </div>
  );
}

/** Small shell for an editable card: title, optional status line, error.
 *  `dataCy` stamps the Cypress contract selector on the card root. */
function EditPanel(
  {
    title,
    children,
    busy,
    err,
    saved,
    saving = tFor("en", "settings.saving"),
    savedLabel = tFor("en", "settings.saved"),
    dataCy,
    id,
    embedded,
    subtitle,
  }: {
    title: string;
    children: ComponentChildren;
    busy?: boolean;
    err?: string | null;
    saved?: boolean;
    saving?: string;
    savedLabel?: string;
    dataCy?: string;
    /** REQ-513: the section's anchor, the target of a setup-checklist deep link */
    id?: string;
    /** REQ-808: drawn inside a tab of another section — no panel box, no own title */
    embedded?: boolean;
    /** REQ-808: embedded, but still headed by its title (a sub-heading in the tab) */
    subtitle?: boolean;
  },
) {
  if (embedded) {
    return (
      <div data-cy={dataCy} id={id}>
        {subtitle
          ? (
            <h4 style="margin:0 0 8px;font-size:14px;font-weight:800;color:var(--fg)">
              {title}
            </h4>
          )
          : null}
        {busy || saved
          ? (
            <div style="display:flex;justify-content:flex-end;margin:-4px 0 6px">
              {busy
                ? (
                  <span style="font-size:11.5px;color:var(--fg-muted)">
                    {saving}
                  </span>
                )
                : (
                  <span style="font-size:11.5px;color:var(--brand-green,#519843);display:inline-flex;align-items:center;gap:4px">
                    {savedLabel}
                    <Icon name="check" size={12} stroke-width={3} />
                  </span>
                )}
            </div>
          )
          : null}
        {children}
        {err
          ? (
            <div style="margin-top:10px;color:#a83b3b;font-size:12.5px">
              {err}
            </div>
          )
          : null}
      </div>
    );
  }
  return (
    <div class="panel" style="padding:18px 20px" data-cy={dataCy} id={id}>
      <div
        class="panel__head"
        style="margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px"
      >
        <h3 class="panel__title">{title}</h3>
        {busy
          ? <span style="font-size:11.5px;color:var(--fg-muted)">{saving}</span>
          : saved
          ? (
            <span style="font-size:11.5px;color:var(--brand-green,#519843);display:inline-flex;align-items:center;gap:4px">
              {savedLabel}
              <Icon name="check" size={12} stroke-width={3} />
            </span>
          )
          : null}
      </div>
      {children}
      {err
        ? (
          <div style="margin-top:10px;color:#a83b3b;font-size:12.5px">
            {err}
          </div>
        )
        : null}
    </div>
  );
}

/** EditCard — name, email, business name, and logo. Saves on blur. */
function EditCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  // REQ-624: while an editor acts for the owner's account, "your name" and "your email" are HERS
  // (PUT /me writes her record then, never the owner's)
  const savedName = editableName(snapshot.user, snapshot.actor);
  const savedEmail = snapshot.actor
    ? (snapshot.actor.email ?? "")
    : (snapshot.user.email ?? "");
  const [name, setName] = useState(
    editableName(snapshot.user, snapshot.actor),
  );
  const [email, setEmail] = useState(savedEmail);
  const [biz, setBiz] = useState(snapshot.identity?.businessName ?? "");
  // REQ-038 (NW-06b): the business website — surfaces on every From block.
  const [site, setSite] = useState(snapshot.identity?.websiteUrl ?? "");
  // REQ-1254: the legal name and license number — shown on the identity card, edited here
  const [legal, setLegal] = useState<Record<LegalField, string>>({
    legalName: snapshot.identity?.legalName ?? "",
    businessLicense: snapshot.identity?.businessLicense ?? "",
  });
  const [legalErr, setLegalErr] = useState<
    Partial<Record<LegalField, string>>
  >({});
  // REQ-174: the default days a customer has to pay an invoice
  const [netDays, setNetDays] = useState(
    String(accountNetDays(snapshot.identity?.invoiceNetDays)),
  );
  // REQ-788: the overhead per recurring visit — dollars (stored in cents) or (AMENDMENT) a percent of the visit
  const overheadMode: "flat" | "percent" =
    snapshot.identity?.fieldOverheadMode === "percent" ? "percent" : "flat";
  const overheadShown = (mode: "flat" | "percent") =>
    mode === "percent"
      ? String(snapshot.identity?.fieldOverheadPct ?? 0)
      : ((snapshot.identity?.fieldOverheadCents ?? 0) / 100).toFixed(2);
  const [overhead, setOverhead] = useState(overheadShown(overheadMode));
  // REQ-926: the chargeback modal's default fee — dollars (stored in cents)
  const savedCbFee = snapshot.identity?.chargebackFeeCents ?? 0;
  const [cbFee, setCbFee] = useState((savedCbFee / 100).toFixed(2));
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // REQ-501 (demo M35): a bad email / an emptied business name is shown under its field and NOT
  // saved — the stored value stays (the keys come from shared/quote-flow/settings-fields.ts)
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [bizErr, setBizErr] = useState<string | null>(null);
  // REQ-511 (demo m41): the logo's own error, drawn in the logo row — not at
  // the bottom of the card, under the languages and off-screen
  const [logoErr, setLogoErr] = useState<string | null>(null);
  // REQ-511 (demo p8-pair6-d): "Saved ✓" after a save, cleared on the next edit
  const [saved, setSaved] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const t = tr(langSignal.value === "es");
  const fieldLang: Lang = langSignal.value === "es" ? "es" : "en";
  /** REQ-172/255 — the zone picked, else the address's state's, else New York */
  const zone = businessTimezone({
    timezone: snapshot.identity?.timezone,
    state: snapshot.address?.state,
  });

  async function saveUser(patch: Record<string, unknown>) {
    setBusy("user");
    setErr(null);
    setSaved(false);
    try {
      const { actor, ...u } = await profileClient.updateUser(patch);
      onSaved({
        user: { ...snapshot.user, ...u } as typeof snapshot.user,
        ...(actor ? { actor } : {}), // REQ-624: her record, as saved
      });
      setSaved(true);
      refreshDash(); // the sidebar's user block names the person as saved
      // REQ-355 — the topbar greets the new name at once, not after a reload
      if ("name" in patch) {
        announceProfile({
          name: (actor ? actor.name : u?.name) ?? String(patch.name ?? ""),
        });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.saveFailed);
    } finally {
      setBusy(null);
    }
  }
  async function saveIdentity(patch: Record<string, unknown>) {
    setBusy("identity");
    setErr(null);
    setSaved(false);
    try {
      const id = await profileClient.updateIdentity(patch);
      onSaved({
        identity: {
          ...(snapshot.identity ?? {} as never),
          ...id,
        } as typeof snapshot.identity,
      });
      setSaved(true);
      // REQ-737 (cycle 5, p12) — the sidebar shows the new business name at once
      if ("businessName" in patch) {
        announceProfile({
          businessName: id?.businessName ?? String(patch.businessName ?? ""),
        });
      }
    } catch (e) {
      // REQ-252: the server refuses a logo that is not an image (422 logo_not_image)
      if (e instanceof ApiError && e.status === 422 && "logoFileId" in patch) {
        setLogoErr(t.logoNotImage);
      } else setErr(e instanceof Error ? e.message : t.saveFailed);
    } finally {
      setBusy(null);
    }
  }
  async function onLogoPick(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    setSaved(false);
    // REQ-252 (M30): only an image is a logo — refused here, before any upload
    if (!isLogoImageType(file.type)) {
      (e.target as HTMLInputElement).value = "";
      setLogoErr(t.logoNotImage);
      return;
    }
    setBusy("logo");
    setLogoErr(null);
    try {
      const rec = await filesClient.uploadBlob(file, file.name);
      await saveIdentity({ logoFileId: rec.id });
    } catch (ex) {
      setLogoErr(
        uploadErrorMessage(ex, t.uploadTooLarge, t.logoUploadFailed),
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <EditPanel
      title={t.editDetails}
      busy={!!busy}
      err={err}
      saved={saved}
      saving={t.saving}
      savedLabel={t.saved}
      dataCy="settings-edit-details"
    >
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px">
        {
          /* REQ-512 (demo cycle 3, p8-pair1-f): name and email span the row like the
            fields below — in one minmax(180px) track a 24-char email clipped. */
        }
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.name}</span>
          <input
            type="text"
            class="settings-edit__input"
            style={inputStyle}
            id={SETTINGS_ANCHORS.name}
            value={name}
            disabled={busy === "user"}
            onInput={(e) => {
              setSaved(false);
              setName((e.target as HTMLInputElement).value);
            }}
            data-cy="settings-name"
            onBlur={() =>
              name.trim() !== savedName &&
              saveUser({ name: name.trim() })}
            aria-label={t.ariaEditName}
          />
        </label>
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.email}</span>
          <input
            type="email"
            class="settings-edit__input"
            style={inputStyle}
            data-cy="settings-email"
            id={SETTINGS_ANCHORS.email}
            value={email}
            disabled={busy === "user"}
            aria-invalid={emailErr ? "true" : undefined}
            onInput={(e) => {
              setSaved(false);
              setEmail((e.target as HTMLInputElement).value);
              setEmailErr(null);
            }}
            onBlur={() => {
              const key = accountEmailError(email);
              setEmailErr(key);
              if (key) return;
              if (email.trim() !== savedEmail) {
                saveUser({ email: email.trim() });
              }
            }}
            aria-label={t.ariaEditEmail}
          />
          {emailErr
            ? (
              <span
                role="alert"
                data-cy="settings-email-error"
                style="display:block;margin-top:4px;font-size:12px;color:#a83b3b"
              >
                {tFor(fieldLang, emailErr)}
              </span>
            )
            : null}
        </label>
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.businessName}</span>
          <input
            type="text"
            class="settings-edit__input"
            style={inputStyle}
            data-cy="settings-biz"
            id={SETTINGS_ANCHORS.biz}
            value={biz}
            disabled={busy === "identity"}
            aria-invalid={bizErr ? "true" : undefined}
            onInput={(e) => {
              setSaved(false);
              setBiz((e.target as HTMLInputElement).value);
              setBizErr(null);
            }}
            onBlur={() => {
              const key = businessNameError(
                biz,
                snapshot.identity?.businessName,
              );
              setBizErr(key);
              if (key) return;
              if (biz.trim() !== (snapshot.identity?.businessName ?? "")) {
                saveIdentity({ businessName: biz.trim() });
              }
            }}
            aria-label={t.ariaEditBusinessName}
          />
          {bizErr
            ? (
              <span
                role="alert"
                data-cy="settings-biz-error"
                style="display:block;margin-top:4px;font-size:12px;color:#a83b3b"
              >
                {tFor(fieldLang, bizErr)}
              </span>
            )
            : null}
        </label>
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.website}</span>
          <input
            type="url"
            class="settings-edit__input"
            style={inputStyle}
            data-cy="settings-website"
            value={site}
            placeholder="https://"
            disabled={busy === "identity"}
            onInput={(e) => {
              setSaved(false);
              setSite((e.target as HTMLInputElement).value);
            }}
            onBlur={() => {
              const next = normalizeWebsiteUrl(site);
              if (next !== site) setSite(next);
              if (next !== (snapshot.identity?.websiteUrl ?? "")) {
                saveIdentity({ websiteUrl: next });
              }
            }}
            aria-label={t.ariaEditWebsite}
          />
        </label>
        {/* REQ-1254: the legal name and license number, saved on blur like the boxes above */}
        {([
          [
            "legalName",
            "settings-legal-name",
            t.legalName,
            "settings.legalNamePh",
          ],
          [
            "businessLicense",
            "settings-license",
            t.license,
            "settings.licensePh",
          ],
        ] as const).map(([field, cy, label, ph]) => (
          <label key={field} style="display:block;grid-column:1 / -1">
            <span style={labelStyle}>{label}</span>
            <input
              type="text"
              class="settings-edit__input"
              style={inputStyle}
              data-cy={cy}
              value={legal[field]}
              placeholder={tFor(fieldLang, ph)}
              disabled={busy === "identity"}
              aria-invalid={legalErr[field] ? "true" : undefined}
              aria-label={label}
              onInput={(e) => {
                setSaved(false);
                const v = (e.target as HTMLInputElement).value;
                setLegal((cur) => ({ ...cur, [field]: v }));
                setLegalErr((cur) => ({ ...cur, [field]: undefined }));
              }}
              onBlur={() => {
                const res = legalFieldPatch(
                  field,
                  legal[field],
                  snapshot.identity?.[field],
                );
                if (!res) {
                  return;
                }
                if ("error" in res) {
                  setLegalErr((cur) => ({ ...cur, [field]: res.error }));
                  return;
                }
                setLegal((cur) => ({
                  ...cur,
                  [field]: res.patch[field] ?? "",
                }));
                saveIdentity(res.patch);
              }}
            />
            {legalErr[field]
              ? (
                <span
                  role="alert"
                  data-cy={`${cy}-error`}
                  style="display:block;margin-top:4px;font-size:12px;color:#a83b3b"
                >
                  {tFor(fieldLang, legalErr[field]!)}
                </span>
              )
              : null}
          </label>
        ))}
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.netDays}</span>
          <input
            type="number"
            min="0"
            max="365"
            step="1"
            class="settings-edit__input"
            style={inputStyle}
            data-cy="settings-net-days"
            value={netDays}
            disabled={busy === "identity"}
            onInput={(e) => {
              setSaved(false);
              setNetDays((e.target as HTMLInputElement).value);
            }}
            onBlur={() => {
              const n = Number(netDays);
              if (!Number.isInteger(n) || n < 0 || n > 365) {
                setNetDays(
                  String(accountNetDays(snapshot.identity?.invoiceNetDays)),
                );
                return;
              }
              if (n !== accountNetDays(snapshot.identity?.invoiceNetDays)) {
                saveIdentity({ invoiceNetDays: n });
              }
            }}
            aria-label={t.netDays}
          />
          <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted,#6b7560)">
            {t.netDaysHint}
          </span>
        </label>
        {/* REQ-788: the overhead cost per visit — what the subscription's Overhead toggle adds */}
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.overhead}</span>
          <div style="display:flex;gap:8px;align-items:center">
            <div
              role="radiogroup"
              aria-label={t.overhead}
              style="display:inline-flex;border:1px solid var(--border,#d9ded6);border-radius:10px;overflow:hidden;flex:none"
            >
              {(["flat", "percent"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={overheadMode === m}
                  data-cy={`settings-overhead-mode-${m}`}
                  disabled={busy === "identity"}
                  title={m === "flat" ? t.overheadFlat : t.overheadPercent}
                  style={`padding:8px 14px;border:0;font-weight:800;cursor:pointer;background:${
                    overheadMode === m ? "var(--brand-teal,#0f766e)" : "#fff"
                  };color:${
                    overheadMode === m ? "#fff" : "var(--fg-muted,#6b7560)"
                  }`}
                  onClick={() => {
                    if (overheadMode === m) return;
                    setOverhead(overheadShown(m));
                    saveIdentity({ fieldOverheadMode: m });
                  }}
                >
                  {m === "flat" ? "$" : "%"}
                </button>
              ))}
            </div>
            <input
              type="number"
              min="0"
              max={overheadMode === "percent" ? "100" : undefined}
              step="0.01"
              inputMode="decimal"
              class="settings-edit__input"
              style={inputStyle}
              data-cy="settings-overhead"
              value={overhead}
              disabled={busy === "identity"}
              onInput={(e) => setOverhead((e.target as HTMLInputElement).value)}
              onBlur={() => {
                if (overheadMode === "percent") {
                  const current = snapshot.identity?.fieldOverheadPct ?? 0;
                  const pct = Math.round(Number(overhead) * 100) / 100;
                  if (
                    overhead.trim() === "" || !Number.isFinite(pct) ||
                    pct < 0 || pct > 100
                  ) {
                    setOverhead(String(current));
                    return;
                  }
                  setOverhead(String(pct));
                  if (pct !== current) saveIdentity({ fieldOverheadPct: pct });
                  return;
                }
                const current = snapshot.identity?.fieldOverheadCents ?? 0;
                const cents = Math.round(Number(overhead) * 100);
                if (
                  overhead.trim() === "" || !Number.isFinite(cents) ||
                  cents < 0
                ) {
                  setOverhead((current / 100).toFixed(2));
                  return;
                }
                setOverhead((cents / 100).toFixed(2));
                if (cents !== current) {
                  saveIdentity({ fieldOverheadCents: cents });
                }
              }}
              aria-label={t.overhead}
            />
          </div>
          <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted,#6b7560)">
            {t.overheadHint}
          </span>
        </label>
        {/* REQ-926: the fee a chargeback adds to the reopened invoice */}
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.chargebackFee}</span>
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            class="settings-edit__input"
            style={inputStyle}
            data-cy="settings-chargeback-fee"
            value={cbFee}
            disabled={busy === "identity"}
            onInput={(e) => setCbFee((e.target as HTMLInputElement).value)}
            onBlur={() => {
              const cents = Math.round(Number(cbFee) * 100);
              if (cbFee.trim() === "" || !Number.isFinite(cents) || cents < 0) {
                setCbFee((savedCbFee / 100).toFixed(2));
                return;
              }
              setCbFee((cents / 100).toFixed(2));
              if (cents !== savedCbFee) {
                saveIdentity({ chargebackFeeCents: cents });
              }
            }}
            aria-label={t.chargebackFee}
          />
          <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted,#6b7560)">
            {t.chargebackFeeHint}
          </span>
        </label>
        <div
          id={SETTINGS_ANCHORS.logo}
          style="grid-column:1 / -1;display:flex;flex-wrap:wrap;align-items:center;gap:12px"
        >
          <button
            type="button"
            class="btn btn-secondary"
            aria-label={snapshot.identity?.logoFileId
              ? t.replaceLogo
              : t.ariaUploadLogo}
            disabled={busy === "logo"}
            onClick={() => logoInputRef.current?.click()}
            style={btnSecondary}
          >
            {busy === "logo"
              ? t.uploading
              : (snapshot.identity?.logoFileId ? t.replaceLogo : t.uploadLogo)}
          </button>
          <input
            ref={logoInputRef}
            type="file"
            accept={LOGO_IMAGE_ACCEPT}
            data-cy="settings-logo-file"
            aria-label={t.ariaLogoFile}
            style="display:none"
            onChange={onLogoPick}
          />
          {snapshot.identity?.logoFileId
            ? (
              <span style="display:inline-flex;align-items:center;gap:8px;font-size:12px;color:var(--fg-muted)">
                {/* REQ-252: the logo itself, so a broken one is seen here first */}
                <img
                  data-cy="settings-logo-preview"
                  src={`/api/files/${snapshot.identity.logoFileId}`}
                  alt={t.logoSet}
                  style="max-height:32px;max-width:96px;object-fit:contain;border-radius:4px"
                />
                {t.logoSet}
              </span>
            )
            : null}
          {/* REQ-511 (demo m41): the types + size limit, on Upload and on Replace */}
          <span
            data-cy="settings-logo-hint"
            style="font-size:12px;color:var(--fg-muted)"
          >
            {t.logoHint}
          </span>
        </div>
        {logoErr
          ? (
            <div
              data-cy="settings-logo-error"
              role="alert"
              style="grid-column:1 / -1;margin-top:-6px;color:#a83b3b;font-size:12.5px"
            >
              {logoErr}
            </div>
          )
          : null}
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.appLang}</span>
          <select
            style={inputStyle}
            disabled={busy === "user"}
            value={langSignal.value === "es" ? "es" : "en"}
            onChange={(e) => {
              const v = (e.target as HTMLSelectElement).value as Lang;
              setLang(v); // flip the whole app instantly
              saveUser({ language: v }); // …and persist
            }}
          >
            <option value="en">{t.english}</option>
            <option value="es">{t.spanish}</option>
          </select>
          <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted)">
            {t.appLangHint}
          </span>
        </label>
        <div style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.commsLang}</span>
          <div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:2px">
            {[{ code: "en", label: t.english }, {
              code: "es",
              label: t.spanish,
            }]
              .map((lng) => {
                // REQ-348: the one rule — the explicit list, else the legacy
                // single commsLanguage, else the default from the account's
                // own language (a Spanish signup sends in English and Spanish).
                const selected: string[] = sendLanguagesOf(
                  snapshot.identity,
                  accountLanguage(snapshot.user),
                );
                const on = selected.includes(lng.code);
                return (
                  <label
                    key={lng.code}
                    style={`display:flex;align-items:center;gap:8px;cursor:pointer;border:1px solid ${
                      on
                        ? "var(--brand-green,#519843)"
                        : "var(--border,#d8dcd5)"
                    };border-radius:8px;padding:8px 12px;background:#fff`}
                  >
                    <input
                      type="checkbox"
                      data-cy={`settings-comms-${lng.code}`}
                      checked={on}
                      // REQ-500 (M34): the last ticked language is locked on,
                      // as in the wizard — it can never be unticked.
                      disabled={busy === "identity" ||
                        isLastSendLanguage(selected, lng.code)}
                      onChange={(e) => {
                        const input = e.target as HTMLInputElement;
                        const list = toggleSendLanguage(
                          selected,
                          lng.code,
                          input.checked,
                        );
                        // never leave the DOM box out of step with the state
                        if (!list) {
                          input.checked = on;
                          return;
                        }
                        saveIdentity({
                          commsLanguages: list,
                          commsLanguage: list[0],
                        });
                      }}
                    />
                    <span style="font-weight:700;font-size:13.5px;color:var(--fg)">
                      {lng.label}
                    </span>
                  </label>
                );
              })}
          </div>
          <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted)">
            {t.commsLangHint}
          </span>
          {sendLanguagesOf(snapshot.identity, accountLanguage(snapshot.user))
              .length === 1
            ? (
              <span
                data-cy="settings-comms-keep-one"
                style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted)"
              >
                {t.commsLangKeepOne}
              </span>
            )
            : null}
        </div>
        {/* REQ-172/255 — the business's time zone (picked, else the address's state's): the 9 am schedule texts follow it */}
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.timezone}</span>
          <select
            data-cy="settings-timezone"
            style={inputStyle}
            value={zone}
            disabled={busy === "identity"}
            onChange={(e) => saveIdentity({
              timezone: (e.target as HTMLSelectElement).value,
            })}
          >
            {(PICKER_TIMEZONES.includes(zone)
              ? PICKER_TIMEZONES
              : [zone, ...PICKER_TIMEZONES]).map((z) => (
                <option key={z} value={z}>
                  {timezoneLabel(langSignal.value === "es" ? "es" : "en", z)}
                </option>
              ))}
          </select>
          <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted)">
            {t.timezoneHint}
          </span>
        </label>
      </div>
    </EditPanel>
  );
}

/** REQ-346 — a zone's label in the UI language ("Eastern (New York)"); a
 *  zone with no label (one kept from an older pick) shows its IANA id */
function timezoneLabel(lang: Lang, id: string): string {
  const key = timezoneLabelKey(id);
  const label = tFor(lang, key);
  return label === key ? id : label;
}

/** AddressEditCard — editable mailing address (roadmap p.8). P-42: honors
 *  the page's "changes save as you go" promise — every edit autosaves
 *  (debounced on input, flushed on blur and on page-hide via keepalive).
 *  REQ-516: no explicit Save button — the panel's "Saving…" / "Saved ✓"
 *  status is the only feedback. Contract: [data-cy=settings-mailing-address];
 *  input order is part of it: street first, city second, then
 *  state/zip/country. */
function AddressEditCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const a = snapshot.address;
  const [street, setStreet] = useState(a?.street ?? "");
  const [city, setCity] = useState(a?.city ?? "");
  const [stateV, setStateV] = useState(a?.state ?? "");
  const [postal, setPostal] = useState(a?.postal ?? "");
  const [country, setCountry] = useState(a?.country ?? "US");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const t = tr(langSignal.value === "es");

  // Latest field values + dirty flag, readable from timers/unload handlers.
  const pendingRef = useRef<Record<string, string> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function payload(patch: Partial<Record<string, string>> = {}) {
    return {
      street: (patch.street ?? street).trim(),
      city: (patch.city ?? city).trim(),
      state: (patch.state ?? stateV).trim(),
      postal: (patch.postal ?? postal).trim(),
      country: (patch.country ?? country).trim(),
    };
  }

  /** Debounced instant-save: keepalive PUT so a save racing a navigation
   *  still lands. Inputs are never disabled by it — typing wins. */
  function queueAutosave(next: Record<string, string>) {
    pendingRef.current = next;
    setSaved(false);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => flushAutosave(), 350);
  }
  /** REQ-861 — a picked suggestion fills street, city, state and ZIP and
   *  autosaves the whole address. */
  function pickAddress(sug: AddressSuggestion) {
    const p = addressPick(sug);
    setStreet(p.street);
    setCity(p.city);
    setStateV(p.state);
    setPostal(p.postal);
    queueAutosave(payload(p));
  }
  function flushAutosave() {
    const body = pendingRef.current;
    if (!body) return;
    pendingRef.current = null;
    clearTimeout(timerRef.current);
    setBusy(true);
    setErr(null);
    putKeepalive("/profile/address", body)
      .then(async (r) => {
        if (!r.ok) throw new Error(t.saveFailed);
        const next = await r.json().catch(() => null);
        if (next) onSaved({ address: next });
        setSaved(true);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : t.saveFailed))
      .finally(() => setBusy(false));
  }
  useEffect(() => {
    // Page unloading (navigation away) — fire any pending save NOW; the
    // keepalive fetch outlives the document.
    const onHide = () => {
      const body = pendingRef.current;
      if (!body) return;
      pendingRef.current = null;
      putKeepalive("/profile/address", body).catch(() => {/* best-effort */});
    };
    addEventListener("pagehide", onHide);
    return () => {
      removeEventListener("pagehide", onHide);
      onHide();
    };
  }, []);

  return (
    <EditPanel
      title={t.mailingAddress}
      id={SETTINGS_ANCHORS.address}
      busy={busy}
      err={err}
      saved={saved}
      saving={t.saving}
      savedLabel={t.saved}
      dataCy="settings-mailing-address"
    >
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
        <label style="display:block;grid-column:1 / -1">
          <span style={labelStyle}>{t.street}</span>
          {
            /* REQ-861 — the same street autocomplete as onboarding and the
              New customer modal; the typed text is always the first row */
          }
          <AddressAutocomplete
            id="settings-street"
            data-cy="settings-street"
            label={t.street}
            useTypedLabel={tFor(langSignal.value, "welcome.address.useTyped")}
            lang={langSignal.value}
            value={street}
            placeholder={t.phStreet}
            inputStyle={inputStyle}
            onInput={(v) => {
              setStreet(v);
              queueAutosave(payload({ street: v }));
            }}
            onPick={pickAddress}
            onBlur={flushAutosave}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{t.city}</span>
          <input
            type="text"
            style={inputStyle}
            value={city}
            onInput={(e) => {
              const v = (e.target as HTMLInputElement).value;
              setCity(v);
              queueAutosave(payload({ city: v }));
            }}
            onBlur={flushAutosave}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{t.state}</span>
          <input
            type="text"
            style={inputStyle}
            value={stateV}
            maxLength={2}
            placeholder={t.phState}
            onInput={(e) => {
              const v = (e.target as HTMLInputElement).value.toUpperCase();
              setStateV(v);
              queueAutosave(payload({ state: v }));
            }}
            onBlur={flushAutosave}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{t.zip}</span>
          <input
            type="text"
            style={inputStyle}
            value={postal}
            onInput={(e) => {
              const v = (e.target as HTMLInputElement).value;
              setPostal(v);
              queueAutosave(payload({ postal: v }));
            }}
            onBlur={flushAutosave}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{t.country}</span>
          <input
            type="text"
            style={inputStyle}
            value={country}
            onInput={(e) => {
              const v = (e.target as HTMLInputElement).value;
              setCountry(v);
              queueAutosave(payload({ country: v }));
            }}
            onBlur={flushAutosave}
          />
        </label>
      </div>
    </EditPanel>
  );
}

/** InsuranceEditCard — provider/policy/coverage/expiry + file upload (roadmap p.2). */
function InsuranceEditCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const ins = snapshot.insurance;
  const [provider, setProvider] = useState(ins?.provider ?? "");
  const [policy, setPolicy] = useState(ins?.policyNumber ?? "");
  const [coverage, setCoverage] = useState(
    ins?.coverageCents != null ? String(ins.coverageCents / 100) : "",
  );
  const [expires, setExpires] = useState(ins?.expiresAt ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  /** Original name of the certificate uploaded THIS session — the backend
   *  insurance record only stores insuranceFileId, so the human-readable
   *  name lives in island state (from the POST /files FileRecord). */
  const [fileName, setFileName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const t = tr(langSignal.value === "es");

  async function save(patch: Record<string, unknown>): Promise<boolean> {
    setBusy("fields");
    setErr(null);
    setSaved(false);
    try {
      const next = await profileClient.updateInsurance(patch);
      onSaved({ insurance: next });
      setSaved(true);
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.saveFailed);
      return false;
    } finally {
      setBusy(null);
    }
  }
  async function onFilePick(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    setBusy("file");
    setErr(null);
    try {
      const rec = await filesClient.uploadBlob(file, file.name);
      if (await save({ insuranceFileId: rec.id })) setFileName(rec.filename);
    } catch (ex) {
      setErr(uploadErrorMessage(ex, t.uploadTooLarge, t.uploadFailed));
    } finally {
      setBusy(null);
    }
  }

  return (
    <EditPanel
      title={t.insurance}
      id={SETTINGS_ANCHORS.insurance}
      busy={!!busy}
      err={err}
      saved={saved}
      saving={t.saving}
      savedLabel={t.saved}
    >
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
        <label style="display:block">
          <span style={labelStyle}>{t.provider}</span>
          <input
            type="text"
            style={inputStyle}
            value={provider}
            disabled={!!busy}
            onInput={(e) => setProvider((e.target as HTMLInputElement).value)}
            onBlur={() => {
              if (provider.trim() === (ins?.provider ?? "")) return;
              // REQ-503 (demo m62): "!!!" is not an insurer
              const bad = insurerError(provider);
              if (bad) return setErr(tFor(langSignal.value, bad));
              save({ provider: provider.trim() });
            }}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{t.policyNumber}</span>
          <input
            type="text"
            style={inputStyle}
            value={policy}
            disabled={!!busy}
            onInput={(e) => setPolicy((e.target as HTMLInputElement).value)}
            onBlur={() => {
              if (policy.trim() === (ins?.policyNumber ?? "")) return;
              // REQ-503 (demo m62): letters, digits and dashes, up to 40
              const bad = policyNumberError(policy);
              if (bad) return setErr(tFor(langSignal.value, bad));
              save({ policyNumber: policy.trim() });
            }}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{t.coverage}</span>
          <input
            type="number"
            min="0"
            step="1000"
            style={inputStyle}
            value={coverage}
            disabled={!!busy}
            placeholder={t.phCoverage}
            onInput={(e) => setCoverage((e.target as HTMLInputElement).value)}
            onBlur={() => {
              const cents = coverage.trim() === ""
                ? undefined
                : Math.round(Number(coverage) * 100);
              if (cents !== ins?.coverageCents && !Number.isNaN(cents)) {
                save({
                  coverageCents: cents,
                });
              }
            }}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{t.expires}</span>
          <input
            type="date"
            style={inputStyle}
            value={expires ? expires.slice(0, 10) : ""}
            disabled={!!busy}
            onInput={(e) => setExpires((e.target as HTMLInputElement).value)}
            onBlur={() =>
              expires.slice(0, 10) !== (ins?.expiresAt ?? "").slice(0, 10) &&
              save({ expiresAt: expires })}
          />
        </label>
      </div>
      <div
        data-cy="settings-insurance-upload"
        style="margin-top:14px;display:flex;align-items:center;gap:12px"
      >
        <button
          type="button"
          disabled={busy === "file"}
          onClick={() => fileRef.current?.click()}
          style={btnSecondary}
        >
          {busy === "file"
            ? t.uploading
            : ins?.insuranceFileId
            ? t.replaceCert
            : t.uploadCert}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,image/*"
          aria-label={t.ariaInsuranceCertFile}
          style="display:none"
          onChange={onFilePick}
        />
        <span style="font-size:12px;color:var(--fg-muted)">
          {fileName
            ? `${t.certOnFile} · ${fileName}`
            : ins?.insuranceFileId
            ? `${t.certOnFile}${
              ins.insuranceUploadedAt
                ? ` · ${ins.insuranceUploadedAt.slice(0, 10)}`
                : ""
            }`
            : t.certHint}
        </span>
      </div>
    </EditPanel>
  );
}

/** TaxEditCard — TIN entry + W-9 upload (roadmap p.2). The raw TIN never
 *  comes back from the server; we show the masked value it returns. */
function TaxEditCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const tax = snapshot.tax;
  const [tin, setTin] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  /** Original name of the W-9 uploaded THIS session — the tax record only
   *  stores w9FileId, so the readable name lives in island state. */
  const [fileName, setFileName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const t = tr(langSignal.value === "es");

  async function save(patch: Record<string, unknown>): Promise<boolean> {
    setBusy("save");
    setErr(null);
    setSaved(false);
    try {
      const next = await profileClient.updateTax(patch);
      onSaved({ tax: next });
      setSaved(true);
      setTin("");
      return true;
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.saveFailed);
      return false;
    } finally {
      setBusy(null);
    }
  }
  async function onFilePick(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    setBusy("file");
    setErr(null);
    try {
      const rec = await filesClient.uploadBlob(file, file.name);
      if (await save({ w9FileId: rec.id })) setFileName(rec.filename);
    } catch (ex) {
      setErr(uploadErrorMessage(ex, t.uploadTooLarge, t.uploadFailed));
    } finally {
      setBusy(null);
    }
  }

  return (
    <EditPanel
      title={t.tax}
      busy={!!busy}
      err={err}
      saved={saved}
      saving={t.saving}
      savedLabel={t.saved}
    >
      <div style="display:grid;grid-template-columns:1fr;gap:12px">
        <label style="display:block">
          <span style={labelStyle}>
            {t.tinLabel}{" "}
            {tax?.tinMasked ? `(${t.onFile}: ${tax.tinMasked})` : ""}
          </span>
          <input
            type="text"
            style={inputStyle}
            value={tin}
            disabled={!!busy}
            placeholder={tax?.tinMasked ? t.enterToReplace : t.phTin}
            onInput={(e) => setTin((e.target as HTMLInputElement).value)}
            onBlur={() => tin.trim() && save({ tin: tin.trim() })}
          />
        </label>
      </div>
      <div
        data-cy="settings-w9-upload"
        style="margin-top:14px;display:flex;align-items:center;gap:12px"
      >
        <button
          type="button"
          disabled={busy === "file"}
          onClick={() => fileRef.current?.click()}
          style={btnSecondary}
        >
          {busy === "file"
            ? t.uploading
            : tax?.w9FileId
            ? t.replaceW9
            : t.uploadW9}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,image/*"
          aria-label={t.ariaW9File}
          style="display:none"
          onChange={onFilePick}
        />
        <span style="font-size:12px;color:var(--fg-muted)">
          {fileName
            ? `${t.uploaded} · ${fileName}`
            : tax?.w9UploadedAt
            ? `${t.uploaded} ${tax.w9UploadedAt.slice(0, 10)}`
            : t.w9Hint}
        </span>
      </div>
    </EditPanel>
  );
}

// REQ-620 (cycle 4, p4-p6b): the rows are the shared payment-method catalogue
// (shared/identity/payment-methods.ts) — the same list, order and labels the
// onboarding wizard's payment step renders. labelKey / placeholderKey are i18n
// KEYS (resolved per-language at render).

interface PayState {
  enabled: boolean;
  value: string;
  confirm: string;
  /** REQ-782 — the card row's card pay link ("" when none) */
  url?: string;
}

/** PaymentsEditCard — enable/disable each method + enter the handle with a
 *  retype-to-confirm guard (roadmap p.3). Saves the whole acceptedPaymentMethods
 *  object so the shallow-merge backend keeps untouched methods intact. */
function PaymentsEditCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const apm = snapshot.identity?.acceptedPaymentMethods ?? {};
  const init: Record<string, PayState> = {};
  for (const r of PAYMENT_METHOD_CATALOG) {
    const cur = (apm as Record<
      string,
      {
        enabled?: boolean;
        handle?: string;
        cashtag?: string;
        mailTo?: string;
        instructions?: string;
        url?: string;
      }
    >)[r.id];
    const val = r.handleField ? (cur?.[r.handleField] ?? "") : "";
    init[r.id] = { enabled: !!cur?.enabled, value: val, confirm: val };
    if (r.id === "card") init[r.id].url = cur?.url ?? "";
  }
  const [rows, setRows] = useState<Record<string, PayState>>(init);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const t = tr(langSignal.value === "es");
  // Latest rows, readable synchronously from blur handlers (P-42 autosave).
  const rowsRef = useRef<Record<string, PayState>>(rows);
  rowsRef.current = rows;

  /** Patch one row; `saveNow` persists the merged state immediately (the
   *  instant-save path for checkbox toggles). */
  function patchRow(key: string, next: Partial<PayState>, saveNow = false) {
    const merged = {
      ...rowsRef.current,
      [key]: { ...rowsRef.current[key], ...next },
    };
    rowsRef.current = merged;
    setSaved(false);
    setRows(merged);
    if (saveNow) autosave(merged);
  }

  const mismatch = (r: PaymentMethodDef) => {
    const st = rows[r.id];
    return st.enabled && r.handleField !== null && st.value.trim() !== "" &&
      st.confirm.trim() !== "" && st.value.trim() !== st.confirm.trim();
  };

  /** Build the full acceptedPaymentMethods patch from a rows snapshot,
   *  preserving methods this card doesn't render (e.g. `other`). */
  function buildPatch(
    cur: Record<string, PayState>,
  ): Record<string, Record<string, unknown>> {
    const apmPatch: Record<string, Record<string, unknown>> = {
      ...(apm as Record<string, Record<string, unknown>>),
    };
    for (const r of PAYMENT_METHOD_CATALOG) {
      const st = cur[r.id];
      const entry: Record<string, unknown> = { enabled: st.enabled };
      if (r.handleField) entry[r.handleField] = st.value.trim();
      // REQ-782 — the card pay link: REQ-808 edits it in Card payments → Custom button, so
      // this card keeps whatever is stored (never a stale copy of its own)
      if (r.id === "card") {
        const storedUrl = (apm as { card?: { url?: string } }).card?.url;
        if (storedUrl !== undefined) entry.url = storedUrl;
      }
      apmPatch[r.id] = entry;
    }
    return apmPatch;
  }

  /** REQ-1219 — Venmo is on and what is typed names no one a customer could pay (a
   *  business name, a short number, a QR share link): not an @username, a phone or an email. */
  const venmoBad = (cur: Record<string, PayState>): boolean => {
    const st = cur.venmo;
    return !!st && st.enabled && st.value.trim() !== "" &&
      venmoRecipient(st.value) === null;
  };

  /** Every enabled required-handle method is complete + confirmed — the gate
   *  for a SILENT instant-save (incomplete rows wait for the explicit Save,
   *  which surfaces the validation copy). */
  function autosaveReady(cur: Record<string, PayState>): boolean {
    if (venmoBad(cur)) return false; // REQ-1219: never save a Venmo no one can pay
    return PAYMENT_METHOD_CATALOG.every((r) => {
      const st = cur[r.id];
      if (!st.enabled || r.handleField === null || r.optional) return true;
      return st.value.trim() !== "" && st.value.trim() === st.confirm.trim();
    });
  }

  /** P-42 instant-save: persist the toggles/handles the moment they change
   *  (keepalive so a save racing a navigation still lands). */
  function autosave(cur: Record<string, PayState>) {
    if (!autosaveReady(cur)) return;
    setErr(null);
    setBusy(true);
    putKeepalive("/profile/identity", {
      acceptedPaymentMethods: buildPatch(cur),
    })
      .then(async (r) => {
        if (!r.ok) throw new Error(t.saveFailed);
        const id = await r.json().catch(() => null);
        if (id) {
          onSaved({
            identity: {
              ...(snapshot.identity ?? {} as never),
              ...id,
            } as typeof snapshot.identity,
          });
        }
        setSaved(true);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : t.saveFailed))
      .finally(() => setBusy(false));
  }

  async function save() {
    // Validate every enabled handle-bearing method has a matching confirm.
    for (const r of PAYMENT_METHOD_CATALOG) {
      const st = rows[r.id];
      if (!st.enabled || r.handleField === null) continue;
      // Optional fields (check's mailing address) may be left blank.
      if (r.optional) continue;
      const label = tFor(lang, r.labelKey);
      if (st.value.trim() === "") {
        setErr(t.enterHandle(label));
        return;
      }
      if (st.value.trim() !== st.confirm.trim()) {
        setErr(t.handleMismatch(label));
        return;
      }
    }
    if (venmoBad(rows)) {
      setErr(tFor(lang, "settings.pay.venmoInvalid"));
      return;
    }
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const id = await profileClient.updateIdentity({
        acceptedPaymentMethods: buildPatch(rows),
      });
      onSaved({
        identity: {
          ...(snapshot.identity ?? {} as never),
          ...id,
        } as typeof snapshot.identity,
      });
      setSaved(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.saveFailed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditPanel
      title={t.payments}
      id={SETTINGS_ANCHORS.payment}
      busy={busy}
      err={err}
      saved={saved}
      saving={t.saving}
      savedLabel={t.saved}
    >
      <p style="margin:0 0 14px;font-size:13px;color:var(--fg-muted, #6b7560)">
        {t.paymentsIntro}
      </p>
      <div style="display:flex;flex-direction:column;gap:12px">
        {PAYMENT_METHOD_CATALOG.map((r) => {
          const st = rows[r.id];
          const bad = mismatch(r);
          const label = tFor(lang, r.labelKey);
          const placeholder = r.placeholderKey
            ? tFor(lang, r.placeholderKey)
            : "";
          return (
            <div
              key={r.id}
              data-pay-method={r.id}
              style={`border:1px solid ${
                st.enabled
                  ? "var(--brand-green,#519843)"
                  : "var(--border,#d8dcd5)"
              };border-radius:10px;padding:12px 14px;background:#fff`}
            >
              <label style="display:flex;align-items:center;gap:10px;cursor:pointer">
                <input
                  type="checkbox"
                  checked={st.enabled}
                  onChange={(e) =>
                    // P-42: a toggle IS the edit — persist it instantly.
                    patchRow(r.id, {
                      enabled: (e.target as HTMLInputElement).checked,
                    }, true)}
                />
                <span style="font-weight:700;font-size:14px;color:var(--fg)">
                  {label}
                </span>
              </label>
              {st.enabled && r.handleField !== null && (
                <div style="margin-top:10px;display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px">
                  <label style="display:block">
                    <span style={labelStyle}>
                      {r.handleField === "instructions"
                        ? t.instructionsOptional
                        : r.optional
                        ? t.mailingOptional
                        : t.yourHandle}
                    </span>
                    <input
                      type="text"
                      style={inputStyle}
                      value={st.value}
                      placeholder={placeholder}
                      onInput={(e) =>
                        patchRow(r.id, {
                          value: (e.target as HTMLInputElement).value,
                        })}
                      onBlur={() => autosave(rowsRef.current)}
                    />
                  </label>
                  {!r.optional && (
                    <label style="display:block">
                      <span style={labelStyle}>{t.retypeConfirm}</span>
                      <input
                        type="text"
                        style={`${inputStyle}${
                          bad ? ";border-color:#a83b3b" : ""
                        }`}
                        value={st.confirm}
                        placeholder={placeholder}
                        onInput={(e) =>
                          patchRow(r.id, {
                            confirm: (e.target as HTMLInputElement).value,
                          })}
                        onBlur={() => autosave(rowsRef.current)}
                      />
                    </label>
                  )}
                  {bad && (
                    <div style="grid-column:1 / -1;color:#a83b3b;font-size:12px">
                      {t.noMatch}
                    </div>
                  )}
                  {
                    /* REQ-1219 — a confirmed Venmo that names no one: say what a Venmo is */
                  }
                  {r.id === "venmo" && !bad && venmoBad(rows) &&
                    st.confirm.trim() !== "" && (
                    <div
                      data-cy="pay-venmo-invalid"
                      role="alert"
                      style="grid-column:1 / -1;color:#a83b3b;font-size:12px;line-height:1.45"
                    >
                      {tFor(lang, "settings.pay.venmoInvalid")}
                    </div>
                  )}
                </div>
              )}
              {
                /* REQ-808 — the card payment link (REQ-782) moved to Card payments → Custom
                button; the card row says where it went */
              }
              {st.enabled && r.id === "card" && (
                <p
                  data-cy="pay-card-url-moved"
                  style="margin:10px 0 0;font-size:12.5px;line-height:1.5;color:var(--fg-muted, #6b7560)"
                >
                  {tFor(lang, "settings.cardTabs.linkMoved")}{" "}
                  <a
                    href={`#${CARD_TAB_ANCHOR.link}`}
                    style="color:var(--brand-teal,#144852);font-weight:700"
                  >
                    {tFor(lang, "settings.cardTabs.linkMovedCta")}
                  </a>
                </p>
              )}
            </div>
          );
        })}
      </div>
      <div style="margin-top:16px">
        <button type="button" style={btnPrimary} disabled={busy} onClick={save}>
          {busy ? t.saving : t.savePayments}
        </button>
      </div>
    </EditPanel>
  );
}

/** PayLinksCard (REQ-630) — "Other payment links": any other way the business gets paid online
 *  (Extra Pay, Square, a bank portal), by name + https URL. Each becomes an outlined button on the
 *  invoice page and a row in the invoice email. Saves the whole acceptedPaymentMethods object with
 *  the new list, so the methods above are untouched. */
function PayLinksCard(
  { snapshot, onSaved, embedded }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
    /** REQ-808: drawn in the Custom button tab of the card payments section */
    embedded?: boolean;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const links = snapshot.identity?.acceptedPaymentMethods?.links ?? [];
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // REQ-1255: one row open for editing at a time — its name and URL in place
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState({ name: "", url: "" });
  const [editErr, setEditErr] = useState<string | null>(null);

  function openEdit(l: { id: string; name: string; url: string }) {
    setEditId(l.id);
    setDraft({ name: l.name, url: l.url });
    setEditErr(null);
    setErr(null);
  }

  async function saveEdit(id: string) {
    // the same rules as Add link, said in the row; nothing is sent when they fail
    const key = payLinkEditError(links, id, draft);
    if (key) {
      setEditErr(tFor(lang, key));
      return;
    }
    if (await persist(replacePayLink(links, id, draft))) {
      setEditId(null);
      setEditErr(null);
    }
  }

  async function persist(next: Array<Record<string, unknown>>) {
    const checked = checkPayLinks(next);
    if (!checked.ok) {
      setErr(tFor(lang, `settings.payLinks.err.${checked.reason}`));
      return false;
    }
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const id = await profileClient.updateIdentity({
        acceptedPaymentMethods: {
          ...(snapshot.identity?.acceptedPaymentMethods ?? {}),
          links: checked.links,
        },
      });
      onSaved({
        identity: {
          ...(snapshot.identity ?? {} as never),
          ...id,
        } as typeof snapshot.identity,
      });
      setSaved(true);
      return true;
    } catch (e) {
      const code = e instanceof ApiError && e.body && typeof e.body === "object"
        ? String((e.body as { error?: string }).error ?? "")
        : "";
      setErr(
        code.startsWith("pay_link_")
          ? tFor(
            lang,
            `settings.payLinks.err.${code.slice("pay_link_".length)}`,
          )
          : tFor(lang, "settings.payLinks.err.failed"),
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const ok = await persist([
      ...links,
      { name: name.trim(), url: url.trim() },
    ]);
    if (ok) {
      setName("");
      setUrl("");
    }
  }

  return (
    <EditPanel
      title={tFor(lang, "settings.payLinks")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.payLinks.saving")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="pay-links-card"
      embedded={embedded}
      subtitle={embedded}
    >
      <p style="margin:0 0 14px;font-size:13px;color:var(--fg-muted, #6b7560)">
        {tFor(lang, "settings.payLinks.intro")}
      </p>
      {links.length
        ? (
          <ul style="list-style:none;margin:0 0 14px;padding:0;display:grid;gap:8px">
            {links.map((l) => (
              <li
                key={l.id}
                data-cy={`pay-link-row-${l.id}`}
                style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;border:1px solid var(--brand-green,#519843);border-radius:10px;padding:10px 12px;background:#fff"
              >
                {editId === l.id
                  ? (
                    // REQ-1255: the link's name and URL in place — Save (the one primary), Cancel (ghost)
                    <div style="flex:1 1 100%;min-width:0;display:grid;gap:10px">
                      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px">
                        <label style="display:block;min-width:0">
                          <span style={labelStyle}>
                            {tFor(lang, "settings.payLinks.name")}
                          </span>
                          <input
                            type="text"
                            style={inputStyle}
                            value={draft.name}
                            maxLength={40}
                            data-cy={`pay-link-edit-name-${l.id}`}
                            onInput={(e) => {
                              setEditErr(null);
                              setDraft({
                                ...draft,
                                name: (e.target as HTMLInputElement).value,
                              });
                            }}
                          />
                        </label>
                        <label style="display:block;min-width:0">
                          <span style={labelStyle}>
                            {tFor(lang, "settings.payLinks.url")}
                          </span>
                          <input
                            type="url"
                            inputMode="url"
                            style={inputStyle}
                            value={draft.url}
                            autocomplete="off"
                            spellcheck={false}
                            data-cy={`pay-link-edit-url-${l.id}`}
                            onInput={(e) => {
                              setEditErr(null);
                              setDraft({
                                ...draft,
                                url: (e.target as HTMLInputElement).value,
                              });
                            }}
                          />
                        </label>
                      </div>
                      {editErr
                        ? (
                          <span
                            role="alert"
                            data-cy={`pay-link-edit-err-${l.id}`}
                            style="font-size:12px;color:#a83b3b"
                          >
                            {editErr}
                          </span>
                        )
                        : null}
                      <div style="display:flex;flex-wrap:wrap;gap:8px">
                        <button
                          type="button"
                          style={btnPrimary}
                          disabled={busy}
                          data-cy={`pay-link-edit-save-${l.id}`}
                          onClick={() => saveEdit(l.id)}
                        >
                          {tFor(lang, "settings.payLinks.save")}
                        </button>
                        <button
                          type="button"
                          style="padding:8px 14px;border-radius:8px;border:0;background:transparent;color:var(--fg-muted);cursor:pointer;font:inherit;font-weight:600"
                          disabled={busy}
                          data-cy={`pay-link-edit-cancel-${l.id}`}
                          onClick={() => {
                            setEditId(null);
                            setEditErr(null);
                          }}
                        >
                          {tFor(lang, "settings.payLinks.cancel")}
                        </button>
                      </div>
                    </div>
                  )
                  : (
                    <>
                      <span style="flex:1 1 140px;min-width:0;display:grid">
                        <span style="font-weight:700;font-size:14px;color:var(--fg);overflow-wrap:anywhere">
                          {l.name}
                        </span>
                        <span style="font-size:12px;color:var(--fg-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                          {l.url}
                        </span>
                      </span>
                      <a
                        href={l.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style="flex:none;font-size:13px;font-weight:600;color:var(--fg-muted);text-decoration:none;padding:8px 6px"
                      >
                        {tFor(lang, "settings.payLinks.test")}
                      </a>
                      {/* REQ-1255: Edit on the row — no remove-and-add-again */}
                      <button
                        type="button"
                        style={`${btnSecondary};flex:none`}
                        disabled={busy}
                        data-cy={`pay-link-edit-${l.id}`}
                        onClick={() => openEdit(l)}
                      >
                        {tFor(lang, "settings.payLinks.edit")}
                      </button>
                      <button
                        type="button"
                        style={`${btnSecondary};flex:none`}
                        disabled={busy}
                        data-cy={`pay-link-remove-${l.id}`}
                        onClick={() =>
                          persist(links.filter((x) => x.id !== l.id))}
                      >
                        {tFor(lang, "settings.payLinks.remove")}
                      </button>
                    </>
                  )}
              </li>
            ))}
          </ul>
        )
        : (
          <p style="margin:0 0 14px;font-size:13px;color:var(--fg-muted)">
            {tFor(lang, "settings.payLinks.empty")}
          </p>
        )}
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px">
        <label style="display:block">
          <span style={labelStyle}>{tFor(lang, "settings.payLinks.name")}</span>
          <input
            type="text"
            style={inputStyle}
            value={name}
            maxLength={40}
            placeholder={tFor(lang, "settings.payLinks.namePh")}
            data-cy="pay-link-name"
            onInput={(e) => setName((e.target as HTMLInputElement).value)}
          />
        </label>
        <label style="display:block">
          <span style={labelStyle}>{tFor(lang, "settings.payLinks.url")}</span>
          <input
            type="url"
            inputMode="url"
            style={inputStyle}
            value={url}
            placeholder={tFor(lang, "settings.payLinks.urlPh")}
            autocomplete="off"
            spellcheck={false}
            data-cy="pay-link-url"
            onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
          />
        </label>
      </div>
      <div style="margin-top:12px">
        <button
          type="button"
          style={btnPrimary}
          disabled={busy || !name.trim() || !url.trim()}
          data-cy="pay-link-add"
          onClick={add}
        >
          {tFor(lang, "settings.payLinks.add")}
        </button>
      </div>
    </EditPanel>
  );
}

/** CardPaymentsCard (REQ-212) — the business's own Stripe. Paste the publishable and secret
 *  keys; the backend checks them against Stripe and seals the secret. The card shows the
 *  connection back (account, mode, the masked secret — never the secret), previews the merchant
 *  the customer sees on the card page (the business name and its logo), and says in one line
 *  that the money goes straight to the business's Stripe, never through DocuMonster. */
function CardPaymentsCard(
  { snapshot, embedded, onStatus, squareOn }: {
    snapshot: ProfileSnapshot;
    /** REQ-808: drawn in the Stripe tab of the card payments section */
    embedded?: boolean;
    /** REQ-808: tells the tabs whether Stripe is connected */
    onStatus?: (connected: boolean) => void;
    /** REQ-808: Square is connected — one provider at a time, say so instead of the form */
    squareOn?: boolean;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [status, setStatusRaw] = useState<StripeStatus | null>(null);
  const setStatus = (st: StripeStatus | null) => {
    setStatusRaw(st);
    onStatus?.(st?.connected === true); // REQ-808 (an unreadable status counts as off)
  };
  const [pk, setPk] = useState("");
  const [sk, setSk] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      stripeClient.status()
        .then((s) => alive && setStatus(s))
        .catch(() => alive && setStatus(null));
    load();
    // REQ-803 — re-read when the Square card connects or disconnects
    globalThis.addEventListener?.(CARD_PROVIDER_EVENT, load);
    return () => {
      alive = false;
      globalThis.removeEventListener?.(CARD_PROVIDER_EVENT, load);
    };
  }, []);

  function errorFor(e: unknown): string {
    const body = e instanceof ApiError && e.body && typeof e.body === "object"
      ? e.body as { error?: string; message?: string }
      : undefined;
    const code = body?.error ?? "";
    const known = [
      "publishable_invalid",
      "secret_invalid",
      "mode_mismatch",
      "fake_mismatch",
      "fake_key_refused",
      "stripe_rejected",
      "secrets_key_missing",
      "square_connected", // REQ-803 — one card provider at a time
    ];
    if (known.includes(code)) {
      return tFor(lang, `settings.stripe.err.${code}`, {
        message: body?.message ?? "",
      });
    }
    return tFor(lang, "settings.stripe.err.failed");
  }

  async function connect() {
    const pair = checkKeyPair(pk, sk);
    if (!pair.ok) {
      setErr(tFor(lang, `settings.stripe.err.${pair.reason}`));
      return;
    }
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const s = await stripeClient.connect(pk.trim(), sk.trim());
      setStatus(s);
      setPk("");
      setSk("");
      setSaved(true);
      announceCardProvider(); // REQ-803
    } catch (e) {
      setErr(errorFor(e));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      setStatus(await stripeClient.disconnect());
      setSaved(true);
      announceCardProvider(); // REQ-803
    } catch (e) {
      setErr(errorFor(e));
    } finally {
      setBusy(false);
    }
  }

  const merchantName = status?.merchant.name ||
    snapshot.identity?.businessName ||
    snapshot.identity?.legalName || snapshot.user?.name || "";
  const logoFileId = status?.merchant.logoFileId ??
    snapshot.identity?.logoFileId;
  const logoUrl = logoFileId ? `/api/files/${logoFileId}` : null;
  const connected = status?.connected === true ? status : null;

  return (
    <EditPanel
      title={tFor(lang, "settings.stripe")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.stripe.connecting")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="stripe-card"
      embedded={embedded}
    >
      <p style="margin:0 0 10px;font-size:13px;color:var(--fg-muted, #6b7560)">
        {tFor(lang, "settings.stripe.intro")}
      </p>
      <p style="margin:0 0 14px;font-size:13px;font-weight:700;color:var(--brand-green,#519843)">
        {tFor(lang, "settings.stripe.direct")}
      </p>

      {connected
        ? (
          <div
            data-cy="stripe-status"
            data-mode={connected.mode}
            style="border:1px solid var(--brand-green,#519843);border-radius:10px;padding:12px 14px;background:#fff;display:grid;gap:6px"
          >
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <span style="font-weight:800;font-size:14px;color:var(--brand-green,#519843)">
                <Icon
                  name="check"
                  size={14}
                  stroke-width={3}
                  style="vertical-align:-2px"
                />{" "}
                {tFor(lang, "settings.stripe.connected")}
              </span>
              <span style="font-weight:700;font-size:14px;color:var(--fg)">
                {connected.accountName}
              </span>
              <span
                style={`font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:3px 8px;border-radius:999px;background:${
                  connected.mode === "live"
                    ? "rgba(81,152,67,.12)"
                    : "rgba(255,170,40,.16)"
                };color:${connected.mode === "live" ? "#2f6b27" : "#a06800"}`}
              >
                {tFor(
                  lang,
                  connected.mode === "live"
                    ? "settings.stripe.liveMode"
                    : "settings.stripe.testMode",
                )}
              </span>
            </div>
            <div style="font-size:12.5px;color:var(--fg-muted);font-family:ui-monospace,Menlo,monospace">
              {connected.publishableKey} ·{" "}
              {maskSecret(connected.secretMasked) || connected.secretMasked}
            </div>
            {connected.mode === "test"
              ? (
                <div style="font-size:12px;color:#a06800">
                  {tFor(lang, "settings.stripe.testNote")}
                </div>
              )
              : null}
            <div>
              <button
                type="button"
                style={btnSecondary}
                disabled={busy}
                onClick={disconnect}
                data-cy="stripe-disconnect"
              >
                {tFor(lang, "settings.stripe.disconnect")}
              </button>
            </div>
            {/* REQ-1228 — the card fee on the business's own Stripe */}
            <CardFeeSection lang={lang} provider="stripe" />
          </div>
        )
        : squareOn
        ? (
          <p
            data-cy="stripe-square-on"
            style="margin:0;font-size:13px;color:var(--fg);background:rgba(20,72,82,.05);border-radius:10px;padding:12px 14px"
          >
            {tFor(lang, "settings.stripe.squareOn")}
          </p>
        )
        : (
          <div style="display:grid;gap:10px">
            <label style="display:block">
              <span style={labelStyle}>{tFor(lang, "settings.stripe.pk")}</span>
              <input
                type="text"
                style={inputStyle}
                value={pk}
                placeholder={tFor(lang, "settings.stripe.pkPh")}
                autocomplete="off"
                spellcheck={false}
                data-cy="stripe-pk"
                onInput={(e) => setPk((e.target as HTMLInputElement).value)}
              />
            </label>
            <label style="display:block">
              <span style={labelStyle}>{tFor(lang, "settings.stripe.sk")}</span>
              <input
                data-cy="stripe-sk"
                type="password"
                style={inputStyle}
                value={sk}
                placeholder={tFor(lang, "settings.stripe.skPh")}
                autocomplete="off"
                onInput={(e) => setSk((e.target as HTMLInputElement).value)}
              />
            </label>
            <div>
              <button
                type="button"
                style={btnPrimary}
                disabled={busy || !pk.trim() || !sk.trim()}
                onClick={connect}
                data-cy="stripe-connect"
              >
                {busy
                  ? tFor(lang, "settings.stripe.connecting")
                  : tFor(lang, "settings.stripe.connect")}
              </button>
            </div>
          </div>
        )}

      <div
        data-cy="stripe-merchant"
        style="margin-top:14px;border:1px dashed var(--border,#d8dcd5);border-radius:10px;padding:12px 14px;display:flex;align-items:center;gap:12px"
      >
        {logoUrl
          ? (
            <img
              src={logoUrl}
              alt=""
              data-cy="stripe-merchant-logo"
              style="width:44px;height:44px;object-fit:contain;border-radius:10px;background:#f4f6f5;padding:4px"
            />
          )
          : (
            <span
              aria-hidden="true"
              style="width:44px;height:44px;border-radius:10px;background:#144852;color:#fff;display:grid;place-items:center;font-size:18px"
            >
              <Icon name="receipt" size={20} />
            </span>
          )}
        <div>
          <div style="font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--fg-muted)">
            {tFor(lang, "settings.stripe.merchant")}
          </div>
          <div style="font-weight:700;font-size:15px;color:var(--fg)">
            {merchantName || "—"}
          </div>
          {!logoUrl
            ? (
              <div style="font-size:12px;color:var(--fg-muted)">
                {tFor(lang, "settings.stripe.noLogo")}
              </div>
            )
            : null}
        </div>
      </div>
    </EditPanel>
  );
}

/** CardFeeSection (REQ-1228) — "Add the 3% they got charged. charge it to the customer. with
 *  CC payments." A switch and a percent (0.1%–3% in tenths; 3% when first turned on), saved to
 *  /me/stripe/fee. The note says it plainly: credit cards only — never debit or prepaid — at
 *  most 3%, the business follows its state's surcharge rules.
 *
 *  REQ-1282 — the same section on the Square tab (`provider="square"`, saved to
 *  /me/square/fee). Square's card form is opened with the business's application id: read
 *  from its token, or — when Square will not say — asked for here. */
function CardFeeSection(
  { lang, provider }: { lang: Lang; provider: "stripe" | "square" },
) {
  const [fee, setFee] = useState<CardFeeView | null>(null);
  const [percent, setPercent] = useState("3");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // REQ-1282 — Square only: the application id, when the token would not say
  const [appId, setAppId] = useState("");
  const [askAppId, setAskAppId] = useState(false);

  useEffect(() => {
    let alive = true;
    const loaded = (f: CardFeeView, needsAppId: boolean) => {
      if (!alive) return;
      setFee(f);
      setPercent(percentLabel(f.percentTenths));
      setAskAppId(needsAppId);
    };
    (provider === "square"
      ? squareClient.fee().then((f) => loaded(f, f.enabled && !f.applicationId))
      : stripeClient.fee().then((f) => loaded(f, false)))
      .catch(() => alive && setFee(null));
    return () => {
      alive = false;
    };
  }, [provider]);

  function errorFor(e: unknown): string {
    const code = e instanceof ApiError && e.body && typeof e.body === "object"
      ? (e.body as { error?: string }).error ?? ""
      : "";
    if (code === "application_id_needed" || code === "application_id_invalid") {
      setAskAppId(true);
    }
    return [
        "too_high",
        "too_low",
        "not_tenth",
        "invalid",
        "application_id_needed",
        "application_id_invalid",
        "not_connected",
      ].includes(code)
      ? tFor(lang, `settings.cardFee.err.${code}`)
      : tFor(lang, "settings.cardFee.err.failed");
  }

  async function save(enabled: boolean, typed: string) {
    // the same rule the server applies, so a wrong percent is said before any request
    const check = parseCardFeeSetting({ enabled, percent: typed });
    if (!check.ok) {
      setErr(tFor(lang, `settings.cardFee.err.${check.reason}`));
      setSaved(false);
      return;
    }
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const f = provider === "square"
        ? await squareClient.setFee({
          enabled,
          percent: typed,
          ...(appId.trim() ? { applicationId: appId.trim() } : {}),
        })
        : await stripeClient.setFee({ enabled, percent: typed });
      setFee(f);
      setPercent(percentLabel(f.percentTenths));
      setAskAppId(false);
      setAppId("");
      setSaved(true);
    } catch (e) {
      setErr(errorFor(e));
    } finally {
      setBusy(false);
    }
  }

  if (!fee) return null;
  const check = parseCardFeeSetting({ enabled: true, percent });
  const example = check.ok
    ? 10000 + cardFeeCents(10000, check.setting.percentTenths)
    : null;
  return (
    <div
      data-cy="card-fee"
      data-provider={provider}
      style="margin-top:8px;border-top:1px solid var(--border,#d8dcd5);padding-top:12px;display:grid;gap:8px"
    >
      <label style="display:flex;align-items:center;gap:10px;cursor:pointer">
        <input
          type="checkbox"
          role="switch"
          data-cy="card-fee-toggle"
          checked={fee.enabled}
          disabled={busy}
          onChange={(e) =>
            save((e.target as HTMLInputElement).checked, percent)}
        />
        <span style="font-weight:700;font-size:13.5px;color:var(--fg)">
          {tFor(lang, "settings.cardFee.title")}
        </span>
      </label>
      {fee.enabled
        ? (
          <div style="display:flex;align-items:flex-end;gap:10px;flex-wrap:wrap">
            <label style="display:block;width:120px">
              <span style={labelStyle}>
                {tFor(lang, "settings.cardFee.percent")}
              </span>
              <input
                type="text"
                inputMode="decimal"
                style={inputStyle}
                value={percent}
                data-cy="card-fee-percent"
                aria-invalid={err ? "true" : "false"}
                onInput={(e) => {
                  setPercent((e.target as HTMLInputElement).value);
                  setSaved(false);
                }}
              />
            </label>
            <button
              type="button"
              style={btnSecondary}
              disabled={busy}
              data-cy="card-fee-save"
              onClick={() => save(true, percent)}
            >
              {tFor(lang, "settings.cardFee.save")}
            </button>
            {saved
              ? (
                <span
                  data-cy="card-fee-saved"
                  style="font-size:12.5px;font-weight:700;color:var(--brand-green,#519843);padding-bottom:9px"
                >
                  {tFor(lang, "settings.saved")}
                </span>
              )
              : null}
          </div>
        )
        : null}
      {
        /* REQ-1282 — Square would not say which application the token belongs to: the
          business pastes its Application ID, and the fee is turned on with it */
      }
      {provider === "square" && askAppId
        ? (
          <div
            data-cy="card-fee-app-id-wrap"
            style="display:grid;gap:6px;background:rgba(20,72,82,.05);border-radius:10px;padding:10px 12px"
          >
            <label style="display:block">
              <span style={labelStyle}>
                {tFor(lang, "settings.cardFee.appId")}
              </span>
              <input
                type="text"
                style={inputStyle}
                value={appId}
                data-cy="card-fee-app-id"
                placeholder={tFor(lang, "settings.cardFee.appIdPh")}
                autocomplete="off"
                spellcheck={false}
                onInput={(e) => setAppId((e.target as HTMLInputElement).value)}
              />
            </label>
            <p style="margin:0;font-size:12px;line-height:1.5;color:var(--fg-muted,#6b7560)">
              {tFor(lang, "settings.cardFee.appIdHint")}
            </p>
            <div>
              <button
                type="button"
                style={btnSecondary}
                disabled={busy || !appId.trim()}
                data-cy="card-fee-app-id-save"
                onClick={() => save(true, percent)}
              >
                {tFor(lang, "settings.cardFee.save")}
              </button>
            </div>
          </div>
        )
        : null}
      {err
        ? (
          <p
            role="alert"
            data-cy="card-fee-error"
            style="margin:0;font-size:12.5px;font-weight:700;color:#b3261e"
          >
            {err}
          </p>
        )
        : null}
      {fee.enabled && example !== null
        ? (
          <p
            data-cy="card-fee-example"
            style="margin:0;font-size:12.5px;color:var(--fg)"
          >
            {tFor(lang, "settings.cardFee.example", {
              total: fmtMoneyExact(example),
            })}
          </p>
        )
        : null}
      <p
        data-cy="card-fee-note"
        style="margin:0;font-size:12px;line-height:1.5;color:var(--fg-muted,#6b7560)"
      >
        {tFor(lang, "settings.cardFee.note")} {tFor(
          lang,
          provider === "square"
            ? "settings.cardFee.squareNote"
            : "settings.cardFee.stripeOnly",
        )}
      </p>
    </div>
  );
}

/** SquarePaymentsCard (REQ-803) — the business's OWN Square, the way CardPaymentsCard connects
 *  its own Stripe. Paste the access token (Square Developer → your app → Credentials) and, if
 *  you take payments at more than one place, the location id (blank = the first active one);
 *  the backend checks the token with Square (which also tells production from sandbox) and
 *  seals it. The card shows the connection back (the seller, the location, the environment, the
 *  masked token — never the token), the same merchant preview as Stripe's, and the one line that
 *  the money goes straight to the business's Square. One card provider at a time: while Stripe
 *  is connected the form is put away with a note. */
function SquarePaymentsCard(
  { snapshot, embedded, onStatus }: {
    snapshot: ProfileSnapshot;
    /** REQ-808: drawn in the Square tab of the card payments section */
    embedded?: boolean;
    /** REQ-808: tells the tabs whether Square is connected */
    onStatus?: (connected: boolean) => void;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [status, setStatusRaw] = useState<SquareStatus | null>(null);
  const setStatus = (st: SquareStatus | null) => {
    setStatusRaw(st);
    onStatus?.(st?.connected === true); // REQ-808 (an unreadable status counts as off)
  };
  const [token, setToken] = useState("");
  const [location, setLocation] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      squareClient.status()
        .then((s) => alive && setStatus(s))
        .catch(() => alive && setStatus(null));
    load();
    globalThis.addEventListener?.(CARD_PROVIDER_EVENT, load);
    return () => {
      alive = false;
      globalThis.removeEventListener?.(CARD_PROVIDER_EVENT, load);
    };
  }, []);

  function errorFor(e: unknown): string {
    const body = e instanceof ApiError && e.body && typeof e.body === "object"
      ? e.body as { error?: string; message?: string }
      : undefined;
    const code = body?.error ?? "";
    const known = [
      "token_invalid",
      "app_id_not_token",
      "square_rejected",
      "location_not_found",
      "no_location",
      "currency_unsupported",
      "fake_token_refused",
      "stripe_connected",
      "secrets_key_missing",
    ];
    if (known.includes(code)) {
      return tFor(lang, `settings.square.err.${code}`, {
        message: body?.message ?? "",
      });
    }
    return tFor(lang, "settings.square.err.failed");
  }

  async function connect() {
    const info = squareTokenInfo(token);
    if (!info.ok) {
      setErr(tFor(lang, `settings.square.err.${info.reason}`));
      return;
    }
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const s = await squareClient.connect(token.trim(), location.trim());
      setStatus(s);
      setToken("");
      setLocation("");
      setSaved(true);
      announceCardProvider();
    } catch (e) {
      setErr(errorFor(e));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      setStatus(await squareClient.disconnect());
      setSaved(true);
      announceCardProvider();
    } catch (e) {
      setErr(errorFor(e));
    } finally {
      setBusy(false);
    }
  }

  const merchantName = status?.merchant.name ||
    snapshot.identity?.businessName ||
    snapshot.identity?.legalName || snapshot.user?.name || "";
  const logoFileId = status?.merchant.logoFileId ??
    snapshot.identity?.logoFileId;
  const logoUrl = logoFileId ? `/api/files/${logoFileId}` : null;
  const connected = status?.connected === true ? status : null;
  const stripeOn = status?.connected === false &&
    status.otherProvider === "stripe";

  return (
    <EditPanel
      title={tFor(lang, "settings.square")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.square.connecting")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="square-card"
      embedded={embedded}
    >
      <p style="margin:0 0 10px;font-size:13px;color:var(--fg-muted, #6b7560)">
        {tFor(lang, "settings.square.intro")}
      </p>
      <p style="margin:0 0 14px;font-size:13px;font-weight:700;color:var(--brand-green,#519843)">
        {tFor(lang, "settings.square.direct")}
      </p>

      {connected
        ? (
          <div
            data-cy="square-status"
            data-environment={connected.environment}
            style="border:1px solid var(--brand-green,#519843);border-radius:10px;padding:12px 14px;background:#fff;display:grid;gap:6px"
          >
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <span style="font-weight:800;font-size:14px;color:var(--brand-green,#519843)">
                <Icon
                  name="check"
                  size={14}
                  stroke-width={3}
                  style="vertical-align:-2px"
                />{" "}
                {tFor(lang, "settings.square.connected")}
              </span>
              <span style="font-weight:700;font-size:14px;color:var(--fg)">
                {connected.sellerName}
              </span>
              <span
                style={`font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:3px 8px;border-radius:999px;background:${
                  connected.environment === "production"
                    ? "rgba(81,152,67,.12)"
                    : "rgba(255,170,40,.16)"
                };color:${
                  connected.environment === "production" ? "#2f6b27" : "#a06800"
                }`}
              >
                {tFor(
                  lang,
                  connected.environment === "production"
                    ? "settings.square.production"
                    : "settings.square.sandbox",
                )}
              </span>
            </div>
            <div style="font-size:13px;color:var(--fg)">
              {connected.locationName}
            </div>
            <div style="font-size:12.5px;color:var(--fg-muted);font-family:ui-monospace,Menlo,monospace">
              {connected.locationId} · {connected.tokenMasked}
            </div>
            {connected.environment === "sandbox"
              ? (
                <div style="font-size:12px;color:#a06800">
                  {tFor(lang, "settings.square.sandboxNote")}
                </div>
              )
              : null}
            <div>
              <button
                type="button"
                style={btnSecondary}
                disabled={busy}
                onClick={disconnect}
                data-cy="square-disconnect"
              >
                {tFor(lang, "settings.square.disconnect")}
              </button>
            </div>
            {/* REQ-1282 — the card fee on the business's own Square */}
            <CardFeeSection lang={lang} provider="square" />
          </div>
        )
        : stripeOn
        ? (
          <p
            data-cy="square-stripe-on"
            style="margin:0;font-size:13px;color:var(--fg);background:rgba(20,72,82,.05);border-radius:10px;padding:12px 14px"
          >
            {tFor(lang, "settings.square.stripeOn")}
          </p>
        )
        : (
          <div style="display:grid;gap:10px">
            <label style="display:block">
              <span style={labelStyle}>
                {tFor(lang, "settings.square.token")}
              </span>
              <input
                data-cy="square-token"
                type="password"
                style={inputStyle}
                value={token}
                placeholder={tFor(lang, "settings.square.tokenPh")}
                autocomplete="off"
                spellcheck={false}
                onInput={(e) => setToken((e.target as HTMLInputElement).value)}
              />
            </label>
            <label style="display:block">
              <span style={labelStyle}>
                {tFor(lang, "settings.square.location")}
              </span>
              <input
                data-cy="square-location"
                type="text"
                style={inputStyle}
                value={location}
                placeholder={tFor(lang, "settings.square.locationPh")}
                autocomplete="off"
                spellcheck={false}
                onInput={(e) =>
                  setLocation((e.target as HTMLInputElement).value)}
              />
            </label>
            <div>
              <button
                type="button"
                style={btnPrimary}
                disabled={busy || !token.trim()}
                onClick={connect}
                data-cy="square-connect"
              >
                {busy
                  ? tFor(lang, "settings.square.connecting")
                  : tFor(lang, "settings.square.connect")}
              </button>
            </div>
          </div>
        )}

      <div
        data-cy="square-merchant"
        style="margin-top:14px;border:1px dashed var(--border,#d8dcd5);border-radius:10px;padding:12px 14px;display:flex;align-items:center;gap:12px"
      >
        {logoUrl
          ? (
            <img
              src={logoUrl}
              alt=""
              style="width:44px;height:44px;object-fit:contain;border-radius:10px;background:#f4f6f5;padding:4px"
            />
          )
          : (
            <span
              aria-hidden="true"
              style="width:44px;height:44px;border-radius:10px;background:#144852;color:#fff;display:grid;place-items:center;font-size:18px"
            >
              <Icon name="receipt" size={20} />
            </span>
          )}
        <div>
          <div style="font-size:11px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--fg-muted)">
            {tFor(lang, "settings.square.merchant")}
          </div>
          <div style="font-weight:700;font-size:15px;color:var(--fg)">
            {merchantName || "—"}
          </div>
        </div>
      </div>
    </EditPanel>
  );
}

/** CardLinkPanel (REQ-808) — the "Custom button" tab: the business's own card payment page
 *  (REQ-782's card payment link, moved here from the Payments card's Credit card row). Saving a
 *  link turns Credit card on (the link rides on it, as it always did); Remove clears the link.
 *  https only (REQ-782). Saves on blur when valid, and with its Save button. While a gateway is
 *  connected, says the customer pays through it and the button waits (cardPayWay's order). */
function CardLinkPanel(
  { snapshot, onSaved, gateway }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
    gateway: { square: boolean; stripe: boolean };
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const apm = (snapshot.identity?.acceptedPaymentMethods ?? {}) as Record<
    string,
    Record<string, unknown> | undefined
  >;
  const stored = typeof apm.card?.url === "string" ? apm.card.url : "";
  const [url, setUrl] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const ok = checkCardPayUrl(url).ok;
  const note = customButtonNote(gateway);

  async function persist(next: string) {
    const checked = checkCardPayUrl(next);
    if (!checked.ok) {
      setErr(tFor(lang, "settings.pay.cardUrlErr"));
      return;
    }
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const card = { ...(apm.card ?? {}) } as Record<string, unknown>;
      card.url = checked.url ?? "";
      if (checked.url) card.enabled = true;
      const id = await profileClient.updateIdentity({
        acceptedPaymentMethods: {
          ...(snapshot.identity?.acceptedPaymentMethods ?? {}),
          card,
        } as never,
      });
      onSaved({
        identity: {
          ...(snapshot.identity ?? {} as never),
          ...id,
        } as typeof snapshot.identity,
      });
      setUrl(checked.url ?? "");
      setSaved(true);
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : tFor(lang, "settings.pay.cardUrlErr"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditPanel
      title={tFor(lang, "settings.pay.cardUrl")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.saving")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="card-link-panel"
      embedded
      subtitle
    >
      <p style="margin:0 0 12px;font-size:13px;color:var(--fg-muted, #6b7560)">
        {tFor(lang, "settings.cardTabs.linkIntro")}
      </p>
      {note
        ? (
          <p
            data-cy="pay-card-link-note"
            style="margin:0 0 12px;font-size:13px;color:var(--fg);background:rgba(20,72,82,.05);border-radius:10px;padding:12px 14px"
          >
            {tFor(
              lang,
              note === "behindSquare"
                ? "settings.cardTabs.linkBehindSquare"
                : "settings.cardTabs.linkBehindStripe",
            )}
          </p>
        )
        : null}
      <label style="display:block">
        <span style={labelStyle}>{tFor(lang, "settings.pay.cardUrl")}</span>
        <input
          type="url"
          inputMode="url"
          data-cy="pay-card-url"
          style={`${inputStyle}${ok ? "" : ";border-color:#a83b3b"}`}
          value={url}
          placeholder={tFor(lang, "settings.pay.cardUrlPh")}
          onInput={(e) => {
            setSaved(false);
            setUrl((e.target as HTMLInputElement).value);
          }}
          onBlur={() => {
            if (ok && url.trim() && url.trim() !== stored) persist(url);
          }}
        />
        <span
          data-cy="pay-card-url-hint"
          style="display:block;margin-top:6px;font-size:12px;line-height:1.5;color:var(--fg-muted, #6b7560)"
        >
          {ok
            ? tFor(lang, "settings.pay.cardUrlHint")
            : tFor(lang, "settings.pay.cardUrlErr")}
        </span>
      </label>
      <div style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap">
        <button
          type="button"
          style={btnPrimary}
          disabled={busy || !url.trim() || !ok}
          data-cy="pay-card-url-save"
          onClick={() => persist(url)}
        >
          {tFor(lang, "settings.cardTabs.linkSave")}
        </button>
        {stored
          ? (
            <button
              type="button"
              style={btnSecondary}
              disabled={busy}
              data-cy="pay-card-url-remove"
              onClick={() => persist("")}
            >
              {tFor(lang, "settings.cardTabs.linkRemove")}
            </button>
          )
          : null}
      </div>
    </EditPanel>
  );
}

/** CardPaymentsTabs (REQ-808) — Raphael: "make 3 tabs, one for square, one for stripe and one
 *  for custom button." One section, three WAI-ARIA tabs (tablist / tab / tabpanel, aria-selected,
 *  roving tabindex, arrows + Home / End). Each panel is that provider's existing setup — the
 *  Square card (REQ-803), the Stripe card (REQ-212), the card payment link (REQ-782) — all
 *  mounted, the inactive ones hidden. The Custom button tab also holds the "Other payment links"
 *  card (REQ-630), moved from its own place under the Stripe card. The tab that opens is the one the customer pays through
 *  (Stripe, else Square, else the custom button; Square when none) once both gateways have
 *  answered; a deep link (`#card-square|stripe|link`) opens its tab. Each tab is marked
 *  "Connected" / "On" when that one is set up. */
function CardPaymentsTabs(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [squareOn, setSquareOn] = useState<boolean | undefined>(undefined);
  const [stripeOn, setStripeOn] = useState<boolean | undefined>(undefined);
  const [picked, setPicked] = useState<CardTab | null>(() =>
    typeof location === "undefined" ? null : cardTabOfHash(location.hash)
  );
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  // the Custom button tab is set up when it has a card payment link or any payment link
  const projected = projectPayMethods(
    snapshot.identity?.acceptedPaymentMethods,
  );
  const linkOn = hasCardPayLink(projected) ||
    projected.some((m) => m.method === "link");
  const ready = squareOn !== undefined && stripeOn !== undefined;
  const active: CardTab = picked ??
    openingCardTab({
      square: !!squareOn,
      stripe: !!stripeOn,
      link: linkOn,
    });

  // the opening tab is decided once, when both gateways have answered — connecting or
  // disconnecting afterwards never moves the person off the tab they are on
  useEffect(() => {
    if (ready && picked === null) setPicked(active);
  }, [ready]);

  // a same-page link to a tab (the Payments card's "Custom button" pointer) selects it
  useEffect(() => {
    const onHash = () => {
      const t = cardTabOfHash(location.hash);
      if (!t) return;
      setPicked(t);
      tabRefs.current[t]?.scrollIntoView({ block: "center" });
      tabRefs.current[t]?.focus({ preventScroll: true });
    };
    globalThis.addEventListener?.("hashchange", onHash);
    return () => globalThis.removeEventListener?.("hashchange", onHash);
  }, []);

  function choose(t: CardTab, focus = false) {
    setPicked(t);
    if (focus) tabRefs.current[t]?.focus();
  }

  const on: Record<CardTab, boolean> = {
    square: !!squareOn,
    stripe: !!stripeOn,
    link: linkOn,
  };

  return (
    <div
      class="panel"
      style="padding:18px 20px"
      data-cy="card-payments"
      id={CARD_SECTION_ANCHOR}
    >
      <div class="panel__head" style="margin-bottom:6px">
        <h3 class="panel__title">{tFor(lang, "settings.cardTabs.title")}</h3>
      </div>
      <p style="margin:0 0 12px;font-size:13px;color:var(--fg-muted, #6b7560)">
        {tFor(lang, "settings.cardTabs.intro")}
      </p>
      <div
        role="tablist"
        aria-label={tFor(lang, "settings.cardTabs.title")}
        aria-busy={!ready}
        style="display:flex;gap:4px;border-bottom:1px solid var(--border,#d8dcd5);margin-bottom:14px;overflow-x:auto"
      >
        {CARD_TABS.map((t) => {
          const sel = t === active;
          return (
            <button
              key={t}
              type="button"
              role="tab"
              id={CARD_TAB_ANCHOR[t]}
              data-cy={`card-tab-${t}`}
              aria-selected={sel}
              aria-controls={`${CARD_TAB_ANCHOR[t]}-panel`}
              tabIndex={sel ? 0 : -1}
              ref={(el) => {
                tabRefs.current[t] = el;
              }}
              onClick={() => choose(t)}
              onKeyDown={(e) => {
                const next = cardTabAfterKey(t, e.key);
                if (!next) return;
                e.preventDefault();
                choose(next, true);
              }}
              style={`display:inline-flex;align-items:center;gap:6px;white-space:nowrap;background:none;border:0;border-bottom:3px solid ${
                sel ? "var(--brand-teal,#144852)" : "transparent"
              };margin-bottom:-1px;padding:9px 12px;font:inherit;font-size:14px;font-weight:${
                sel ? 800 : 600
              };color:${
                sel ? "var(--brand-teal,#144852)" : "var(--fg-muted,#6b7560)"
              };cursor:pointer`}
            >
              {tFor(lang, `settings.cardTabs.${t}`)}
              {on[t]
                ? (
                  <span
                    data-cy="card-tab-mark"
                    style="display:inline-flex;align-items:center;gap:3px;font-size:10.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#2f6b27;background:rgba(81,152,67,.12);border-radius:999px;padding:2px 7px"
                  >
                    <Icon name="check" size={10} stroke-width={3} />
                    {tFor(
                      lang,
                      t === "link"
                        ? "settings.cardTabs.on"
                        : "settings.cardTabs.connected",
                    )}
                  </span>
                )
                : null}
            </button>
          );
        })}
      </div>
      {CARD_TABS.map((t) => (
        <div
          key={t}
          role="tabpanel"
          id={`${CARD_TAB_ANCHOR[t]}-panel`}
          aria-labelledby={CARD_TAB_ANCHOR[t]}
          tabIndex={0}
          hidden={!ready || t !== active}
        >
          {t === "square"
            ? (
              <SquarePaymentsCard
                snapshot={snapshot}
                embedded
                onStatus={setSquareOn}
              />
            )
            : t === "stripe"
            ? (
              <CardPaymentsCard
                snapshot={snapshot}
                embedded
                onStatus={setStripeOn}
                squareOn={!!squareOn}
              />
            )
            : (
              <>
                <CardLinkPanel
                  snapshot={snapshot}
                  onSaved={onSaved}
                  gateway={{ square: !!squareOn, stripe: !!stripeOn }}
                />
                {/* REQ-808 — the "Other payment links" card (REQ-630), moved into this tab */}
                <div style="margin-top:18px;padding-top:16px;border-top:1px solid var(--border,#d8dcd5)">
                  <PayLinksCard
                    snapshot={snapshot}
                    onSaved={onSaved}
                    embedded
                  />
                </div>
              </>
            )}
        </div>
      ))}
    </div>
  );
}

/** NumberingCard — REQ-198/199: the account number and, per document kind,
 *  the next number and an editable starting number. Saves only the changed
 *  kinds (PUT /profile/numbering); a kind that already issued a number is
 *  locked (input disabled, lock note) and a 409 `numbering_locked` names the
 *  kinds inline. `refreshKey` bumps after the setup reset so the card refetches. */
function NumberingCard({ refreshKey }: { refreshKey: number }) {
  const [view, setView] = useState<NumberingView | null>(null);
  const [form, setForm] = useState<NumberingForm | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const t = tr(langSignal.value === "es");

  useEffect(() => {
    let alive = true;
    setLoadErr(null);
    setSaved(false);
    profileClient.numbering()
      .then((v) => {
        if (!alive) return;
        setView(v);
        setForm(formOf(v));
      })
      .catch(() => {
        if (alive) setLoadErr(t.numberingLoadFailed);
      });
    return () => {
      alive = false;
    };
  }, [refreshKey]);

  async function save() {
    if (!view || !form) return;
    const bad = invalidStartKinds(form);
    if (bad.length) {
      setErr(lockedKindsMessage(bad, t.numberingKind, t.numberingStartInvalid));
      return;
    }
    const patch = numberingPatch(view, form);
    setErr(null);
    if (Object.keys(patch).length === 0) {
      setSaved(true);
      return;
    }
    setBusy(true);
    setSaved(false);
    try {
      const next = await profileClient.updateNumbering(patch);
      setView(next);
      setForm(formOf(next));
      setSaved(true);
    } catch (e) {
      const body = e instanceof ApiError
        ? e.body as { reason?: string; kinds?: string[] } | null
        : null;
      if (
        e instanceof ApiError && e.status === 409 &&
        body?.reason === "numbering_locked"
      ) {
        setErr(
          lockedKindsMessage(
            body.kinds ?? [],
            t.numberingKind,
            t.numberingLocked,
          ),
        );
        // show the locks the server knows about; keep what was typed for the open kinds
        profileClient.numbering().then((v) => {
          setView(v);
          setForm((f) => {
            const fresh = formOf(v);
            if (!f) return fresh;
            for (const kind of DOC_KINDS) {
              if (!v.issued[kind]) fresh[kind] = f[kind];
            }
            return fresh;
          });
        }).catch(() => {/* the inline error already says what happened */});
      } else {
        setErr(e instanceof Error ? e.message : t.saveFailed);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditPanel
      title={t.numberingTitle}
      busy={busy}
      saved={saved}
      saving={t.saving}
      savedLabel={t.saved}
      dataCy="settings-numbering"
    >
      <p style="margin:0 0 14px;font-size:13px;color:var(--fg-muted,#6b7560)">
        {t.numberingIntro}
      </p>
      {loadErr
        ? (
          <div
            style="color:#a83b3b;font-size:12.5px"
            data-cy="settings-numbering-load-error"
          >
            {loadErr}
          </div>
        )
        : null}
      {view && form
        ? (
          <>
            <div style="display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;margin-bottom:14px">
              <span style={labelStyle + ";margin:0"}>{t.numberingAccount}</span>
              <strong
                data-cy="settings-numbering-account"
                style="font-size:16px;letter-spacing:.04em;color:var(--fg)"
              >
                {view.accountNumber}
              </strong>
              <span style="font-size:12px;color:var(--fg-muted,#6b7560)">
                {t.numberingAccountHint}
              </span>
            </div>
            <div style="display:grid;gap:10px">
              {DOC_KINDS.map((kind) => {
                const locked = view.issued[kind];
                const note = locked
                  ? lockNote(view, kind, t.numberingLockNote)
                  : "";
                return (
                  <div
                    key={kind}
                    data-cy={`settings-numbering-row-${kind}`}
                    style="display:grid;grid-template-columns:minmax(0,1fr) 160px;gap:6px 16px;align-items:center;padding:10px 12px;border:1px solid var(--border,#d8dcd5);border-radius:10px;background:#fff"
                  >
                    <div style="min-width:0">
                      <div style="font-weight:700;font-size:13.5px;color:var(--fg)">
                        {t.numberingKind[kind]}
                      </div>
                      <div
                        data-cy={`settings-numbering-next-${kind}`}
                        style="font-size:12.5px;color:var(--fg-muted,#6b7560)"
                      >
                        {nextLabel(view, kind, t.numberingNext)}
                      </div>
                      {note
                        ? (
                          <div
                            data-cy={`settings-numbering-lock-${kind}`}
                            style="font-size:12px;color:#8a6d1f;margin-top:2px"
                          >
                            {note}
                          </div>
                        )
                        : null}
                    </div>
                    <label style="display:block">
                      <span style={labelStyle}>{t.numberingStart}</span>
                      <input
                        type="number"
                        min="1"
                        step="1"
                        inputMode="numeric"
                        data-cy={`settings-numbering-start-${kind}`}
                        aria-label={`${
                          t.numberingKind[kind]
                        } — ${t.numberingStart}`}
                        style={inputStyle +
                          (locked
                            ? ";background:#f3f4f1;color:var(--fg-muted,#6b7560)"
                            : "")}
                        value={form[kind]}
                        disabled={locked || busy}
                        onInput={(e) => {
                          const v = (e.target as HTMLInputElement).value;
                          setForm((f) => f ? { ...f, [kind]: v } : f);
                          setSaved(false);
                        }}
                      />
                    </label>
                  </div>
                );
              })}
            </div>
            <div style="margin-top:14px;display:flex;align-items:center;gap:12px;flex-wrap:wrap">
              <button
                type="button"
                data-cy="settings-numbering-save"
                disabled={busy}
                onClick={save}
                style={btnPrimary}
              >
                {t.numberingSave}
              </button>
            </div>
          </>
        )
        : null}
      {err
        ? (
          <div
            data-cy="settings-numbering-error"
            style="margin-top:10px;color:#a83b3b;font-size:12.5px"
          >
            {err}
          </div>
        )
        : null}
    </EditPanel>
  );
}

/** DangerZoneCard — irreversible account wipe. Type-to-confirm gate, then a
 *  single destructive button hits GET /me/wipe and bounces to the login page
 *  (the wipe drops every session, so the app is logged out anyway).
 *  REQ-199: also the "Reset test data" action — clears the account's records
 *  and restarts numbering through a confirm modal, keeps the account. */

// REQ-127 — Raphael, 2026-11-02: "rework the pan ui so that its SUPER clean what plan the user is
// on. right now its pretty confusing. how about just a billing tab rather than a slot on the page."
// The plan in one look: its name and price large, ONE status pill, the facts (next bill, card,
// since), the action a pending or past-due plan needs, then the other plans as cards each saying —
// from the one switch rule (shared/quote-flow/plan-switch.ts) — exactly what picking it does.
// REQ-054/055/056/059/061/064/106/119 all live here now: a card is the pick and opens the pay page
// itself; Monster Assist+ is a card here and nowhere else; a pending one offers its page.
const PILL_KEY = {
  free: "billing.pill.free",
  active: "billing.pill.active",
  pending: "billing.pill.pending",
  past_due: "billing.pill.pastDue",
  preparing: "billing.pill.preparing",
  paidOnce: "billing.pill.paidOnce",
} as const;

/** REQ-912 — the non-account tabs: Billing, or Systems (what DocuMonster runs on) */
function OtherTab(
  { tab, snapshot }: { tab: SettingsTab; snapshot: ProfileSnapshot },
) {
  return tab === "systems"
    ? <SystemsTab />
    : <BillingTab snapshot={snapshot} />;
}

function BillingTab({ snapshot }: { snapshot: ProfileSnapshot }) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en"; // REQ-254
  const plan = snapshot.plan ?? null;
  // REQ-064 — the hidden test tier has a name and a price too, though it is never a card
  const planById = (id: string) => PRICING_PLANS.find((p) => p.id === id);
  const nameOf = (id: string) => planById(id)?.name ?? id;
  const oneTime = (id: string) => planById(id)?.period === "one-time";
  // REQ-056 — every selectable plan but the current one is a card: Monster Free among them on a
  // paid plan, so going back to free is the same one click as going up. REQ-119 — the upgrade
  // list: onboarding's cards and Monster Assist+, the hidden tier this panel alone offers
  const selectable = UPGRADE_PLANS;
  // REQ-106 — a pick the CRM refused by name is not the plan: the cards offer it again
  const currentId =
    plan && plan.status !== "free" && handoffOf(plan) !== "merchant-unknown"
      ? plan.planId
      : "free";
  const hasEmail = Boolean(snapshot.user.email?.trim());
  // REQ-059 — a pick the backend refused came back here saying why (/plan/pick)
  const [err, setErr] = useState("");
  useEffect(() => {
    const why = pickErrorOf(location.search);
    if (why) {
      setErr(tFor(
        lang,
        why === "email-required"
          ? "plan.emailFirstSettings"
          : why === "merchant-unknown"
          ? "plan.merchantUnknown"
          : "plan.error",
      ));
    }
  }, []);

  const currentName = nameOf(currentId);
  const priceCents = planById(currentId)?.priceCents ?? 0;
  const fmtDate = (iso: string | undefined) =>
    iso
      ? new Date(iso).toLocaleDateString(lang === "es" ? "es-MX" : "en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
      : "";
  // ONE pill
  const pill: keyof typeof PILL_KEY = !plan || currentId === "free"
    ? "free"
    : plan.status === "active"
    ? (oneTime(plan.planId) ? "paidOnce" : "active") // REQ-064 — no monthly billing behind a one-time charge
    : plan.status === "past_due"
    ? "past_due"
    : handoffOf(plan) === "ready"
    ? "pending"
    : "preparing";
  // REQ-061 — the sentence under it: since when, the next bill; a month the CRM could not collect
  // says so, with the way to pay it (the line the stories read)
  const since = (plan?.activatedAt ?? plan?.updatedAt ?? "").slice(0, 10);
  const status = !plan || plan.status === "free"
    ? tFor(lang, "plan.statusFree")
    : plan.status === "active" && oneTime(plan.planId)
    ? tFor(lang, "plan.paidOnce", { name: currentName, date: since })
    : plan.status === "active"
    ? (plan.nextBillAt
      ? tFor(lang, "plan.activeNext", {
        name: currentName,
        date: since,
        next: plan.nextBillAt.slice(0, 10),
      })
      : tFor(lang, "plan.activeSince", { name: currentName, date: since }))
    : plan.status === "past_due"
    ? tFor(lang, "plan.pastDue", { name: currentName })
    // REQ-106 — a pending pick: refused by name, being prepared, or waiting on its page
    : handoffOf(plan) === "merchant-unknown"
    ? tFor(lang, "plan.merchantUnknown")
    : handoffOf(plan) !== "ready"
    ? tFor(lang, "plan.preparing")
    : tFor(lang, "plan.pending");
  const paidPlan = Boolean(plan) && currentId !== "free";

  // REQ-127 — what picking a card does, from the one rule the backend charges by
  const note = (p: PricingPlan): string | null => {
    const q = switchQuote(
      plan
        ? {
          planId: plan.planId,
          status: plan.status,
          nextBillAt: plan.nextBillAt,
        }
        : null,
      p.id,
      new Date().toISOString(),
    );
    const monthly = dollars(q.monthlyCents);
    if (q.kind === "upgrade") {
      return tFor(lang, "billing.note.upgrade", {
        due: dollars(q.dueCents),
        monthly,
      });
    }
    if (q.kind === "downgrade") {
      return tFor(lang, "billing.note.downgrade", {
        monthly,
        date: fmtDate(q.firstBillAt ?? undefined),
      });
    }
    if (q.kind === "first") {
      // REQ-615 — each charge with its date, from the one anchored schedule
      return firstPickNote(
        (k, v) => tFor(lang, k, v),
        "billing.note.first",
        q.monthlyCents,
        new Date().toISOString(),
        lang,
      );
    }
    if (q.kind === "free") {
      if (currentId === "free") return null;
      return plan?.status === "active" || plan?.status === "past_due"
        ? tFor(lang, "billing.note.free")
        : tFor(lang, "billing.note.freeUnpaid");
    }
    return null;
  };

  return (
    <div class="panel billing" style="padding:18px 20px" data-cy="billing">
      <div class="billing__head">
        <div>
          <div class="billing__eyebrow">{tFor(lang, "billing.yourPlan")}</div>
          <div class="billing__name" data-cy="plan-current">{currentName}</div>
          <div class="billing__price" data-cy="plan-price">
            {priceCents > 0
              ? tFor(
                lang,
                oneTime(currentId)
                  ? "billing.oneTimePrice"
                  : "billing.perMonth",
                { price: dollars(priceCents) },
              )
              : tFor(lang, "billing.freePrice")}
          </div>
        </div>
        <span
          class={`billing__pill billing__pill--${pill}`}
          data-cy="plan-pill"
        >
          {tFor(lang, PILL_KEY[pill])}
        </span>
      </div>
      <p class="billing__status" data-cy="plan-status">{status}</p>
      {paidPlan && plan && (plan.nextBillAt || plan.cardLast4 || since)
        ? (
          <dl class="billing__facts">
            {plan.nextBillAt && plan.status === "active"
              ? (
                <div>
                  <dt>{tFor(lang, "billing.nextBill")}</dt>
                  <dd data-cy="plan-next-bill">
                    {fmtDate(plan.nextBillAt)}
                    {/* REQ-129 — what that bill is for: the prorated days to the month's end, or the full month */}
                    {plan.nextBillCents !== undefined
                      ? ` · ${dollars(plan.nextBillCents)}${
                        plan.nextBillCents < priceCents
                          ? ` ${tFor(lang, "billing.prorated")}`
                          : ""
                      }`
                      : ""}
                  </dd>
                </div>
              )
              : null}
            {plan.cardLast4
              ? (
                <div>
                  <dt>{tFor(lang, "billing.cardOnFile")}</dt>
                  <dd data-cy="plan-card-on-file">
                    {plan.cardBrand || "card"} •••• {plan.cardLast4}
                  </dd>
                </div>
              )
              : null}
            {since
              ? (
                <div>
                  <dt>{tFor(lang, "billing.since")}</dt>
                  <dd data-cy="plan-since">
                    {fmtDate(plan.activatedAt ?? plan.updatedAt)}
                  </dd>
                </div>
              )
              : null}
          </dl>
        )
        : null}
      {plan && (plan.status === "past_due" || planViewOf(plan) === "pay")
        ? (
          // REQ-059 — the pay page again, in this tab; the receipt brings the person back here.
          // REQ-061 — the past-due month's page, the same way
          <div class="billing__actions">
            <a
              class="btn btn--accent"
              data-cy="plan-pay-link"
              href={plan.payUrl}
            >
              {tFor(
                lang,
                plan.status === "past_due" ? "plan.payNow" : "plan.resume",
              )} →
            </a>
          </div>
        )
        : planViewOf(plan) === "preparing"
        ? (
          // REQ-106 — the page is being prepared: the hand-off page waits for it
          <div class="billing__actions">
            <a
              class="btn btn--accent"
              data-cy="plan-handoff-link"
              href={handoffPage("/settings")}
            >
              {tFor(lang, "plan.preparingOpen")} →
            </a>
          </div>
        )
        : null}
      {
        /* the other plans are cards — while one is pending too, a change of mind goes to ITS pay page (or stores free).
          REQ-055/059: a card is a form; the pick is a redirect to the pay page, in this tab */
      }
      <h4 class="billing__change">{tFor(lang, "billing.changePlan")}</h4>
      <div style="display:grid;gap:10px">
        <PlanCards
          plans={selectable.filter((p) => p.id !== currentId)}
          lang={lang}
          featuredId="monster"
          disabled={(p) => p.priceCents > 0 && !hasEmail}
          back="/settings"
          pxUser={snapshot.user.id}
          note={note}
        />
        {!hasEmail
          ? (
            <span style="color:var(--fg-muted, #6b7560)">
              {tFor(lang, "plan.emailFirstSettings")}
            </span>
          )
          : null}
      </div>
      {err
        ? (
          <div
            role="alert"
            style="color:var(--danger, #b42318); margin-top:10px"
          >
            {err}
          </div>
        )
        : null}
    </div>
  );
}

function DangerZoneCard(
  { onReset }: { snapshot: ProfileSnapshot; onReset: () => void },
) {
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // REQ-199 — the reset-test-data modal and its outcome
  const [resetOpen, setResetOpen] = useState(false);
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetErr, setResetErr] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState(false);
  const t = tr(langSignal.value === "es");
  // P-65: the confirm keyword is the quoted word inside the localized label
  // ('Type "DELETE" to confirm' / 'Escribe "ELIMINAR" para confirmar') — the
  // ES page must never demand the English "DELETE".
  const keyword = (t.wipeConfirmLabel.match(/"([^"]+)"/)?.[1] ?? "DELETE")
    .toUpperCase();
  const armed = confirm.trim().toUpperCase() === keyword;
  const resetKeyword = (t.resetConfirmLabel.match(/"([^"]+)"/)?.[1] ?? "RESET")
    .toUpperCase();
  const resetArmed = resetConfirm.trim().toUpperCase() === resetKeyword;

  function openReset() {
    setResetConfirm("");
    setResetErr(null);
    setResetDone(false);
    setResetOpen(true);
  }

  async function reset() {
    if (!resetArmed || resetBusy) return;
    setResetBusy(true);
    setResetErr(null);
    try {
      await profileClient.setupReset();
      setResetOpen(false);
      setResetDone(true);
      onReset();
    } catch (e) {
      console.error("setup reset failed", e);
      setResetErr(t.resetFailed);
    } finally {
      setResetBusy(false);
    }
  }

  async function wipe() {
    if (!armed) return;
    setBusy(true);
    setErr(null);
    try {
      await profileClient.wipeAccount();
      // Account + all sessions are gone — hard-redirect out of the app.
      globalThis.location.href = "/login";
    } catch (e) {
      setErr(e instanceof Error ? e.message : t.wipeFailed);
      setBusy(false);
    }
  }

  return (
    <div
      class="panel"
      style="padding:18px 20px;border:1px solid #e3b4b4;background:#fdf6f6"
    >
      <div class="panel__head" style="margin-bottom:12px">
        <h3 class="panel__title" style="color:#a83b3b">{t.dangerZone}</h3>
      </div>
      {/* REQ-199 — reset test data: records go, the account stays */}
      <div
        data-cy="settings-reset"
        style="margin:0 0 18px;padding:0 0 18px;border-bottom:1px solid #e3b4b4"
      >
        <div style="font-weight:700;font-size:13.5px;color:var(--fg);margin-bottom:4px">
          {t.resetTitle}
        </div>
        <p style="margin:0 0 12px;font-size:13px;color:var(--fg-muted,#6b7560)">
          {t.resetIntro}
        </p>
        <button
          type="button"
          data-cy="settings-reset-open"
          disabled={busy || resetBusy}
          onClick={openReset}
          style="padding:8px 14px;border-radius:8px;border:1px solid #a83b3b;background:#fff;color:#a83b3b;cursor:pointer;font:inherit;font-weight:700"
        >
          {t.resetButton}
        </button>
        {resetDone
          ? (
            <div
              data-cy="settings-reset-done"
              style="margin-top:10px;color:var(--brand-green,#519843);font-size:12.5px;font-weight:600"
            >
              {t.resetDone}
            </div>
          )
          : null}
      </div>
      {resetOpen
        ? (
          <Backdrop
            data-cy="settings-reset-modal"
            style="position:fixed;inset:0;z-index:60;background:rgba(20,72,82,0.35);display:flex;align-items:center;justify-content:center;padding:20px"
            onClose={() => !resetBusy && setResetOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="settings-reset-title"
              style="background:#fff;border-radius:16px;padding:20px 22px;width:min(480px,100%);box-shadow:0 20px 60px rgba(20,72,82,0.25);display:flex;flex-direction:column;gap:12px;text-align:left"
              onClick={(e) => e.stopPropagation()}
            >
              <div
                id="settings-reset-title"
                style="font-size:18px;font-weight:800;color:#a83b3b"
              >
                {t.resetTitle}
              </div>
              <p style="margin:0;font-size:13.5px;color:var(--fg,#144852)">
                {t.resetModalBody}
              </p>
              <label style="display:block">
                <span style={labelStyle}>{t.resetConfirmLabel}</span>
                <input
                  type="text"
                  data-cy="settings-reset-confirm-input"
                  style={inputStyle}
                  value={resetConfirm}
                  disabled={resetBusy}
                  placeholder={resetKeyword}
                  autoComplete="off"
                  onInput={(e) =>
                    setResetConfirm((e.target as HTMLInputElement).value)}
                />
              </label>
              {resetErr
                ? (
                  <div
                    data-cy="settings-reset-error"
                    style="color:#a83b3b;font-size:12.5px"
                  >
                    {resetErr}
                  </div>
                )
                : null}
              <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap">
                <button
                  type="button"
                  data-cy="settings-reset-cancel"
                  disabled={resetBusy}
                  onClick={() => setResetOpen(false)}
                  style="padding:9px 14px;border-radius:8px;border:0;background:transparent;color:var(--fg-muted,#6b7560);cursor:pointer;font:inherit;font-weight:600"
                >
                  {t.resetCancel}
                </button>
                <button
                  type="button"
                  data-cy="settings-reset-confirm"
                  disabled={!resetArmed || resetBusy}
                  onClick={reset}
                  style={`padding:9px 16px;border-radius:8px;border:0;background:${
                    resetArmed ? "#a83b3b" : "#d8b4b4"
                  };color:#fff;cursor:${
                    resetArmed && !resetBusy ? "pointer" : "not-allowed"
                  };font:inherit;font-weight:700`}
                >
                  {resetBusy ? t.resetWorking : t.resetConfirm}
                </button>
              </div>
            </div>
          </Backdrop>
        )
        : null}
      <p style="margin:0 0 14px;font-size:13px;color:var(--fg-muted,#6b7560)">
        {t.wipeIntro}
      </p>
      <label style="display:block;max-width:320px">
        <span style={labelStyle}>{t.wipeConfirmLabel}</span>
        <input
          type="text"
          style={inputStyle}
          value={confirm}
          disabled={busy}
          placeholder={keyword}
          aria-label={t.ariaWipeConfirm}
          onInput={(e) => setConfirm((e.target as HTMLInputElement).value)}
        />
      </label>
      <div style="margin-top:16px">
        <button
          type="button"
          disabled={!armed || busy}
          onClick={wipe}
          style={`padding:9px 16px;border-radius:8px;border:0;background:${
            armed ? "#a83b3b" : "#d8b4b4"
          };color:#fff;cursor:${
            armed && !busy ? "pointer" : "not-allowed"
          };font:inherit;font-weight:700`}
        >
          {busy ? t.wiping : t.wipeButton}
        </button>
      </div>
      {err
        ? (
          <div style="margin-top:10px;color:#a83b3b;font-size:12.5px">
            {err}
          </div>
        )
        : null}
    </div>
  );
}

/** REQ-929 — Security: "Sign out after inactivity". The person's own (PUT /me writes hers while
 *  acting); the shell's IdleLogout timer follows the pick at once through IDLE_MINUTES_EVENT. */
function IdleLogoutCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // REQ-1226: the select shows the person's OWN choice; what applies may be the account's rule
  const subject = {
    idleLogoutMinutes: snapshot.user.idleLogoutMinutes,
    accountIdleLogoutMinutes: snapshot.user.accountIdleLogoutMinutes,
    actor: snapshot.actor,
  };
  const value = ownIdleMinutes(subject);
  const accountRule = accountIdleMinutes(subject);
  const isOwner = !snapshot.actor;
  const label = (m: number) =>
    m === 0
      ? tFor(lang, "settings.idleNever")
      : m === 60
      ? tFor(lang, "settings.idleHour")
      : m > 60
      ? tFor(lang, "settings.idleHours", { n: String(m / 60) })
      : tFor(lang, "settings.idleMinutes", { n: String(m) });

  /** save the person's own minutes, or (REQ-1226, the owner only) the account's rule */
  async function save(
    patch: { idleLogoutMinutes: number } | { accountIdleLogoutMinutes: number },
  ) {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const { actor, ...u } = await profileClient.updateUser(patch);
      onSaved({
        user: { ...snapshot.user, ...u } as typeof snapshot.user,
        ...(actor ? { actor } : {}),
      });
      // the shell's timer follows what now APPLIES: the shorter of the two
      const minutes = idleMinutesOf({
        idleLogoutMinutes: u.idleLogoutMinutes,
        accountIdleLogoutMinutes: u.accountIdleLogoutMinutes,
        actor: actor ?? snapshot.actor,
      });
      globalThis.dispatchEvent(
        new CustomEvent(IDLE_MINUTES_EVENT, { detail: { minutes } }),
      );
      setSaved(true);
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : tFor(lang, "settings.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditPanel
      title={tFor(lang, "settings.security")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.saving")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="settings-security"
      id="security"
    >
      <label style="display:block">
        <span style={labelStyle}>{tFor(lang, "settings.idleLogout")}</span>
        <select
          data-cy="settings-idle-logout"
          style={inputStyle}
          value={String(value)}
          disabled={busy}
          onChange={(e) =>
            save({
              idleLogoutMinutes: Number((e.target as HTMLSelectElement).value),
            })}
        >
          {IDLE_LOGOUT_CHOICES.map((m) => (
            <option key={m} value={String(m)}>{label(m)}</option>
          ))}
        </select>
        <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted)">
          {tFor(lang, "settings.idleLogoutHint")}
        </span>
      </label>
      {
        /* REQ-1226 — the owner's rule for everyone on the account; an invited person reads it */
      }
      {isOwner
        ? (
          <label style="display:block;margin-top:16px">
            <span style={labelStyle}>{tFor(lang, "settings.idleAccount")}</span>
            <select
              data-cy="settings-idle-account"
              style={inputStyle}
              value={String(accountRule)}
              disabled={busy}
              onChange={(e) =>
                save({
                  accountIdleLogoutMinutes: Number(
                    (e.target as HTMLSelectElement).value,
                  ),
                })}
            >
              {IDLE_LOGOUT_CHOICES.map((m) => (
                <option key={m} value={String(m)}>
                  {m === 0 ? tFor(lang, "settings.idleAccountEach") : label(m)}
                </option>
              ))}
            </select>
            <span style="display:block;margin-top:4px;font-size:12px;line-height:1.45;color:var(--fg-muted)">
              {tFor(lang, "settings.idleAccountHint")}
            </span>
          </label>
        )
        : accountRule > 0 && (
          <p
            data-cy="settings-idle-account-rule"
            style="margin:12px 0 0;font-size:12.5px;line-height:1.45;color:var(--fg-muted)"
          >
            {tFor(lang, "settings.idleAccountRule", {
              time: label(accountRule),
            })}
          </p>
        )}
    </EditPanel>
  );
}

/**
 * REQ-1225 — the person's own top-bar search: "full" (numbers, customers, addresses, dates,
 * every document) or "simple" (client names only; a click opens the client's page). Saved on
 * HER record (PUT /me), and the top bar follows at once (SEARCH_MODE_EVENT + <body>).
 */
function SearchModeCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const value = searchModeOf({
    searchMode: snapshot.user.searchMode,
    actor: snapshot.actor,
  });

  async function save(mode: SearchMode) {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const { actor, ...u } = await profileClient.updateUser({
        searchMode: mode,
      });
      onSaved({
        user: { ...snapshot.user, ...u } as typeof snapshot.user,
        ...(actor ? { actor } : {}),
      });
      writeSearchModeOnPage(document, mode);
      globalThis.dispatchEvent(
        new CustomEvent(SEARCH_MODE_EVENT, { detail: { mode } }),
      );
      setSaved(true);
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : tFor(lang, "settings.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditPanel
      title={tFor(lang, "settings.search.title")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.saving")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="settings-search"
      id="search"
    >
      <label style="display:block">
        <span style={labelStyle}>{tFor(lang, "settings.search.label")}</span>
        <select
          data-cy="settings-search-mode"
          style={inputStyle}
          value={value}
          disabled={busy}
          onChange={(e) => {
            const next = (e.target as HTMLSelectElement).value;
            if (isSearchMode(next)) save(next);
          }}
        >
          {SEARCH_MODES.map((m) => (
            <option key={m} value={m}>
              {tFor(lang, `settings.search.${m}`)}
            </option>
          ))}
        </select>
        <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted)">
          {tFor(lang, "settings.search.hint")}
        </span>
      </label>
    </EditPanel>
  );
}

/**
 * REQ-1239 — "Make the screen bigger so they can see the letters": the person's own text size
 * (Normal / Large / Larger). Saved on HER record (PUT /me); this page follows at once and every
 * app page after it is served that way.
 */
function TextSizeCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const value = textSizeOf({
    textSize: snapshot.user.textSize,
    actor: snapshot.actor,
  });

  async function save(size: TextSize) {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const { actor, ...u } = await profileClient.updateUser({
        textSize: size,
      });
      onSaved({
        user: { ...snapshot.user, ...u } as typeof snapshot.user,
        ...(actor ? { actor } : {}),
      });
      applyTextSizeOnPage(document, size);
      setSaved(true);
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : tFor(lang, "settings.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditPanel
      title={tFor(lang, "settings.textSize.title")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.saving")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="settings-text"
      id="text-size"
    >
      <label style="display:block">
        <span style={labelStyle}>{tFor(lang, "settings.textSize.label")}</span>
        <select
          data-cy="settings-text-size"
          style={inputStyle}
          value={value}
          disabled={busy}
          onChange={(e) => {
            const next = (e.target as HTMLSelectElement).value;
            if (isTextSize(next)) save(next);
          }}
        >
          {TEXT_SIZES.map((s) => (
            <option key={s} value={s}>
              {tFor(lang, `settings.textSize.${s}`)}
            </option>
          ))}
        </select>
        <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted)">
          {tFor(lang, "settings.textSize.hint")}
        </span>
      </label>
    </EditPanel>
  );
}

/**
 * REQ-623 (demo cycle 4, M26) — the business's automatic payment reminders:
 * an on/off switch for every invoice and the cadence days (3 / 7 / 14 / 30)
 * as chips. Saves `identity.reminders` at once; the overdue sweep
 * (SendPaymentReminder.runAll) reads the same setting. At least one day stays
 * picked — turning reminders off is the switch, not an empty cadence.
 */
function RemindersEditCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const settings: ReminderSettings = reminderSettingsOf(snapshot.identity);

  async function save(next: ReminderSettings) {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const id = await profileClient.updateIdentity({ reminders: next });
      onSaved({
        identity: {
          ...(snapshot.identity ?? {} as never),
          ...id,
        } as typeof snapshot.identity,
      });
      setSaved(true);
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : tFor(lang, "settings.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditPanel
      title={tFor(lang, "settings.reminders.title")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.saving")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="settings-reminders"
      id="reminders"
    >
      <label style="display:flex;align-items:center;gap:10px;cursor:pointer">
        <input
          type="checkbox"
          role="switch"
          data-cy="settings-reminders-enabled"
          checked={settings.enabled}
          disabled={busy}
          onChange={(e) =>
            save({
              ...settings,
              enabled: (e.target as HTMLInputElement).checked,
            })}
        />
        <span style="font-weight:700;font-size:13.5px;color:var(--fg)">
          {tFor(lang, "settings.reminders.enabled")}
        </span>
      </label>
      <span style="display:block;margin-top:4px;font-size:12px;color:var(--fg-muted,#6b7560)">
        {tFor(lang, "settings.reminders.hint")}
      </span>
      {settings.enabled
        ? (
          <div style="margin-top:12px">
            <span style={labelStyle}>
              {tFor(lang, "settings.reminders.days")}
            </span>
            <div style="display:flex;flex-wrap:wrap;gap:8px">
              {REMINDER_DAY_CHOICES.map((d) => {
                const on = settings.days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    data-cy={`settings-reminders-day-${d}`}
                    aria-pressed={on}
                    disabled={busy || isLastReminderDay(settings.days, d)}
                    onClick={() => {
                      const days = toggleReminderDay(settings.days, d, !on);
                      if (days) save({ ...settings, days });
                    }}
                    style={`padding:6px 12px;border-radius:999px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;border:1px solid ${
                      on
                        ? "var(--brand-green,#519843);background:var(--brand-green,#519843);color:#fff"
                        : "var(--border,#d8dcd5);background:#fff;color:var(--fg)"
                    }`}
                  >
                    {/* REQ-704: "3 days before due", "Due date", "Day 30 · alerts you" */}
                    {reminderDayLabel(d, (k, v) => tFor(lang, k, v))}
                  </button>
                );
              })}
            </div>
            {settings.days.length === 1
              ? (
                <span
                  data-cy="settings-reminders-keep-one"
                  style="display:block;margin-top:6px;font-size:12px;color:var(--fg-muted,#6b7560)"
                >
                  {tFor(lang, "settings.reminders.keepOne")}
                </span>
              )
              : null}
          </div>
        )
        : (
          <p
            data-cy="settings-reminders-off"
            style="margin:10px 0 0;font-size:12.5px;color:var(--fg-muted,#6b7560)"
          >
            {tFor(lang, "settings.reminders.offNote")}
          </p>
        )}
    </EditPanel>
  );
}

/**
 * REQ-1224 — "Tell workers about new assignments": two independent switches, by text and by email,
 * saved on the business identity (`workerNotices`) at once. Both on when never set. The backend's
 * worker digest reads the same setting (shared/field/worker-notices.ts) when it sends.
 */
function WorkerNoticesCard(
  { snapshot, onSaved }: {
    snapshot: ProfileSnapshot;
    onSaved: (partial: Partial<ProfileSnapshot>) => void;
  },
) {
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const settings: WorkerNotices = workerNoticesOf(snapshot.identity);

  async function save(next: WorkerNotices) {
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const id = await profileClient.updateIdentity({ workerNotices: next });
      onSaved({
        identity: {
          ...(snapshot.identity ?? {} as never),
          ...id,
        } as typeof snapshot.identity,
      });
      setSaved(true);
    } catch (e) {
      setErr(
        e instanceof Error ? e.message : tFor(lang, "settings.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  const row = (key: keyof WorkerNotices, label: string) => (
    <label style="display:flex;align-items:center;gap:10px;cursor:pointer;margin-top:6px">
      <input
        type="checkbox"
        role="switch"
        data-cy={`settings-worker-notices-${key}`}
        checked={settings[key]}
        disabled={busy}
        onChange={(e) =>
          save({
            ...settings,
            [key]: (e.target as HTMLInputElement).checked,
          })}
      />
      <span style="font-weight:700;font-size:13.5px;color:var(--fg)">
        {label}
      </span>
    </label>
  );

  return (
    <EditPanel
      title={tFor(lang, "settings.workerNotices.title")}
      busy={busy}
      err={err}
      saved={saved}
      saving={tFor(lang, "settings.saving")}
      savedLabel={tFor(lang, "settings.saved")}
      dataCy="settings-worker-notices"
      id="worker-notices"
    >
      {row("text", tFor(lang, "settings.workerNotices.text"))}
      {row("email", tFor(lang, "settings.workerNotices.email"))}
      <span style="display:block;margin-top:8px;font-size:12px;color:var(--fg-muted,#6b7560)">
        {tFor(lang, "settings.workerNotices.hint")}
      </span>
      {!settings.text && !settings.email && (
        <p
          data-cy="settings-worker-notices-off"
          style="margin:10px 0 0;font-size:12.5px;color:var(--fg-muted,#6b7560)"
        >
          {tFor(lang, "settings.workerNotices.offNote")}
        </p>
      )}
    </EditPanel>
  );
}

export default function SettingsPage() {
  const [s, setS] = useState<State>(INITIAL);
  // REQ-146: an admin acting for the account never sees the danger zone (the
  // server refuses the wipe to them anyway)
  const [acting, setActing] = useState(false);
  // REQ-199: bumped by the setup reset so the numbering card refetches
  const [numberingKey, setNumberingKey] = useState(0);
  useEffect(() => {
    let alive = true;
    adminsClient.accounts().then((v) => {
      if (alive) setActing(isActing(v));
    }).catch(() => {/* unknown → shown; the server still refuses */});
    return () => {
      alive = false;
    };
  }, []);
  // REQ-127 — two tabs: Account (everything below) and Billing (the plan). The address opens the
  // one asked for (?tab=billing; a pick's reason or a receipt's marker open Billing too)
  // REQ-513: a checklist deep link (#logo, #insurance…) names an Account-tab section
  const [tab, setTab] = useState<SettingsTab>(() =>
    typeof location === "undefined"
      ? "account"
      : settingsAnchorOf(location.hash)
      ? "account"
      : settingsTabOf(location.search)
  );
  const pickTab = (next: SettingsTab) => {
    setTab(next);
    const u = new URL(location.href);
    if (next === "account") u.searchParams.delete("tab");
    else u.searchParams.set("tab", next); // billing | systems (REQ-912)
    u.searchParams.delete("plan");
    history.replaceState(null, "", u.pathname + u.search);
  };

  useEffect(() => {
    let alive = true;
    profileClient.get()
      .then((profile) => {
        if (alive) setS({ loading: false, error: null, profile });
      })
      .catch((err: Error) => {
        if (alive) setS({ ...INITIAL, loading: false, error: err.message });
      });
    return () => {
      alive = false;
    };
  }, []);

  // REQ-513: reveal the section the checklist link named, once the cards are drawn — the
  // browser's own hash jump ran against the loading skeleton
  const revealed = useRef(false);
  useEffect(() => {
    if (revealed.current || s.loading || !s.profile || tab !== "account") {
      return;
    }
    revealed.current = true;
    revealSettingsAnchor(location.hash);
  }, [s.loading, s.profile, tab]);

  if (s.loading) {
    return (
      <>
        <ShimmerStyle />
        <PageHeaderSkeleton />
        <CardGridSkeleton rows={2} />
      </>
    );
  }
  if (s.error || !s.profile) {
    return (
      <div class="dashpage-error">
        {tFor(langSignal.value, "settings.loadError", {
          error: s.error ?? tFor(langSignal.value, "settings.unknownError"),
        })}
      </div>
    );
  }

  const p = s.profile;
  // REQ-254: the UI language is langSignal — the one switch the topbar EN/ES toggle and the
  // app-language select both flip — never this island's fetched copy of the profile, which a
  // toggle does not update (the top of the page stayed in the old language until a reload)
  const lang: Lang = langSignal.value === "es" ? "es" : "en";
  const t = tr(lang === "es");
  const onSaved = (next: Partial<ProfileSnapshot>) =>
    setS((cur) =>
      cur.profile ? { ...cur, profile: { ...cur.profile, ...next } } : cur
    );

  return (
    <>
      <section class="hero" style="grid-template-columns:1fr">
        <div class="hero__copy">
          <h1 class="hero__title">
            {/* REQ-501 (demo M35): `||` — an empty business name falls through to the next */}
            {p.identity?.businessName || p.identity?.displayName ||
              p.user.name || tFor(lang, "settings.yourBusiness")}
          </h1>
          <p class="hero__sub">{t.heroSub}</p>
        </div>
      </section>

      <nav class="settings-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "account"}
          class={`settings-tab${tab === "account" ? " settings-tab--on" : ""}`}
          data-cy="settings-tab-account"
          onClick={() => pickTab("account")}
        >
          {tFor(lang, "settings.tabAccount")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "billing"}
          class={`settings-tab${tab === "billing" ? " settings-tab--on" : ""}`}
          data-cy="settings-tab-billing"
          onClick={() => pickTab("billing")}
        >
          {tFor(lang, "settings.tabBilling")}
        </button>
        {/* REQ-912 — Systems: what DocuMonster runs on for this account */}
        <button
          type="button"
          role="tab"
          aria-selected={tab === "systems"}
          class={`settings-tab${tab === "systems" ? " settings-tab--on" : ""}`}
          data-cy="settings-tab-systems"
          onClick={() => pickTab("systems")}
        >
          {tFor(lang, "settings.tabSystems")}
        </button>
      </nav>

      {tab !== "account" ? <OtherTab tab={tab} snapshot={p} /> : (
        <>
          <div class="grid">
            <Card
              title={t.account}
              empty={t.nothingSet}
              rows={[
                [t.name, personName(p.user, p.actor)], // REQ-624: the person signed in
                [
                  t.phone,
                  // REQ-220: the phone is the sign-in, so it is not a field — it moves by
                  // "Transfer account" (owner only; an admin acting never sees the button)
                  // REQ-624: an editor acting for the account sees her own number here
                  (p.actor?.phoneNumber ?? p.user.phoneNumber)
                    ? (
                      <span style="display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap">
                        <span data-cy="settings-phone">
                          {fmtPhone(p.actor?.phoneNumber ?? p.user.phoneNumber)}
                        </span>
                        {!acting && <TransferAccount lang={lang} />}
                      </span>
                    )
                    : undefined,
                ],
                // UX-35: the email lives on ONE surface — the editable form
                // below. Repeating it read-only here competed with the form and
                // clipped long addresses at the card edge.
                [t.language, lang === "es" ? t.spanish : t.english],
              ]}
            />
            <Card
              title={t.businessIdentity}
              empty={t.nothingSet}
              rows={[
                [
                  t.businessName,
                  p.identity?.businessName || p.identity?.displayName,
                ],
                [t.legalName, p.identity?.legalName],
                [t.license, p.identity?.businessLicense],
              ]}
            />
          </div>

          <EditCard snapshot={p} onSaved={onSaved} />

          {/* REQ-929 — sign out after inactivity (the person's own) */}
          <IdleLogoutCard snapshot={p} onSaved={onSaved} />

          {/* REQ-1225 — simple or full top-bar search (the person's own) */}
          <SearchModeCard snapshot={p} onSaved={onSaved} />

          {/* REQ-1239 — bigger letters on every page (the person's own) */}
          <TextSizeCard snapshot={p} onSaved={onSaved} />

          <div class="grid">
            <AddressEditCard snapshot={p} onSaved={onSaved} />
            <InsuranceEditCard snapshot={p} onSaved={onSaved} />
          </div>

          {
            /* REQ-622 (demo cycle 4, p4-p6c): no Contract defaults card — its
            payment terms / deposit / warranty days were read by nothing; the
            payment terms are "Days to pay an invoice" in Edit details. */
          }
          <TaxEditCard snapshot={p} onSaved={onSaved} />

          {/* REQ-198/199: the account number and the starting numbers */}
          <NumberingCard refreshKey={numberingKey} />

          <PaymentsEditCard snapshot={p} onSaved={onSaved} />
          {/* REQ-808 — Square | Stripe | Custom button, one section */}
          <CardPaymentsTabs snapshot={p} onSaved={onSaved} />

          {/* REQ-623 (demo cycle 4, M26): automatic payment reminders */}
          <RemindersEditCard snapshot={p} onSaved={onSaved} />

          {/* REQ-1224: tell workers about new assignments — by text, by email */}
          <WorkerNoticesCard snapshot={p} onSaved={onSaved} />

          {!acting && (
            <DangerZoneCard
              snapshot={p}
              onReset={() => setNumberingKey((k) => k + 1)}
            />
          )}
        </>
      )}
    </>
  );
}
