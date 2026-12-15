/**
 * /invoices island — receivables view matching the canonical reference
 * (reference/extracted/DocuMonster Invoices.html). Despite the URL
 * saying "Invoices", the components share the Quotes code path with copy +
 * stage names swapped — that's why the classes are `.qph__*` / `.qkpi__*` /
 * `.qtrack__*` / `.qcard__*` (loaded from quotes.css).
 *
 * Structure:
 *   InvoicesHero  (.qph editorial header — outstanding total + sub)
 *   InvoicesKpis  (.qkpi 4-cell: Overdue / Out / Drafts / Paid this month)
 *   .qlay → 4 collapsible Track sections of InvoiceCard flip cards:
 *     01 Overdue · needs a poke      (sorted by daysOverdue desc, defaultOpen)
 *     02 Out for payment             (sorted by daysIn desc)
 *     03 Drafting                    (defaultOpen=false)
 *     04 Paid this month             (defaultOpen=false)
 */
import Backdrop from "../components/Backdrop.tsx";
import ConfirmRow from "../components/ConfirmRow.tsx"; // REQ-707
import CustomerLanguageSelect, {
  type CustomerLanguageValue,
} from "../components/CustomerLanguageSelect.tsx"; // REQ-715
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  type Customer,
  dashboardClient,
  type Invoice,
} from "../clients/dashboard.ts";
import { clientsClient } from "../clients/clients.ts";
import { fieldClient } from "../clients/field.ts"; // REQ-921
import ServiceSelect from "../components/ServiceSelect.tsx"; // REQ-921
import LineDetailsBox from "../components/LineDetailsBox.tsx"; // REQ-1221
import InvoiceDetailLines from "../components/InvoiceDetailLines.tsx"; // REQ-1221
import PayQrPanel from "../components/PayQrPanel.tsx"; // REQ-1222
import InvoiceActivity from "../components/InvoiceActivity.tsx"; // REQ-1230
import PrintLink from "../components/PrintLink.tsx"; // REQ-1222
import PrintOffer, { rememberPrintOffer } from "../components/PrintOffer.tsx"; // REQ-1222
import {
  type CatalogService,
  emptyServiceRow,
  jobNameFromServices,
  pickService,
  type ServiceRow,
  serviceRowsError,
  serviceRowsToLines,
} from "../../shared/documents/service-lines.ts"; // REQ-921
import type { QuoteCard } from "../clients/quotes.ts";
// REQ-727 (demo-loop cycle 5, c4-M16): every send goes through the send sheet
import InvoiceSendDialog from "../components/InvoiceSendDialog.tsx";
import type { SendDialogCustomer, SendDialogPick } from "../lib/send-dialog.ts";
import {
  dispatchChannels,
  finishDraftDates,
  invoiceDispatchBody,
  invoiceSendContact,
  invoiceSendReview,
} from "../lib/invoice-send-sheet.ts";
import type { SendPreviewDates } from "../../shared/quote-flow/send-preview.ts";
import {
  keepVisitFields,
  type VisitLine,
} from "../../shared/quote-flow/visit-groups.ts"; // REQ-791
import { I, ICN } from "../lib/dash-icons.tsx";
import {
  CardGridSkeleton,
  PageHeaderSkeleton,
  ShimmerStyle,
} from "../components/Skeletons.tsx";
import { fmtMoney, fmtMoneyExact } from "../lib/format.ts";
import { type Lang, langSignal, tFor, tnFor } from "../lib/i18n.ts";
import QuoteTrack from "./QuoteTrack.tsx";
import SearchSelect from "./SearchSelect.tsx"; // REQ-801
import {
  cardDate,
  cardHasEdit,
  contactFixRequest,
  detailStartMode,
  detailTitle,
  hasNudgeButton,
  hasSecondaryPaymentReceived,
  invoiceEditTarget,
  invoiceIsDraft,
  invoiceWhoLine,
  partialSendParts,
  paymentReceivedTarget,
  revealEditForm,
  revealPayForm,
  scheduledSubline,
  sendNowDates,
  type StageActionKind,
} from "../lib/invoice-card.ts";
import { refreshDash } from "../lib/dash-cache.ts";
import { Icon } from "../components/ui/Icon.tsx";
import {
  nudgeNote,
  outReadKey,
  paidReadKey,
  wasUndelivered,
} from "../../shared/documents/delivery-truth.ts";
import {
  draftingKpiSub,
  invoiceKpiTotals,
  invoicesHeroEyebrowKey,
  invoicesHeroGood,
  invoicesHeroMode,
  paidKpiInvoiceCents,
  reloadInvoiceData,
  scheduledHeroSubKey,
} from "../lib/headline-counts.ts";
import { followChanges, isDocChange } from "../lib/change-feed.ts";
// REQ-754 (demo-loop cycle 5v1, M5): every fetch on this page announces a
// successful invoice write to the owner's other tabs (an open /customers
// re-reads its owed total when an invoice is marked paid or deleted here).
// Reads pass straight through.
import { announcingFetch as fetch } from "../lib/owner-writes.ts";
import { invoiceClientName } from "../lib/invoice-client.ts"; // REQ-696
import { isChangeOrderMutable } from "../../shared/quote-flow/adjustment-guards.ts";
import {
  formatPhoneInput,
  formatShortDate,
} from "../../shared/quote-flow/format-helpers.ts";
import PaymentReceivedForm from "../components/PaymentReceivedForm.tsx";
import {
  EditDates,
  EditMoney,
  EditWho,
} from "../components/InvoiceEditMore.tsx"; // REQ-1262
import PaymentEditDialog, {
  type PaymentEditInvoice,
} from "../components/PaymentEditDialog.tsx"; // REQ-1263
import {
  paymentEditTargets,
  paymentOfActivity,
} from "../lib/activity-payment-edit.ts"; // REQ-1263
import { recordOptionLabel } from "../lib/payment-record-option.ts"; // REQ-1263
import {
  coEditBody,
  coEditChanged,
  type CoEditForm,
  coEditProblem,
  coEditStart,
} from "../lib/change-order-edit.ts"; // REQ-1264
import type { ActivityEvent } from "../../shared/documents/invoice-activity.ts"; // REQ-1263
import { createPortal } from "preact/compat"; // REQ-1263 (REQ-1231's rule)
import {
  type EditableInvoiceFields,
  editMoneyChanged,
  editMoreOf,
  editMorePatch,
  editMoreProblem,
  editTotals,
  type InvoiceEditMore,
} from "../lib/invoice-edit-fields.ts"; // REQ-1262
import MarkPaidDialog from "../components/MarkPaidDialog.tsx"; // REQ-930
import { confirmPaymentInit } from "../lib/mark-paid.ts"; // REQ-930
import {
  duplicateFromResponse,
  type DuplicatePayment,
} from "../lib/duplicate-payment.ts"; // REQ-1283
import { paymentRecordedText } from "../lib/payment-received.ts";
import { CustomerFields } from "../components/CustomerForm.tsx"; // REQ-625
import {
  customerCreatePayload,
  customerFormContactErrorKey, // REQ-1220
  type CustomerFormValues,
  emptyCustomerForm,
  validateCustomerForm,
} from "../../shared/customer-form/mod.ts";
import { composeAddress } from "../../shared/customer-address/mod.ts";
import {
  channelFailReason,
  type DispatchChannel,
  interpretSendResult,
  invoiceNotDeliveredCopy,
  invoicePartialCopy,
  type SendOutcome,
  summarizeInvoiceDispatch,
} from "../../shared/quote-flow/send-result.ts";
import {
  apiFieldErrorKey,
  customerFixHref,
} from "../lib/customer-card-edit.ts"; // REQ-695
import { docNumberOf } from "../../shared/documents/numbering.ts";
import { paidHow, paidLine } from "../../shared/documents/paid-how.ts"; // REQ-928
import { isExceedsAgreement } from "../../shared/documents/ledger.ts";
import { isExtraWorkLink } from "../../shared/documents/change-order-actions.ts"; // REQ-655
import { invoiceLinkPath } from "../lib/customer-link.ts"; // REQ-586
import { canTextClient, invoiceTextPhone } from "../lib/invoice-text-client.ts"; // REQ-691
import { InvoiceStageActions } from "../components/InvoiceStageActions.tsx"; // REQ-702
import {
  describeReminderCadence,
  invoiceReminderState,
  manualReminderDay,
  type ReminderSettings,
  reminderSettingsOf,
} from "../../shared/quote-flow/reminder-settings.ts"; // REQ-623, REQ-704
import {
  type DocState,
  isInvoiceIssued,
  isInvoiceLocked,
  workingCopy,
} from "../../shared/documents/versions.ts";
import { MAX_BULK_IDS, removalFor } from "../../shared/documents/removal.ts"; // REQ-627
import {
  bulkPlan,
  type BulkResult,
  bulkSkipNote,
  downloadInvoicesPdf,
  summarizeBulk,
} from "../lib/invoice-bulk.ts"; // REQ-627/629
import {
  type BillTo,
  billToFromCustomer,
  bpToPercent,
  buildInvoiceBody,
  centsToDollars,
  computeTotals,
  defaultInvoiceNetDays,
  defaultPaymentInstructions,
  dollarsToCents,
  dueDateFrom,
  EMPTY_BILL_TO,
  formatInvoiceHeadline,
  type FormLine,
  INVOICE_CONFIRM_CENTS,
  invoiceIssueBlock,
  invoiceNotSentCopy,
  isPresetNetDays,
  type LedgerPrefill,
  missingInfo,
  needsAmountConfirm,
  NET_DAYS_OPTIONS,
  newInvoiceCopy,
  newInvoiceDirty, // REQ-1218
  type NewInvoiceFieldErrors,
  newInvoiceFieldErrors,
  newInvoiceStatus,
  paymentSummary,
  percentOfLinesCents, // REQ-910
  percentToBp,
  prefillFromLedger,
  priorBillingFor,
  type PriorInvoice,
  sendChannel,
} from "../../shared/documents/invoice-form.ts";
import {
  cleanNote,
  INVOICE_NOTE_MAX,
  noteDraft,
  notePatch,
} from "../../shared/documents/invoice-note.ts"; // REQ-1177

/** REQ-201: the state words a headline uses, in the page language. */
function headlineLabels(lang: Lang): Partial<Record<DocState, string>> {
  return {
    draft: tFor(lang, "invoices.state.draft"),
    // REQ-481 (demo M28/m10): a scheduled installment is not a draft.
    scheduled: tFor(lang, "invoices.state.scheduled"),
    sent: tFor(lang, "invoices.state.sent"),
    revised: tFor(lang, "invoices.state.revised"),
    claimed: tFor(lang, "invoices.state.claimed"),
    paid: tFor(lang, "invoices.state.paid"),
    void: tFor(lang, "invoices.state.void"),
  };
}

/** "INV-5000 · Version 2 · Revised invoice — replaces previous version" */
function headlineOf(inv: Invoice, lang: Lang): string {
  return formatInvoiceHeadline(
    inv,
    headlineLabels(lang),
    tFor(lang, "invoices.versionWord"),
  );
}

/** REQ-202: the partial / overpaid line under an amount, or null when there is nothing to say. */
function PaymentState({ inv, lang }: { inv: Invoice; lang: Lang }) {
  const p = paymentSummary(inv);
  if (p.kind === "unpaid" || p.kind === "paid") return null;
  return (
    <div
      data-cy={p.kind === "overpaid" ? "invoice-overpaid" : "invoice-partial"}
      style="margin-top:4px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:12px;font-weight:700"
    >
      {p.kind === "partial"
        ? (
          <span style="color:var(--brand-teal,#144852)">
            {tFor(lang, "invoices.paidOf", {
              paid: fmtMoneyExact(p.paidCents),
              total: fmtMoneyExact(p.amountCents),
              balance: fmtMoneyExact(p.balanceCents),
            })}
          </span>
        )
        : (
          <span style="padding:2px 8px;border-radius:999px;background:#FFE7B5;color:#5A3D08;letter-spacing:.04em;text-transform:uppercase;font-size:10.5px;font-weight:800">
            {tFor(lang, "invoices.overpaidBy", {
              amount: fmtMoneyExact(p.overpaidCents),
            })}
          </span>
        )}
    </div>
  );
}

/** REQ-201: the "Unpublished changes" badge. */
function UnpublishedBadge({ lang }: { lang: Lang }) {
  return (
    <span
      data-cy="invoice-unpublished"
      style="display:inline-block;padding:2px 8px;border-radius:999px;background:#E4E0F7;color:#2C254A;letter-spacing:.04em;text-transform:uppercase;font-size:10.5px;font-weight:800;white-space:nowrap"
    >
      {tFor(lang, "invoices.unpublished")}
    </span>
  );
}

function hasPendingRevision(inv: Invoice): boolean {
  return !!inv.pendingRevision && Object.keys(inv.pendingRevision).length > 0;
}

interface State {
  loading: boolean;
  error: string | null;
  invoices: Invoice[];
  customers: Customer[];
}

const INITIAL: State = {
  loading: true,
  error: null,
  invoices: [],
  customers: [],
};

/** Map an Invoice.paymentIntent.method (lowercase canonical) to the
 *  customer-facing word used in the "customer paid X" subline. Returns
 *  "—" for missing/unknown values rather than an empty string so the
 *  card layout doesn't collapse. */
/** REQ-928: "Paid Nov 11" → "Paid Nov 11 · Electronic (Venmo)" when the method is known. */
function withHow(
  text: string,
  methods: string[] | undefined,
  lang: Lang,
): string {
  const how = paidHow((k, v) => tFor(lang, k, v), methods);
  return how ? `${text} · ${how}` : text;
}

function methodLabel(m: string | undefined, lang: Lang): string {
  switch (m) {
    case "check":
      return tFor(lang, "invoicesPage.method.check");
    case "venmo":
      return tFor(lang, "invoicesPage.method.venmo");
    case "zelle":
      return tFor(lang, "invoicesPage.method.zelle");
    case "cashapp":
      return tFor(lang, "invoicesPage.method.cashApp");
    case "paypal":
      return tFor(lang, "invoicesPage.method.paypal");
    case "cash":
      return tFor(lang, "invoicesPage.method.cash");
    case "ach":
      return tFor(lang, "invoicesPage.method.ach");
    case "card":
      return tFor(lang, "invoicesPage.method.card");
    case "other":
      return tFor(lang, "invoicesPage.method.other");
    default:
      return "—";
  }
}

/** ES weekday abbreviations (Sunday-first, matching Date#getUTCDay). */
const ES_WEEKDAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** "2026-05-19" → "Tue"/"mar" / "May 19"/"19 may" — short label for the
 *  forecast hero breakdown, in the page language (UX-38: the ES hero must
 *  never show en-US tokens). Falls back to the month-day form when the date
 *  is more than a week out. */
function shortDay(iso: string, lang: Lang): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (!Number.isFinite(d.getTime())) return iso;
  const diffDays = Math.round((d.getTime() - Date.now()) / (24 * 3600 * 1000));
  if (diffDays >= 0 && diffDays < 7) {
    if (lang === "es") return ES_WEEKDAYS[d.getUTCDay()];
    return d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  }
  return formatShortDate(iso, lang);
}

const fmtDate = cardDate;

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "—";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

interface EnrichedInvoice extends Invoice {
  /** REQ-174: days to pay, from the day it is sent (a batch invoice carries its subscription's) */
  netDays?: number;
  client: string;
  initials: string;
  invoiceRef: string;
  daysOverdue: number;
  daysIn: number;
  stage:
    | "scheduled"
    | "overdue"
    | "out"
    | "claimed"
    | "drafting"
    | "paid"
    | "void";
  /** REQ-691: the phone "Text client" would go to, or null */
  textPhone: string | null;
}

// REQ-1272: which invoices are drafts is one rule, in lib/invoice-card.ts —
// a part-paid ("pending") invoice is never one.
const isDraft = (inv: Invoice): boolean => invoiceIsDraft(inv);

function enrich(
  inv: Invoice,
  customers: Map<string, string>,
  now: Date,
  byId?: Map<string, Customer>,
): EnrichedInvoice {
  // REQ-696 (cycle 5, M22): no customer on file → the typed bill-to name
  const client = invoiceClientName(inv, customers);
  const today = now.toISOString().slice(0, 10);
  const due = inv.dueDate ?? "";
  const issued = inv.issuedDate ?? inv.createdAt ?? "";
  const rawStatus = (inv.status ?? "").toLowerCase();
  const isPaid = rawStatus === "paid" || !!inv.paidAt;
  const isClaimed = rawStatus === "claimed";
  const isScheduled = rawStatus === "scheduled";
  const draft = !isPaid && !isClaimed && !isScheduled && isDraft(inv);
  const daysOverdue =
    (!isPaid && !isClaimed && !isScheduled && !draft && due && due < today)
      ? Math.floor(
        (now.getTime() - new Date(due + "T00:00:00").getTime()) /
          (24 * 3600 * 1000),
      )
      : 0;
  const daysIn = issued
    ? Math.max(
      0,
      Math.floor(
        (now.getTime() - new Date(issued).getTime()) / (24 * 3600 * 1000),
      ),
    )
    : 0;
  // REQ-627: a voided invoice stays in the list, as Cancelled
  const stage: EnrichedInvoice["stage"] = rawStatus === "void"
    ? "void"
    : isPaid
    ? "paid"
    : isClaimed
    ? "claimed"
    : isScheduled
    ? "scheduled"
    : draft
    ? "drafting"
    : daysOverdue > 0
    ? "overdue"
    : "out";
  return {
    ...inv,
    client,
    initials: initialsOf(client),
    // REQ-198: the document number; rows older than numbering keep "#ID"
    invoiceRef: docNumberOf(inv),
    daysOverdue,
    daysIn,
    stage,
    textPhone: invoiceTextPhone(
      inv,
      inv.customerId ? byId?.get(inv.customerId) : undefined,
    ),
  };
}

const STAGE_MOOD: Record<
  EnrichedInvoice["stage"],
  {
    from: string;
    to: string;
    shadow: string;
    statusFg: string;
    /** i18n key resolved at render via `tFor(lang, labelKey)`. */
    labelKey: string;
  }
> = {
  overdue: {
    from: "#FFD9D9",
    to: "#FF6B6B",
    shadow: "rgba(255,107,107,0.30)",
    // REQ-1261: the chip is a white pill — white letters read as nothing
    statusFg: "#A32020",
    labelKey: "status.overdue",
  },
  out: {
    from: "#C8DDE0",
    to: "#56969E",
    shadow: "rgba(86,150,158,0.28)",
    statusFg: "#0F3036",
    labelKey: "invoicesPage.stage.out",
  },
  claimed: {
    from: "#FFE7B5",
    to: "#E5A331",
    shadow: "rgba(229,163,49,0.30)",
    statusFg: "#5A3D08",
    labelKey: "invoicesPage.stage.awaitingConfirmation",
  },
  scheduled: {
    from: "#E4E0F7",
    to: "#8B7DBF",
    shadow: "rgba(139,125,191,0.28)",
    statusFg: "#2C254A",
    labelKey: "invoicesPage.stage.scheduled",
  },
  drafting: {
    from: "#E1D7CD",
    to: "#9C8074",
    shadow: "rgba(156,128,116,0.32)",
    statusFg: "#3F2D24",
    labelKey: "status.draft",
  },
  paid: {
    from: "#CFE5C8",
    to: "#5FA34F",
    shadow: "rgba(81,152,67,0.30)",
    statusFg: "#1F3F18",
    labelKey: "status.paid",
  },
  // REQ-627
  void: {
    from: "#E6E6E3",
    to: "#9A9C97",
    shadow: "rgba(110,112,108,0.22)",
    statusFg: "#2E302C",
    labelKey: "invoices.state.void",
  },
};

interface ForecastEntry {
  expectedLandDate: string;
  amount: number;
  label: string;
  invoiceId: string;
  source: "claimed" | "sent_due" | "scheduled" | "paid";
}

interface ForecastResult {
  thisWeekCents: number;
  thisWeek: ForecastEntry[];
  nextWeekCents: number;
  atRiskCents: number;
  atRisk: ForecastEntry[];
  asOf: string;
}

/** The /invoices hero's forecast; `undefined` when the backend has none
 *  (older backends 404 → the legacy "outstanding total" headline). */
function fetchForecast(): Promise<ForecastResult | undefined> {
  return fetch("/api/invoices/forecast/this-week", { credentials: "include" })
    .then((r) => r.ok ? r.json() as Promise<ForecastResult> : undefined);
}

/** REQ-030: sessionStorage key carrying a send outcome across the reload. */
const SEND_FLASH_KEY = "pm:invoice-send-flash";

/** REQ-554 (demo-loop cycle 4, M9/m43/m52): what a card's action says once
 *  the list re-read — held by the PAGE, because the card it came from moves
 *  track (Upcoming → Sent, Awaiting → Paid) and remounts. */
type CardFlash =
  | { cy: string; text: string }
  | { cy: "send-partial"; went: string; failed: string };

/** REQ-727 (demo-loop cycle 5, c4-M16): a card's "Send now" / "Finish +
 *  send" asks for the send sheet. The PAGE renders it, outside the cards: a
 *  hovered card is transformed, which would trap a fixed overlay inside it. */
interface InvoiceSendSheet {
  inv: EnrichedInvoice;
  /** the dates the send stamps first — what the preview shows */
  dates: SendPreviewDates;
  /** the card's own send, run with the sheet's pick */
  send: (pick: SendDialogPick) => Promise<void>;
}

/** REQ-554 (m52): a half-delivered send — what went in green, only what
 *  failed in red, on a neutral amber note (not the failure red). */
function PartialSendNote(
  { went, failed }: { went: string; failed: string },
) {
  return (
    <p
      role="status"
      data-cy="send-partial"
      style="margin:0 0 12px;padding:10px 14px;border-radius:10px;background:#fdf6e3;border:1px solid #f0dca8;font-size:13.5px;font-weight:700;line-height:1.45"
    >
      <span
        data-cy="send-partial-went"
        style="color:#519843;display:inline-flex;align-items:center;gap:4px"
      >
        <Icon name="check" size={14} /> {went}
      </span>
      {" · "}
      <span data-cy="send-partial-failed" style="color:#a83b3b">{failed}</span>
    </p>
  );
}

export default function InvoicesPage(_props: { lang?: Lang }) {
  // Self-source the reactive UI language. Reading langSignal.value during
  // render makes this island re-render live when SettingsPage flips the
  // language. The optional `lang` prop is an ignored SSR seed.
  const lang = langSignal.value;
  const [s, setS] = useState<State>(INITIAL);
  const [forecast, setForecast] = useState<ForecastResult | undefined>(
    undefined,
  );
  /** REQ-030 (NW-25): the "Create & send" modal navigates away after
   *  dispatching — a half-delivered or failed send is carried across the
   *  reload (sessionStorage) and shown here instead of being dropped. */
  /** REQ-322 (demo m36): "Payment of $X recorded" after the detail's
   *  "Payment received" form saves — the page confirms, not just closes. */
  const [payFlash, setPayFlash] = useState<string | null>(null);
  /** REQ-554: the note a card's action left (sent / confirmed / reopened /
   *  half-delivered) — it outlives the card moving track. */
  const [cardFlash, setCardFlash] = useState<CardFlash | null>(null);
  /** REQ-727: the send sheet a card's "Send now" / "Finish + send" opened. */
  const [sendSheet, setSendSheet] = useState<InvoiceSendSheet | null>(null);
  const [sendFlash] = useState<
    {
      text: string;
      partial: boolean;
      parts?: { went: string; failed: string };
      notSent?: boolean;
      /** REQ-922: good news (Paper's PDF saved), green */
      ok?: boolean;
    } | null
  >(() => {
    try {
      const raw = globalThis.sessionStorage?.getItem(SEND_FLASH_KEY);
      if (!raw) return null;
      globalThis.sessionStorage.removeItem(SEND_FLASH_KEY);
      return JSON.parse(raw) as {
        text: string;
        partial: boolean;
        parts?: { went: string; failed: string };
        notSent?: boolean;
        ok?: boolean;
      };
    } catch {
      return null;
    }
  });
  // UX-02: /invoices?new=1 (the won-quote "Crear la factura" CTA) opens the
  // new-invoice modal directly.
  const [newOpen, setNewOpen] = useState(() =>
    typeof globalThis.location !== "undefined" &&
    new URLSearchParams(globalThis.location.search).get("new") === "1"
  );
  // REQ-206: /invoices?new=1&quoteId=<id> (the QuotesPage link) prefills the
  // form from the quote's ledger and keeps the invoice linked to the quote.
  const [newQuoteId] = useState<string | null>(() =>
    typeof globalThis.location !== "undefined"
      ? new URLSearchParams(globalThis.location.search).get("quoteId")
      : null
  );
  // REQ-655 (cycle 5, p18-9c): ...&extra=1 — "Bill extra work" on a quote
  // whose invoices are all paid; the new invoice bills past the agreement.
  const [newExtraWork] = useState(() =>
    typeof globalThis.location !== "undefined" &&
    isExtraWorkLink(globalThis.location.search)
  );
  // Deep link: /invoices?open=<id> opens that invoice's detail view
  // automatically (PDF p6 editing + p18 adjustments land here).
  const [openId, setOpenId] = useState<string | null>(() =>
    typeof globalThis.location !== "undefined"
      ? new URLSearchParams(globalThis.location.search).get("open")
      : null
  );
  // REQ-489 (demo-loop cycle 3, p8-pair1-d): bumped each time a card opens the
  // detail in pay mode, so the panel remounts and its REQ-018 initializer
  // reads the fresh ?pay=1 even when that invoice was already open.
  const [payNonce, setPayNonce] = useState(0);
  /** REQ-489: "Payment received" on a card opens the detail in pay mode IN
   *  PLACE — no page load. Only a call from another page navigates. */
  function openForPayment(id: string) {
    const target = paymentReceivedTarget(globalThis.location.href, id);
    if (!target.inPlace) {
      globalThis.location.assign(target.url);
      return;
    }
    history.replaceState(null, "", target.url);
    setOpenId(id);
    setPayNonce((n) => n + 1);
  }
  // REQ-552 (demo-loop cycle 4, m25): the detail renders above the hero, and
  // on desktop `.content` (not the window) is the scroller — once the
  // remounted detail is in the DOM, scroll its pay form into view and focus
  // the first method. 0 = no card click yet (a deep link lands at the top).
  useEffect(() => {
    if (payNonce > 0) revealPayForm(document);
  }, [payNonce]);
  // REQ-1244: a card's "Edit" opens the detail straight in edit mode, in
  // place — the same remount-and-reveal as "Payment received".
  const [editNonce, setEditNonce] = useState(0);
  function openForEdit(id: string) {
    const target = invoiceEditTarget(globalThis.location.href, id);
    if (!target.inPlace) {
      globalThis.location.assign(target.url);
      return;
    }
    history.replaceState(null, "", target.url);
    setOpenId(id);
    setEditNonce((n) => n + 1);
  }
  useEffect(() => {
    if (editNonce > 0) revealEditForm(document);
  }, [editNonce]);

  /** REQ-626: a card's "Open" — the editable detail panel, in-app; the
   *  panel renders above the hero, so bring it into view. */
  function openInvoice(id: string) {
    setOpenId(id);
    try {
      const url = new URL(globalThis.location.href);
      url.searchParams.set("open", id);
      url.searchParams.delete("pay");
      url.searchParams.delete("edit"); // REQ-1244
      history.replaceState(null, "", url.toString());
      // REQ-552 AMENDMENT (reconciled with develop on demo-fixes): the app
      // shell scrolls inside `.content`, not the window — scroll that.
      document.querySelector(".content")?.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    } catch { /* history unavailable — the panel still opens */ }
  }
  // REQ-627/629: multi-select — bulk Delete / Void, and one PDF to print
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkStep, setBulkStep] = useState<null | "delete" | "void">(null);
  const [bulkReason, setBulkReason] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<
    { text: string; error?: boolean } | null
  >(null);

  // Re-pull the invoice list after a mutation (discount / edit / change
  // order / payment received) so every displayed total is the live
  // `amount` — no full reload. REQ-243: the hero reads the forecast too, so
  // it is re-pulled with the list (a paid invoice stops being "expected").
  async function refreshInvoices() {
    const fresh = await reloadInvoiceData({
      invoices: () => dashboardClient.invoices(undefined),
      forecast: fetchForecast,
    });
    // A failed half keeps what it had rather than blanking the page.
    const invoices = fresh.invoices;
    if (invoices) setS((prev) => ({ ...prev, invoices }));
    if (fresh.forecast) setForecast(fresh.forecast);
    // REQ-727: a contact typed in the send sheet is saved on the customer —
    // re-read the customers, so the next sheet finds it on file.
    dashboardClient.customers().then((customers) => {
      if (Array.isArray(customers)) setS((prev) => ({ ...prev, customers }));
    }).catch(() => {/* the list keeps what it had */});
    // REQ-554 (demo cycle 4, m23): the sidebar's Invoices badge reads the
    // dash cache — a paid / sent / deleted invoice re-counts it too.
    refreshDash().catch(() => {/* the badge keeps its last count */});
  }

  useEffect(() => {
    let alive = true;
    // REQ-508 (demo cycle 3, m20): REQ-022's scheduled-invoice nudges are swept
    // by the backend's own minute timer — a page view no longer triggers them.
    Promise.all([
      dashboardClient.invoices(undefined).catch(() => [] as Invoice[]),
      dashboardClient.customers().catch(() => [] as Customer[]),
    ]).then(([invoices, customers]) => {
      if (!alive) return;
      setS({ loading: false, error: null, invoices, customers });
    }).catch((err: Error) => {
      if (!alive) return;
      setS({ ...INITIAL, loading: false, error: err.message });
    });
    // Forecast hero — fire-and-forget. If it 404s on older backends we
    // silently fall back to the legacy "outstanding total" headline.
    fetchForecast()
      .then((f) => {
        if (alive && f) setForecast(f);
      })
      .catch(() => {/* ignore */});
    return () => {
      alive = false;
    };
  }, []);

  // REQ-493 (demo-loop c3 m7): the list was re-read only after this page's
  // own actions, so a payment the client claimed stayed "Enviada" while the
  // topbar chip already said they paid. Follow the change feed — the
  // notifications the topbar polls, and the client's actions in this
  // browser's other tabs: a quote or invoice the client moved re-reads the
  // list and the forecast (refreshInvoices only touches stable setters).
  useEffect(() => followChanges(isDocChange, refreshInvoices), []);

  const customerNames = useMemo(
    () =>
      new Map(
        (Array.isArray(s.customers) ? s.customers : []).map((
          c,
        ) => [c.id, c.name]),
      ),
    [s.customers],
  );

  // REQ-691: the card's "Text client" reads the customer's phone
  const customersById = useMemo(
    () =>
      new Map(
        (Array.isArray(s.customers) ? s.customers : []).map((c) => [c.id, c]),
      ),
    [s.customers],
  );

  if (s.loading) {
    return (
      <>
        <ShimmerStyle />
        <PageHeaderSkeleton />
        <CardGridSkeleton rows={2} />
      </>
    );
  }
  if (s.error) {
    return (
      <div class="qpage-error">
        {tFor(lang, "invoicesPage.loadError")} {s.error}
      </div>
    );
  }

  const now = new Date();
  const enriched = (Array.isArray(s.invoices) ? s.invoices : []).map((i) =>
    enrich(i, customerNames, now, customersById)
  );

  const overdue = enriched.filter((i) => i.stage === "overdue").sort((a, b) =>
    b.daysOverdue - a.daysOverdue
  );
  const out = enriched.filter((i) => i.stage === "out").sort((a, b) =>
    b.daysIn - a.daysIn
  );
  const claimed = enriched.filter((i) => i.stage === "claimed").sort((a, b) =>
    (b.paymentIntent?.claimedAt ?? "").localeCompare(
      a.paymentIntent?.claimedAt ?? "",
    )
  );
  const scheduled = enriched.filter((i) => i.stage === "scheduled").sort((
    a,
    b,
  ) => (a.scheduledFor ?? "").localeCompare(b.scheduledFor ?? ""));
  const drafting = enriched.filter((i) => i.stage === "drafting");
  const monthCutoff = new Date(now.getFullYear(), now.getMonth(), 1);
  const paidThisMonth = enriched.filter((i) =>
    i.stage === "paid" && i.paidAt && new Date(i.paidAt) >= monthCutoff
  );

  // REQ-478 (M32): a reported-but-unconfirmed payment is still money out —
  // it counts in "Out for payment" and the outstanding total; every total is
  // the balance still owed (amount − paidCents).
  const kpiTotals = invoiceKpiTotals(enriched);
  const outstandingTotal = kpiTotals.outstandingCents;
  const overdueTotal = kpiTotals.overdueCents;
  const outTotal = kpiTotals.outTileCents;
  // REQ-317: the unsent installments of signed agreements — money still to
  // bill, so the hero never reads "All clear" over them.
  const scheduledTotal = scheduled.reduce(
    (sum, i) => sum + (i.amount ?? 0),
    0,
  );
  const nextScheduled = scheduled.find((i) => !!i.scheduledFor);
  const nextScheduledFor = nextScheduled?.scheduledFor;
  // REQ-551 (demo B2): one "paid" definition with /payments — what was
  // collected against each bill, min(paid, amount); overpayments are
  // flagged on the row (REQ-202), never counted as revenue.
  const paidThisMonthTotal = paidThisMonth.reduce(
    (sum, i) => sum + paidKpiInvoiceCents(i),
    0,
  );

  const openInv = openId ? enriched.find((i) => i.id === openId) : undefined;
  // REQ-627: voided invoices stay — newest cancellation first
  const cancelled = enriched.filter((i) => i.stage === "void").sort((a, b) =>
    (b.voidedAt ?? b.updatedAt ?? "").localeCompare(
      a.voidedAt ?? a.updatedAt ?? "",
    )
  );
  // REQ-629: "in view" = every invoice the tracks below list, in their order
  const inView = [
    ...overdue,
    ...claimed,
    ...out,
    ...scheduled,
    ...drafting,
    ...paidThisMonth,
    ...cancelled,
  ];
  const picked = inView.filter((i) => selected.has(i.id));
  const skipLabel = (reason: string) =>
    tFor(lang, `invoicesPage.bulk.skip.${reason}`);
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const endSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
    setBulkStep(null);
    setBulkReason("");
  };
  async function doBulkPrint() {
    if (bulkBusy || picked.length === 0) return;
    setBulkBusy(true);
    setBulkMsg(null);
    const r = await downloadInvoicesPdf(picked.map((i) => i.id));
    setBulkBusy(false);
    setBulkMsg(
      r.ok
        ? {
          text: tFor(lang, "invoicesPage.bulk.printed", { n: picked.length }),
        }
        : { text: tFor(lang, "invoicesPage.bulk.printFailed"), error: true },
    );
  }
  async function doBulkRemove(action: "delete" | "void") {
    const plan = bulkPlan(picked, action);
    if (bulkBusy || plan.apply.length === 0) return;
    setBulkBusy(true);
    setBulkMsg(null);
    try {
      const r = await fetch("/api/invoices/bulk-remove", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          ids: picked.map((i) => i.id),
          ...(action === "void" && bulkReason.trim()
            ? { reason: bulkReason.trim() }
            : {}),
        }),
      });
      if (!r.ok) {
        await r.body?.cancel();
        setBulkMsg({
          text: tFor(lang, "invoicesPage.bulk.failed"),
          error: true,
        });
        return;
      }
      const body = await r.json() as { results: BulkResult[] };
      const sum = summarizeBulk(body.results);
      const skipped = bulkSkipNote(sum.skipped, skipLabel);
      setBulkMsg({
        text: `${
          tFor(
            lang,
            action === "delete"
              ? "invoicesPage.bulk.deletedN"
              : "invoicesPage.bulk.voidedN",
            { n: sum.done },
          )
        }${
          skipped
            ? ` · ${
              tFor(lang, "invoicesPage.bulk.skippedN", { list: skipped })
            }`
            : ""
        }`,
      });
      setSelected(new Set());
      setBulkStep(null);
      setBulkReason("");
      await refreshInvoices();
    } finally {
      setBulkBusy(false);
    }
  }
  /** a card, with its checkbox while selecting */
  const cardFor = (inv: EnrichedInvoice, i: number) =>
    selecting
      ? (
        <div
          key={inv.id}
          style={`position:relative;border-radius:18px;${
            selected.has(inv.id)
              ? "outline:3px solid var(--brand-teal,#144852);outline-offset:2px"
              : ""
          }`}
        >
          <label
            style="position:absolute;z-index:5;top:10px;right:10px;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:999px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.18);cursor:pointer"
            aria-label={tFor(lang, "invoicesPage.bulk.selectOne", {
              ref: inv.invoiceRef,
            })}
          >
            <input
              type="checkbox"
              data-cy="invoice-select"
              data-id={inv.id}
              checked={selected.has(inv.id)}
              onChange={() => toggle(inv.id)}
              style="width:18px;height:18px;margin:0;cursor:pointer;accent-color:var(--brand-teal,#144852)"
            />
          </label>
          <InvoiceCard
            inv={inv}
            idx={i}
            now={now}
            lang={lang}
            onOpen={openInvoice}
            onEdit={openForEdit}
            onPaymentReceived={openForPayment}
            onRefresh={refreshInvoices}
            onFlash={setCardFlash}
            onSendSheet={setSendSheet}
          />
        </div>
      )
      : (
        <InvoiceCard
          key={inv.id}
          inv={inv}
          idx={i}
          now={now}
          lang={lang}
          onOpen={openInvoice}
          onEdit={openForEdit}
          onPaymentReceived={openForPayment}
          onRefresh={refreshInvoices}
          onFlash={setCardFlash}
          onSendSheet={setSendSheet}
        />
      );
  const planDelete = bulkPlan(picked, "delete");
  const planVoid = bulkPlan(picked, "void");
  const bulkBtn =
    "appearance:none;cursor:pointer;border-radius:9px;padding:9px 14px;font:inherit;font-size:13.5px;font-weight:700;white-space:nowrap";
  const bulkPrimary =
    `${bulkBtn};border:0;background:var(--brand-green,#519843);color:#fff;font-weight:800`;
  const bulkOutline =
    `${bulkBtn};background:#fff;border:1px solid var(--border,#d8dcd5);color:var(--brand-teal,#144852)`;
  const bulkDanger =
    `${bulkBtn};background:#fff;border:1px solid var(--brand-pink,#ff6b6b);color:var(--brand-pink-dark,#d94f4f)`;
  const bulkGhost =
    `${bulkBtn};background:none;border:0;color:var(--fg-muted,#6b7560)`;
  const bulkOff = ";opacity:.45;cursor:not-allowed";

  return (
    <>
      <PrintOffer lang={lang} />
      {sendFlash && sendFlash.ok
        ? (
          <p
            role="status"
            data-cy="invoice-sent"
            style="margin:0 0 12px;padding:10px 14px;border-radius:10px;background:var(--brand-green-soft,#e8f3e4);color:var(--brand-green,#519843);font-size:13.5px;font-weight:700"
          >
            {sendFlash.text}
          </p>
        )
        : sendFlash && sendFlash.partial && sendFlash.parts
        ? <PartialSendNote {...sendFlash.parts} />
        : sendFlash && (
          <p
            class="qcard__sendfail"
            role={sendFlash.notSent ? "status" : "alert"}
            data-cy={sendFlash.notSent
              ? "invoice-not-sent" // REQ-550: issued to nobody's inbox — a draft
              : sendFlash.partial
              ? "send-partial"
              : "invoice-send-failure"}
          >
            {sendFlash.text}
          </p>
        )}
      {cardFlash && "went" in cardFlash && (
        <PartialSendNote went={cardFlash.went} failed={cardFlash.failed} />
      )}
      {cardFlash && "text" in cardFlash && (
        <p
          role="status"
          data-cy={cardFlash.cy}
          style="margin:0 0 12px;padding:10px 14px;border-radius:10px;background:var(--brand-green-soft,#e8f3e4);color:var(--brand-green,#519843);font-size:13.5px;font-weight:700"
        >
          {cardFlash.text}
        </p>
      )}
      {payFlash && (
        <p
          role="status"
          data-cy="payment-recorded"
          style="margin:0 0 12px;padding:10px 14px;border-radius:10px;background:var(--brand-green-soft,#e8f3e4);color:var(--brand-green,#519843);font-size:13.5px;font-weight:700"
        >
          {payFlash}
        </p>
      )}
      {
        /* Rendered FIRST (above the hero) so the detail is what the
          contractor lands on when following an ?open= deep link. */
      }
      {openInv && (
        <InvoiceDetail
          key={`${openInv.id}:${payNonce}:${editNonce}`}
          inv={openInv}
          lang={lang}
          customers={Array.isArray(s.customers) ? s.customers : []}
          payTargets={paymentEditTargets(
            openInv.id,
            enriched,
            (i) =>
              recordOptionLabel(lang, { ...i, number: i.invoiceRef }, i.client),
          )}
          onClose={() => {
            setOpenId(null);
            const url = new URL(globalThis.location.href);
            url.searchParams.delete("open");
            url.searchParams.delete("pay");
            url.searchParams.delete("edit"); // REQ-1244
            history.replaceState(null, "", url.toString());
          }}
          onChanged={refreshInvoices}
          onPaymentRecorded={(cents) =>
            setPayFlash(paymentRecordedText(lang, cents))}
          onFlash={setCardFlash}
        />
      )}
      <InvoicesHero
        outstandingTotal={outstandingTotal}
        outstandingCount={overdue.length + out.length}
        // REQ-243: a claim waiting for confirmation is never "All clear".
        claimedCount={claimed.length}
        // REQ-317: a scheduled installment is money still to bill.
        scheduledCount={scheduled.length}
        scheduledCents={scheduledTotal}
        nextScheduledFor={nextScheduledFor}
        nextScheduledDue={nextScheduled?.dueDate}
        // REQ-411 (m34): a single after-completion bill reads "Bills on
        // completion", not "Next installment".
        nextScheduled={nextScheduled}
        overdueCount={overdue.length}
        totalInvoiceCount={enriched.length}
        forecast={forecast}
        lang={lang}
        onNew={() => setNewOpen(true)}
      />
      {newOpen && (
        <NewInvoiceModal
          customers={Array.isArray(s.customers) ? s.customers : []}
          invoices={Array.isArray(s.invoices) ? s.invoices : []}
          lang={lang}
          quoteId={newQuoteId}
          extraWork={newExtraWork}
          onClose={() => setNewOpen(false)}
        />
      )}
      <InvoicesKpis
        overdueCount={overdue.length}
        overdueTotal={overdueTotal}
        outCount={out.length}
        outTotal={outTotal}
        claimedCount={claimed.length}
        draftingCount={drafting.length}
        scheduledCount={scheduled.length}
        paidCount={paidThisMonth.length}
        paidTotal={paidThisMonthTotal}
        lang={lang}
      />

      {/* REQ-627/629: select invoices to print, delete or void together */}
      {!selecting && (
        <div style="display:flex;justify-content:flex-end;margin:4px 0 10px">
          <button
            type="button"
            data-cy="invoices-select-toggle"
            onClick={() => setSelecting(true)}
            style={bulkOutline}
          >
            {tFor(lang, "invoicesPage.bulk.select")}
          </button>
        </div>
      )}
      {selecting && (
        <div
          data-cy="invoices-bulk-bar"
          role="region"
          aria-label={tFor(lang, "invoicesPage.bulk.barLabel")}
          style="position:sticky;top:12px;z-index:40;margin:4px 0 14px;padding:12px 14px;border-radius:14px;background:#fff;border:1px solid var(--border,#d8dcd5);box-shadow:0 8px 28px rgba(20,72,82,.18);display:flex;flex-direction:column;gap:10px"
        >
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <strong
              data-cy="invoices-bulk-count"
              style="font-size:14px;color:var(--brand-teal,#144852);white-space:nowrap"
            >
              {tFor(lang, "invoicesPage.bulk.selectedN", { n: picked.length })}
            </strong>
            <button
              type="button"
              data-cy="invoices-bulk-select-all"
              onClick={() => setSelected(new Set(inView.map((i) => i.id)))}
              style={bulkGhost}
            >
              {tFor(lang, "invoicesPage.bulk.selectAll", { n: inView.length })}
            </button>
            {picked.length > 0 && (
              <button
                type="button"
                data-cy="invoices-bulk-clear"
                onClick={() => setSelected(new Set())}
                style={bulkGhost}
              >
                {tFor(lang, "invoicesPage.bulk.clear")}
              </button>
            )}
          </div>
          {bulkStep === null && (
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button
                type="button"
                data-cy="invoices-bulk-print"
                disabled={bulkBusy || picked.length === 0 ||
                  picked.length > MAX_BULK_IDS}
                onClick={doBulkPrint}
                style={bulkPrimary +
                  (picked.length === 0 || picked.length > MAX_BULK_IDS
                    ? bulkOff
                    : "")}
              >
                {bulkBusy ? "…" : tFor(lang, "invoicesPage.bulk.print")}
              </button>
              <button
                type="button"
                data-cy="invoices-bulk-delete"
                disabled={picked.length === 0}
                onClick={() => {
                  setBulkMsg(null);
                  setBulkStep("delete");
                }}
                style={bulkOutline + (picked.length === 0 ? bulkOff : "")}
              >
                {tFor(lang, "invoicesPage.bulk.delete")}
              </button>
              <button
                type="button"
                data-cy="invoices-bulk-void"
                disabled={picked.length === 0}
                onClick={() => {
                  setBulkMsg(null);
                  setBulkStep("void");
                }}
                style={bulkOutline + (picked.length === 0 ? bulkOff : "")}
              >
                {tFor(lang, "invoicesPage.bulk.void")}
              </button>
              <button
                type="button"
                data-cy="invoices-bulk-cancel"
                onClick={endSelecting}
                style={bulkGhost}
              >
                {tFor(lang, "invoicesPage.bulk.cancel")}
              </button>
            </div>
          )}
          {bulkStep !== null && (() => {
            const plan = bulkStep === "delete" ? planDelete : planVoid;
            const skipped = bulkSkipNote(
              plan.skip.reduce<Record<string, number>>((m, k) => {
                m[k.reason] = (m[k.reason] ?? 0) + 1;
                return m;
              }, {}),
              skipLabel,
            );
            return (
              <div
                data-cy="invoices-bulk-confirm"
                style="display:flex;flex-direction:column;gap:8px"
              >
                <p style="margin:0;font-size:13px;line-height:1.45;color:var(--fg,#144852)">
                  {plan.apply.length === 0
                    ? tFor(lang, `invoicesPage.bulk.none.${bulkStep}`)
                    : tFor(
                      lang,
                      bulkStep === "delete"
                        ? "invoicesPage.bulk.askDelete"
                        : "invoicesPage.bulk.askVoid",
                      { n: plan.apply.length },
                    )}
                  {skipped && (
                    <>
                      {" "}
                      <span data-cy="invoices-bulk-skips">
                        {tFor(lang, "invoicesPage.bulk.willSkip", {
                          list: skipped,
                        })}
                      </span>
                    </>
                  )}
                </p>
                {bulkStep === "void" && plan.apply.length > 0 && (
                  <input
                    type="text"
                    data-cy="invoices-bulk-reason"
                    value={bulkReason}
                    maxLength={500}
                    placeholder={tFor(
                      lang,
                      "invoicesPage.remove.reasonPlaceholder",
                    )}
                    onInput={(e) =>
                      setBulkReason((e.target as HTMLInputElement).value)}
                    style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d8dcd5);border-radius:8px;font:inherit;font-size:13.5px"
                  />
                )}
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  {plan.apply.length > 0 && (
                    <button
                      type="button"
                      data-cy="invoices-bulk-confirm-go"
                      disabled={bulkBusy}
                      onClick={() => doBulkRemove(bulkStep)}
                      style={bulkDanger}
                    >
                      {bulkBusy ? "…" : tFor(
                        lang,
                        bulkStep === "delete"
                          ? "invoicesPage.bulk.deleteN"
                          : "invoicesPage.bulk.voidN",
                        { n: plan.apply.length },
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    data-cy="invoices-bulk-back"
                    onClick={() => setBulkStep(null)}
                    style={bulkGhost}
                  >
                    {tFor(lang, "invoicesPage.bulk.back")}
                  </button>
                </div>
              </div>
            );
          })()}
          {bulkMsg && (
            <p
              role="status"
              data-cy="invoices-bulk-result"
              style={`margin:0;font-size:13px;font-weight:700;color:${
                bulkMsg.error
                  ? "var(--brand-pink-dark,#d94f4f)"
                  : "var(--brand-teal,#144852)"
              }`}
            >
              {bulkMsg.text}
            </p>
          )}
        </div>
      )}
      {bulkMsg && !selecting && (
        <p
          role="status"
          data-cy="invoices-bulk-result"
          style={`margin:0 0 10px;font-size:13px;font-weight:700;color:${
            bulkMsg.error
              ? "var(--brand-pink-dark,#d94f4f)"
              : "var(--brand-teal,#144852)"
          }`}
        >
          {bulkMsg.text}
        </p>
      )}
      <div class="qlay">
        <div>
          <QuoteTrack
            num="01"
            title={tFor(lang, "invoicesPage.track.overdueTitle")}
            count={overdue.length}
            unit={tFor(lang, "invoicesPage.unit.invoice")}
            defaultOpen
            storageKey="invoices:track:01"
          >
            {overdue.length === 0
              ? (
                <EmptyTrack
                  hint={tFor(lang, "invoicesPage.empty.overdue")}
                />
              )
              : (
                <div class="qcards">
                  {overdue.map(cardFor)}
                </div>
              )}
          </QuoteTrack>

          <QuoteTrack
            num="02"
            title={tFor(lang, "invoicesPage.track.awaitingTitle")}
            count={claimed.length}
            unit={tFor(lang, "invoicesPage.unit.invoice")}
            defaultOpen
            storageKey="invoices:track:awaiting"
          >
            {claimed.length === 0
              ? (
                <EmptyTrack
                  hint={tFor(lang, "invoicesPage.empty.awaiting")}
                />
              )
              : (
                <div class="qcards" data-cy="awaiting-confirmation-track">
                  {claimed.map(cardFor)}
                </div>
              )}
          </QuoteTrack>

          <QuoteTrack
            num="03"
            title={tFor(lang, "invoicesPage.track.outTitle")}
            count={out.length}
            unit={tFor(lang, "invoicesPage.unit.invoice")}
            defaultOpen
            storageKey="invoices:track:02"
          >
            {out.length === 0
              ? <EmptyTrack hint={tFor(lang, "invoicesPage.empty.out")} />
              : (
                <div class="qcards">
                  {out.map(cardFor)}
                </div>
              )}
          </QuoteTrack>

          <QuoteTrack
            num="04"
            title={tFor(lang, "invoicesPage.track.upcomingTitle")}
            count={scheduled.length}
            unit={tFor(lang, "invoicesPage.unit.invoice")}
            /* P-31/P-09: an invoice with a live CTA must not hide behind a
               collapsed track — open whenever there is something actionable. */
            defaultOpen={scheduled.length > 0}
            storageKey="invoices:track:upcoming"
          >
            {scheduled.length === 0
              ? (
                <EmptyTrack
                  hint={tFor(lang, "invoicesPage.empty.scheduled")}
                />
              )
              : (
                <div class="qcards" data-cy="upcoming-track">
                  {scheduled.map(cardFor)}
                </div>
              )}
          </QuoteTrack>

          <QuoteTrack
            num="05"
            title={tFor(lang, "invoicesPage.track.draftingTitle")}
            count={drafting.length}
            unit={tFor(lang, "invoicesPage.unit.invoice")}
            defaultOpen={drafting.length > 0}
            storageKey="invoices:track:03"
          >
            {drafting.length === 0
              ? (
                <EmptyTrack
                  hint={tFor(lang, "invoicesPage.empty.drafting")}
                />
              )
              : (
                <div class="qcards">
                  {drafting.map(cardFor)}
                </div>
              )}
          </QuoteTrack>

          <QuoteTrack
            num="06"
            title={tFor(lang, "invoicesPage.track.paidTitle")}
            count={paidThisMonth.length}
            unit={tFor(lang, "invoicesPage.unit.invoice")}
            defaultOpen={false}
            storageKey="invoices:track:04"
          >
            {paidThisMonth.length === 0
              ? <EmptyTrack hint={tFor(lang, "invoicesPage.empty.paid")} />
              : (
                <div class="qcards">
                  {paidThisMonth.map(cardFor)}
                </div>
              )}
          </QuoteTrack>

          {/* REQ-627: voided invoices stay on record, as Cancelled */}
          <QuoteTrack
            num="07"
            title={tFor(lang, "invoicesPage.track.cancelledTitle")}
            count={cancelled.length}
            unit={tFor(lang, "invoicesPage.unit.invoice")}
            defaultOpen={false}
            storageKey="invoices:track:cancelled"
          >
            {cancelled.length === 0
              ? (
                <EmptyTrack
                  hint={tFor(lang, "invoicesPage.empty.cancelled")}
                />
              )
              : (
                <div class="qcards" data-cy="invoices-cancelled-track">
                  {cancelled.map(cardFor)}
                </div>
              )}
          </QuoteTrack>
        </div>
      </div>
      {
        /* REQ-727 (demo-loop cycle 5, c4-M16): a card's send sheet — here,
          outside the cards (a hovered card is transformed, and would trap a
          fixed overlay). Nothing is sent until its Send. */
      }
      {sendSheet && (
        <InvoiceSendDialog
          lang={lang}
          invoice={{
            id: sendSheet.inv.id,
            number: sendSheet.inv.invoiceRef,
            lang: sendSheet.inv.lang,
          }}
          customer={invoiceSendContact(
            sendSheet.inv,
            (Array.isArray(s.customers) ? s.customers : []).find((c) =>
              c.id === sendSheet.inv.customerId
            ),
          )}
          dates={sendSheet.dates}
          review={invoiceSendReview(sendSheet.inv, sendSheet.dates)}
          onCancel={() => setSendSheet(null)}
          onSend={async (pick) => {
            await sendSheet.send(pick);
            setSendSheet(null);
          }}
        />
      )}
    </>
  );
}

/* ---------------- Hero ---------------- */

function InvoicesHero(
  {
    outstandingTotal,
    outstandingCount,
    claimedCount,
    scheduledCount = 0,
    scheduledCents = 0,
    nextScheduledFor,
    nextScheduledDue,
    nextScheduled,
    overdueCount,
    totalInvoiceCount,
    forecast,
    lang,
    onNew,
  }: {
    outstandingTotal: number;
    outstandingCount: number;
    claimedCount: number;
    scheduledCount?: number;
    scheduledCents?: number;
    nextScheduledFor?: string;
    /** REQ-697: when that next scheduled bill is due */
    nextScheduledDue?: string;
    nextScheduled?: { installmentTotal?: number };
    overdueCount: number;
    totalInvoiceCount: number;
    forecast?: ForecastResult;
    lang: Lang;
    onNew: () => void;
  },
) {
  const mode = invoicesHeroMode({
    totalInvoiceCount,
    outstandingCount,
    claimedCount,
    scheduledCount,
    scheduledCents,
    outstandingCents: outstandingTotal, // REQ-566
    forecast,
  });
  const trulyEmpty = mode === "empty";
  const haveForecast = !!forecast &&
    (forecast.thisWeekCents > 0 || forecast.nextWeekCents > 0 ||
      forecast.atRiskCents > 0);
  return (
    <header class="qph">
      <div class="qph__copy">
        <div class="qph__eyebrow">
          <span class="qph__eyebrow-dot" />{" "}
          {/* REQ-697 (m13): only a week-scoped headline names a week */}
          {tFor(lang, invoicesHeroEyebrowKey(mode))}
        </div>
        <h1
          class={invoicesHeroGood(mode)
            ? "qph__title qph__title--good"
            : "qph__title"}
          data-cy="forecast-hero"
        >
          {trulyEmpty
            ? (
              <>
                {tFor(lang, "invoicesPage.hero.emptyPre")}{" "}
                <em>{tFor(lang, "invoicesPage.hero.emptyEm")}</em>.
              </>
            )
            : mode === "claimed"
            ? (
              <>
                {tFor(
                  lang,
                  claimedCount === 1
                    ? "invoicesPage.hero.claimed.one"
                    : "invoicesPage.hero.claimed.other",
                  { n: claimedCount },
                )} <em>{tFor(lang, "invoicesPage.hero.claimedEm")}</em>.
              </>
            )
            : mode === "scheduled"
            ? (
              <>
                {(() => {
                  // REQ-697: "{amount} scheduled — not sent yet."
                  const [pre, post] = tFor(lang, "invoicesPage.hero.scheduled")
                    .split("{amount}");
                  return (
                    <>
                      {pre}
                      <em>{fmtMoney(scheduledCents)}</em>
                      {post ?? ""}
                    </>
                  );
                })()}
              </>
            )
            : mode === "clear"
            ? (
              <>
                {tFor(lang, "invoicesPage.hero.clearPre")}{" "}
                <em>{tFor(lang, "invoicesPage.hero.clearEm")}</em>.
              </>
            )
            : mode === "thisWeek"
            ? (
              <>
                <em>{fmtMoney(forecast!.thisWeekCents)}</em>{" "}
                {tFor(lang, "invoicesPage.hero.expectedThisWeek")}
                <br />
                {tFor(lang, "invoicesPage.hero.across")} {forecast!.thisWeek
                  .length} {tFor(
                    lang,
                    forecast!.thisWeek.length === 1
                      ? "invoicesPage.unitPayment.one"
                      : "invoicesPage.unitPayment.other",
                    { n: forecast!.thisWeek.length },
                  )}.
              </>
            )
            : mode === "nextWeek"
            ? (
              <>
                {tFor(lang, "invoicesPage.hero.quietPre")}{" "}
                <em>{fmtMoney(forecast!.nextWeekCents)}</em>{" "}
                {tFor(lang, "invoicesPage.hero.comingNextWeek")}
              </>
            )
            : (
              <>
                <em>{fmtMoney(outstandingTotal)}</em>{" "}
                {tFor(lang, "invoicesPage.hero.onTheWay")}
                <br />
                {/* REQ-478: the total includes claimed bills, so the count does too */}
                {tFor(lang, "invoicesPage.hero.across")}{" "}
                {outstandingCount + claimedCount} {tFor(
                  lang,
                  outstandingCount + claimedCount === 1
                    ? "invoicesPage.unitInvoice.one"
                    : "invoicesPage.unitInvoice.other",
                  { n: outstandingCount + claimedCount },
                )}.
              </>
            )}
        </h1>
        <p class="qph__sub">
          {trulyEmpty
            ? <>{tFor(lang, "invoicesPage.sub.empty")}</>
            : mode === "claimed"
            ? <>{tFor(lang, "invoicesPage.sub.claimed")}</>
            : mode === "scheduled"
            ? (
              <span data-cy="hero-scheduled-next">
                {tFor(lang, scheduledHeroSubKey(nextScheduled))}{" "}
                <strong>
                  {nextScheduledFor
                    ? formatShortDate(nextScheduledFor, lang)
                    : "—"}
                </strong>{" "}
                {
                  /* REQ-697 (m13): the reminder date is not the due date —
                    name both ("…remind you to send it on 22 nov · due 29 nov") */
                }
                {nextScheduledDue && (
                  <span data-cy="hero-scheduled-due">
                    · {tFor(lang, "invoicesPage.sub.scheduledDue", {
                      date: formatShortDate(nextScheduledDue, lang),
                    })}
                    {" "}
                  </span>
                )}
                · {scheduledCount} {tFor(
                  lang,
                  scheduledCount === 1
                    ? "invoicesPage.unitScheduled.one"
                    : "invoicesPage.unitScheduled.other",
                  { n: scheduledCount },
                )}
              </span>
            )
            : haveForecast && forecast!.thisWeek.length > 0
            ? (
              <span data-cy="forecast-breakdown">
                {forecast!.thisWeek.slice(0, 3).map((e, i) => (
                  <span key={e.invoiceId}>
                    {i > 0 ? " · " : ""}
                    {shortDay(e.expectedLandDate, lang)}:{" "}
                    <strong>{e.label} {fmtMoney(e.amount)}</strong>
                  </span>
                ))}
              </span>
            )
            : overdueCount > 0
            ? (
              <>
                <strong>{overdueCount}</strong> {tFor(
                  lang,
                  overdueCount === 1
                    ? "invoicesPage.sub.pastDueVerb.one"
                    : "invoicesPage.sub.pastDueVerb.other",
                  { n: overdueCount },
                )} {tFor(lang, "invoicesPage.sub.pastDue")}
              </>
            )
            : <>{tFor(lang, "invoicesPage.sub.nothingPastDue")}</>}
        </p>
        {haveForecast && forecast!.atRiskCents > 0
          ? (
            <p
              class="qph__sub"
              style="color:#a83b3b"
              data-cy="forecast-at-risk"
            >
              ⚠ <strong>{fmtMoney(forecast!.atRiskCents)}</strong>{" "}
              {tFor(lang, "invoicesPage.atRisk.across")} {forecast!.atRisk
                .length} {tFor(lang, "invoicesPage.atRisk.overdue")} {tFor(
                  lang,
                  forecast!.atRisk.length === 1
                    ? "invoicesPage.unitInvoice.one"
                    : "invoicesPage.unitInvoice.other",
                  { n: forecast!.atRisk.length },
                )}.
            </p>
          )
          : null}
        <div class="qph__cta-row">
          <button
            type="button"
            class="qph__cta"
            data-cy="invoice-new"
            onClick={onNew}
            style="appearance:none;cursor:pointer;font:inherit"
          >
            <I d={ICN.plus} size={14} sw={2.5} />{" "}
            {tFor(lang, "invoicesPage.newInvoice")}
          </button>
          {
            /* UX-23: nothing to export on an empty account — and when shown,
              the ghost must be legible on the cream page, not the .qph__cta
              white-on-transparent ghost the audit measured. REQ-794: two
              links — all, unpaid; the paid-this-year export lives on
              /reports (REQ-795). */
          }
          {/* REQ-208: the full exports — every invoice, or only the open ones */}
          {!trulyEmpty && (
            <a
              class="qph__cta qph__cta--ghost"
              data-cy="invoice-export-all"
              href="/api/invoices/export.csv?status=all"
              style="background:transparent;border:1px solid var(--brand-teal);color:var(--brand-teal)"
            >
              {tFor(lang, "export.invoicesAll")}
            </a>
          )}
          {!trulyEmpty && (
            <a
              class="qph__cta qph__cta--ghost"
              data-cy="invoice-export-unpaid"
              href="/api/invoices/export.csv?status=unpaid"
              style="background:transparent;border:1px solid var(--brand-teal);color:var(--brand-teal)"
            >
              {tFor(lang, "export.invoicesUnpaid")}
            </a>
          )}
        </div>
      </div>
    </header>
  );
}

/* ---------------- KPIs ---------------- */

function InvoicesKpis(
  {
    overdueCount,
    overdueTotal,
    outCount,
    outTotal,
    claimedCount = 0,
    draftingCount,
    scheduledCount = 0,
    paidCount,
    paidTotal,
    lang,
  }: {
    overdueCount: number;
    overdueTotal: number;
    outCount: number;
    /** out + claimed balances (REQ-478) */
    outTotal: number;
    /** reported payments awaiting the contractor's confirmation (REQ-478) */
    claimedCount?: number;
    draftingCount: number;
    /** REQ-481 (m10): installments waiting for their send day */
    scheduledCount?: number;
    paidCount: number;
    paidTotal: number;
    lang: Lang;
  },
) {
  return (
    <div class="qkpi">
      <div class={`qkpi__cell${overdueCount > 0 ? " qkpi__cell--accent" : ""}`}>
        <div class="qkpi__lbl">{tFor(lang, "status.overdue")}</div>
        <div class="qkpi__val">{fmtMoney(overdueTotal)}</div>
        <div class="qkpi__sub">
          {overdueCount} {tFor(
            lang,
            overdueCount === 1
              ? "invoicesPage.unitInvoice.one"
              : "invoicesPage.unitInvoice.other",
            { n: overdueCount },
          )}
        </div>
      </div>
      <div class="qkpi__cell">
        <div class="qkpi__lbl">{tFor(lang, "invoicesPage.kpi.out")}</div>
        <div class="qkpi__val">{fmtMoney(outTotal)}</div>
        <div class="qkpi__sub">
          {claimedCount > 0
            ? tnFor(lang, "invoicesPage.kpi.outSubClaimed", claimedCount, {
              n: outCount,
              c: claimedCount,
            })
            : tFor(lang, "invoicesPage.kpi.outSub", { n: outCount })}
        </div>
      </div>
      <div class="qkpi__cell">
        <div class="qkpi__lbl">{tFor(lang, "invoicesPage.kpi.drafting")}</div>
        <div class="qkpi__val">{draftingCount}</div>
        <div class="qkpi__sub" data-cy="invoices-kpi-drafting-sub">
          {(() => {
            // REQ-481 (m10): "no drafts open" never sits beside a scheduled one.
            const sub = draftingKpiSub(draftingCount, scheduledCount);
            return tFor(lang, sub.key, { n: sub.n });
          })()}
        </div>
      </div>
      <div class="qkpi__cell">
        <div class="qkpi__lbl">{tFor(lang, "invoicesPage.kpi.paid")}</div>
        <div class="qkpi__val">{fmtMoney(paidTotal)}</div>
        <div class="qkpi__sub">
          {tnFor(lang, "invoicesPage.kpi.paidSub", paidCount)}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Empty track copy ---------------- */

function EmptyTrack({ hint }: { hint: string }) {
  return (
    <div style="padding:14px 4px;color:var(--fg-muted, #6b7560);font-size:13.5px;line-height:1.5">
      {hint}
    </div>
  );
}

/* ---------------- Invoice card (flip) ---------------- */

/** Change-order row as returned by GET /invoices/:id/change-orders. */
interface ChangeOrderRow {
  id: string;
  description: string;
  deltaAmountCents: number;
  status: "pending" | "approved" | "declined";
  createdAt: string;
}

const CO_CHIP_COLOR: Record<ChangeOrderRow["status"], string> = {
  pending: "#b07d2a",
  approved: "var(--brand-green)",
  declined: "#a83b3b",
};

/* ------- Adjustment API helpers (shared by InvoiceCard + InvoiceDetail) ------- */

/** POST an immediate discount (dollars are converted by callers — CENTS here). */
function postDiscount(
  invoiceId: string,
  discountCents: number,
): Promise<Response> {
  return fetch(`/api/invoices/${invoiceId}/discount`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ discountCents }),
  });
}

/** POST a pending change order; resolves to the created row's id. */
async function postChangeOrder(
  invoiceId: string,
  description: string,
  deltaAmountCents: number,
): Promise<string | null> {
  const r = await fetch(`/api/invoices/${invoiceId}/change-orders`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ description, deltaAmountCents }),
  });
  if (!r.ok) return null;
  const co = await r.json() as { id: string };
  return co.id;
}

async function fetchChangeOrders(
  invoiceId: string,
): Promise<ChangeOrderRow[] | null> {
  try {
    const r = await fetch(`/api/invoices/${invoiceId}/change-orders`, {
      credentials: "include",
    });
    if (!r.ok) return null;
    return await r.json() as ChangeOrderRow[];
  } catch {
    return null;
  }
}

/* ---------------- Invoice detail (?open= deep link) ---------------- */

/** Loose string field off the open-shaped Invoice ([k: string]: unknown). */
function strField(inv: Invoice, key: string): string | undefined {
  const v = (inv as Record<string, unknown>)[key];
  return typeof v === "string" && v.trim() ? v : undefined;
}

interface EditableLine {
  description: string;
  /** REQ-1221: the line's own description (the service's, as edited) */
  details?: string;
  /** Dollars as typed (converted to integer cents on save). */
  price: string;
  quantity: number;
  unit?: string;
  /** REQ-788/REQ-910: an overhead line — the batch's, or one added by hand. */
  overhead?: boolean;
}

function lineItemsOf(inv: Invoice): EditableLine[] {
  const raw = (inv as Record<string, unknown>).lineItems;
  if (!Array.isArray(raw)) return [];
  return raw.map((li) => {
    const row = (li ?? {}) as Record<string, unknown>;
    return {
      description: typeof row.description === "string" ? row.description : "",
      ...(typeof row.details === "string" ? { details: row.details } : {}), // REQ-1221
      price: typeof row.price === "number" ? String(row.price / 100) : "",
      quantity: typeof row.quantity === "number" ? row.quantity : 1,
      ...(typeof row.unit === "string" ? { unit: row.unit } : {}),
      ...(row.overhead === true ? { overhead: true } : {}),
    };
  });
}

/**
 * InvoiceDetail — the invoice's detail view, opened by /invoices?open=<id>.
 * Hosts the PDF p6 edit surface ([data-cy=invoice-edit] → PUT /invoices/:id)
 * and the p18 adjustments: [data-cy=invoice-discount-btn] (POST /discount)
 * and [data-cy=invoice-change-order-btn] (POST /change-orders → shareable
 * /co/<id> approval link). Change orders list with live pending / approved /
 * declined status; the total row always shows the live `amount` (a pending
 * or declined order never moves it — only customer approval does, server-
 * side, after which `onChanged` re-pulls the list).
 *
 * NOTE — DOM order in here is load-bearing for the TDD specs' loose
 * selectors: the section renders BEFORE the hero (no earlier "$"/"Amount"
 * text), the change-order form's first field is a textarea (the page's
 * first visible input), and the "$"-bearing rows (list, discount, total)
 * come AFTER the forms.
 */
/* ---------------- REQ-627: void ---------------- */

/** "Cancelled Nov 12 by Alexander — Wrong address" */
function voidedLine(inv: Invoice, lang: Lang): string {
  const base = tFor(lang, "invoicesPage.remove.voidedOn", {
    date: inv.voidedAt ? formatShortDate(inv.voidedAt.slice(0, 10), lang) : "—",
  });
  const who = inv.voidedBy?.name
    ? ` ${
      tFor(lang, "invoicesPage.remove.voidedBy", { name: inv.voidedBy.name })
    }`
    : "";
  return `${base}${who}${inv.voidReason ? ` — ${inv.voidReason}` : ""}`;
}

/**
 * The void step for a sent invoice (or one with payments): why it is a void
 * and not a delete, an optional reason, and the payments note. One danger
 * action, one outlined ("Void & duplicate"), a ghost "Keep it".
 */
function VoidPanel(
  { inv, lang, onCancel, onDone }: {
    inv: Invoice;
    lang: Lang;
    onCancel: () => void;
    onDone: (draftId?: string) => void | Promise<void>;
  },
) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const hasPayments = removalFor(inv, 0).hasPayments;
  async function go(duplicate: boolean) {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(
        duplicate
          ? `/api/invoices/${inv.id}/void-duplicate`
          : `/api/invoices/${inv.id}/void`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}),
        },
      );
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErr(tFor(lang, `invoicesPage.remove.err.${body.reason ?? "other"}`));
        return;
      }
      await onDone(duplicate ? body.draft?.id : undefined);
    } finally {
      setBusy(false);
    }
  }
  const btn =
    "appearance:none;cursor:pointer;border-radius:9px;padding:8px 13px;font:inherit;font-size:13px;font-weight:700;white-space:nowrap";
  return (
    <div
      data-cy="invoice-void-panel"
      onClick={(e) => e.stopPropagation()}
      style="margin-top:8px;padding:12px;border:1px solid var(--border,#d8dcd5);border-radius:10px;background:#fff;display:flex;flex-direction:column;gap:8px;text-align:left;width:100%;box-sizing:border-box"
    >
      <p style="margin:0;font-size:13px;line-height:1.45;color:var(--fg,#144852)">
        {tFor(lang, "invoicesPage.remove.voidExplain")}
      </p>
      {hasPayments && (
        <p
          data-cy="invoice-void-payments-note"
          style="margin:0;font-size:12.5px;line-height:1.45;color:#5A3D08;background:#FFF4DB;border-radius:8px;padding:6px 9px"
        >
          {tFor(lang, "invoicesPage.remove.paymentsNote")}
        </p>
      )}
      <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560)">
        {tFor(lang, "invoicesPage.remove.reasonLabel")}
        <input
          type="text"
          data-cy="invoice-void-reason"
          value={reason}
          maxLength={500}
          placeholder={tFor(lang, "invoicesPage.remove.reasonPlaceholder")}
          onInput={(e) => setReason((e.target as HTMLInputElement).value)}
          style="width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d8dcd5);border-radius:8px;font:inherit;font-size:13.5px;font-weight:400"
        />
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <button
          type="button"
          data-cy="invoice-void-confirm"
          disabled={busy}
          onClick={() => go(false)}
          style={`${btn};background:#fff;border:1px solid var(--brand-pink,#ff6b6b);color:var(--brand-pink-dark,#d94f4f)`}
        >
          {tFor(lang, "invoicesPage.remove.voidYes")}
        </button>
        <button
          type="button"
          data-cy="invoice-void-duplicate"
          disabled={busy}
          onClick={() => go(true)}
          title={tFor(lang, "invoicesPage.remove.duplicateHint")}
          style={`${btn};background:#fff;border:1px solid var(--border,#d8dcd5);color:var(--brand-teal,#144852)`}
        >
          {tFor(lang, "invoicesPage.remove.voidDuplicate")}
        </button>
        <button
          type="button"
          data-cy="invoice-void-cancel"
          onClick={onCancel}
          style={`${btn};background:none;border:0;color:var(--fg-muted,#6b7560)`}
        >
          {tFor(lang, "invoicesPage.detail.deleteNo")}
        </button>
      </div>
      {err && (
        <p
          role="alert"
          style="margin:0;font-size:12.5px;font-weight:700;color:var(--brand-pink-dark,#d94f4f)"
        >
          {err}
        </p>
      )}
    </div>
  );
}

function InvoiceDetail(
  {
    inv,
    lang,
    customers,
    payTargets,
    onClose,
    onChanged,
    onPaymentRecorded,
    onFlash,
  }: {
    inv: EnrichedInvoice;
    lang: Lang;
    /** REQ-1262: the account's customers — Edit can move the invoice to one */
    customers: Customer[];
    /** REQ-1263: the invoices one of this invoice's payments may be moved to */
    payTargets: PaymentEditInvoice[];
    onClose: () => void;
    onChanged: () => void | Promise<void>;
    /** REQ-322: the recorded amount (INTEGER CENTS) for the page's flash. */
    onPaymentRecorded: (cents: number) => void;
    /** REQ-702 (cycle 5, m21): the page note a send / reminder leaves. */
    onFlash: (f: CardFlash | null) => void;
  },
) {
  // REQ-702 (demo-loop cycle 5, m21): the card's dispatch actions — Send
  // now, Finish + send, Send reminder — in the panel too, the same way.
  // REQ-727 (cycle 5, c4-M16): the panel's Send now / Finish + send open
  // the send sheet too — here, over the panel; nothing is sent until its Send.
  const [sendSheet, setSendSheet] = useState<InvoiceSendSheet | null>(null);
  const dispatch = useInvoiceDispatch(inv, lang, {
    onFlash,
    onRefresh: onChanged,
    onSendSheet: setSendSheet,
  });
  function runStageAction(kind: StageActionKind, e: Event) {
    if (kind === "sendNow" || kind === "finishSend") {
      return dispatch.openSendSheet(e);
    }
    return dispatch.doSendNudge(e);
  }
  type Mode = "none" | "edit" | "discount" | "co" | "pay";
  // REQ-018: /invoices?open=<id>&pay=1 lands straight on "Payment received".
  // REQ-1244: …&edit=1 lands straight on the edit form (never when cancelled).
  const [mode, setMode] = useState<Mode>(() =>
    typeof globalThis.location !== "undefined"
      ? detailStartMode(globalThis.location.search, inv.status === "void")
      : "none"
  );
  // REQ-1244: a panel that STARTS in edit mode (a card's Edit, or a fresh
  // load of …&edit=1) brings its form on screen — on a sent invoice it sits
  // below the pay QR and the reminder line, off a phone's first screen.
  useEffect(() => {
    if (mode === "edit") revealEditForm(document);
  }, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // REQ-1263: a payment listed in this invoice's activity, open in its edit
  // form; the nonce re-reads the activity after a save that moved no total
  const [editPay, setEditPay] = useState<ActivityEvent | null>(null);
  const [payEditNonce, setPayEditNonce] = useState(0);
  const editPayment = editPay ? paymentOfActivity(editPay, inv.id) : null;
  // REQ-1264: a change order of this invoice, open in its edit form here
  const [coEdit, setCoEdit] = useState<
    { id: string; form: CoEditForm; err: string | null } | null
  >(null);
  const [coSavedId, setCoSavedId] = useState<string | null>(null);
  async function saveCoEdit(co: ChangeOrderRow) {
    if (!coEdit || busy) return;
    const problem = coEditProblem(coEdit.form);
    if (problem) {
      setCoEdit({ ...coEdit, err: tFor(lang, problem) });
      return;
    }
    // nothing changed: close, and do not send it back to the customer
    if (!coEditChanged(co, coEdit.form)) {
      setCoEdit(null);
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(`/api/invoices/${inv.id}/change-orders/${co.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(coEditBody(coEdit.form)),
      });
      if (!r.ok) {
        setCoEdit({
          ...coEdit,
          err: tFor(
            lang,
            r.status === 409
              ? "invoicesPage.adjust.coApprovedLocked"
              : "invoicesPage.adjust.errCoEdit",
          ),
        });
        if (r.status === 409) {
          const rows = await fetchChangeOrders(inv.id);
          if (rows) setChangeOrders(rows);
        }
        return;
      }
      const rows = await fetchChangeOrders(inv.id);
      if (rows) setChangeOrders(rows);
      setCoEdit(null);
      setCoSavedId(co.id);
    } catch {
      setCoEdit({
        ...coEdit,
        err: tFor(lang, "invoicesPage.adjust.errCoEdit"),
      });
    } finally {
      setBusy(false);
    }
  }
  // REQ-167: delete asks inline first — never a browser dialog
  const [confirmDelete, setConfirmDelete] = useState(false);
  // REQ-623 (demo cycle 4, M26): the business's reminder setting, so the
  // detail can say whether automatic reminders run for this invoice
  const [reminders, setReminders] = useState<ReminderSettings | null>(null);
  const [muted, setMuted] = useState(!!inv.remindersMuted);
  useEffect(() => {
    let alive = true;
    dashboardClient.profile()
      .then((p) => {
        if (alive) setReminders(reminderSettingsOf(p?.identity ?? null));
      })
      .catch(() => {/* unknown → the row stays hidden */});
    return () => {
      alive = false;
    };
  }, []);
  async function doToggleReminders() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/invoices/${inv.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ remindersMuted: !muted }),
      });
      if (!r.ok) {
        setErr(tFor(lang, "settings.saveFailed"));
        return;
      }
      setMuted(!muted);
      await onChanged();
    } finally {
      setBusy(false);
    }
  }
  const reminderState = reminders
    ? invoiceReminderState(
      { status: inv.status, remindersMuted: muted },
      reminders,
    )
    : "none";
  // REQ-627: what removing THIS invoice means — delete, void, or neither
  const removal = removalFor(inv, 0);
  const [voidOpen, setVoidOpen] = useState(false);
  // REQ-629: the print-ready PDF of this one invoice
  const [pdfBusy, setPdfBusy] = useState(false);
  async function doDownloadPdf() {
    if (pdfBusy) return;
    setPdfBusy(true);
    setErr(null);
    const r = await downloadInvoicesPdf([inv.id]);
    if (!r.ok) setErr(tFor(lang, "invoicesPage.bulk.printFailed"));
    setPdfBusy(false);
  }

  async function doDelete() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await fetch(`/api/invoices/${inv.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!r.ok) {
        setErr(tFor(lang, "invoicesPage.detail.errDelete"));
        return;
      }
      onClose();
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  // Edit surface (PUT /api/invoices/:id). REQ-201: an issued invoice's
  // edits wait as a pending revision — the form shows the WORKING copy (the
  // live record with the pending edits folded in), never the stale published one.
  const draft = workingCopy(inv) as EnrichedInvoice;
  const locked = isInvoiceLocked(inv);
  // REQ-627: a voided invoice is cancelled — nothing on it changes either
  const voided = inv.status === "void";
  const [editJobName, setEditJobName] = useState(
    strField(draft, "jobName") ?? "",
  );
  // REQ-1177: the invoice's own description (its note — never the quote's
  // copy or a batch's generated visit list)
  const [editDesc, setEditDesc] = useState(
    () => noteDraft(draft),
  );
  const [editAmount, setEditAmount] = useState(
    draft.amount != null ? String(draft.amount / 100) : "",
  );
  const [editItems, setEditItems] = useState<EditableLine[]>(() =>
    lineItemsOf(draft)
  );
  /** REQ-921: the services a line may bill */
  const [editCatalog, setEditCatalog] = useState<CatalogService[]>([]);
  useEffect(() => {
    let alive = true;
    fieldClient.taskTypes("").then((types) => {
      if (alive && Array.isArray(types)) setEditCatalog(types);
    }).catch(() => {/* the dropdown keeps each line's own name */});
    return () => {
      alive = false;
    };
  }, []);
  // REQ-1262: every other field the invoice was made with — customer and
  // bill-to, service address and dates, discount, tax, dates, terms, how to pay
  // An invoice made from a customer alone has no bill-to of its own: the
  // form then starts from that customer's card (also once the list arrives).
  const linkedCustomer = customers.find((c) => c.id === draft.customerId) ??
    null;
  const [more, setMore] = useState<InvoiceEditMore>(() =>
    editMoreOf(draft as EditableInvoiceFields, linkedCustomer)
  );
  useEffect(() => {
    if (!linkedCustomer) return;
    setMore((m) =>
      Object.values(m.billTo).some((v) => v.trim()) ? m : {
        ...m,
        billTo:
          editMoreOf(draft as EditableInvoiceFields, linkedCustomer).billTo,
      }
    );
  }, [linkedCustomer?.id]);
  /** the subtotal of an invoice that has no lines: its total, less tax, plus discount */
  const baseCents = Math.max(
    0,
    (draft.amount ?? 0) -
      (typeof draft.taxCents === "number" ? draft.taxCents : 0) +
      (typeof draft.discountCents === "number" ? draft.discountCents : 0),
  );
  const formLines = (items: EditableLine[]) =>
    items.map((li) => ({
      description: li.description,
      quantity: li.quantity,
      price: dollarsToCents(li.price),
    }));
  const liveTotals = editTotals(formLines(editItems), more, baseCents);
  /** A line changed: the total follows the lines, the discount and the tax. */
  function updateLines(next: EditableLine[]) {
    setEditItems(next);
    setEditAmount(
      centsToDollars(editTotals(formLines(next), more, baseCents).totalCents),
    );
  }
  /** REQ-1262: a field of the wider form changed; a discount or tax change
   *  moves the total at once. */
  function updateMore(next: InvoiceEditMore) {
    const moneyMoved = next.discount !== more.discount ||
      next.taxRate !== more.taxRate;
    setMore(next);
    if (moneyMoved) {
      setEditAmount(
        centsToDollars(
          editTotals(formLines(editItems), next, baseCents).totalCents,
        ),
      );
    }
  }
  // REQ-910: "10 % of the lines above" → one more line, priced now, flagged
  // overhead (the same flag the batch's REQ-788 line carries).
  const [pctInput, setPctInput] = useState("10");
  function addPercentLine() {
    const cents = percentOfLinesCents(
      editItems.map((li) => ({
        description: li.description,
        quantity: li.quantity,
        price: dollarsToCents(li.price),
      })),
      Number(pctInput),
    );
    updateLines([
      ...editItems,
      {
        description: tFor(lang, "invoicesPage.detail.overheadLine"),
        quantity: 1,
        price: centsToDollars(cents),
        overhead: true,
      },
    ]);
  }

  // REQ-201: publish the pending revision — version + 1 on the same link.
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishNote, setPublishNote] = useState<string | null>(null);
  async function doPublish(notify: boolean) {
    if (publishBusy) return;
    setPublishBusy(true);
    setErr(null);
    setPublishNote(null);
    try {
      const published = await dashboardClient.publishInvoice(inv.id, notify);
      setPublishNote(
        tFor(
          lang,
          notify ? "invoices.published" : "invoices.publishedQuiet",
          { n: published.version ?? 0, customer: inv.client },
        ),
      );
      await onChanged();
    } catch (e) {
      const reason = e && typeof e === "object" &&
          typeof (e as { body?: { reason?: unknown } }).body === "object"
        ? (e as { body: { reason?: unknown } }).body?.reason
        : undefined;
      setErr(
        reason === "locked_paid"
          ? tFor(lang, "invoices.publishLocked")
          : reason === "nothing_to_publish"
          ? tFor(lang, "invoices.publishNothing")
          : tFor(lang, "invoices.publishFailed"),
      );
    } finally {
      setPublishBusy(false);
    }
  }

  // Discount — the input takes FOCUS the moment the form opens (the spec
  // types straight into cy.focused()). Focused via a callback ref, which
  // Preact invokes synchronously at DOM commit — a useEffect (deferred to
  // rAF) could land after the harness already queried document.activeElement.
  const [discountDollars, setDiscountDollars] = useState("");
  const focusOnMount = (el: HTMLInputElement | null) => el?.focus();

  // Change orders — loaded eagerly so pending/approved/declined states are
  // visible without any clicks.
  const [coDesc, setCoDesc] = useState("");
  const [coDollars, setCoDollars] = useState("");
  const [coLink, setCoLink] = useState<string | null>(null);
  const [changeOrders, setChangeOrders] = useState<ChangeOrderRow[] | null>(
    null,
  );
  useEffect(() => {
    fetchChangeOrders(inv.id).then((rows) => {
      if (rows) setChangeOrders(rows);
    });
  }, [inv.id]);

  function switchMode(next: Mode) {
    setErr(null);
    setMode((cur) => (cur === next ? "none" : next));
  }

  async function doSaveEdit() {
    if (busy) return;
    // REQ-921: a line added here must bill a picked service
    if (editItems.some((li) => !li.description.trim())) {
      setErr(tFor(lang, "serviceLines.err.pick"));
      return;
    }
    // REQ-1262: the wider form's own checks (email, dates, discount, tax)
    const problem = editMoreProblem(more, liveTotals.subtotalCents);
    if (problem) {
      setErr(tFor(lang, problem));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const cents = Math.round(Number(editAmount) * 100);
      const body: Record<string, unknown> = {
        ...editMorePatch(draft as EditableInvoiceFields, more, {
          scheduled: inv.stage === "scheduled",
          customer: linkedCustomer,
        }),
      };
      // the stored subtotal and tax follow whenever the lines or the money
      // rules can have moved them (they used to be left as first saved)
      if (
        editItems.length > 0 ||
        editMoneyChanged(draft as EditableInvoiceFields, more)
      ) {
        body.subtotalCents = liveTotals.subtotalCents;
        body.taxCents = liveTotals.taxCents;
      }
      if (editJobName.trim()) body.jobName = editJobName.trim();
      // REQ-1177: only a change is saved; an emptied box removes it
      Object.assign(body, notePatch(draft, editDesc));
      if (Number.isFinite(cents) && cents > 0) body.amount = cents;
      if (editItems.length > 0) {
        // REQ-791: a batch visit whose text is unchanged keeps its date /
        // service / address, so the bill still groups by address, then date
        body.lineItems = keepVisitFields(
          (draft as { lineItems?: VisitLine[] }).lineItems,
          editItems.map((li) => ({
            description: li.description,
            ...(li.details?.trim() ? { details: li.details.trim() } : {}), // REQ-1221
            quantity: li.quantity,
            ...(li.unit ? { unit: li.unit } : {}),
            ...(li.overhead ? { overhead: true } : {}), // REQ-910
            price: Math.round(Number(li.price) * 100) || 0,
          })),
        );
      }
      const r = await fetch(`/api/invoices/${inv.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        setErr(tFor(lang, "invoicesPage.detail.errSave"));
        return;
      }
      setMode("none");
      // REQ-910: an issued invoice's edit is a pending revision (REQ-201) —
      // say so, next to the publish buttons, instead of a quiet badge.
      if (isInvoiceIssued(inv)) {
        setPublishNote(
          tFor(lang, "invoices.savedUnpublished", { customer: inv.client }),
        );
      }
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function doApplyDiscount() {
    if (busy) return;
    const cents = Math.round(Number(discountDollars) * 100);
    if (!cents || cents <= 0) {
      setErr(tFor(lang, "invoicesPage.adjust.errDiscountAmount"));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const r = await postDiscount(inv.id, cents);
      if (!r.ok) {
        // P-41: the pending-claim 409 gets its explicit warning copy.
        setErr(await discountErrorCopy(r, lang));
        return;
      }
      setDiscountDollars("");
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function doCreateCo() {
    if (busy) return;
    const cents = Math.round(Number(coDollars) * 100);
    if (!coDesc.trim() || !cents) {
      setErr(tFor(lang, "invoicesPage.adjust.errCoFields"));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const coId = await postChangeOrder(inv.id, coDesc.trim(), cents);
      if (!coId) {
        setErr(tFor(lang, "invoicesPage.adjust.errCoCreate"));
        return;
      }
      setCoLink(`${globalThis.location.origin}/co/${coId}`);
      setCoDesc("");
      setCoDollars("");
      const rows = await fetchChangeOrders(inv.id);
      if (rows) setChangeOrders(rows);
    } finally {
      setBusy(false);
    }
  }

  const discountCents =
    typeof (inv as Record<string, unknown>).discountCents === "number"
      ? (inv as Record<string, unknown>).discountCents as number
      : 0;
  const jobName = strField(inv, "jobName");
  // REQ-706 (cycle 5, p18-9a): the client is named once in the header
  const header = detailTitle({
    jobName,
    client: inv.client,
    invoiceRef: inv.invoiceRef,
  });
  const moodLabel = tFor(lang, STAGE_MOOD[inv.stage].labelKey);
  const eyebrowStyle =
    "font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--fg-muted,#6b7560)";
  const secondaryBtn =
    "appearance:none;cursor:pointer;background:#fff;border:1px solid var(--border,#d8dcd5);border-radius:9px;padding:8px 13px;font:inherit;font-size:13px;font-weight:700;color:var(--brand-teal,#144852)";
  const primaryBtn =
    "appearance:none;cursor:pointer;border:0;border-radius:9px;padding:8px 14px;background:var(--brand-green,#519843);color:#fff;font:inherit;font-size:13px;font-weight:800";
  // REQ-167: the one destructive button — outlined coral, never a gradient
  const dangerBtn =
    "appearance:none;cursor:pointer;background:#fff;border:1px solid var(--brand-pink,#ff6b6b);border-radius:9px;padding:8px 13px;font:inherit;font-size:13px;font-weight:700;color:var(--brand-pink-dark,#d94f4f)";
  const ghostBtn =
    "appearance:none;cursor:pointer;background:none;border:0;padding:8px 10px;font:inherit;font-size:13px;font-weight:700;color:var(--fg-muted,#6b7560)";
  // REQ-202: a locked action — visibly off, the tooltip says why
  const lockedBtn =
    "appearance:none;cursor:not-allowed;opacity:.5;background:#fff;border:1px solid var(--border,#d8dcd5);border-radius:9px;padding:8px 13px;font:inherit;font-size:13px;font-weight:700;color:var(--brand-teal,#144852)";
  const fieldStyle =
    "width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid var(--border,#d8dcd5);border-radius:8px;font:inherit;font-size:13.5px";
  const formBox =
    "margin-top:14px;display:flex;flex-direction:column;gap:10px;background:rgba(0,0,0,0.03);border-radius:10px;padding:12px 14px";

  return (
    <section
      data-cy="invoice-detail"
      style="background:#fff;border:1px solid var(--border,#d8dcd5);border-radius:16px;padding:20px 22px;margin-bottom:22px;box-shadow:0 10px 30px rgba(20,72,82,0.08)"
    >
      <div style="display:flex;align-items:flex-start;gap:12px">
        <div style="flex:1;min-width:0">
          <div style={eyebrowStyle}>
            {tFor(lang, "invoicesPage.back.eyebrow")}
          </div>
          <h2 style="margin:4px 0 0;font-size:20px;font-weight:800;color:var(--fg,#144852);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
            {header.title}
          </h2>
          <div style="margin-top:2px;font-size:12.5px;color:var(--fg-muted,#6b7560)">
            {header.sub}
          </div>
          {/* REQ-201: number · version · state */}
          <div
            data-cy="invoice-headline"
            style="margin-top:4px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:12.5px;font-weight:700;color:var(--fg,#144852)"
          >
            <span>{headlineOf(inv, lang)}</span>
            {hasPendingRevision(inv) && <UnpublishedBadge lang={lang} />}
          </div>
          {/* REQ-928: when and how it was paid */}
          {(inv.status === "paid" || inv.paidAt) && (
            <div
              data-cy="invoice-paid-how"
              style="margin-top:4px;font-size:12.5px;font-weight:700;color:var(--brand-teal,#144852)"
            >
              {paidLine(
                (k, v) => tFor(lang, k, v),
                lang === "es" ? "es" : "en",
                inv,
              )}
            </div>
          )}
          {locked && (
            <div
              data-cy="invoice-locked"
              style="margin-top:4px;font-size:12px;color:var(--fg-muted,#6b7560)"
            >
              {/* REQ-1236: paid is no longer "locked" — Edit still works */}
              {tFor(lang, "invoices.paidEditNote")}
            </div>
          )}
        </div>
        <span style="font-size:10.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:4px 10px;border-radius:999px;border:1px solid currentColor;color:var(--brand-teal,#144852);white-space:nowrap">
          {moodLabel}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={tFor(lang, "common.close")}
          style="appearance:none;cursor:pointer;background:none;border:0;padding:4px;color:var(--fg-muted,#6b7560)"
        >
          <I d={ICN.x} size={16} sw={2.5} />
        </button>
      </div>

      {
        /* REQ-1177: the invoice's own description, as last saved (an
          unpublished change included — the badge above says so) */
      }
      {cleanNote(draft.note) && (
        <div
          data-cy="invoice-detail-note"
          style="margin-top:12px;padding:10px 12px;border-radius:10px;background:rgba(20,72,82,0.04);font-size:13.5px;line-height:1.5;color:var(--fg,#144852)"
        >
          <div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--fg-muted,#6b7560);margin-bottom:2px">
            {tFor(lang, "invoicesPage.detail.description")}
          </div>
          <div style="white-space:pre-wrap;overflow-wrap:anywhere">
            {cleanNote(draft.note)}
          </div>
        </div>
      )}
      {/* REQ-1222: the pay QR itself, for the customer to scan */}
      <PayQrPanel invoice={inv} lang={lang} />

      {
        /* REQ-623 (demo cycle 4, M26): whether automatic reminders run for
          this invoice, and its own mute */
      }
      {reminderState !== "none" && reminders && (
        <div
          data-cy="invoice-detail-reminders"
          data-state={reminderState}
          style="margin-top:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:var(--surface-2,#f6f7f3);border-radius:10px;padding:10px 12px"
        >
          <span style="flex:1;min-width:0;font-size:12.5px;color:var(--fg-muted,#6b7560)">
            {reminderState === "on"
              // REQ-704 (cycle 5, m60): the customer's steps, then day 30
              // split out — it alerts the owner only, as Settings says
              ? describeReminderCadence(
                reminders.days,
                inv.client && inv.client !== "—" ? inv.client : tFor(
                  lang,
                  "invoicesPage.detail.reminders.customerFallback",
                ),
                (k, v) => tFor(lang, k, v),
              )
              : reminderState === "off"
              ? (
                <a href="/settings#reminders" style="color:inherit">
                  {tFor(lang, "invoicesPage.detail.reminders.off")}
                </a>
              )
              : tFor(lang, "invoicesPage.detail.reminders.muted")}
          </span>
          {reminderState !== "off" && (
            <button
              type="button"
              data-cy="invoice-detail-mute"
              aria-pressed={muted}
              onClick={doToggleReminders}
              disabled={busy}
              style={ghostBtn}
            >
              {muted
                ? tFor(lang, "invoicesPage.detail.reminders.unmute")
                : tFor(lang, "invoicesPage.detail.reminders.mute")}
            </button>
          )}
        </div>
      )}

      {/* REQ-201: a pending revision — publish it (and tell the customer) */}
      {hasPendingRevision(inv) && (
        <div
          data-cy="invoice-pending-revision"
          style="margin-top:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:rgba(139,125,191,0.10);border-radius:10px;padding:10px 12px"
        >
          <span style="flex:1;min-width:0;font-size:12.5px;color:var(--fg-muted,#6b7560)">
            {/* REQ-1236: on a paid invoice, what publishing does to the money */}
            {tFor(
              lang,
              locked ? "invoices.unpublishedPaid" : "invoices.unpublished",
            )}
          </span>
          <button
            type="button"
            data-cy="invoice-publish-quiet"
            onClick={() => doPublish(false)}
            disabled={publishBusy || busy}
            style={ghostBtn}
          >
            {tFor(lang, "invoices.publishQuiet")}
          </button>
          <button
            type="button"
            data-cy="invoice-publish-notify"
            onClick={() => doPublish(true)}
            disabled={publishBusy || busy}
            style={primaryBtn}
          >
            {publishBusy
              ? tFor(lang, "invoices.publishing")
              : tFor(lang, "invoices.publishNotify")}
          </button>
        </div>
      )}
      {publishNote && (
        <p
          role="status"
          data-cy="invoice-published-note"
          style="margin:10px 0 0;font-size:13px;font-weight:700;color:var(--brand-green,#519843)"
        >
          {publishNote}
        </p>
      )}

      <div
        data-cy="invoice-detail-dispatch"
        style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:14px"
      >
        {
          /* REQ-702 (cycle 5, m21): the stage action + the customer's link —
            the same component as the card's back */
        }
        <InvoiceStageActions
          stage={inv.stage}
          invoiceId={inv.id}
          invoiceLang={inv.lang}
          lang={lang}
          busy={dispatch.busy || busy}
          cyPrefix="invoice-detail"
          showStageCta
          onStageAction={runStageAction}
          primaryStyle={primaryBtn}
          secondaryStyle={secondaryBtn}
        />
      </div>
      <CardSendNotes
        fail={dispatch.sendFail?.word(lang) ?? null}
        note={dispatch.sendNote?.word(lang) ?? null}
      />
      {sendSheet && (
        <InvoiceSendDialog
          lang={lang}
          invoice={{
            id: sendSheet.inv.id,
            number: sendSheet.inv.invoiceRef,
            lang: sendSheet.inv.lang,
          }}
          customer={invoiceSendContact(sendSheet.inv, undefined)}
          dates={sendSheet.dates}
          review={invoiceSendReview(sendSheet.inv, sendSheet.dates)}
          onCancel={() => setSendSheet(null)}
          onSend={async (pick) => {
            await sendSheet.send(pick);
            setSendSheet(null);
          }}
        />
      )}

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
        {
          /* REQ-202: a paid invoice is locked — discount / change order / delete are off.
            REQ-1236: Edit is not — a paid invoice is corrected like a sent one */
        }
        <button
          type="button"
          data-cy="invoice-edit"
          onClick={() => switchMode("edit")}
          disabled={voided}
          style={voided ? lockedBtn : secondaryBtn}
        >
          {tFor(lang, "invoicesPage.detail.editBtn")}
        </button>
        <button
          type="button"
          data-cy="invoice-discount-btn"
          onClick={() => switchMode("discount")}
          disabled={locked || voided}
          title={locked ? tFor(lang, "invoices.paidNoMore") : undefined}
          style={locked || voided ? lockedBtn : secondaryBtn}
        >
          {tFor(lang, "invoicesPage.detail.discountBtn")}
        </button>
        <button
          type="button"
          data-cy="invoice-change-order-btn"
          onClick={() => switchMode("co")}
          disabled={locked || voided}
          title={locked ? tFor(lang, "invoices.paidNoMore") : undefined}
          style={locked || voided ? lockedBtn : secondaryBtn}
        >
          {tFor(lang, "invoicesPage.detail.changeOrderBtn")}
        </button>
        {/* REQ-629: download the print-ready PDF */}
        <button
          type="button"
          data-cy="invoice-download-pdf"
          onClick={doDownloadPdf}
          disabled={pdfBusy}
          style={secondaryBtn}
        >
          {pdfBusy ? "…" : tFor(lang, "invoicesPage.detail.downloadPdf")}
        </button>
        {/* REQ-1222: the print PDF inline in a new tab */}
        <PrintLink
          invoiceId={inv.id}
          lang={lang}
          cy="invoice-detail-print"
          style={`${secondaryBtn};text-decoration:none;display:inline-flex;align-items:center`}
        />
        {/* REQ-627: a sent invoice (or one with payments) is voided, not deleted */}
        {removal.action === "void" && !voidOpen && (
          <button
            type="button"
            data-cy="invoice-void"
            onClick={() => setVoidOpen(true)}
            style={dangerBtn}
          >
            {tFor(lang, "invoicesPage.remove.voidBtn")}
          </button>
        )}
        {/* REQ-167: delete, with an inline two-step confirm */}
        {removal.action === "void" || removal.action === "none"
          ? null
          : confirmDelete
          ? (
            <span
              data-cy="invoice-delete-ask"
              style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px;color:var(--fg,#144852)"
            >
              {tFor(lang, "invoicesPage.detail.deleteAsk")}
              <button
                type="button"
                data-cy="invoice-delete-confirm"
                onClick={doDelete}
                disabled={busy}
                style={dangerBtn}
              >
                {tFor(lang, "invoicesPage.detail.deleteYes")}
              </button>
              <button
                type="button"
                data-cy="invoice-delete-cancel"
                onClick={() => setConfirmDelete(false)}
                style={secondaryBtn}
              >
                {tFor(lang, "invoicesPage.detail.deleteNo")}
              </button>
            </span>
          )
          /* REQ-485 (m22): a paid invoice is part of the record — no
             Delete at all, not a greyed one (the API refuses it too). */
          : !locked && (
            <button
              type="button"
              data-cy="invoice-delete"
              onClick={() => setConfirmDelete(true)}
              style={secondaryBtn}
            >
              {tFor(lang, "invoicesPage.detail.deleteBtn")}
            </button>
          )}
        {
          /* REQ-018 (NW-27): the contractor can say "payment received" on
            anything the customer still owes — no customer claim required. */
        }
        {(inv.stage === "out" || inv.stage === "overdue" ||
          inv.stage === "claimed") && (
          <button
            type="button"
            data-cy="invoice-payment-received"
            onClick={() => switchMode("pay")}
            style={secondaryBtn}
          >
            {tFor(lang, "invoicesPage.detail.paymentReceivedBtn")}
          </button>
        )}
        {
          /* REQ-1273: "View as customer" stands once in this panel — in the
            row above (the shared stage actions, REQ-702); the second copy
            that stood here is gone */
        }
      </div>

      {voidOpen && (
        <VoidPanel
          inv={inv}
          lang={lang}
          onCancel={() => setVoidOpen(false)}
          onDone={async (draftId) => {
            setVoidOpen(false);
            if (draftId) {
              // REQ-627: straight to the corrected copy, ready to edit
              globalThis.location.assign(`/invoices?open=${draftId}`);
              return;
            }
            await onChanged();
          }}
        />
      )}
      {removal.action === "none" && (
        <p
          data-cy="invoice-voided-note"
          style="margin:10px 0 0;font-size:13px;line-height:1.45;color:var(--fg-muted,#6b7560)"
        >
          {voidedLine(inv, lang)}
          {removal.hasPayments && (
            <>
              <br />
              {tFor(lang, "invoicesPage.remove.paymentsNote")}
            </>
          )}
          {inv.replacedBy && (
            <>
              {" "}
              <a
                href={`/invoices?open=${inv.replacedBy}`}
                data-cy="invoice-replaced-by"
                style="font-weight:700;color:var(--brand-teal,#144852)"
              >
                {tFor(lang, "invoicesPage.remove.openCopy")}
              </a>
            </>
          )}
        </p>
      )}

      {mode === "pay" && (
        <div style={formBox} data-cy="invoice-pay-form">
          <PaymentReceivedForm
            invoiceId={inv.id}
            amountCents={inv.amount}
            paidCents={inv.paidCents}
            lang={lang}
            onSaved={async (cents) => {
              await onChanged();
              // REQ-322: confirm before the detail closes.
              onPaymentRecorded(cents);
              onClose();
            }}
            onCancel={() => setMode("none")}
          />
        </div>
      )}

      {mode === "edit" && (
        <div style={formBox} data-cy="invoice-edit-form">
          {/* REQ-1236: correcting a paid invoice — what happens to the money */}
          {locked && (
            <p
              data-cy="invoice-edit-paid-hint"
              style="margin:0 0 10px;font-size:12.5px;line-height:1.45;color:var(--fg-muted,#6b7560)"
            >
              {tFor(lang, "invoices.editPaidHint")}
            </p>
          )}
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560)">
            {tFor(lang, "invoicesPage.new.jobName")}
            <input
              type="text"
              value={editJobName}
              disabled={busy}
              onInput={(e) =>
                setEditJobName((e.target as HTMLInputElement).value)}
              style={fieldStyle}
            />
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560)">
            {tFor(lang, "invoicesPage.new.description")}
            <textarea
              rows={3}
              data-cy="invoice-edit-description"
              maxLength={INVOICE_NOTE_MAX}
              placeholder={tFor(
                lang,
                "invoicesPage.new.descriptionPlaceholder",
              )}
              value={editDesc}
              disabled={busy}
              onInput={(e) =>
                setEditDesc((e.target as HTMLTextAreaElement).value)}
              style={`${fieldStyle};resize:vertical`}
            />
          </label>
          <EditWho
            form={more}
            onChange={updateMore}
            lang={lang}
            disabled={busy}
            customers={customers}
          />
          {
            /* REQ-910: lines can be added and removed on a sent invoice; a
              percentage of the lines above becomes a plain Overhead line */
          }
          <div
            style="display:flex;flex-direction:column;gap:6px"
            data-cy="invoice-edit-lines"
          >
            <div style="font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560)">
              {tFor(lang, "invoicesPage.detail.lineItemsLabel")}
            </div>
            {editItems.map((li, i) => (
              <div
                key={i}
                style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"
              >
                {/* REQ-921: the line bills a service from the catalogue */}
                <ServiceSelect
                  catalog={editCatalog}
                  serviceId=""
                  name={li.description}
                  lang={lang}
                  data-cy={`invoice-edit-line-service-${i}`}
                  aria-label={tFor(lang, "serviceLines.service")}
                  disabled={busy}
                  onPick={(id) => {
                    const svc = editCatalog.find((c) => c.id === id);
                    if (!svc) return;
                    setEditItems((items) =>
                      items.map((it, j) =>
                        j === i
                          ? {
                            ...it,
                            description: svc.name,
                            // REQ-1221: the picked service's own description
                            details: (svc.description ?? "").trim(),
                          }
                          : it
                      )
                    );
                  }}
                  style="flex:1;min-width:160px"
                />
                {/* REQ-1262: the quantity is a field too (it was read-only) */}
                <input
                  type="number"
                  min="0"
                  step="any"
                  inputMode="decimal"
                  data-cy={`invoice-edit-line-qty-${i}`}
                  aria-label={tFor(lang, "invoicesPage.detail.qty")}
                  title={tFor(lang, "invoicesPage.detail.qty")}
                  value={String(li.quantity)}
                  disabled={busy}
                  onInput={(e) => {
                    const n = Number((e.target as HTMLInputElement).value);
                    updateLines(
                      editItems.map((it, j) =>
                        j === i
                          ? {
                            ...it,
                            quantity: Number.isFinite(n) && n >= 0 ? n : 0,
                          }
                          : it
                      ),
                    );
                  }}
                  style={`${fieldStyle};width:64px;flex:none`}
                />
                <input
                  type="number"
                  step="0.01"
                  data-cy={`invoice-edit-line-price-${i}`}
                  value={li.price}
                  disabled={busy}
                  onInput={(e) => {
                    const v = (e.target as HTMLInputElement).value;
                    updateLines(
                      editItems.map((it, j) =>
                        j === i ? { ...it, price: v } : it
                      ),
                    );
                  }}
                  style={`${fieldStyle};width:110px;flex:none`}
                />
                <label
                  data-cy={`invoice-edit-line-overhead-${i}`}
                  style="display:flex;align-items:center;gap:4px;font-size:12px;color:var(--fg-muted,#6b7560);white-space:nowrap"
                >
                  <input
                    type="checkbox"
                    checked={!!li.overhead}
                    disabled={busy}
                    onChange={(e) => {
                      const on = (e.target as HTMLInputElement).checked;
                      setEditItems((items) =>
                        items.map((it, j) =>
                          j === i ? { ...it, overhead: on } : it
                        )
                      );
                    }}
                  />
                  {tFor(lang, "invoicesPage.detail.overheadFlag")}
                </label>
                <button
                  type="button"
                  data-cy={`invoice-edit-line-remove-${i}`}
                  aria-label={tFor(lang, "serviceLines.remove")}
                  title={tFor(lang, "serviceLines.remove")}
                  disabled={busy}
                  onClick={() =>
                    updateLines(editItems.filter((_, j) => j !== i))}
                  class="svc-line__btn"
                >
                  <I d={ICN.minus} size={14} sw={2.5} />
                </button>
                {/* REQ-1221: this line's own description */}
                <LineDetailsBox
                  value={li.details ?? ""}
                  lang={lang}
                  disabled={busy}
                  data-cy={`invoice-edit-line-details-${i}`}
                  onInput={(text) =>
                    setEditItems((items) =>
                      items.map((it, j) =>
                        j === i ? { ...it, details: text } : it
                      )
                    )}
                />
              </div>
            ))}
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
              <button
                type="button"
                data-cy="invoice-edit-line-add"
                disabled={busy}
                onClick={() =>
                  updateLines([
                    ...editItems,
                    { description: "", quantity: 1, price: "" },
                  ])}
                aria-label={tFor(lang, "serviceLines.add")}
                class="svc-line__add"
              >
                <I d={ICN.plus} size={14} sw={2.5} />
                {tFor(lang, "serviceLines.add")}
              </button>
              <span style="display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--fg-muted,#6b7560)">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  data-cy="invoice-edit-pct"
                  value={pctInput}
                  disabled={busy}
                  onInput={(e) =>
                    setPctInput((e.target as HTMLInputElement).value)}
                  style={`${fieldStyle};width:70px`}
                />
                {tFor(lang, "invoicesPage.detail.pctOfLines")}
                <button
                  type="button"
                  data-cy="invoice-edit-pct-add"
                  disabled={busy || !(Number(pctInput) > 0) ||
                    editItems.length === 0}
                  onClick={addPercentLine}
                  style={secondaryBtn}
                >
                  {tFor(lang, "invoicesPage.detail.pctAdd")}
                </button>
              </span>
            </div>
          </div>
          <EditMoney
            form={more}
            onChange={updateMore}
            lang={lang}
            disabled={busy}
            totals={liveTotals}
          />
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560)">
            {tFor(lang, "invoicesPage.new.amount")}
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              data-cy="invoice-edit-amount"
              value={editAmount}
              disabled={busy}
              onInput={(e) =>
                setEditAmount((e.target as HTMLInputElement).value)}
              style={fieldStyle}
            />
          </label>
          <EditDates
            form={more}
            onChange={updateMore}
            lang={lang}
            disabled={busy}
            scheduled={inv.stage === "scheduled"}
          />
          {err && (
            <p
              role="alert"
              data-cy="invoice-edit-error"
              style="margin:0;font-size:12.5px;font-weight:700;color:#a83b3b"
            >
              {err}
            </p>
          )}
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button
              type="button"
              onClick={() => switchMode("edit")}
              disabled={busy}
              style={ghostBtn}
            >
              {tFor(lang, "common.cancel")}
            </button>
            <button
              type="button"
              data-cy="invoice-edit-save"
              onClick={doSaveEdit}
              disabled={busy}
              style={primaryBtn}
            >
              {tFor(lang, "invoicesPage.detail.saveBtn")}
            </button>
          </div>
        </div>
      )}

      {mode === "discount" && (
        <div style={formBox} data-cy="invoice-discount-form">
          <div style={eyebrowStyle}>
            {tFor(lang, "invoicesPage.adjust.discountLabel")}
          </div>
          <div style="display:flex;gap:6px">
            <input
              ref={focusOnMount}
              type="number"
              min="0"
              step="1"
              placeholder={tFor(
                lang,
                "invoicesPage.adjust.discountPlaceholder",
              )}
              value={discountDollars}
              disabled={busy}
              onInput={(e) =>
                setDiscountDollars((e.target as HTMLInputElement).value)}
              style={`${fieldStyle};flex:1;min-width:0`}
            />
            <button
              type="button"
              onClick={doApplyDiscount}
              disabled={busy}
              style={primaryBtn}
            >
              {tFor(lang, "invoicesPage.adjust.apply")}
            </button>
          </div>
        </div>
      )}

      {mode === "co" && (
        <div style={formBox} data-cy="invoice-co-form">
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560)">
            <span>{tFor(lang, "invoicesPage.detail.coDescLabel")}</span>
            <textarea
              rows={2}
              placeholder={tFor(lang, "invoicesPage.adjust.coDescPlaceholder")}
              value={coDesc}
              disabled={busy}
              onInput={(e) =>
                setCoDesc((e.target as HTMLTextAreaElement).value)}
              style={`${fieldStyle};resize:vertical`}
            />
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560)">
            <span>{tFor(lang, "invoicesPage.detail.coAmountLabel")}</span>
            <input
              type="number"
              step="1"
              placeholder={tFor(
                lang,
                "invoicesPage.adjust.coAmountPlaceholder",
              )}
              value={coDollars}
              disabled={busy}
              onInput={(e) =>
                setCoDollars((e.target as HTMLInputElement).value)}
              style={fieldStyle}
            />
          </label>
          <div style="display:flex;justify-content:flex-end">
            <button
              type="button"
              onClick={doCreateCo}
              disabled={busy}
              style={primaryBtn}
            >
              {tFor(lang, "invoicesPage.adjust.createLink")}
            </button>
          </div>
        </div>
      )}

      {/* REQ-1262: the edit form says its own error beside its Save */}
      {err && mode !== "edit" && (
        <div
          role="alert"
          style="margin-top:10px;color:#a83b3b;font-size:12.5px"
        >
          {err}
        </div>
      )}

      {coLink && (
        <div style="margin-top:12px;font-size:12.5px;color:var(--fg,#1c2c30)">
          {tFor(lang, "invoicesPage.adjust.approvalLink")}{" "}
          <a
            data-cy="change-order-approval-link"
            href={coLink}
            target="_blank"
            rel="noopener noreferrer"
            style="color:var(--brand-teal,#144852);word-break:break-all"
          >
            {coLink}
          </a>
          <div style="color:var(--fg-muted,#6b7560);margin-top:2px">
            {tFor(lang, "invoicesPage.adjust.approvalHelp")}
          </div>
        </div>
      )}

      {/* REQ-1221: each service with its own description */}
      <InvoiceDetailLines
        lines={(draft as { lineItems?: Array<Record<string, unknown>> })
          .lineItems}
        lang={lang}
      />

      {changeOrders && changeOrders.length > 0 && (
        <div style="margin-top:14px" data-cy="invoice-detail-change-orders">
          <div style={eyebrowStyle}>
            {tFor(lang, "invoicesPage.adjust.coListLabel")}
          </div>
          <div style="margin-top:6px;display:flex;flex-direction:column;gap:6px">
            {changeOrders.map((co) => (
              <div
                key={co.id}
                data-cy="invoice-detail-co-row"
                data-id={co.id}
                data-status={co.status}
                style="display:flex;flex-direction:column;gap:6px"
              >
                <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;font-size:13px">
                  <span
                    data-cy="invoice-detail-co-text"
                    style="flex:1 1 140px;min-width:0;overflow-wrap:anywhere"
                  >
                    {co.description}
                  </span>
                  <span
                    data-cy="invoice-detail-co-delta"
                    style="font-weight:700;white-space:nowrap"
                  >
                    {co.deltaAmountCents >= 0 ? "+" : "−"}
                    {fmtMoneyExact(Math.abs(co.deltaAmountCents))}
                  </span>
                  <span
                    style={`font-size:10.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:2px 7px;border-radius:999px;border:1px solid currentColor;white-space:nowrap;color:${
                      CO_CHIP_COLOR[co.status]
                    }`}
                  >
                    {tFor(lang, `invoicesPage.adjust.coStatus.${co.status}`)}
                  </span>
                  {
                    /* REQ-1264: a change order is edited where it is listed —
                      until the customer approved it (a signed record) */
                  }
                  {isChangeOrderMutable(co) && coEdit?.id !== co.id && (
                    <button
                      type="button"
                      data-cy="invoice-detail-co-edit"
                      disabled={busy}
                      onClick={() => {
                        setCoSavedId(null);
                        setCoEdit({
                          id: co.id,
                          form: coEditStart(co),
                          err: null,
                        });
                      }}
                      style="appearance:none;min-height:28px;padding:3px 12px;border:1px solid var(--border,#c9cfc4);border-radius:999px;background:#fff;font:inherit;font-size:12px;font-weight:700;color:var(--fg,#144852);cursor:pointer;white-space:nowrap"
                    >
                      {tFor(lang, "invoicesPage.adjust.coEdit")}
                    </button>
                  )}
                </div>
                {!isChangeOrderMutable(co) && (
                  <div
                    data-cy="invoice-detail-co-locked"
                    style="font-size:12px;color:var(--fg-muted,#6b7560)"
                  >
                    {tFor(lang, "invoicesPage.adjust.coApprovedLocked")}
                  </div>
                )}
                {coSavedId === co.id && coEdit?.id !== co.id && (
                  <div
                    data-cy="invoice-detail-co-saved"
                    role="status"
                    style="font-size:12px;font-weight:600;color:var(--brand-green,#519843)"
                  >
                    {tFor(lang, "invoicesPage.adjust.coReapproved")}
                  </div>
                )}
                {coEdit?.id === co.id && (
                  <div
                    data-cy="invoice-detail-co-form"
                    style="display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:10px;background:var(--surface-muted,#f6f7f4);border:1px solid var(--border,#d8dcd5)"
                  >
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:8px">
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560);min-width:0">
                        {tFor(lang, "invoicesPage.adjust.coDescLabel")}
                        <input
                          type="text"
                          data-cy="invoice-detail-co-desc"
                          value={coEdit.form.description}
                          disabled={busy}
                          onInput={(e) =>
                            setCoEdit({
                              ...coEdit,
                              err: null,
                              form: {
                                ...coEdit.form,
                                description:
                                  (e.target as HTMLInputElement).value,
                              },
                            })}
                          style={fieldStyle}
                        />
                      </label>
                      <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560);min-width:0">
                        {tFor(lang, "invoicesPage.adjust.coAmountLabel")}
                        <input
                          type="number"
                          step="0.01"
                          inputMode="decimal"
                          data-cy="invoice-detail-co-amount"
                          value={coEdit.form.dollars}
                          disabled={busy}
                          onInput={(e) =>
                            setCoEdit({
                              ...coEdit,
                              err: null,
                              form: {
                                ...coEdit.form,
                                dollars: (e.target as HTMLInputElement).value,
                              },
                            })}
                          style={fieldStyle}
                        />
                      </label>
                    </div>
                    <div style="font-size:12px;color:var(--fg-muted,#6b7560)">
                      {tFor(lang, "invoicesPage.adjust.coEditHint")}
                    </div>
                    {coEdit.err && (
                      <div
                        role="alert"
                        data-cy="invoice-detail-co-error"
                        style="font-size:12.5px;font-weight:700;color:#a83b3b"
                      >
                        {coEdit.err}
                      </div>
                    )}
                    <div style="display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px">
                      <button
                        type="button"
                        data-cy="invoice-detail-co-cancel"
                        disabled={busy}
                        onClick={() => setCoEdit(null)}
                        style="appearance:none;background:none;border:0;padding:8px 12px;font:inherit;font-size:13px;font-weight:700;color:var(--fg-muted,#6b7560);cursor:pointer"
                      >
                        {tFor(lang, "common.cancel")}
                      </button>
                      <button
                        type="button"
                        data-cy="invoice-detail-co-save"
                        disabled={busy}
                        onClick={() => saveCoEdit(co)}
                        style="appearance:none;border:0;border-radius:10px;padding:8px 16px;background:var(--brand-green,#519843);color:#fff;font:inherit;font-size:13px;font-weight:800;cursor:pointer"
                      >
                        {tFor(lang, "invoicesPage.adjust.coSave")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {discountCents > 0 && (
        <div style="margin-top:12px;display:flex;justify-content:space-between;font-size:13px;font-weight:700;color:var(--brand-green,#519843)">
          <span>{tFor(lang, "invoicesPage.detail.discountApplied")}</span>
          <span>−{fmtMoneyExact(discountCents)}</span>
        </div>
      )}

      {
        /* Live total — always the invoice's current `amount`; pending or
          declined change orders never move it. */
      }
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border,#d8dcd5);display:flex;justify-content:space-between;align-items:center">
        <span style={eyebrowStyle}>
          {tFor(lang, "invoicesPage.detail.total")}
        </span>
        <span
          data-cy="invoice-detail-total"
          style="font-weight:900;font-size:22px;color:var(--fg,#144852);font-variant-numeric:tabular-nums"
        >
          {fmtMoneyExact(inv.amount)}
        </span>
      </div>
      {/* REQ-202: partial payments count down; an overpayment is flagged */}
      <div style="display:flex;justify-content:flex-end">
        <PaymentState inv={inv} lang={lang} />
      </div>
      {
        /* REQ-1230 — what happened on this invoice: sent, opened by the customer, says they
          paid, payments */
      }
      <InvoiceActivity
        invoiceId={inv.id}
        lang={lang}
        refreshKey={`${inv.stage}|${inv.status}|${
          inv.paidCents ?? 0
        }|${payEditNonce}`}
        onEditPayment={setEditPay}
      />
      {
        /* REQ-1263 — the payment's own edit form (REQ-1215), opened from its
          row here; on the page body, over everything (REQ-1231's rule) */
      }
      {editPayment && typeof document !== "undefined" &&
        createPortal(
          <PaymentEditDialog
            lang={lang}
            payment={editPayment}
            invoices={payTargets}
            onClose={() => setEditPay(null)}
            onDone={async () => {
              setEditPay(null);
              setPayEditNonce((n) => n + 1);
              await onChanged();
            }}
          />,
          document.body,
        )}
    </section>
  );
}

/** One channel's honest send result: the interpreted outcome plus the raw
 *  backend reason string (for the "email failed — {reason}" copy). */
interface ChannelSendResult {
  outcome: SendOutcome;
  rawReason?: string;
  /** REQ-695: the endpoint's code — "missing" = no address on file. */
  failureCode?: string;
  /** REQ-695: not fired — the client has no address for this channel. */
  skipped?: boolean;
}

/** Everything a caller needs to report a dispatch honestly (P-09):
 *  `delivered` is true when AT LEAST one channel actually delivered. */
interface DispatchResult {
  delivered: boolean;
  /** REQ-030 (NW-25): one channel went, the other did not. */
  partial: boolean;
  failedChannels: DispatchChannel[];
  /** REQ-695 (m55): neither channel had an address on file. */
  noRecipient: boolean;
  /** REQ-727: the channels the send sheet picked — the only ones posted */
  tried: DispatchChannel[];
  email: ChannelSendResult;
  text: ChannelSendResult;
  /** REQ-922: the sheet picked Paper — POST /invoices/:id/paper, the PDF
   *  saved; `delivered` = the server issued it and the PDF came back */
  paper?: boolean;
}

/** REQ-922: save a PDF Response in the browser as its attachment name. */
async function savePdf(r: Response, fallback: string): Promise<void> {
  const blob = await r.blob();
  const m = /filename="([^"]+)"/.exec(
    r.headers.get("content-disposition") ?? "",
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = m?.[1] ?? fallback;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // the download has the blob before a navigation (Issue invoice reloads)
  await new Promise((res) => setTimeout(res, 400));
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** REQ-922: "Paper" — the server issues the invoice (Out for payment, never
 *  Drafting) and answers its PDF, which the browser saves. */
async function dispatchPaper(id: string): Promise<DispatchResult> {
  let ok = false;
  try {
    const r = await fetch(`/api/invoices/${id}/paper`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    if (r.ok) {
      await savePdf(r, `invoice-${id}.pdf`);
      ok = true;
    } else await r.body?.cancel();
  } catch { /* ok stays false — the sheet's copy says the PDF failed */ }
  return {
    delivered: ok,
    partial: false,
    failedChannels: [],
    noRecipient: false,
    tried: [],
    email: NOT_TRIED,
    text: NOT_TRIED,
    paper: true,
  };
}

/** REQ-727: the result held for a channel the sheet did not pick — never
 *  fired, so (REQ-695) it is neither a failure next to a delivered channel
 *  nor half of a partial. */
const NOT_TRIED: ChannelSendResult = {
  outcome: { delivered: false },
  skipped: true,
};

/** Interpret one settled send Response through the shared honest-result
 *  contract — an HTTP 200 + {ok:false} body is a FAILURE. */
async function interpretSettledSend(
  r: PromiseSettledResult<Response>,
): Promise<ChannelSendResult> {
  if (r.status === "rejected") {
    return { outcome: { delivered: false, reason: "http" } };
  }
  let body: unknown = null;
  try {
    body = await r.value.json();
  } catch { /* empty / non-JSON body — interpret on httpOk alone */ }
  const reason = body && typeof body === "object" &&
      typeof (body as { reason?: unknown }).reason === "string"
    ? (body as { reason: string }).reason
    : undefined;
  const code = body && typeof body === "object" &&
      typeof (body as { failureCode?: unknown }).failureCode === "string"
    ? (body as { failureCode: string }).failureCode
    : undefined;
  return {
    outcome: interpretSendResult({ httpOk: r.value.ok, body }),
    ...(reason ? { rawReason: reason } : {}),
    ...(code ? { failureCode: code } : {}),
  };
}

/** Dispatch an invoice to the customer and interpret the BODIES, never just
 *  Response.ok (P-09: the endpoints report logical failure as HTTP 200 +
 *  {ok:false, reason}). Single source for the card "Send now"/"Finish +
 *  send" actions and the New Invoice "Issue invoice" so the request shape
 *  can't drift across the call sites. REQ-727 (demo-loop cycle 5, c4-M16):
 *  it sends the send sheet's pick — only the picked channel(s), each POST
 *  carrying the picked language (and, with no customer record, the typed
 *  address). */
export async function dispatchInvoice(
  id: string,
  pick: SendDialogPick & { hasCustomer: boolean },
): Promise<DispatchResult> {
  if (pick.channel === "paper") return await dispatchPaper(id);
  const tried = dispatchChannels(pick.channel);
  const settled = await Promise.allSettled(
    tried.map((ch) =>
      fetch(`/api/invoices/${id}/${ch}`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(invoiceDispatchBody(ch, pick, pick.hasCustomer)),
      })
    ),
  );
  const results = await Promise.all(settled.map(interpretSettledSend));
  const of = (ch: DispatchChannel) => {
    const i = tried.indexOf(ch);
    return i < 0 ? undefined : results[i];
  };
  const email = of("email");
  const text = of("text");
  return {
    ...summarizeInvoiceDispatch({
      email: email ?? NOT_TRIED,
      text: text ?? NOT_TRIED,
    }),
    tried,
    email: email ?? NOT_TRIED,
    text: text ?? NOT_TRIED,
  };
}

/** REQ-030 (NW-25): honest copy for a HALF-delivered send — which channel
 *  went, which did not, and why. REQ-695 (cycle 5, M23): a missing
 *  recipient reads "no phone/email on file", never the endpoint's raw
 *  developer reason. */
function partialDispatchCopy(lang: Lang, d: DispatchResult): string {
  return invoicePartialCopy((key, params) => tFor(lang, key, params), d);
}

/** REQ-554 (m52): the half-delivered send as its two facts — the channel
 *  that went and the one that failed (with the backend's reason). */
function partialParts(
  lang: Lang,
  d: DispatchResult,
): { cy: "send-partial"; went: string; failed: string } {
  const channel = d.failedChannels.includes("text") ? "text" : "email";
  return {
    cy: "send-partial",
    ...partialSendParts(
      lang,
      channel,
      channelFailReason(
        (key, params) => tFor(lang, key, params),
        channel,
        channel === "text" ? d.text : d.email,
      ),
    ),
  };
}

/** Honest failure copy when NO channel delivered. REQ-480 (demo cycle 3,
 *  M18): the invoice's own sentence — "INV-002 not delivered — no email on
 *  file; the text failed: …" — never the quote divider's "Quote + Agreement
 *  drafted" wording, and (REQ-030) neither channel's reason is dropped.
 *  `keptDraft`: the invoice stays a draft (the send endpoints stamp "sent"
 *  only on delivery), and the copy says so. */
export function dispatchFailureCopy(
  lang: Lang,
  d: DispatchResult,
  opts: { number?: string; keptDraft?: boolean } = {},
): string {
  // REQ-922: Paper failed — no channel to name, the PDF never came
  if (d.paper) {
    return tFor(lang, "invoicesPage.send.paperFailed", {
      number: opts.number ?? tFor(lang, "invoicesPage.send.invoiceFallback"),
    });
  }
  return invoiceNotDeliveredCopy((key, params) => tFor(lang, key, params), {
    number: opts.number,
    // REQ-727: only the channels the send sheet picked are named
    email: d.tried.includes("email") ? d.email : undefined,
    text: d.tried.includes("text") ? d.text : undefined,
    keptDraft: opts.keptDraft,
  });
}

/** Honest failure copy for the single-channel "Text client" action. */
function textFailureCopy(lang: Lang, r: ChannelSendResult): string {
  if (r.outcome.reason === "noPhone" || r.outcome.reason === "noEmail") {
    return tFor(lang, "invoicesPage.new.needContact");
  }
  return tFor(lang, "sendQuote.divider.emailFailed", {
    reason: r.rawReason ?? r.outcome.reason ?? "unknown",
  });
}

/** Map a discount rejection to its copy — the 409 unconfirmed-payment-claim
 *  guard (P-41) gets its specific warning, everything else the generic one. */
async function discountErrorCopy(r: Response, lang: Lang): Promise<string> {
  let body: unknown = null;
  try {
    body = await r.json();
  } catch { /* non-JSON error body */ }
  const reason = body && typeof body === "object"
    ? (body as { reason?: unknown }).reason
    : undefined;
  return r.status === 409 && reason === "unconfirmed-payment-claim"
    ? tFor(lang, "invoicesPage.adjust.errClaimPending")
    : tFor(lang, "invoicesPage.adjust.errDiscountApply");
}

/** REQ-712 (cycle 5, m7): a card's send failure / note, kept as something
 *  that words itself in a language — worded at render, never frozen in the
 *  language that was live when the action ran. */
interface Worded {
  word: (lang: Lang) => string;
}
function worded(word: (lang: Lang) => string): Worded {
  return { word };
}

/**
 * REQ-702 (demo-loop cycle 5, m21): the invoice's dispatch actions — Send
 * now, Finish + send, Send a nudge — and their honest outcome state, shared
 * by the list card (its stage CTA) and the detail panel (InvoiceStageActions)
 * so the panel can send what the card can, the same way. REQ-727 (cycle 5,
 * c4-M16): Send now / Finish + send open the send sheet (`openSendSheet`);
 * only its Send dispatches, on the sheet's pick.
 */
function useInvoiceDispatch(
  inv: EnrichedInvoice,
  lang: Lang,
  { onFlash, onRefresh, now, onSendSheet }: {
    onFlash: (f: CardFlash | null) => void;
    onRefresh: () => void | Promise<void>;
    /** REQ-704 — "today" for the reminder a nudge sends (the card's clock) */
    now?: Date;
    /** REQ-727: where the send sheet opens (the page, or the panel) */
    onSendSheet: (sheet: InvoiceSendSheet) => void;
  },
) {
  // REQ-704 (cycle 5, m60): the rung a manual nudge sends (-3 before the due
  // date, 0 on it, then 3 / 7 / 14 / 30 by how overdue it is)
  const nudgeDay = manualReminderDay(
    inv.dueDate,
    (now ?? new Date()).toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  // P-09: honest send state — set when a dispatch delivered on NO channel,
  // rendered on the card instead of the old silent reload-as-success.
  // REQ-712 (cycle 5, m7): fail / note word themselves at render, in the
  // live language — a switch after the action re-words them.
  const [sendFail, setSendFail] = useState<Worded | null>(null);
  // REQ-021: inline confirmation after a nudge (no reload — nothing on the
  // card changes except that the reminder went out).
  const [sendNote, setSendNote] = useState<Worded | null>(null);
  // REQ-695 (demo cycle 5, m55): the send found no email AND no phone on
  // file — the card offers "Add email or phone" inline, then sends again.
  const [needContact, setNeedContact] = useState(false);
  const [contactErr, setContactErr] = useState<string | null>(null);
  const [contactBusy, setContactBusy] = useState(false);
  // REQ-727 + REQ-695: the send sheet's last pick — "Add email or phone"
  // sends again the way the contractor picked.
  const lastPick = useRef<SendDialogPick | null>(null);
  async function doSendNow(pick: SendDialogPick) {
    if (busy) return;
    lastPick.current = pick;
    setBusy(true);
    setSendFail(null);
    setNeedContact(false);
    onFlash(null);
    try {
      // REQ-554 (demo cycle 4, m52): sent now, it is issued now — issued
      // today, due today + its days to pay (like Finish + send), BEFORE the
      // dispatch so the message the client gets carries the same due date.
      const was = { issuedDate: inv.issuedDate, dueDate: inv.dueDate };
      const dates = sendNowDates(inv, new Date().toISOString().slice(0, 10));
      const put = (body: Record<string, unknown>) =>
        fetch(`/api/invoices/${inv.id}`, {
          method: "PUT",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }).then((r) => r.body?.cancel()).catch(() => {});
      await put(dates);
      // REQ-727: the sheet's pick — its channel(s), in its language — and
      // interpreted honestly (P-09): a failure is surfaced on the card and
      // nothing pretends it was sent.
      const d = await dispatchInvoice(inv.id, {
        ...pick,
        hasCustomer: !!inv.customerId,
      });
      // REQ-030 (NW-25): a half-delivered send says which channel went and
      // which did not — REQ-554: what went in green, what failed in red.
      if (d.delivered && !d.partial) {
        onFlash({
          cy: "invoice-sent",
          // REQ-922: Paper says where the PDF'd invoice went
          text: d.paper
            ? tFor(lang, "invoicesPage.flash.paper", {
              number: inv.invoiceRef,
            })
            : tFor(lang, "invoicesPage.flash.sent"),
        });
      } else if (d.delivered) onFlash(partialParts(lang, d));
      else {
        // still scheduled: it keeps the dates of its schedule
        await put(Object.fromEntries(
          Object.entries(was).filter(([, v]) => v !== undefined),
        ));
        setSendFail(
          worded((l) => dispatchFailureCopy(l, d, { number: inv.invoiceRef })),
        );
        setNeedContact(d.noRecipient);
      }
    } finally {
      setBusy(false);
      // REQ-554 (demo cycle 4, M9): the server stamps the invoice "sent" on
      // ANY delivered channel — re-read after every outcome (full, partial,
      // failed), so the card moves track in place; never a page load.
      await onRefresh();
    }
  }
  // "Finish + send" on a draft: a fully deterministic dashboard action — no
  // assistant round-trip. Stamp issuedDate / dueDate if missing, then
  // dispatch to the customer — REQ-727: on the send sheet's pick. REQ-480
  // (demo cycle 3, M18): the status is NOT flipped up front — the send
  // endpoints stamp the invoice "sent" once a channel delivers, so an
  // invoice nobody received stays a draft instead of reading "Sent".
  async function doFinishDraft(pick: SendDialogPick) {
    if (busy) return;
    lastPick.current = pick;
    setBusy(true);
    setSendFail(null);
    setNeedContact(false);
    try {
      // REQ-174: due = today + the invoice's days to pay, when it has them
      // (REQ-727: the same rule — and dates — the sheet previewed)
      const dates = finishDraftDates(
        inv,
        new Date().toISOString().slice(0, 10),
      );
      if (Object.keys(dates).length > 0) {
        await fetch(`/api/invoices/${inv.id}`, {
          method: "PUT",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(dates),
        });
      }
      // Deliver on the picked channel(s); a delivery failure is SURFACED
      // (P-09) — the contractor must never walk away believing an
      // undeliverable invoice reached anyone.
      const d = await dispatchInvoice(inv.id, {
        ...pick,
        hasCustomer: !!inv.customerId,
      });
      // REQ-030 (NW-25): a half-delivered send says which channel went and
      // which did not — REQ-554: in green / red, on the page.
      if (d.delivered && !d.partial) {
        onFlash({
          cy: "invoice-sent",
          // REQ-922: Paper says where the PDF'd invoice went
          text: d.paper
            ? tFor(lang, "invoicesPage.flash.paper", {
              number: inv.invoiceRef,
            })
            : tFor(lang, "invoicesPage.flash.sent"),
        });
      } else if (d.delivered) onFlash(partialParts(lang, d));
      else {
        setSendFail(worded((l) =>
          dispatchFailureCopy(l, d, {
            number: inv.invoiceRef,
            keptDraft: true,
          })
        ));
        setNeedContact(d.noRecipient);
      }
    } finally {
      setBusy(false);
      // REQ-554 (M9): re-read after every outcome — a draft a channel
      // reached is stamped "sent" server-side and moves track in place.
      await onRefresh();
    }
  }
  /** REQ-695 (demo cycle 5, m55): save the typed email / phone where the
   *  send endpoints read it (the customer, else the invoice's bill-to), then
   *  run the same send again — in place, no page load. */
  async function saveContact(raw: string) {
    if (contactBusy || busy) return;
    const req = contactFixRequest(raw, {
      invoiceId: inv.id,
      customerId: inv.customerId,
      billTo: inv.billTo as Record<string, unknown> | undefined,
    });
    if ("error" in req) {
      setContactErr(tFor(lang, req.error));
      return;
    }
    setContactErr(null);
    setContactBusy(true);
    try {
      const r = await fetch(req.url, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(req.body),
      });
      let msg: unknown = null;
      try {
        msg = (await r.json() as { message?: unknown })?.message;
      } catch { /* empty body */ }
      if (!r.ok) {
        const key = apiFieldErrorKey(msg);
        setContactErr(
          tFor(lang, key ?? "invoicesPage.send.addContactInvalid"),
        );
        return;
      }
    } catch {
      setContactErr(tFor(lang, "invoicesPage.send.addContactInvalid"));
      return;
    } finally {
      setContactBusy(false);
    }
    // the same send again, on the sheet's last pick (REQ-727)
    const pick: SendDialogPick = lastPick.current ?? {
      channel: "both",
      language: lang === "es" ? "es" : "en",
      typed: { email: "", phone: "" },
    };
    await (inv.stage === "scheduled" ? doSendNow(pick) : doFinishDraft(pick));
  }
  const contactFix: ContactFix | null = needContact
    ? {
      lang,
      href: inv.customerId ? customerFixHref(inv.customerId) : null,
      busy: contactBusy || busy,
      error: contactErr,
      onSave: saveContact,
    }
    : null;
  /** REQ-021 (NW-31a): a nudge is the reminder CADENCE (REQ-704: -3 before
   *  the due date, 0 on it, then day 3 / 7 / 14 / 30 by how overdue the
   *  invoice is), never the full invoice re-texted. */
  async function doSendNudge(e: Event) {
    e.stopPropagation();
    if (busy) return;
    const day = nudgeDay;
    setBusy(true);
    setSendFail(null);
    setSendNote(null);
    try {
      const res = await fetch("/api/cron/invoice-reminder", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invoiceId: inv.id, day }),
      });
      const body = res.ok
        ? (await res.json().catch(() => ({}))) as {
          channels?: string[];
          reason?: string;
        }
        : null;
      // REQ-556 (cycle 4, M7): a 200 that reached nobody says why — no
      // email or phone on file, every channel failed, muted, or this rung
      // already fired — never "Already nudged" for a nudge that went nowhere.
      const note = nudgeNote(body);
      // REQ-712 (cycle 5, m7): kept as the key, worded at render in the
      // live language — never "Recordatorio enviado" after a switch to EN.
      if (note.tone === "fail") setSendFail(worded((l) => tFor(l, note.key)));
      else setSendNote(worded((l) => tFor(l, note.key)));
    } catch {
      setSendFail(worded((l) => tFor(l, "invoicesPage.nudge.failed")));
    } finally {
      setBusy(false);
    }
  }
  /** REQ-727 (demo-loop cycle 5, c4-M16): "Send now" / "Finish + send" send
   *  nothing themselves — they open the send sheet (the channel, the
   *  language, what they'll get, with the dates the send stamps first); only
   *  its Send runs doSendNow / doFinishDraft, with the pick. */
  function openSendSheet(e: Event) {
    e.stopPropagation();
    if (busy) return;
    setSendFail(null);
    const today = new Date().toISOString().slice(0, 10);
    const scheduled = inv.stage === "scheduled";
    onSendSheet({
      inv,
      dates: scheduled
        ? sendNowDates(inv, today)
        : finishDraftDates(inv, today),
      send: (pick) => scheduled ? doSendNow(pick) : doFinishDraft(pick),
    });
  }
  return {
    busy,
    setBusy,
    sendFail,
    setSendFail,
    sendNote,
    setSendNote,
    doSendNow,
    doFinishDraft,
    openSendSheet,
    doSendNudge,
    needContact,
    contactFix,
  };
}

function InvoiceCard(
  {
    inv,
    idx,
    now,
    lang,
    onOpen,
    onEdit,
    onPaymentReceived,
    onRefresh,
    onFlash,
    onSendSheet,
  }: {
    inv: EnrichedInvoice;
    idx: number;
    now: Date;
    lang: Lang;
    /** REQ-626: open this invoice's EDITABLE detail panel, in-app */
    onOpen: (id: string) => void;
    /** REQ-1244: open this invoice's edit form, in one click */
    onEdit: (id: string) => void;
    /** REQ-727: "Send now" / "Finish + send" open the page's send sheet */
    onSendSheet: (sheet: InvoiceSendSheet) => void;
    /** REQ-489: opens this invoice in pay mode in place (no page load). */
    onPaymentReceived: (id: string) => void;
    /** REQ-554 (demo cycle 4, M9/m43): the page's re-read (list, forecast,
     *  sidebar counts) — a card action re-reads in place, never a reload. */
    onRefresh: () => Promise<void>;
    /** REQ-554: the page-level note the action leaves (outlives the card). */
    onFlash: (f: CardFlash | null) => void;
  },
) {
  const [flipped, setFlipped] = useState(false);
  // REQ-702 (cycle 5, m21): send now / finish + send / nudge — one dispatch
  // path shared with the detail panel. REQ-695 (cycle 5, m55): its inline
  // "Add email or phone" (contactFix) rides the same path.
  const {
    busy,
    setBusy,
    sendFail,
    setSendFail,
    sendNote,
    openSendSheet,
    doSendNudge,
    contactFix,
  } = useInvoiceDispatch(inv, lang, { onFlash, onRefresh, now, onSendSheet });
  // REQ-250 (demo m12): a nudge on a CLAIMED invoice — the customer said they
  // paid — asks first, inline, naming the claim.
  const [nudgeAsk, setNudgeAsk] = useState(false);
  // REQ-930: the "Mark as paid" modal for a claimed invoice
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [markPaidFailed, setMarkPaidFailed] = useState(false);
  // REQ-1283: Mark as paid was refused — the number is already on this payment
  const [markPaidDuplicate, setMarkPaidDuplicate] = useState<
    DuplicatePayment | null
  >(null);
  // REQ-704 (cycle 5, m60): the reminder a nudge would send, shown on the
  // back face before "Send a nudge" — rendered by the backend, sent to nobody.
  const nudgeDay = manualReminderDay(
    inv.dueDate,
    now.toISOString().slice(0, 10),
  );
  const [nudgePreview, setNudgePreview] = useState<
    { escalated?: boolean; smsBody?: string; reason?: string } | null
  >(null);
  const nudgeable = hasNudgeButton(inv.stage) || inv.stage === "overdue";
  useEffect(() => {
    if (!flipped || !nudgeable || nudgePreview) return;
    let alive = true;
    fetch("/api/cron/reminder-preview", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ invoiceId: inv.id, day: nudgeDay }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (alive && b) setNudgePreview(b);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [flipped, nudgeable, inv.id, nudgeDay]);
  // REQ-488 (demo m56): "Didn't get it" asks first, inline.
  const [rejectAsk, setRejectAsk] = useState(false);
  // REQ-022 (NW-31c): inline "Change date" editor on an Upcoming card.
  const [dateEdit, setDateEdit] = useState<string | null>(null);
  async function doSaveScheduledFor(e: Event) {
    e.stopPropagation();
    if (busy || !dateEdit) return;
    setBusy(true);
    setSendFail(null);
    try {
      const r = await fetch(`/api/invoices/${inv.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scheduledFor: dateEdit }),
      });
      if (r.ok) globalThis.location.reload();
      else {
        setSendFail(
          worded((l) => tFor(l, "invoicesPage.back.changeDateFailed")),
        );
      }
    } finally {
      setBusy(false);
    }
  }
  // Roadmap p.12: in-card discount + change-order controls.
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [discountDollars, setDiscountDollars] = useState("");
  // REQ-167: delete from the card, asked inline first
  const [confirmDelete, setConfirmDelete] = useState(false);
  // REQ-627: a sent card is voided (with a step), a draft deleted, paid neither
  const removal = removalFor(inv, 0);
  const [voidOpen, setVoidOpen] = useState(false);
  async function doDeleteInvoice() {
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/invoices/${inv.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      await r.body?.cancel();
      // REQ-554: the card leaves the list by a re-read, not a page load
      if (r.ok) await onRefresh();
      else setSendFail(worded((l) => tFor(l, "invoicesPage.detail.errDelete")));
    } finally {
      setBusy(false);
    }
  }
  const [coDesc, setCoDesc] = useState("");
  const [coDollars, setCoDollars] = useState("");
  const [coLink, setCoLink] = useState<string | null>(null);
  const [adjErr, setAdjErr] = useState<string | null>(null);
  // Existing change orders for this invoice — loaded when the panel opens
  // so pending approval links stay recoverable (audit: "unrecoverable links").
  const [changeOrders, setChangeOrders] = useState<ChangeOrderRow[] | null>(
    null,
  );
  const [copiedCoId, setCopiedCoId] = useState<string | null>(null);
  // Inline change-order editing. Editing re-opens approval: the server resets
  // the order to pending, reverts any already-applied amount, and re-alerts
  // the contractor with the fresh link to share.
  const [editingCoId, setEditingCoId] = useState<string | null>(null);
  const [editCoDesc, setEditCoDesc] = useState("");
  const [editCoDollars, setEditCoDollars] = useState("");
  const [coReapprovedId, setCoReapprovedId] = useState<string | null>(null);
  const [confirmDelCoId, setConfirmDelCoId] = useState<string | null>(null);
  const mood = STAGE_MOOD[inv.stage];
  const moodLabel = tFor(lang, mood.labelKey);
  const cta = inv.stage === "claimed"
    ? tFor(lang, "invoicesPage.cta.claimed")
    : inv.stage === "overdue"
    ? tFor(lang, "invoicesPage.cta.overdue")
    : inv.stage === "scheduled"
    ? tFor(lang, "invoicesPage.cta.scheduled")
    : inv.stage === "out"
    // REQ-018 (NW-27): the receipt is the out-for-payment card's next step;
    // "View invoice" stays on the card back ("Open").
    ? tFor(lang, "invoicesPage.cta.outReceived")
    : inv.stage === "drafting"
    ? tFor(lang, "invoicesPage.cta.drafting")
    : inv.stage === "void"
    ? tFor(lang, "invoicesPage.cta.void")
    : tFor(lang, "invoicesPage.cta.paid");
  const subline = inv.stage === "claimed"
    ? `${
      tFor(lang, "invoicesPage.subline.claimed", {
        method: methodLabel(inv.paymentIntent?.method, lang),
      })
    }${
      inv.paymentIntent?.reference
        ? tFor(lang, "invoicesPage.subline.ref", {
          ref: inv.paymentIntent.reference,
        })
        : ""
    }`
    : inv.stage === "overdue"
    ? tFor(lang, "invoicesPage.subline.overdue", {
      n: inv.daysOverdue,
      date: fmtDate(inv.dueDate, now, lang),
    })
    : inv.stage === "scheduled"
    ? scheduledSubline(inv.scheduledFor, now, lang)
    : inv.stage === "out"
    // REQ-499 (demo p6): the send day reads "Sent today", never "Out 0d".
    // REQ-556 (cycle 4, M7): "Issued today" when signing billed it but no
    // email or text reached the customer.
    ? inv.daysIn < 1 && wasUndelivered(inv)
      ? tFor(lang, "invoicesPage.subline.issuedToday", {
        date: fmtDate(inv.dueDate, now, lang),
      })
      : inv.daysIn < 1
      ? tFor(lang, "invoicesPage.subline.outToday", {
        date: fmtDate(inv.dueDate, now, lang),
      })
      : tFor(lang, "invoicesPage.subline.out", {
        n: inv.daysIn,
        date: fmtDate(inv.dueDate, now, lang),
      })
    : inv.stage === "drafting"
    ? tFor(lang, "invoicesPage.subline.drafting", {
      date: fmtDate(inv.issuedDate ?? inv.createdAt, now, lang),
    })
    : inv.stage === "void"
    ? tFor(lang, "invoicesPage.subline.void", {
      date: fmtDate(inv.voidedAt ?? inv.updatedAt, now, lang),
    })
    : withHow(
      tFor(lang, "invoicesPage.subline.paid", {
        date: fmtDate(inv.paidAt, now, lang),
      }),
      inv.paidMethods,
      lang,
    );

  /** REQ-930: "Confirm payment" asks for the reference number first. */
  function doConfirmReceived(e: Event) {
    e.stopPropagation();
    if (busy) return;
    setMarkPaidFailed(false);
    setMarkPaidDuplicate(null);
    setMarkPaidOpen(true);
  }
  async function doMarkPaid(reference: string) {
    if (busy) return;
    setBusy(true);
    setMarkPaidFailed(false);
    setMarkPaidDuplicate(null);
    try {
      const r = await fetch(
        `/api/invoices/${inv.id}/confirm-payment`,
        confirmPaymentInit(reference),
      );
      // REQ-1283: a refusal for a number already recorded is the pop-up
      const dup = await duplicateFromResponse(r);
      // REQ-554 (demo cycle 4, m43): "Payment confirmed" re-reads in place
      // and says so — no whole-page reload.
      if (r.ok) {
        setMarkPaidOpen(false);
        onFlash({
          cy: "payment-confirmed",
          text: tFor(lang, "invoicesPage.flash.paymentConfirmed"),
        });
        await onRefresh();
      } else if (dup) setMarkPaidDuplicate(dup);
      else setMarkPaidFailed(true);
    } catch {
      setMarkPaidFailed(true);
    } finally {
      setBusy(false);
    }
  }
  // "Didn't get it" — reopen a claim the customer reported but you never
  // actually received. Reverts the invoice to sent so they can re-pay.
  async function doRejectClaim(e: Event) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/invoices/${inv.id}/reject-claim`, {
        method: "POST",
        credentials: "include",
      });
      await r.body?.cancel();
      // REQ-554 (m43): same as confirm — re-read in place, say what happened
      if (r.ok) {
        onFlash({
          cy: "claim-reopened",
          text: tFor(lang, "invoicesPage.flash.claimReopened"),
        });
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }
  function doOpenInvoice(e: Event) {
    e.stopPropagation();
    // REQ-626: "Open" is the editable detail panel (Edit / Discount / Change
    // order / Delete / Payment received) — the customer's page is its own
    // "View as customer" link.
    onOpen(inv.id);
  }
  async function doSendText(e: Event) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    setSendFail(null);
    try {
      const settled = await Promise.allSettled([
        fetch(`/api/invoices/${inv.id}/text`, {
          method: "POST",
          credentials: "include",
        }),
      ]);
      // P-09: interpret the BODY — a 200 {ok:false} is a failure, not a send.
      const result = await interpretSettledSend(settled[0]);
      if (result.outcome.delivered) globalThis.location.reload();
      else setSendFail(worded((l) => textFailureCopy(l, result)));
    } finally {
      setBusy(false);
    }
  }
  /** REQ-018 (NW-27): open this invoice's detail panel in "Payment received"
   *  mode. REQ-489 (cycle 3, p8-pair1-d): in place on /invoices — never a
   *  full page load. */
  function doPaymentReceived(e: Event) {
    e.stopPropagation();
    onPaymentReceived(inv.id);
  }
  function ctaAction(e: Event) {
    if (inv.stage === "claimed") return doConfirmReceived(e);
    if (inv.stage === "out") return doPaymentReceived(e);
    if (inv.stage === "overdue") return doSendNudge(e);
    if (inv.stage === "scheduled" || inv.stage === "drafting") {
      return openSendSheet(e);
    }
    return doOpenInvoice(e);
  }
  async function doToggleMute(e: Event) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      await fetch(`/api/invoices/${inv.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ remindersMuted: !inv.remindersMuted }),
      });
      globalThis.location.reload();
    } finally {
      setBusy(false);
    }
  }
  async function doApplyDiscount(e: Event) {
    e.stopPropagation();
    if (busy) return;
    const cents = Math.round(Number(discountDollars) * 100);
    if (!cents || cents <= 0) {
      setAdjErr(tFor(lang, "invoicesPage.adjust.errDiscountAmount"));
      return;
    }
    setBusy(true);
    setAdjErr(null);
    try {
      const r = await postDiscount(inv.id, cents);
      if (r.ok) globalThis.location.reload();
      // P-41: the pending-claim 409 gets its explicit warning copy.
      else setAdjErr(await discountErrorCopy(r, lang));
    } finally {
      setBusy(false);
    }
  }
  async function loadChangeOrders() {
    // Best-effort — the panel still works without the list.
    const rows = await fetchChangeOrders(inv.id);
    if (rows) setChangeOrders(rows);
  }
  useEffect(() => {
    if (adjustOpen && changeOrders === null) loadChangeOrders();
  }, [adjustOpen]);
  async function doCopyCoLink(id: string) {
    try {
      await navigator.clipboard.writeText(
        `${globalThis.location.origin}/co/${id}`,
      );
      setCopiedCoId(id);
      setTimeout(() => setCopiedCoId((cur) => (cur === id ? null : cur)), 1500);
    } catch { /* clipboard denied — nothing to surface */ }
  }
  async function doCreateChangeOrder(e: Event) {
    e.stopPropagation();
    if (busy) return;
    const cents = Math.round(Number(coDollars) * 100);
    if (!coDesc.trim() || !cents) {
      setAdjErr(tFor(lang, "invoicesPage.adjust.errCoFields"));
      return;
    }
    setBusy(true);
    setAdjErr(null);
    try {
      const coId = await postChangeOrder(inv.id, coDesc.trim(), cents);
      if (!coId) {
        setAdjErr(tFor(lang, "invoicesPage.adjust.errCoCreate"));
        return;
      }
      setCoLink(`${globalThis.location.origin}/co/${coId}`);
      // Refresh the list so the new pending order shows up immediately.
      loadChangeOrders();
    } finally {
      setBusy(false);
    }
  }
  function startEditCo(co: ChangeOrderRow) {
    setEditingCoId(co.id);
    setEditCoDesc(co.description);
    // Credits are negative — surface the signed dollar value so the contractor
    // can edit it directly.
    setEditCoDollars(String(co.deltaAmountCents / 100));
    setCoReapprovedId(null);
    setAdjErr(null);
  }
  function cancelEditCo() {
    setEditingCoId(null);
    setAdjErr(null);
  }
  async function doSaveChangeOrder(coId: string) {
    if (busy) return;
    const cents = Math.round(Number(editCoDollars) * 100);
    if (!editCoDesc.trim() || !cents) {
      setAdjErr(tFor(lang, "invoicesPage.adjust.errCoFields"));
      return;
    }
    setBusy(true);
    setAdjErr(null);
    try {
      const r = await fetch(`/api/invoices/${inv.id}/change-orders/${coId}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          description: editCoDesc.trim(),
          deltaAmountCents: cents,
        }),
      });
      if (!r.ok) {
        setAdjErr(tFor(lang, "invoicesPage.adjust.errCoEdit"));
        return;
      }
      setEditingCoId(null);
      // Editing re-opens approval — flag the row so the contractor sees it's
      // back to pending and a fresh link was sent to them.
      setCoReapprovedId(coId);
      setTimeout(
        () => setCoReapprovedId((cur) => (cur === coId ? null : cur)),
        5000,
      );
      loadChangeOrders();
    } finally {
      setBusy(false);
    }
  }
  async function doDeleteChangeOrder(coId: string) {
    if (busy) return;
    setBusy(true);
    setAdjErr(null);
    try {
      const r = await fetch(`/api/invoices/${inv.id}/change-orders/${coId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!r.ok) {
        setAdjErr(tFor(lang, "invoicesPage.adjust.errCoDelete"));
        return;
      }
      setConfirmDelCoId(null);
      loadChangeOrders();
    } finally {
      setBusy(false);
    }
  }
  // Coral alert content per stage — rendered ONLY when there is something to
  // say (P-31: never an empty coral bar). The claimed stage gets the claim
  // context so the "confirm or reject" decision is self-explanatory.
  const readText = inv.stage === "overdue"
    ? tFor(
      lang,
      inv.daysOverdue === 1
        ? "invoicesPage.read.overdue.one"
        : "invoicesPage.read.overdue.other",
      { n: inv.daysOverdue },
    )
    : inv.stage === "out"
    // REQ-556 (cycle 4, M7): signing billed it but nobody received it
    ? tFor(lang, outReadKey(inv), {
      issued: fmtDate(inv.issuedDate ?? inv.createdAt, now, lang),
      due: fmtDate(inv.dueDate, now, lang),
    })
    : inv.stage === "drafting"
    ? tFor(lang, "invoicesPage.read.drafting", {
      date: fmtDate(inv.issuedDate ?? inv.createdAt, now, lang),
    })
    : inv.stage === "paid"
    // REQ-556 (cycle 4, M7): where the receipt actually went
    ? tFor(lang, paidReadKey(inv), {
      date: withHow(fmtDate(inv.paidAt, now, lang), inv.paidMethods, lang),
    })
    : inv.stage === "claimed"
    ? tFor(lang, "invoicesPage.read.claimed", {
      name: inv.paymentIntent?.claimedBy?.trim() || inv.client,
      method: methodLabel(inv.paymentIntent?.method, lang),
    })
    : inv.stage === "void"
    ? voidedLine(inv, lang)
    : null;
  return (
    <article
      class={`qcard qcard--inv ${flipped ? "qcard--flipped" : ""}`}
      onClick={(e) => {
        if (flipped) return;
        const t = e.target as HTMLElement;
        if (t.closest(".qcard__cta, .qcard__back")) return;
        setFlipped(true);
      }}
      style={`--mood-from:${mood.from};--mood-to:${mood.to};--mood-shadow:${mood.shadow};--mood-status:${mood.statusFg}`}
    >
      <div class="qcard__mood">
        <div class="qcard__numeral">{String(idx + 1).padStart(2, "0")}</div>
        <div class="qcard__status">
          <span class="qcard__status-dot" /> {moodLabel}
        </div>
      </div>
      <div class="qcard__av">{inv.initials}</div>
      <div class="qcard__body">
        <div class="qcard__client-name">{inv.client} · {inv.invoiceRef}</div>
        {/* REQ-201: number · version · state, and the unpublished badge */}
        <div
          data-cy="invoice-card-headline"
          style="margin-top:2px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:11.5px;font-weight:700;color:var(--fg-muted,#6b7560)"
        >
          <span>{headlineOf(inv, lang)}</span>
          {hasPendingRevision(inv) && <UnpublishedBadge lang={lang} />}
        </div>
        {/* NW-30 (REQ-011): the job name tells invoices apart. */}
        {inv.jobName
          ? (
            <div class="qcard__job" data-cy="invoice-card-job">
              {inv.jobName}
            </div>
          )
          : null}
        <h3 class="qcard__title">{fmtMoney(inv.amount)}</h3>
        <PaymentState inv={inv} lang={lang} />
        <p class="qcard__story">{subline}</p>
        {
          /* REQ-555 (M24): the front face opens the invoice itself — Open is
            no longer reachable only by flipping the card. */
        }
        <a
          class="qcard__open-link"
          data-cy="invoice-card-open"
          href={invoiceLinkPath(inv.id, inv.lang)} // REQ-586
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
        >
          {tFor(lang, "invoicesPage.back.open")} ↗
        </a>
        {/* REQ-1244: Edit on the card's front — the edit form in one click */}
        {cardHasEdit(inv.stage) && (
          <button
            type="button"
            class="qcard__edit-link"
            data-cy="invoice-card-edit"
            onClick={(e) => {
              e.stopPropagation();
              onEdit(inv.id);
            }}
          >
            {tFor(lang, "invoicesPage.card.edit")}
          </button>
        )}
        {/* REQ-1222: the print PDF (with its pay QR) in one click */}
        <PrintLink
          invoiceId={inv.id}
          lang={lang}
          cy="invoice-card-print"
          class="qcard__print-link"
        />
        {
          /* REQ-555 (M24): send notes live INSIDE the body, so they never
            sit over the back face's hit area; while flipped they render on
            the back instead (the front body is hidden then). */
        }
        {!flipped && (
          <CardSendNotes
            fail={sendFail?.word(lang) ?? null}
            note={sendNote?.word(lang) ?? null}
            contactFix={contactFix}
          />
        )}
      </div>
      <div class="qcard__foot">
        <button
          type="button"
          class="qcard__cta"
          data-cy={`invoice-cta-${inv.stage}`}
          onClick={ctaAction}
          disabled={busy}
        >
          {busy ? "…" : cta}{" "}
          <span style="display:inline-block;transition:transform 240ms">→</span>
        </button>
        <div class="qcard__val-wrap">
          <div class="qcard__val-lbl">
            {tFor(
              lang,
              inv.stage === "paid"
                ? "invoicesPage.valLbl.cleared"
                : "invoicesPage.valLbl.due",
            )}
          </div>
          <div class="qcard__val-num" style="font-size:13px">
            {inv.stage === "paid"
              ? fmtDate(inv.paidAt, now, lang)
              : fmtDate(inv.dueDate, now, lang)}
          </div>
        </div>
      </div>

      <div class="qcard__back" aria-hidden={!flipped}>
        <div class="qcard__back-head">
          <button
            type="button"
            class="qcard__back-close"
            onClick={(e) => {
              e.stopPropagation();
              setFlipped(false);
            }}
            aria-label={tFor(lang, "common.close")}
          >
            <I d={ICN.x} size={14} sw={2.5} />
          </button>
          <div class="qcard__back-eyebrow">
            {tFor(lang, "invoicesPage.back.eyebrow")}
          </div>
          <p class="qcard__back-big">
            {fmtMoney(inv.amount)}
            <small>· {moodLabel}</small>
          </p>
          {/* REQ-702 (cycle 5, m21): who and which, under the amount */}
          <div
            class="qcard__back-who"
            data-cy="invoice-card-back-who"
            style="margin-top:2px;font-size:12.5px;color:var(--fg-muted,#6b7560);overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
          >
            {invoiceWhoLine(inv)}
          </div>
        </div>
        <div class="qcard__back-body">
          {readText && <p class="qcard__read">{readText}</p>}
          {flipped && (
            <CardSendNotes
              fail={sendFail?.word(lang) ?? null}
              note={sendNote?.word(lang) ?? null}
              contactFix={contactFix}
            />
          )}
          {/* REQ-167: every card can delete its invoice — asks first */}
          <div
            style="margin-top:6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap"
            onClick={(e) => e.stopPropagation()}
          >
            {/* REQ-627: sent → Void (a step that explains it); void → who/when/why */}
            {removal.action === "void" && !voidOpen && (
              <button
                type="button"
                data-cy="invoice-card-void"
                onClick={() => setVoidOpen(true)}
                style="appearance:none;background:none;border:none;color:var(--brand-pink-dark,#d94f4f);font:inherit;font-size:12.5px;font-weight:700;padding:2px 0;cursor:pointer"
              >
                {tFor(lang, "invoicesPage.remove.voidBtn")}
              </button>
            )}
            {removal.action === "void" && voidOpen && (
              <VoidPanel
                inv={inv}
                lang={lang}
                onCancel={() => setVoidOpen(false)}
                onDone={(draftId) => {
                  if (draftId) {
                    globalThis.location.assign(`/invoices?open=${draftId}`);
                  } else globalThis.location.reload();
                }}
              />
            )}
            {removal.action === "none" && (
              <span
                data-cy="invoice-card-voided"
                style="font-size:12px;line-height:1.4;color:var(--fg-muted,#6b7560)"
              >
                {voidedLine(inv, lang)}
              </span>
            )}
            {removal.action === "void" || removal.action === "none"
              ? null
              : confirmDelete
              ? (
                <ConfirmRow
                  cy="invoice-card-delete-ask"
                  yesCy="invoice-card-delete-confirm"
                  noCy="invoice-card-delete-cancel"
                  ask={tFor(lang, "invoicesPage.detail.deleteAsk")}
                  yesLabel={tFor(lang, "invoicesPage.detail.deleteYes")}
                  noLabel={tFor(lang, "invoicesPage.detail.deleteNo")}
                  onYes={doDeleteInvoice}
                  onNo={() => setConfirmDelete(false)}
                  busy={busy}
                  tone="danger"
                />
              )
              /* REQ-202/485 (m22): a paid invoice is locked — no Delete */
              : !isInvoiceLocked(inv) && (
                <button
                  type="button"
                  data-cy="invoice-card-delete"
                  onClick={() => setConfirmDelete(true)}
                  style="appearance:none;background:none;border:none;color:var(--brand-pink-dark,#d94f4f);font:inherit;font-size:12.5px;font-weight:700;padding:2px 0;cursor:pointer"
                >
                  {tFor(lang, "invoicesPage.detail.deleteBtn")}
                </button>
              )}
            {isInvoiceLocked(inv) && (
              <span
                data-cy="invoice-card-locked"
                style="font-size:11.5px;color:var(--fg-muted,#6b7560)"
              >
                {tFor(lang, "invoices.paidCardNote")}
              </span>
            )}
          </div>
          {inv.stage !== "paid" && (
            <div
              style="margin-top:6px"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setAdjustOpen((o) => !o)}
                style="appearance:none;background:none;border:none;color:var(--brand-teal);font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;padding:2px 0"
              >
                {adjustOpen ? tFor(lang, "invoicesPage.adjust.hide") : (
                  <>
                    {tFor(lang, "invoicesPage.adjust.open")}{" "}
                    <Icon
                      name="chevron-down"
                      size={13}
                      style="vertical-align:-2px"
                    />
                  </>
                )}
              </button>
              {adjustOpen && (
                <div style="margin-top:8px;display:flex;flex-direction:column;gap:12px;background:rgba(0,0,0,0.03);border-radius:10px;padding:10px 12px">
                  <div>
                    <div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--fg-muted);margin-bottom:4px">
                      {tFor(lang, "invoicesPage.adjust.discountLabel")}
                    </div>
                    <div style="display:flex;gap:6px">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        placeholder={tFor(
                          lang,
                          "invoicesPage.adjust.discountPlaceholder",
                        )}
                        value={discountDollars}
                        onInput={(e) =>
                          setDiscountDollars(
                            (e.target as HTMLInputElement).value,
                          )}
                        style="flex:1;min-width:0;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font:inherit;font-size:13px"
                      />
                      <button
                        type="button"
                        onClick={doApplyDiscount}
                        disabled={busy}
                        style="padding:7px 12px;border:0;border-radius:7px;background:var(--brand-green);color:#fff;font:inherit;font-weight:700;cursor:pointer"
                      >
                        {tFor(lang, "invoicesPage.adjust.apply")}
                      </button>
                    </div>
                  </div>
                  <div>
                    <div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--fg-muted);margin-bottom:4px">
                      {tFor(lang, "invoicesPage.adjust.coLabel")}
                    </div>
                    <input
                      type="text"
                      placeholder={tFor(
                        lang,
                        "invoicesPage.adjust.coDescPlaceholder",
                      )}
                      value={coDesc}
                      onInput={(e) =>
                        setCoDesc((e.target as HTMLInputElement).value)}
                      style="width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font:inherit;font-size:13px;margin-bottom:6px"
                    />
                    <div style="display:flex;gap:6px">
                      <input
                        type="number"
                        step="1"
                        placeholder={tFor(
                          lang,
                          "invoicesPage.adjust.coAmountPlaceholder",
                        )}
                        value={coDollars}
                        onInput={(e) =>
                          setCoDollars((e.target as HTMLInputElement).value)}
                        style="flex:1;min-width:0;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font:inherit;font-size:13px"
                      />
                      <button
                        type="button"
                        onClick={doCreateChangeOrder}
                        disabled={busy}
                        style="padding:7px 12px;border:0;border-radius:7px;background:var(--brand-teal);color:#fff;font:inherit;font-weight:700;cursor:pointer"
                      >
                        {tFor(lang, "invoicesPage.adjust.createLink")}
                      </button>
                    </div>
                  </div>
                  {coLink && (
                    <div style="font-size:12px;color:var(--fg)">
                      {tFor(lang, "invoicesPage.adjust.approvalLink")}{" "}
                      <a
                        href={coLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        style="color:var(--brand-teal);word-break:break-all"
                      >
                        {coLink}
                      </a>
                      <div style="color:var(--fg-muted);margin-top:2px">
                        {tFor(lang, "invoicesPage.adjust.approvalHelp")}
                      </div>
                    </div>
                  )}
                  {changeOrders && changeOrders.length > 0 && (
                    <div>
                      <div style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--fg-muted);margin-bottom:4px">
                        {tFor(lang, "invoicesPage.adjust.coListLabel")}
                      </div>
                      <div style="display:flex;flex-direction:column;gap:6px">
                        {changeOrders.map((co) =>
                          editingCoId === co.id
                            ? (
                              <div
                                key={co.id}
                                style="display:flex;flex-direction:column;gap:6px;background:rgba(20,72,82,0.05);border-radius:8px;padding:8px"
                              >
                                <input
                                  type="text"
                                  value={editCoDesc}
                                  onInput={(e) =>
                                    setEditCoDesc(
                                      (e.target as HTMLInputElement).value,
                                    )}
                                  style="width:100%;box-sizing:border-box;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font:inherit;font-size:13px"
                                />
                                <div style="display:flex;gap:6px">
                                  <input
                                    type="number"
                                    step="1"
                                    value={editCoDollars}
                                    onInput={(e) =>
                                      setEditCoDollars(
                                        (e.target as HTMLInputElement).value,
                                      )}
                                    style="flex:1;min-width:0;padding:7px 9px;border:1px solid var(--border);border-radius:7px;font:inherit;font-size:13px"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => doSaveChangeOrder(co.id)}
                                    disabled={busy}
                                    style="padding:7px 12px;border:0;border-radius:7px;background:var(--brand-teal);color:#fff;font:inherit;font-weight:700;cursor:pointer;white-space:nowrap"
                                  >
                                    {tFor(lang, "invoicesPage.adjust.coSave")}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={cancelEditCo}
                                    disabled={busy}
                                    style="appearance:none;background:none;border:1px solid var(--border);border-radius:7px;padding:7px 10px;font:inherit;font-size:12px;font-weight:700;color:var(--fg-muted);cursor:pointer"
                                  >
                                    {tFor(lang, "common.cancel")}
                                  </button>
                                </div>
                              </div>
                            )
                            : (
                              <div
                                key={co.id}
                                style="display:flex;flex-direction:column;gap:3px"
                              >
                                <div style="display:flex;align-items:center;gap:8px;font-size:12.5px">
                                  <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                                    {co.description}
                                  </span>
                                  <span style="font-weight:700;white-space:nowrap">
                                    {co.deltaAmountCents >= 0 ? "+" : "−"}
                                    {fmtMoneyExact(
                                      Math.abs(co.deltaAmountCents),
                                    )}
                                  </span>
                                  <span
                                    style={`font-size:10.5px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;padding:2px 7px;border-radius:999px;border:1px solid currentColor;color:${
                                      CO_CHIP_COLOR[co.status]
                                    }`}
                                  >
                                    {tFor(
                                      lang,
                                      `invoicesPage.adjust.coStatus.${co.status}`,
                                    )}
                                  </span>
                                  {confirmDelCoId === co.id
                                    ? (
                                      <>
                                        <span style="font-size:11.5px;color:#a83b3b;font-weight:700;white-space:nowrap">
                                          {tFor(
                                            lang,
                                            "invoicesPage.adjust.coConfirmDel",
                                          )}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            doDeleteChangeOrder(co.id)}
                                          disabled={busy}
                                          style="appearance:none;background:#a83b3b;border:0;border-radius:7px;padding:3px 8px;font:inherit;font-size:11.5px;font-weight:700;color:#fff;cursor:pointer;white-space:nowrap"
                                        >
                                          {tFor(
                                            lang,
                                            "invoicesPage.adjust.coDelete",
                                          )}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setConfirmDelCoId(null)}
                                          disabled={busy}
                                          style="appearance:none;background:none;border:1px solid var(--border);border-radius:7px;padding:3px 8px;font:inherit;font-size:11.5px;font-weight:700;color:var(--fg-muted);cursor:pointer"
                                        >
                                          {tFor(lang, "common.cancel")}
                                        </button>
                                      </>
                                    )
                                    : (
                                      <>
                                        {
                                          /* P-41: a customer-APPROVED change
                                            order is immutable — no Edit, no
                                            Delete (server 409s them too). */
                                        }
                                        {isChangeOrderMutable(co) && (
                                          <button
                                            type="button"
                                            onClick={() => startEditCo(co)}
                                            disabled={busy}
                                            style="appearance:none;background:none;border:1px solid var(--border);border-radius:7px;padding:3px 8px;font:inherit;font-size:11.5px;font-weight:700;color:var(--brand-teal);cursor:pointer;white-space:nowrap"
                                          >
                                            {tFor(
                                              lang,
                                              "invoicesPage.adjust.coEdit",
                                            )}
                                          </button>
                                        )}
                                        {co.status === "pending" && (
                                          <button
                                            type="button"
                                            onClick={() => doCopyCoLink(co.id)}
                                            style="appearance:none;background:none;border:1px solid var(--border);border-radius:7px;padding:3px 8px;font:inherit;font-size:11.5px;font-weight:700;color:var(--brand-teal);cursor:pointer;white-space:nowrap"
                                          >
                                            {copiedCoId === co.id
                                              ? tFor(
                                                lang,
                                                "invoicesPage.adjust.coCopied",
                                              )
                                              : tFor(
                                                lang,
                                                "invoicesPage.adjust.coCopyLink",
                                              )}
                                          </button>
                                        )}
                                        {isChangeOrderMutable(co) && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setConfirmDelCoId(co.id)}
                                            disabled={busy}
                                            style="appearance:none;background:none;border:1px solid var(--border);border-radius:7px;padding:3px 8px;font:inherit;font-size:11.5px;font-weight:700;color:#a83b3b;cursor:pointer;white-space:nowrap"
                                          >
                                            {tFor(
                                              lang,
                                              "invoicesPage.adjust.coDelete",
                                            )}
                                          </button>
                                        )}
                                      </>
                                    )}
                                </div>
                                {coReapprovedId === co.id && (
                                  <div style="font-size:11.5px;color:var(--brand-green);font-weight:600">
                                    {tFor(
                                      lang,
                                      "invoicesPage.adjust.coReapproved",
                                    )}
                                  </div>
                                )}
                              </div>
                            )
                        )}
                      </div>
                    </div>
                  )}
                  {adjErr && (
                    <div style="color:#a83b3b;font-size:12px">{adjErr}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        {dateEdit !== null && (
          <div
            data-cy="invoice-change-date-form"
            style="display:flex;gap:8px;align-items:center;padding:0 0 10px"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="date"
              data-cy="invoice-change-date-input"
              value={dateEdit}
              disabled={busy}
              onInput={(e) => setDateEdit((e.target as HTMLInputElement).value)}
              style="padding:7px 9px;border:1px solid var(--border,#d8dcd5);border-radius:8px;font:inherit;font-size:13px"
            />
            <button
              type="button"
              data-cy="invoice-change-date-save"
              onClick={doSaveScheduledFor}
              disabled={busy || !dateEdit}
            >
              {tFor(lang, "invoicesPage.back.changeDateSave")}
            </button>
          </div>
        )}
        {nudgeable && nudgePreview && (
          <div
            data-cy="invoice-nudge-preview"
            data-day={String(nudgeDay)}
            style="padding:0 14px 10px;font-size:12.5px;color:var(--fg-muted,#6b7560)"
            onClick={(e) => e.stopPropagation()}
          >
            {nudgePreview.escalated
              ? tFor(lang, "invoicesPage.nudge.previewAlertOnly")
              : nudgePreview.reason === "no_recipient"
              ? tFor(lang, "invoicesPage.nudge.noRecipient")
              : (
                <>
                  <strong style="display:block;color:var(--fg)">
                    {tFor(lang, "invoicesPage.nudge.previewTitle", {
                      name: inv.client && inv.client !== "—"
                        ? inv.client
                        : tFor(
                          lang,
                          "invoicesPage.detail.reminders.customerFallback",
                        ),
                    })}
                  </strong>
                  <span
                    data-cy="invoice-nudge-preview-text"
                    style="display:block;margin-top:2px;white-space:pre-wrap"
                  >
                    {nudgePreview.smsBody}
                  </span>
                </>
              )}
          </div>
        )}
        {inv.stage === "claimed" && nudgeAsk && (
          <ConfirmRow
            cy="invoice-nudge-ask"
            inset
            tone="primary"
            ask={tFor(lang, "invoicesPage.back.nudgeClaimedAsk", {
              name: inv.paymentIntent?.claimedBy?.trim() || inv.client,
              method: methodLabel(inv.paymentIntent?.method, lang),
              ref: inv.paymentIntent?.reference
                ? tFor(lang, "invoicesPage.subline.ref", {
                  ref: inv.paymentIntent.reference,
                })
                : "",
            })}
            yesLabel={tFor(lang, "invoicesPage.back.nudgeClaimedYes")}
            noLabel={tFor(lang, "invoicesPage.back.nudgeClaimedNo")}
            onYes={(e) => {
              setNudgeAsk(false);
              return doSendNudge(e);
            }}
            onNo={(e) => {
              e.stopPropagation();
              setNudgeAsk(false);
            }}
            busy={busy}
          />
        )}
        {inv.stage === "claimed" && rejectAsk && (
          <ConfirmRow
            cy="invoice-reject-ask"
            inset
            tone="danger"
            ask={tFor(lang, "invoicesPage.back.rejectAsk", {
              name: inv.paymentIntent?.claimedBy?.trim() || inv.client,
              method: methodLabel(inv.paymentIntent?.method, lang),
            })}
            yesLabel={tFor(lang, "invoicesPage.back.rejectYes")}
            noLabel={tFor(lang, "invoicesPage.back.rejectNo")}
            onYes={(e) => {
              setRejectAsk(false);
              return doRejectClaim(e);
            }}
            onNo={(e) => {
              e.stopPropagation();
              setRejectAsk(false);
            }}
            busy={busy}
          />
        )}
        <div class="qcard__back-foot">
          {
            /* Design rule: exactly ONE solid primary per action row — the
              stage CTA (e.g. "Confirm payment" on a claimed card); every
              other action stays outlined. */
          }
          <button
            type="button"
            class="qcard__back-btn--primary"
            onClick={ctaAction}
            disabled={busy}
            data-cy={`invoice-back-cta-${inv.stage}`}
          >
            {busy ? "…" : cta}
          </button>
          <button
            type="button"
            data-cy="invoice-back-open"
            onClick={doOpenInvoice}
          >
            {tFor(lang, "invoicesPage.back.open")}
          </button>
          <a
            data-cy="invoice-view-as-customer"
            href={invoiceLinkPath(inv.id, inv.lang)} // REQ-586
            target="_blank"
            rel="noopener"
            onClick={(e) => e.stopPropagation()}
          >
            {tFor(lang, "invoicesPage.back.viewAsCustomer")}
          </a>
          {
            /* REQ-702 (cycle 5, m21): Copy link — the same component the
              detail panel uses (REQ-626: View as customer is the link above) */
          }
          <InvoiceStageActions
            stage={inv.stage}
            invoiceId={inv.id}
            invoiceLang={inv.lang}
            lang={lang}
            busy={busy}
            cyPrefix="invoice-card"
            showStageCta={false}
          />
          {hasNudgeButton(inv.stage) && (
            <button
              type="button"
              data-cy="invoice-nudge"
              onClick={(e) => {
                // REQ-250: a claimed card asks first; REQ-477: an out card
                // (sent, not yet overdue) sends the reminder straight away.
                if (inv.stage !== "claimed") return doSendNudge(e);
                e.stopPropagation();
                setNudgeAsk(true);
              }}
              disabled={busy || nudgeAsk}
            >
              {tFor(lang, "invoicesPage.back.nudge")}
            </button>
          )}
          {inv.stage === "claimed" && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRejectAsk(true);
              }}
              disabled={busy || rejectAsk}
              data-cy="invoice-reject-claim"
              title={tFor(lang, "invoicesPage.back.rejectTitle")}
            >
              {tFor(lang, "invoicesPage.back.reject")}
            </button>
          )}
          {inv.stage === "scheduled" && (
            <button
              type="button"
              data-cy="invoice-change-date"
              onClick={(e) => {
                e.stopPropagation();
                setDateEdit((v) =>
                  v === null ? (inv.scheduledFor ?? "") : null
                );
              }}
              disabled={busy}
            >
              {tFor(lang, "invoicesPage.back.changeDate")}
            </button>
          )}
          {hasSecondaryPaymentReceived(inv.stage) && (
            <button
              type="button"
              data-cy="invoice-payment-received"
              onClick={doPaymentReceived}
              disabled={busy}
            >
              {tFor(lang, "invoicesPage.detail.paymentReceivedBtn")}
            </button>
          )}
          {(inv.stage === "overdue" || inv.stage === "out")
            ? (
              <button
                type="button"
                data-cy="invoice-mute-toggle"
                onClick={doToggleMute}
                disabled={busy}
                title={inv.remindersMuted
                  ? tFor(lang, "invoicesPage.back.muteTitleOff")
                  : tFor(lang, "invoicesPage.back.muteTitleOn")}
              >
                {inv.remindersMuted
                  ? tFor(lang, "invoicesPage.back.muted")
                  : tFor(lang, "invoicesPage.back.mute")}
              </button>
            )
            : canTextClient(inv.textPhone)
            // REQ-691 (demo p15, cycle 5): only a phone that can take a text
            // gets "Text client"; otherwise the fix — add one on their card.
            ? (
              <button type="button" onClick={doSendText} disabled={busy}>
                {tFor(lang, "invoicesPage.back.textClient")}
              </button>
            )
            : (
              <a
                href={customerFixHref(inv.customerId)}
                data-cy="invoice-add-phone"
                onClick={(e) => e.stopPropagation()}
              >
                {tFor(lang, "invoicesPage.back.addPhone")}
              </a>
            )}
        </div>
      </div>
      {
        /* REQ-930: portals to <body> — the card's flip transform and its
          flip-on-click never reach it */
      }
      {markPaidOpen && (
        <MarkPaidDialog
          lang={lang}
          initialReference={inv.paymentIntent?.reference}
          busy={busy}
          failed={markPaidFailed}
          duplicate={markPaidDuplicate}
          onDuplicateClose={() => setMarkPaidDuplicate(null)}
          onCancel={() => setMarkPaidOpen(false)}
          onConfirm={doMarkPaid}
        />
      )}
    </article>
  );
}

/** P-09 / REQ-030 / REQ-555: a card's honest send notes — failure, partial,
 *  or a plain note. Rendered inside the face that is showing. */
/** REQ-695 (demo cycle 5, m55): the inline "Add email or phone" a send
 *  with no contact on file offers — the REQ-401 noRecipient fix, on the card. */
interface ContactFix {
  lang: Lang;
  /** the client's own page (REQ-1240: `/customers/<id>`); null with no customer */
  href: string | null;
  busy: boolean;
  error: string | null;
  onSave: (raw: string) => void;
}

function CardSendNotes(
  { fail, partial, note, contactFix }: {
    fail: string | null;
    /** REQ-554 moved the half-delivered note to the page (cardFlash); kept
     *  optional for any caller that still has one. */
    partial?: string | null;
    note: string | null;
    contactFix?: ContactFix | null;
  },
) {
  return (
    <>
      {fail && (
        <p class="qcard__sendfail" role="alert" data-cy="invoice-send-failure">
          {fail}
        </p>
      )}
      {contactFix && <AddContactForm fix={contactFix} />}
      {partial && (
        <p class="qcard__sendfail" role="alert" data-cy="send-partial">
          {partial}
        </p>
      )}
      {note && (
        <p
          class="qcard__sendfail"
          role="status"
          data-cy="invoice-send-note"
          style="color:var(--brand-green,#519843)"
        >
          {note}
        </p>
      )}
    </>
  );
}

/** REQ-695 (m55): one field — an email or a phone — saved, then sent again. */
function AddContactForm({ fix }: { fix: ContactFix }) {
  const [value, setValue] = useState("");
  const t = (k: string) => tFor(fix.lang, k);
  return (
    <form
      data-cy="invoice-add-contact"
      style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        fix.onSave(value);
      }}
    >
      <input
        type="text"
        inputMode="email"
        autoComplete="off"
        data-cy="invoice-add-contact-input"
        aria-label={t("invoicesPage.send.addContactLabel")}
        placeholder={t("invoicesPage.send.addContactLabel")}
        value={value}
        onInput={(e) => setValue((e.target as HTMLInputElement).value)}
        disabled={fix.busy}
        style="flex:1 1 160px;min-width:0;border:1px solid var(--border,#d8dcd5);border-radius:7px;padding:5px 8px;font:inherit;font-size:12.5px"
      />
      <button
        type="submit"
        data-cy="invoice-add-contact-save"
        disabled={fix.busy}
        style="appearance:none;border:0;border-radius:7px;padding:6px 10px;font:inherit;font-size:12.5px;font-weight:700;background:var(--brand-green,#519843);color:#fff;cursor:pointer"
      >
        {fix.busy ? "…" : t("invoicesPage.send.addContactSave")}
      </button>
      {fix.href && (
        <a
          href={fix.href}
          data-cy="invoice-add-contact-open"
          style="font-size:12.5px;font-weight:700"
        >
          {t("invoicesPage.send.addContactOpen")}
        </a>
      )}
      {fix.error && (
        <p
          class="qcard__sendfail"
          role="alert"
          data-cy="invoice-add-contact-error"
          style="flex-basis:100%;margin:0"
        >
          {fix.error}
        </p>
      )}
    </form>
  );
}

/* ---------------- New invoice modal (REQ-206) ---------------- */

const NEW_SENTINEL = "__new__";
/** Where the form remembers the payment instructions when Settings has none. */
const PAY_INSTR_KEY = "pm:invoice-payment-instructions";

/** REQ-921: a line as typed — a service from the catalogue + its price. */
type TypedLine = ServiceRow;

function toFormLines(lines: TypedLine[]): FormLine[] {
  return serviceRowsToLines(lines);
}

/**
 * A standalone invoice is complete on its own (REQ-206): bill-to (prefilled
 * from the customer, editable), service address and dates, line items,
 * subtotal / discount / tax / total in cents, payment terms → due date,
 * payment instructions (from Settings, else remembered here), a
 * "what's missing" prompt that warns but never blocks, and Save draft /
 * Issue invoice. No acceptance, no signature. One `requestId` per open
 * modal, so a retried submit cannot create two invoices (REQ-200).
 *
 * With `quoteId` (the /invoices?new=1&quoteId= link from a quote) the form
 * is prefilled from the quote's ledger — its customer, job name and the
 * amount still to invoice — and the invoice stays linked to the quote.
 *
 * REQ-474 (demo-loop cycle 3, M17): picking a client shows what they already
 * have — scheduled / drafted / unpaid invoices and signed quotes — with "Send
 * INV-001 now" and "Link to Q-001". Linking sends the quoteId, so the REQ-233
 * agreement cap applies; a direct bill no longer lands beside a scheduled one
 * unseen.
 */
export function NewInvoiceModal(
  { customers, invoices, lang, quoteId, extraWork, customerId, onClose }: {
    customers: Customer[];
    /** the page's invoices — what the picked client already has (REQ-474) */
    invoices: Invoice[];
    lang: Lang;
    quoteId?: string | null;
    /** REQ-655: extra work on a paid-off job (?extra=1) */
    extraWork?: boolean;
    /** REQ-924: the customer page opens the form with her already chosen */
    customerId?: string | null;
    onClose: () => void;
  },
) {
  const today = new Date().toISOString().slice(0, 10);
  const [requestId] = useState(() => crypto.randomUUID());
  const [clientSel, setClientSel] = useState("");
  // REQ-625: "New client" is the shared customer form (every field)
  const [newClient, setNewClient] = useState<CustomerFormValues>(
    emptyCustomerForm,
  );
  const newName = newClient.name;
  const newPhone = newClient.phone;
  const newEmail = newClient.email;
  // REQ-715 (demo-loop cycle 5, m31): the language the new client reads
  const [newLanguage, setNewLanguage] = useState<CustomerLanguageValue>("");
  // REQ-921: no "What's it for" / "Details" — the job name is the quote's
  // (when drawn from one) or the services billed
  const [jobName, setJobName] = useState("");
  // REQ-1177 (REQ-921 AMENDMENT): an optional description, closed until
  // "+ Add a description" — the form still opens as service + price
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const noteBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (noteOpen) noteBox.current?.focus();
  }, [noteOpen]);
  const [billTo, setBillTo] = useState<BillTo>(EMPTY_BILL_TO);
  const [serviceAddress, setServiceAddress] = useState("");
  const [serviceFrom, setServiceFrom] = useState("");
  const [serviceTo, setServiceTo] = useState("");
  // REQ-921: one service row to start; a quote-drawn bill starts with none
  // (the quote's own lines are billed — REQ-205) unless it is extra work
  const [lines, setLines] = useState<TypedLine[]>(() =>
    quoteId && !extraWork ? [] : [emptyServiceRow()]
  );
  /** REQ-921: the account's services — the only thing a line can bill */
  const [catalog, setCatalog] = useState<CatalogService[] | null>(null);
  /** the one-amount bill: used only while there are no line items */
  const [amount, setAmount] = useState("");
  const [discount, setDiscount] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [issuedDate, setIssuedDate] = useState(today);
  // REQ-483 (demo-loop cycle 3, m18): the terms start from Settings' days to
  // pay and, drawn from a quote, that quote's payment terms — applied below
  // once the profile / quote load, until the contractor picks terms himself.
  const [netDays, setNetDays] = useState<number>(() =>
    defaultInvoiceNetDays(undefined, null)
  );
  const [customTerms, setCustomTerms] = useState(false);
  const [dueDate, setDueDate] = useState(() =>
    dueDateFrom(today, defaultInvoiceNetDays(undefined, null))
  );
  const [termsTouched, setTermsTouched] = useState(false);
  const [accountNetDays, setAccountNetDays] = useState<number | undefined>(
    undefined,
  );
  const [quoteTerms, setQuoteTerms] = useState<
    Array<{ stepId?: string; value?: string }> | null
  >(null);
  const [paymentInstructions, setPaymentInstructions] = useState("");
  // REQ-022 (NW-31c): "Send on" — optional; when set the invoice is created
  // scheduled (Upcoming) instead of drafted/sent.
  const [scheduledFor, setScheduledFor] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // REQ-1218: an invoice being written is not closed by a click outside the
  // box. `typed` hears every key and control change in the form; `kept` is
  // the line that says the work is still there after such a click.
  const [typed, setTyped] = useState(false);
  const [kept, setKept] = useState(false);
  /** REQ-708 (cycle 5, c1-setup-m15): one in-app message per field */
  const [fieldErrs, setFieldErrs] = useState<NewInvoiceFieldErrors>({});
  /** REQ-550: the large total the contractor was asked to confirm. */
  const [confirmCents, setConfirmCents] = useState<number | null>(null);
  // REQ-205: the quote's ledger, when the form opened from a quote
  const [ledger, setLedger] = useState<LedgerPrefill | null>(null);
  const [ledgerErr, setLedgerErr] = useState(false);
  // REQ-474: the quote this invoice bills against — the ?quoteId= link, or
  // the signed quote picked with "Link to Q-001"
  const [linkedQuoteId, setLinkedQuoteId] = useState<string | null>(
    quoteId ?? null,
  );
  // REQ-474: the account's quotes, fetched once a client is picked
  const [allQuotes, setAllQuotes] = useState<QuoteCard[] | null>(null);
  /** REQ-727 (demo-loop cycle 5, c4-M16): the send sheet over the form — for
   *  the invoice "Issue invoice" just created, or the earlier bill "Send
   *  INV-001 now" offers. Nothing is sent until its Send. */
  const [sheet, setSheet] = useState<
    {
      invoice: { id: string; number?: string; lang?: string };
      customer: SendDialogCustomer;
      dates?: SendPreviewDates;
      send: (pick: SendDialogPick) => Promise<void>;
      cancel: () => void;
    } | null
  >(null);

  // Payment instructions: Settings' contract defaults first, else the last
  // ones typed here, else (REQ-483, M40) the accepted payment methods saved
  // at onboarding — "Zelle: 5125550102 · Cash". The profile also carries
  // Settings' days to pay (identity.invoiceNetDays) for the terms (m18).
  useEffect(() => {
    let alive = true;
    let remembered: string | null = null;
    try {
      remembered = globalThis.localStorage?.getItem(PAY_INSTR_KEY) ?? null;
      if (remembered) setPaymentInstructions(remembered);
    } catch { /* storage unavailable */ }
    dashboardClient.profile().then((p) => {
      if (!alive) return;
      const identity = p?.identity ?? null;
      const text = defaultPaymentInstructions({
        settings: p?.contractDefaults?.paymentInstructions,
        remembered,
        methods: identity?.acceptedPaymentMethods,
        lang,
      });
      if (text) setPaymentInstructions(text);
      if (typeof identity?.invoiceNetDays === "number") {
        setAccountNetDays(identity.invoiceNetDays);
      }
    }).catch(() => {/* the field stays editable */});
    return () => {
      alive = false;
    };
  }, []);

  // REQ-921: the services catalogue feeds every line's dropdown
  useEffect(() => {
    let alive = true;
    fieldClient.taskTypes("").then((types) => {
      if (alive) setCatalog(Array.isArray(types) ? types : []);
    }).catch(() => {
      if (alive) setCatalog([]);
    });
    return () => {
      alive = false;
    };
  }, []);

  // REQ-205: prefill from the quote's ledger
  useEffect(() => {
    if (!linkedQuoteId) return;
    let alive = true;
    setLedgerErr(false);
    Promise.all([
      dashboardClient.quoteLedger(linkedQuoteId),
      dashboardClient.quote(linkedQuoteId).catch(() => null),
    ]).then(([l, q]) => {
      if (!alive) return;
      const p = prefillFromLedger(l, q);
      setLedger(p);
      if (Array.isArray(q?.terms)) setQuoteTerms(q.terms);
      if (p.customerId) pickCustomer(p.customerId);
      if (p.jobName) setJobName(p.jobName);
      // REQ-655: nothing is left on a paid-off agreement — the extra work's
      // amount is typed, not prefilled as $0.00
      if (!extraWork) setAmount(centsToDollars(p.amountCents));
    }).catch(() => {
      if (alive) setLedgerErr(true);
    });
    return () => {
      alive = false;
    };
  }, [linkedQuoteId]);

  // REQ-474: a client picked → load the quotes once, to find their signed ones
  const pickedId = clientSel && clientSel !== NEW_SENTINEL ? clientSel : "";
  useEffect(() => {
    if (!pickedId || allQuotes) return;
    let alive = true;
    dashboardClient.quotes().then((qs) => {
      if (alive) setAllQuotes(Array.isArray(qs) ? qs : []);
    }).catch(() => {
      if (alive) setAllQuotes([]);
    });
    return () => {
      alive = false;
    };
  }, [pickedId]);
  const prior = useMemo(
    () => priorBillingFor(pickedId, invoices, allQuotes ?? []),
    [pickedId, invoices, allQuotes],
  );
  const priorQuotes = linkedQuoteId ? [] : prior.quotes;

  /** REQ-474: "Send INV-001 now" — the scheduled / drafted bill goes out
   *  instead of a second one: issue it (status sent) and dispatch it.
   *  REQ-727: from the send sheet, with its pick. */
  async function sendPrior(inv: PriorInvoice, pick: SendDialogPick) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/invoices/${inv.id}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          status: "sent",
          issuedDate: new Date().toISOString().slice(0, 10),
        }),
      });
      await r.body?.cancel();
      if (!r.ok) throw new Error(String(r.status));
      const d = await dispatchInvoice(inv.id, {
        ...pick,
        hasCustomer: !!pickedId,
      });
      if (d.paper && d.delivered) paperFlash(inv.number);
      if (!d.delivered || d.partial) {
        try {
          globalThis.sessionStorage?.setItem(
            SEND_FLASH_KEY,
            JSON.stringify({
              text: d.delivered
                ? partialDispatchCopy(lang, d)
                : dispatchFailureCopy(lang, d),
              partial: d.delivered,
              ...(d.delivered ? { parts: partialParts(lang, d) } : {}),
            }),
          );
        } catch { /* storage unavailable — the reload still happens */ }
      }
      const back = new URL(globalThis.location.href);
      back.searchParams.delete("new");
      back.searchParams.delete("quoteId");
      back.searchParams.delete("extra"); // REQ-655
      globalThis.location.assign(back.toString());
    } catch {
      setError(
        tFor(lang, "invoicesPage.new.prior.sendFailed", { number: inv.number }),
      );
      setBusy(false);
    }
  }

  /** REQ-727 (demo-loop cycle 5, c4-M16): "Send INV-001 now" opens the send
   *  sheet on that bill; its Send runs sendPrior, which issues it today. */
  function openPriorSheet(inv: PriorInvoice) {
    if (busy) return;
    const full = invoices.find((i) => i.id === inv.id);
    setSheet({
      invoice: { id: inv.id, number: inv.number, lang: full?.lang },
      customer: invoiceSendContact(full ?? {}, selectedCustomer),
      dates: { issuedDate: new Date().toISOString().slice(0, 10) },
      send: async (pick) => {
        await sendPrior(inv, pick);
        setSheet(null);
      },
      cancel: () => setSheet(null),
    });
  }

  // REQ-483 (m18): apply the default terms as the profile and the quote
  // arrive — never over terms the contractor already picked.
  useEffect(() => {
    if (termsTouched) return;
    const n = defaultInvoiceNetDays(accountNetDays, quoteTerms);
    setNetDays(n);
    setCustomTerms(!isPresetNetDays(n));
    setDueDate(dueDateFrom(issuedDate, n));
  }, [accountNetDays, quoteTerms]);

  /** Pick a customer: bill-to and the service address follow (editable after). */
  // REQ-801: the search rows — "+ New client" first, then every client (number · name, address)
  const clientChoices = useMemo(
    () => [
      { id: NEW_SENTINEL, label: tFor(lang, "invoicesPage.new.newClient") },
      ...customers.map((c) => {
        const hint = c.address?.trim();
        const label = c.number ? `${c.number} · ${c.name}` : c.name;
        return hint ? { id: c.id, label, hint } : { id: c.id, label };
      }),
    ],
    [customers, lang],
  );

  // REQ-924: opened from a customer's page — she is the client, once the list has her
  useEffect(() => {
    if (!customerId || clientSel) return;
    if (customers.some((c) => c.id === customerId)) pickCustomer(customerId);
  }, [customerId, customers.length]);

  function pickCustomer(id: string) {
    setClientSel(id);
    if (id && id !== NEW_SENTINEL) {
      const c = customers.find((x) => x.id === id);
      const bt = billToFromCustomer(c);
      setBillTo(bt);
      setServiceAddress(bt.address);
    } else {
      setBillTo(EMPTY_BILL_TO);
      setServiceAddress("");
    }
  }

  function pickTerms(value: string) {
    setTermsTouched(true);
    if (value === "custom") {
      setCustomTerms(true);
      return;
    }
    const n = Number(value);
    setCustomTerms(false);
    setNetDays(n);
    setDueDate(dueDateFrom(issuedDate, n));
  }

  function changeIssued(value: string) {
    setIssuedDate(value);
    if (!customTerms && value) setDueDate(dueDateFrom(value, netDays));
  }

  const formLines = toFormLines(lines);
  const totals = computeTotals({
    lineItems: formLines,
    amountCents: dollarsToCents(amount),
    discountCents: dollarsToCents(discount),
    taxRateBp: percentToBp(taxRate),
  });
  // Whether the chosen client is reachable — gates the dispatch, never the issue.
  const selectedCustomer = clientSel && clientSel !== NEW_SENTINEL
    ? customers.find((c) => c.id === clientSel)
    : undefined;
  // REQ-567 (cycle 4, m37): the contact the bill is dispatched to — a phone
  // sends it by text, so a phone-only client is not "missing" an email.
  const contact = clientSel === NEW_SENTINEL
    ? { email: newEmail, phoneNumber: newPhone }
    : {
      email: billTo.email.trim() || selectedCustomer?.email || "",
      phoneNumber: billTo.phoneNumber.trim() ||
        selectedCustomer?.phoneNumber || "",
    };
  const channel = sendChannel(contact);
  const canSend = channel !== "none";
  // REQ-625: a new client's details stand in for any bill-to field (and the
  // service address) left blank — the invoice is billed to who was just typed.
  const newAddress = composeAddress(newClient);
  const effBillTo = clientSel === NEW_SENTINEL
    ? {
      name: billTo.name.trim() || newClient.name.trim(),
      businessName: billTo.businessName.trim() ||
        newClient.businessName.trim(),
      email: billTo.email.trim() || newClient.email.trim(),
      phoneNumber: billTo.phoneNumber.trim() || newClient.phone.trim(),
      address: billTo.address.trim() || newAddress,
    }
    : billTo;
  const effService = clientSel === NEW_SENTINEL
    ? serviceAddress.trim() || newAddress
    : serviceAddress;
  const missing = missingInfo({
    billTo: clientSel === NEW_SENTINEL ? effBillTo : { ...billTo, ...contact },
    serviceAddress: effService,
    lineItems: formLines,
    amountCents: totals.totalCents,
  });

  const labelStyle =
    "display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:700;color:var(--fg-muted,#6b7560);min-width:0";
  const inputStyle =
    "padding:11px 13px;border:1px solid var(--border,#d8dcd5);border-radius:10px;font:inherit;font-size:15px;font-weight:400;color:var(--fg)";
  const smallInput =
    "padding:8px 10px;border:1px solid var(--border,#d8dcd5);border-radius:8px;font:inherit;font-size:13.5px;font-weight:400;color:var(--fg);min-width:0;width:100%;box-sizing:border-box";
  // REQ-482 (M39): a bare `1fr 1fr` never shrinks below its inputs'
  // intrinsic width and ran off a 390px phone — two columns only when both
  // fit 240px, else one; tracks may shrink to 0 (minmax(min(100%,…))).
  const pairGrid =
    "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:8px";
  const sectionTitle =
    "margin:6px 0 0;font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--fg-muted,#6b7560)";

  type CheckedField = keyof NewInvoiceFieldErrors;
  /** REQ-708: the rule over the form's values, `over` replacing one being typed */
  function fieldErrorsFor(over: Partial<Record<CheckedField, string>> = {}) {
    return newInvoiceFieldErrors({
      newClient: clientSel === NEW_SENTINEL,
      name: over.name ?? newName,
      phoneNumber: over.phone ?? newPhone,
      email: over.email ?? newEmail,
      billEmail: over.billEmail ?? billTo.email,
    });
  }
  /** REQ-708: re-check ONE field (on blur, or while it already shows a message) */
  function checkField(field: CheckedField, value?: string) {
    const key =
      fieldErrorsFor(value === undefined ? {} : { [field]: value })[field];
    setFieldErrs((prev) => {
      const next = { ...prev };
      if (key) (next as Record<string, string>)[field] = key;
      else delete next[field];
      return next;
    });
  }
  /** REQ-708: the props that flag a field and point at its message */
  const flag = (field: CheckedField) => ({
    "aria-invalid": fieldErrs[field] ? ("true" as const) : undefined,
    "aria-describedby": fieldErrs[field]
      ? `new-invoice-${field}-err`
      : undefined,
  });
  const fieldError = (field: CheckedField) => {
    const key = fieldErrs[field];
    return key
      ? (
        <span
          id={`new-invoice-${field}-err`}
          role="alert"
          data-cy={`new-invoice-${field}-err`}
          style="color:#a83b3b;font-size:12.5px;font-weight:600"
        >
          {tFor(lang, key)}
        </span>
      )
      : null;
  };
  const badBorder = ";border-color:#a83b3b";

  async function submit(issue: boolean) {
    if (busy) return;
    // REQ-708 (cycle 5, c1-setup-m15) / REQ-352: the customer rule, run here
    // per field — the form is novalidate, so the browser's bubble (which the
    // demo stage cannot show) never pre-empts these messages.
    const errs = fieldErrorsFor();
    setFieldErrs(errs);
    if (Object.keys(errs).length > 0) {
      setError(null);
      return;
    }
    // REQ-921: every row bills a picked service at a price
    const rowErr = serviceRowsError(lines);
    if (rowErr) {
      setError(tFor(lang, rowErr));
      return;
    }
    if (totals.totalCents <= 0) {
      setError(tFor(lang, "invoicesPage.new.errAmount"));
      return;
    }
    if (!dueDate) {
      setError(tFor(lang, "invoicesPage.new.errDueDate"));
      return;
    }
    // REQ-550 (demo cycle 4, B1): Issue needs someone to bill, and nothing
    // bills past the $1bn cap — the missing-info list stays a prompt.
    const block = invoiceIssueBlock({
      issue,
      totalCents: totals.totalCents,
      customerId: clientSel && clientSel !== NEW_SENTINEL
        ? clientSel
        : undefined,
      newClientName: clientSel === NEW_SENTINEL ? newName : undefined,
      billToName: billTo.name,
    });
    if (block) {
      setError(tFor(lang, `invoicesPage.new.${block}`));
      return;
    }
    // REQ-550: a total over $250,000 is issued only on a second press.
    if (issue && needsAmountConfirm(totals.totalCents, confirmCents)) {
      setError(null);
      setConfirmCents(totals.totalCents);
      return;
    }
    if (clientSel === NEW_SENTINEL) {
      // REQ-1220: the second phone / email block the same way
      const badKey = customerFormContactErrorKey(
        validateCustomerForm(newClient),
      );
      if (badKey) {
        setError(tFor(lang, badKey));
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      let customerId: string | undefined;
      let bt = billTo;
      if (clientSel === NEW_SENTINEL) {
        const created = await clientsClient.create(
          customerCreatePayload(newClient, newLanguage), // REQ-715
        );
        customerId = created.id;
        bt = effBillTo;
      } else if (clientSel) {
        customerId = clientSel;
      }
      try {
        if (paymentInstructions.trim()) {
          globalThis.localStorage?.setItem(
            PAY_INSTR_KEY,
            paymentInstructions.trim(),
          );
        }
      } catch { /* storage unavailable */ }
      const body = buildInvoiceBody(
        {
          customerId,
          // REQ-474: the linked quote (REQ-233 caps what it may bill)
          quoteId: linkedQuoteId ?? undefined,
          // REQ-655: billed past the agreement on purpose (override)
          extraWork: !!extraWork && linkedQuoteId === quoteId,
          jobName: jobName.trim() || jobNameFromServices(lines), // REQ-921
          description: "",
          note, // REQ-1177
          lineItems: formLines,
          amountCents: dollarsToCents(amount),
          discountCents: dollarsToCents(discount),
          discountReason,
          taxRateBp: percentToBp(taxRate),
          netDays,
          issuedDate,
          dueDate,
          serviceAddress: effService,
          serviceDateFrom: serviceFrom || undefined,
          serviceDateTo: serviceTo || undefined,
          paymentInstructions,
          billTo: bt,
        },
        {
          requestId,
          // REQ-480 (demo cycle 3, M18): Issue with a dispatch to follow →
          // created unissued; the send endpoints stamp "sent" only once a
          // channel delivers. REQ-550 (cycle 4, B1): Issue with no contact →
          // a draft too, never "sent" (the page says "not sent — share the
          // link"); draft → the Drafting track; a "Send on" date (REQ-022) →
          // scheduled, in the Upcoming track.
          status: newInvoiceStatus({
            issue,
            dispatch: issue && canSend,
            scheduledFor,
          }),
          ...(!issue && scheduledFor ? { scheduledFor } : {}),
        },
      );
      const invoice = await dashboardClient.createInvoice(
        body as { dueDate: string } & Record<string, unknown>,
      );
      // Issue + reachable — REQ-727 (demo-loop cycle 5, c4-M16): the invoice
      // exists now (a draft, REQ-480) and the send sheet opens on it; nothing
      // is sent until its Send, and Cancel keeps the draft. The form stays
      // busy behind it and reloads once the sheet is done. Unreachable is one
      // of the "missing info" prompts, never a block.
      if (issue && canSend && invoice?.id) {
        await new Promise<void>((done) =>
          setSheet({
            invoice: {
              id: invoice.id,
              number: invoice.number,
              lang: invoice.lang,
            },
            customer: invoiceSendContact(
              { customerId, billTo: bt },
              clientSel === NEW_SENTINEL ? undefined : selectedCustomer,
            ),
            send: (pick) => sendIssued(invoice, pick, !!customerId).then(done),
            cancel: () => {
              keepIssuedDraft(invoice);
              done();
            },
          })
        );
      } else if (issue && invoice?.id) {
        // REQ-550: nobody to send it to — say it was NOT sent, and hand over
        // the link to share by hand.
        try {
          globalThis.sessionStorage?.setItem(
            SEND_FLASH_KEY,
            JSON.stringify({
              text: invoiceNotSentCopy(
                (key, params) => tFor(lang, key, params),
                {
                  number: invoice.number,
                  link: `${globalThis.location.origin}/i/${invoice.id}`,
                },
              ),
              partial: false,
              notSent: true,
            }),
          );
        } catch { /* storage unavailable — the reload still happens */ }
      }
      // REQ-1222: the page the owner lands on offers Print for it
      if (invoice?.id) rememberPrintOffer(invoice);
      // Reload so the new invoice enriches into the right track — without the
      // ?new=1 deep link, or the modal would reopen over the fresh card.
      const back = new URL(globalThis.location.href);
      back.searchParams.delete("new");
      back.searchParams.delete("quoteId");
      back.searchParams.delete("extra"); // REQ-655
      globalThis.location.assign(back.toString());
    } catch (err) {
      setError(
        isExceedsAgreement(err) // REQ-233: the agreement cap's 409
          ? tFor(lang, "invoicesPage.new.errExceedsAgreement")
          : err instanceof Error
          ? err.message
          : tFor(lang, "invoicesPage.new.errCreate"),
      );
      setBusy(false);
    }
  }
  /** REQ-727: the send sheet's Send for the invoice "Issue invoice" created —
   *  dispatched on the pick. REQ-030 (NW-25): a failed or half-delivered
   *  send is carried across the reload, never dropped. */
  async function sendIssued(
    invoice: { id: string; number?: string },
    pick: SendDialogPick,
    hasCustomer: boolean,
  ) {
    const d = await dispatchInvoice(invoice.id, { ...pick, hasCustomer });
    if (d.paper && d.delivered) paperFlash(invoice.number);
    if (!d.delivered || d.partial) {
      try {
        globalThis.sessionStorage?.setItem(
          SEND_FLASH_KEY,
          JSON.stringify({
            text: d.delivered
              ? partialDispatchCopy(lang, d)
              : dispatchFailureCopy(lang, d, {
                number: invoice.number,
                keptDraft: true,
              }),
            partial: d.delivered,
            ...(d.delivered ? { parts: partialParts(lang, d) } : {}),
          }),
        );
      } catch { /* storage unavailable — the reload still happens */ }
    }
  }
  /** REQ-922: Paper's PDF saved — said in green after the reload. */
  function paperFlash(number?: string) {
    try {
      globalThis.sessionStorage?.setItem(
        SEND_FLASH_KEY,
        JSON.stringify({
          text: tFor(lang, "invoicesPage.flash.paper", {
            number: number ?? tFor(lang, "invoicesPage.send.invoiceFallback"),
          }),
          partial: false,
          ok: true,
        }),
      );
    } catch { /* storage unavailable — the reload still happens */ }
  }
  /** REQ-727: Cancel on the sheet — the invoice "Issue invoice" created stays
   *  a draft (in Drafting), and the page says it was not sent. */
  function keepIssuedDraft(invoice: { number?: string }) {
    try {
      globalThis.sessionStorage?.setItem(
        SEND_FLASH_KEY,
        JSON.stringify({
          text: tFor(lang, "invoicesPage.send.sheetKeptDraft", {
            number: invoice.number ??
              tFor(lang, "invoicesPage.send.invoiceFallback"),
          }),
          partial: false,
          notSent: true,
        }),
      );
    } catch { /* storage unavailable — the reload still happens */ }
  }
  function onFormSubmit(e: Event) {
    e.preventDefault();
    submit(true);
  }

  function setLine(i: number, patch: Partial<TypedLine>) {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }
  function setBill(patch: Partial<BillTo>) {
    setBillTo((b) => ({ ...b, ...patch }));
  }
  // REQ-409: the intro and ledger line follow the quote (and its acceptance)
  const copy = newInvoiceCopy(ledger);

  // REQ-618 (cycle 4, p4-p3b; amends REQ-440(c)): the backdrop is the dim, so it covers the whole
  // window; only the sheet's content keeps clear of the demo pill's band (0 with no demo) — its
  // scroll end and anything scrolled to stop above it.
  // REQ-1218: the client the page chose (the customer's own page) is not the
  // person's writing; a pick, a service, a price or any typed field is
  const dirty = newInvoiceDirty({
    clientSel,
    presetClient: customerId ?? "",
    newClient,
    lines,
    note,
    amount,
    discount,
    discountReason,
    taxRate,
    serviceFrom,
    serviceTo,
    scheduledFor,
    typed,
  });
  return (
    <Backdrop
      onClose={() => !busy && onClose()}
      style="position:fixed;inset:0;background:rgba(20,40,45,0.45);display:flex;align-items:flex-start;justify-content:center;z-index:1000;padding:20px 20px calc(20px + var(--demo-pill-h, 0px));scroll-padding-bottom:var(--demo-pill-h, 0px);overflow-y:auto"
      dirty={dirty}
      onKept={() => setKept(true)}
    >
      <form
        data-cy="new-invoice-modal"
        noValidate
        onClick={(e) => e.stopPropagation()}
        onInput={() => typed || setTyped(true)}
        onSubmit={onFormSubmit}
        style="background:#fff;border-radius:16px;padding:24px 26px;max-width:640px;width:100%;box-shadow:0 24px 64px rgba(20,72,82,0.22);display:flex;flex-direction:column;gap:14px;margin:auto"
      >
        <h2 style="margin:0;font-size:20px;font-weight:800;color:var(--fg,#144852)">
          {tFor(lang, "invoicesPage.new.title")}
        </h2>
        <p style="margin:0;font-size:13px;color:var(--fg-muted,#6b7560)">
          {tFor(
            lang,
            extraWork ? "invoicesPage.new.introExtraWork" : copy.introKey,
            { number: ledger?.quoteNumber ?? "" },
          )}
        </p>

        {/* REQ-205 / REQ-409: the quote this bill draws on */}
        {ledger && copy.ledgerKey && (
          <p
            data-cy="new-invoice-ledger"
            style="margin:0;font-size:13px;font-weight:700;color:var(--brand-teal,#144852);background:rgba(20,72,82,0.06);border-radius:10px;padding:10px 12px"
          >
            {tFor(lang, copy.ledgerKey, {
              number: ledger.quoteNumber,
              agreed: fmtMoneyExact(ledger.agreedCents),
              quoted: fmtMoneyExact(ledger.agreedCents),
              invoiced: fmtMoneyExact(ledger.invoicedCents),
              remaining: fmtMoneyExact(ledger.remainingCents),
            })}
          </p>
        )}
        {copy.notAcceptedKey && (
          <p
            data-cy="new-invoice-quote-not-accepted"
            style="margin:0;font-size:12.5px;color:#8a5a00"
          >
            {tFor(lang, copy.notAcceptedKey)}
          </p>
        )}
        {ledgerErr && (
          <p style="margin:0;font-size:12.5px;color:#a83b3b">
            {tFor(lang, "invoices.form.quoteLoadFailed")}
          </p>
        )}

        {/* REQ-801: the same search-and-pick as the repeat-visit form (REQ-136) */}
        {/* REQ-809: a <div>, not a <label> — a label would re-focus the box on a row click and reopen the list */}
        <div style={labelStyle}>
          <span>{tFor(lang, "invoicesPage.new.client")}</span>
          <div data-cy="new-invoice-client" data-value={clientSel}>
            <SearchSelect
              name="customerId"
              options={clientChoices}
              value={clientSel}
              placeholder={tFor(lang, "invoicesPage.new.clientSearch")}
              disabled={busy}
              onSelect={(o) => pickCustomer(o.id)}
              onQuery={(q) => {
                // the box was cleared or retyped: no client until the next pick
                if (clientSel && q.trim() === "") pickCustomer("");
              }}
            />
          </div>
        </div>

        {/* REQ-474 (M17): what this client already has — bill that instead */}
        {(prior.invoices.length > 0 || priorQuotes.length > 0) && (
          <div
            data-cy="new-invoice-prior"
            role="status"
            style="display:flex;flex-direction:column;gap:8px;background:#FFF6E0;border:1px solid #F1D48A;border-radius:10px;padding:12px 14px;font-size:13px;color:#5A3D08"
          >
            {prior.invoices.map((inv) => {
              const quote = inv.quoteNumber;
              return (
                <div
                  key={inv.id}
                  style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"
                >
                  <span data-cy="new-invoice-prior-invoice">
                    {tFor(
                      lang,
                      `invoicesPage.new.prior.${inv.kind}${
                        quote ? "Quote" : ""
                      }`,
                      {
                        name: selectedCustomer?.name ?? "",
                        number: inv.number,
                        amount: fmtMoneyExact(inv.amountCents),
                        quote: quote ?? "",
                      },
                    )}
                  </span>
                  {inv.kind !== "open" && (
                    <button
                      type="button"
                      data-cy="new-invoice-prior-send"
                      disabled={busy}
                      onClick={() => openPriorSheet(inv)}
                      style="padding:7px 12px;border-radius:999px;border:0;background:var(--brand-teal,#144852);color:#fff;font:inherit;font-size:12.5px;font-weight:800;cursor:pointer"
                    >
                      {tFor(lang, "invoicesPage.new.prior.sendNow", {
                        number: inv.number,
                      })}
                    </button>
                  )}
                </div>
              );
            })}
            {priorQuotes.map((q) => (
              <div
                key={q.id}
                style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"
              >
                <span>
                  {tFor(
                    lang,
                    q.remainingCents > 0
                      ? "invoicesPage.new.prior.quote"
                      : "invoicesPage.new.prior.quoteBilled",
                    {
                      quote: q.number,
                      amount: fmtMoneyExact(q.remainingCents),
                    },
                  )}
                </span>
                <button
                  type="button"
                  data-cy="new-invoice-prior-link"
                  disabled={busy}
                  onClick={() => setLinkedQuoteId(q.id)}
                  style="padding:7px 12px;border-radius:999px;border:1px solid var(--brand-teal,#144852);background:#fff;color:var(--brand-teal,#144852);font:inherit;font-size:12.5px;font-weight:800;cursor:pointer"
                >
                  {tFor(lang, "invoicesPage.new.prior.link", {
                    quote: q.number,
                  })}
                </button>
              </div>
            ))}
            <span style="font-size:12px">
              {tFor(lang, "invoicesPage.new.prior.hint")}
            </span>
          </div>
        )}

        {clientSel === NEW_SENTINEL && (
          <div style="display:flex;flex-direction:column;gap:12px;background:rgba(0,0,0,0.03);border-radius:10px;padding:12px 14px">
            {/* REQ-625: the ONE customer form — name, company, phone, email, address, notes */}
            <CustomerFields
              values={newClient}
              onChange={(p) => setNewClient((v) => ({ ...v, ...p }))}
              lang={lang}
              disabled={busy}
              errors={(() => {
                const { name: _n, ...rest } = validateCustomerForm(newClient);
                return rest;
              })()}
              autoFocus
            />
            {/* REQ-715: the invoice — and every later send — goes out in it */}
            <label style={labelStyle}>
              {tFor(lang, "customer.language.label")}
              <CustomerLanguageSelect
                lang={lang}
                data-cy="new-invoice-client-language"
                value={newLanguage}
                disabled={busy}
                onChange={setNewLanguage}
                style={inputStyle}
              />
            </label>
          </div>
        )}

        {/* ---- bill to ---- */}
        <div style={sectionTitle}>{tFor(lang, "invoices.form.billTo")}</div>
        <div style={pairGrid}>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.billName")}
            <input
              type="text"
              data-cy="new-invoice-bill-name"
              value={billTo.name}
              disabled={busy}
              onInput={(e) =>
                setBill({ name: (e.target as HTMLInputElement).value })}
              style={smallInput}
            />
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.billBusiness")}
            <input
              type="text"
              data-cy="new-invoice-bill-business"
              value={billTo.businessName}
              disabled={busy}
              onInput={(e) =>
                setBill({ businessName: (e.target as HTMLInputElement).value })}
              style={smallInput}
            />
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.billEmail")}
            <input
              type="email"
              data-cy="new-invoice-bill-email"
              value={billTo.email}
              disabled={busy}
              {...flag("billEmail")}
              onInput={(e) => {
                const v = (e.target as HTMLInputElement).value;
                setBill({ email: v });
                if (fieldErrs.billEmail) checkField("billEmail", v);
              }}
              onBlur={() => checkField("billEmail")}
              style={smallInput + (fieldErrs.billEmail ? badBorder : "")}
            />
            {fieldError("billEmail")}
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.billPhone")}
            <input
              type="tel"
              data-cy="new-invoice-bill-phone"
              value={formatPhoneInput(billTo.phoneNumber)} /* REQ-593 */
              disabled={busy}
              onInput={(e) =>
                setBill({ phoneNumber: (e.target as HTMLInputElement).value })}
              style={smallInput}
            />
          </label>
        </div>
        <label style={labelStyle}>
          {tFor(lang, "invoices.form.billAddress")}
          <input
            type="text"
            data-cy="new-invoice-bill-address"
            value={billTo.address}
            disabled={busy}
            onInput={(e) =>
              setBill({ address: (e.target as HTMLInputElement).value })}
            style={smallInput}
          />
        </label>

        {/* ---- service ---- */}
        <label style={labelStyle}>
          {tFor(lang, "invoices.form.serviceAddress")}
          <input
            type="text"
            data-cy="new-invoice-service-address"
            value={serviceAddress}
            disabled={busy}
            onInput={(e) =>
              setServiceAddress((e.target as HTMLInputElement).value)}
            style={smallInput}
          />
        </label>
        <div style={pairGrid}>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.serviceFrom")}
            <input
              type="date"
              data-cy="new-invoice-service-from"
              value={serviceFrom}
              disabled={busy}
              onInput={(e) =>
                setServiceFrom((e.target as HTMLInputElement).value)}
              style={smallInput}
            />
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.serviceTo")}
            <input
              type="date"
              data-cy="new-invoice-service-to"
              value={serviceTo}
              disabled={busy}
              onInput={(e) =>
                setServiceTo((e.target as HTMLInputElement).value)}
              style={smallInput}
            />
          </label>
        </div>

        {/* ---- line items: REQ-921 — a service from the catalogue + its price ---- */}
        <div style={sectionTitle}>{tFor(lang, "invoices.form.lineItems")}</div>
        {catalog && catalog.length === 0 && (
          <p
            data-cy="new-invoice-no-services"
            style="margin:0;font-size:13px;color:#8a5a00"
          >
            {tFor(lang, "serviceLines.none")}{" "}
            <a href="/field/services" style="font-weight:700">
              {tFor(lang, "serviceLines.manage")}
            </a>
          </p>
        )}
        {lines.length > 0 && (
          <div style="display:flex;flex-direction:column;gap:6px">
            <div
              class="ninv-line ninv-line--head"
              style="font-size:11px;font-weight:700;color:var(--fg-muted,#6b7560)"
            >
              <span>{tFor(lang, "serviceLines.service")}</span>
              <span>{tFor(lang, "serviceLines.price")}</span>
              <span />
            </div>
            {lines.map((l, i) => (
              <div
                key={i}
                data-cy={`new-invoice-line-${i}`}
                class="ninv-line"
              >
                <ServiceSelect
                  catalog={catalog ?? []}
                  serviceId={l.serviceId}
                  name={l.name}
                  lang={lang}
                  data-cy={`new-invoice-line-service-${i}`}
                  aria-label={tFor(lang, "serviceLines.service")}
                  disabled={busy}
                  onPick={(id) =>
                    setLines((ls) =>
                      ls.map((x, j) =>
                        j === i ? pickService(x, id, catalog ?? []) : x
                      )
                    )}
                  style="width:100%"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0.00"
                  data-cy={`new-invoice-line-price-${i}`}
                  aria-label={tFor(lang, "serviceLines.price")}
                  value={l.price}
                  disabled={busy}
                  onInput={(e) =>
                    setLine(i, { price: (e.target as HTMLInputElement).value })}
                  style={smallInput}
                />
                <button
                  type="button"
                  data-cy={`new-invoice-line-remove-${i}`}
                  aria-label={tFor(lang, "serviceLines.remove")}
                  title={tFor(lang, "serviceLines.remove")}
                  disabled={busy}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                  class="svc-line__btn"
                >
                  <I d={ICN.minus} size={14} sw={2.5} />
                </button>
                {/* REQ-1221: this line's own description, from the pick */}
                <LineDetailsBox
                  value={l.details}
                  lang={lang}
                  disabled={busy}
                  data-cy={`new-invoice-line-details-${i}`}
                  onInput={(text) => setLine(i, { details: text })}
                />
              </div>
            ))}
          </div>
        )}
        <div>
          <button
            type="button"
            data-cy="new-invoice-line-add"
            aria-label={tFor(lang, "serviceLines.add")}
            disabled={busy}
            onClick={() => setLines((ls) => [...ls, emptyServiceRow()])}
            class="svc-line__add"
          >
            <I d={ICN.plus} size={14} sw={2.5} />
            {tFor(lang, "serviceLines.add")}
          </button>
        </div>

        {
          /* REQ-1177: the invoice's own description — optional, and closed
            until it is asked for (REQ-921: the form opens as service + price) */
        }
        {noteOpen
          ? (
            <label style={labelStyle}>
              {tFor(lang, "invoicesPage.new.description")}
              <textarea
                ref={noteBox}
                rows={3}
                data-cy="new-invoice-description"
                maxLength={INVOICE_NOTE_MAX}
                placeholder={tFor(
                  lang,
                  "invoicesPage.new.descriptionPlaceholder",
                )}
                value={note}
                disabled={busy}
                onInput={(e) =>
                  setNote((e.target as HTMLTextAreaElement).value)}
                style={`${inputStyle};resize:vertical`}
              />
            </label>
          )
          : (
            <div>
              <button
                type="button"
                data-cy="new-invoice-description-add"
                disabled={busy}
                onClick={() => setNoteOpen(true)}
                class="ninv-note-add"
              >
                <I d={ICN.plus} size={13} sw={2.5} />
                {tFor(lang, "invoicesPage.new.addDescription")}
              </button>
            </div>
          )}

        {/* ---- money ---- */}
        <label style={labelStyle}>
          {tFor(lang, "invoicesPage.new.amount")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            data-cy="new-invoice-amount"
            placeholder="0.00"
            value={lines.length > 0
              ? centsToDollars(totals.subtotalCents)
              : amount}
            readOnly={lines.length > 0}
            disabled={busy}
            onInput={(e) => setAmount((e.target as HTMLInputElement).value)}
            style={`${inputStyle}${
              lines.length > 0 ? ";background:rgba(0,0,0,0.03)" : ""
            }`}
          />
        </label>
        <div style={pairGrid}>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.discount")}
            <input
              type="number"
              min="0"
              step="0.01"
              data-cy="new-invoice-discount"
              placeholder="0.00"
              value={discount}
              disabled={busy}
              onInput={(e) => setDiscount((e.target as HTMLInputElement).value)}
              style={smallInput}
            />
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.discountReason")}
            <input
              type="text"
              data-cy="new-invoice-discount-reason"
              value={discountReason}
              disabled={busy}
              onInput={(e) =>
                setDiscountReason((e.target as HTMLInputElement).value)}
              style={smallInput}
            />
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.taxRate")}
            <input
              type="number"
              min="0"
              step="0.01"
              data-cy="new-invoice-tax"
              placeholder="0"
              value={taxRate}
              disabled={busy}
              onInput={(e) => setTaxRate((e.target as HTMLInputElement).value)}
              style={smallInput}
            />
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.issueDate")}
            <input
              type="date"
              data-cy="new-invoice-issued"
              value={issuedDate}
              disabled={busy}
              onInput={(e) =>
                changeIssued((e.target as HTMLInputElement).value)}
              style={smallInput}
            />
          </label>
        </div>

        {/* totals */}
        <div
          data-cy="new-invoice-totals"
          style="display:flex;flex-direction:column;gap:4px;background:rgba(0,0,0,0.03);border-radius:10px;padding:10px 12px;font-size:13px;font-variant-numeric:tabular-nums"
        >
          <div style="display:flex;justify-content:space-between">
            <span>{tFor(lang, "invoices.form.subtotal")}</span>
            <span data-cy="new-invoice-subtotal">
              {fmtMoneyExact(totals.subtotalCents)}
            </span>
          </div>
          {totals.discountCents > 0 && (
            <div style="display:flex;justify-content:space-between;color:var(--brand-green,#519843)">
              <span>{tFor(lang, "invoices.form.discount")}</span>
              <span>−{fmtMoneyExact(totals.discountCents)}</span>
            </div>
          )}
          <div style="display:flex;justify-content:space-between">
            <span>
              {tFor(lang, "invoices.form.tax")}
              {percentToBp(taxRate) > 0
                ? ` (${bpToPercent(percentToBp(taxRate))}%)`
                : ""}
            </span>
            <span data-cy="new-invoice-tax-cents">
              {fmtMoneyExact(totals.taxCents)}
            </span>
          </div>
          <div style="display:flex;justify-content:space-between;font-weight:900;font-size:16px;color:var(--fg,#144852);border-top:1px solid var(--border,#d8dcd5);padding-top:6px;margin-top:2px">
            <span>{tFor(lang, "invoices.form.total")}</span>
            <span data-cy="new-invoice-total">
              {fmtMoneyExact(totals.totalCents)}
            </span>
          </div>
        </div>

        {/* ---- terms ---- */}
        <div style={pairGrid}>
          <label style={labelStyle}>
            {tFor(lang, "invoices.form.terms")}
            <select
              data-cy="new-invoice-terms"
              value={customTerms ? "custom" : String(netDays)}
              disabled={busy}
              onInput={(e) => pickTerms((e.target as HTMLSelectElement).value)}
              style={smallInput}
            >
              {NET_DAYS_OPTIONS.map((n) => (
                <option key={n} value={String(n)}>
                  {tFor(lang, `invoices.form.net${n}`)}
                </option>
              ))}
              <option value="custom">
                {tFor(lang, "invoices.form.netCustom")}
              </option>
            </select>
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoicesPage.new.dueDate")}
            <input
              type="date"
              data-cy="new-invoice-due"
              value={dueDate}
              disabled={busy}
              onInput={(e) => {
                setTermsTouched(true);
                setCustomTerms(true);
                setDueDate((e.target as HTMLInputElement).value);
              }}
              style={smallInput}
            />
          </label>
        </div>

        <label style={labelStyle}>
          {tFor(lang, "invoices.form.paymentInstructions")}
          <textarea
            rows={2}
            data-cy="new-invoice-payment-instructions"
            placeholder={tFor(
              lang,
              "invoices.form.paymentInstructionsPlaceholder",
            )}
            value={paymentInstructions}
            disabled={busy}
            onInput={(e) =>
              setPaymentInstructions((e.target as HTMLTextAreaElement).value)}
            style={`${inputStyle};resize:vertical`}
          />
        </label>

        <label style={labelStyle}>
          {tFor(lang, "invoicesPage.new.sendOn")}
          <input
            type="date"
            data-cy="invoice-schedule-date"
            value={scheduledFor}
            disabled={busy}
            onInput={(e) =>
              setScheduledFor((e.target as HTMLInputElement).value)}
            style={inputStyle}
          />
        </label>

        {/* REQ-206: what's missing — a prompt, never a gate */}
        {missing.length > 0 && (
          <div
            data-cy="new-invoice-missing"
            style="font-size:12.5px;color:#5A3D08;background:#FFF4DC;border-radius:10px;padding:10px 12px"
          >
            <div style="font-weight:800">
              {tFor(lang, "invoices.form.missingTitle")}
            </div>
            <ul style="margin:4px 0 0;padding-left:18px">
              {missing.map((m) => (
                <li key={m}>{tFor(lang, `invoices.form.missing.${m}`)}</li>
              ))}
            </ul>
          </div>
        )}

        {/* REQ-550: a large total is issued only once it is confirmed */}
        {confirmCents !== null && confirmCents === totals.totalCents &&
          totals.totalCents > INVOICE_CONFIRM_CENTS && (
          <p
            data-cy="new-invoice-confirm-large"
            role="alert"
            style="margin:0;font-size:13.5px;font-weight:700;color:#5A3D08;background:#FFF4DC;border-radius:10px;padding:10px 12px"
          >
            {tFor(lang, "invoicesPage.new.confirmLarge", {
              amount: fmtMoneyExact(totals.totalCents),
            })}
          </p>
        )}
        {/* REQ-567: a phone-only client gets the bill by text */}
        {channel === "text" && (
          <p
            data-cy="new-invoice-by-text"
            style="margin:0;font-size:12.5px;color:var(--fg-muted,#6b7560)"
          >
            {tFor(lang, "invoices.form.sendByText")}
          </p>
        )}

        {error && (
          <p
            role="alert"
            style="margin:0;color:#a83b3b;font-size:13.5px;font-weight:600"
          >
            {error}
          </p>
        )}

        {/* REQ-1218: a click outside was held back — say the work is still here */}
        {kept && (
          <p
            role="status"
            data-cy="new-invoice-kept"
            style="margin:0;font-size:12.5px;font-weight:700;color:var(--brand-teal,#144852);background:rgba(20,72,82,0.06);border-radius:10px;padding:9px 12px"
          >
            {tFor(lang, "invoicesPage.new.kept")}
          </p>
        )}

        {/* one solid primary (Issue), one outlined secondary (Save draft), a ghost cancel */}
        <div style="display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:6px;flex-wrap:wrap">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            style="padding:10px 14px;border:0;background:transparent;color:var(--fg-muted,#6b7560);font:inherit;font-weight:700;cursor:pointer;border-radius:10px"
          >
            {tFor(lang, "common.cancel")}
          </button>
          <button
            type="button"
            data-cy="new-invoice-draft"
            disabled={busy}
            onClick={() => submit(false)}
            style="padding:10px 16px;border:1px solid var(--brand-green,#519843);border-radius:10px;background:#fff;color:var(--brand-green,#519843);font:inherit;font-weight:800;cursor:pointer"
          >
            {scheduledFor
              ? tFor(lang, "invoicesPage.new.schedule")
              : tFor(lang, "invoices.form.saveDraft")}
          </button>
          <button
            type="submit"
            data-cy="new-invoice-submit"
            disabled={busy}
            style="padding:10px 20px;border:0;border-radius:10px;background:var(--brand-green,#519843);color:#fff;font:inherit;font-weight:800;cursor:pointer"
          >
            {busy
              ? tFor(lang, "invoices.form.issuing")
              : tFor(lang, "invoices.form.issue")}
          </button>
        </div>
        {!canSend && (
          <p style="margin:0;font-size:12px;color:var(--fg-muted,#6b7560);text-align:right">
            {tFor(lang, "invoicesPage.new.needContact")}
          </p>
        )}
      </form>
      {
        /* REQ-727: the send sheet — outside the <form>, so Enter in its
          fields never submits a second invoice */
      }
      {sheet && (
        <InvoiceSendDialog
          lang={lang}
          invoice={sheet.invoice}
          customer={sheet.customer}
          dates={sheet.dates}
          onCancel={sheet.cancel}
          onSend={sheet.send}
        />
      )}
    </Backdrop>
  );
}
