/**
 * REQ-1265 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a quote is edited, every
 * field, from its card. The pure half:
 *  - which cards carry Edit on their front and where it takes the owner (the
 *    REQ-1244 invoice-card shape: /quotes?open=<id>&edit=1, in place on
 *    /quotes);
 *  - which quotes the panel edits: a draft live, a sent and unsigned one as
 *    its next version (REQ-201/315 — PUT /quotes/:id files it as the pending
 *    revision). A signed quote is the agreement (REQ-202: change orders) —
 *    it is not rewritten. A declined one is revised like a sent one
 *    (REQ-1276): publishing its next version puts it on offer again;
 *  - the form's fields from the quote (its working copy) and the PUT body a
 *    save sends — only what changed, each translation in its map.
 */
import { isQuoteIssued, workingCopy } from "../../shared/documents/versions.ts";
import { fmtMoneyExact } from "./format.ts";
import {
  canReviseQuote,
  editableLines,
  type EditableQuoteLine,
  editorTotalCents,
  type LinesPatch,
  linesPatch,
} from "./quote-line-edit.ts";
import { clearTopbar } from "./invoice-card.ts";

type Lang = "en" | "es";

/** What a quote card's front shows: Edit, or a few words on why not. */
export type CardEdit = "edit" | "signed" | "none";

export function quoteCardEdit(
  q: { stage: string; isSample?: boolean },
): CardEdit {
  // the onboarding sample is looked at, never edited or sent (REQ-614)
  if (q.isSample === true) return "none";
  if (q.stage === "won") return "signed";
  return "edit"; // REQ-1276: a declined quote too
}

/** How the panel edits a quote: live (a draft), as the next version (sent,
 *  unsigned — REQ-315), or not at all. */
export function quoteEditMode(
  q:
    | {
      status?: string;
      sentAt?: string;
      acceptedAt?: string;
      isSample?: boolean;
    }
    | null
    | undefined,
): "live" | "revision" | null {
  if (!q || q.isSample === true) return null;
  if (!isQuoteIssued({ status: q.status, sentAt: q.sentAt })) return "live";
  return canReviseQuote(q) ? "revision" : null;
}

/** Where a card's Edit takes the owner — the invoice card's shape (REQ-1244). */
export function quoteEditTarget(
  currentHref: string,
  quoteId: string,
): { inPlace: boolean; url: string } {
  const here = new URL(currentHref);
  const onQuotes = here.pathname.replace(/\/+$/, "") === "/quotes";
  if (!onQuotes) {
    const q = new URLSearchParams({ open: quoteId, edit: "1" });
    return { inPlace: false, url: `/quotes?${q}` };
  }
  here.searchParams.set("open", quoteId);
  here.searchParams.set("edit", "1");
  here.hash = "";
  return { inPlace: true, url: here.pathname + here.search };
}

/** The quote a link opens in edit mode (`?open=<id>&edit=1`), else null. */
export function quoteEditStart(search: string): string | null {
  const q = new URLSearchParams(search);
  const id = q.get("open");
  return id && q.get("edit") === "1" ? id : null;
}

/** Bring the quote's edit form on screen, clear of a phone's sticky top bar
 *  (REQ-1244's reveal). False when the form is not mounted. */
export function revealQuoteEditForm(root: ParentNode): boolean {
  const form = root.querySelector<HTMLElement>("[data-cy=quote-edit-form]");
  if (!form) return false;
  form.scrollIntoView({ block: "start", behavior: "auto" });
  clearTopbar(form);
  form.querySelector<HTMLElement>("input, select, textarea")?.focus({
    preventScroll: true,
  });
  return true;
}

export interface QuoteTermRow {
  stepId: string;
  label: string;
  value: string;
}

/** The form's fields beyond the lines and the job details. */
export interface QuoteEditFields {
  customerId: string;
  jobName: string;
  summary: string;
  serviceAddress: string;
  /** yyyy-mm-dd, "" = none */
  effectiveDate: string;
  startDate: string;
  estimatedCompletionDate: string;
  /** the language the translations below are in (not the quote's own) */
  other: Lang;
  jobNameOther: string;
  summaryOther: string;
  detailsOther: string;
  terms: QuoteTermRow[];
}

/** what of a quote the form reads (all optional on old records) */
export interface EditableQuote {
  status?: string;
  lang?: string;
  customerId?: string;
  jobName?: string;
  jobNameByLang?: Record<string, string>;
  summary?: string;
  summaryByLang?: Record<string, string>;
  description?: string;
  descriptionByLang?: Record<string, string>;
  serviceAddress?: string;
  lineItems?: unknown;
  terms?: { stepId?: string; label?: string; value?: string }[];
  effectiveDate?: string;
  startDate?: string;
  estimatedCompletionDate?: string;
  pendingRevision?: Record<string, unknown>;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const day = (v: unknown): string => str(v).slice(0, 10);
const mapOf = (v: unknown): Record<string, string> =>
  v && typeof v === "object" ? { ...(v as Record<string, string>) } : {};

/** The language the quote's own text is in (REQ-333), and the other one. */
export function quoteLangs(q: { lang?: string }): { base: Lang; other: Lang } {
  const base: Lang = q.lang === "es" ? "es" : "en";
  return { base, other: base === "es" ? "en" : "es" };
}

/** The working copy (REQ-201: a sent quote's waiting revision folded in). */
function working(q: EditableQuote): EditableQuote {
  return workingCopy({ id: "", ...q }) as EditableQuote;
}

export function quoteEditFields(q: EditableQuote): QuoteEditFields {
  const w = working(q);
  const { other } = quoteLangs(w);
  return {
    customerId: str(w.customerId),
    jobName: str(w.jobName),
    summary: str(w.summary),
    serviceAddress: str(w.serviceAddress),
    effectiveDate: day(w.effectiveDate),
    startDate: day(w.startDate),
    estimatedCompletionDate: day(w.estimatedCompletionDate),
    other,
    jobNameOther: str(mapOf(w.jobNameByLang)[other]),
    summaryOther: str(mapOf(w.summaryByLang)[other]),
    detailsOther: str(mapOf(w.descriptionByLang)[other]),
    terms: (Array.isArray(w.terms) ? w.terms : []).map((t) => ({
      stepId: str(t?.stepId),
      label: str(t?.label),
      value: str(t?.value),
    })),
  };
}

/** The new map with `lang` set to `text` (dropped when blank). */
function withLang(
  map: unknown,
  lang: Lang,
  text: string,
): Record<string, string> {
  const out = mapOf(map);
  const t = text.trim();
  if (t) out[lang] = t;
  else delete out[lang];
  return out;
}

/**
 * The PUT body's part for the fields: only what changed. A translation is
 * sent as its whole map with the edited language; a base text changed with
 * its translation untouched sends no map, so the server drops the stale one
 * and the next send translates again (REQ-264/400/561).
 */
export function quoteFieldsPatch(
  q: EditableQuote,
  start: QuoteEditFields,
  now: QuoteEditFields,
): Record<string, unknown> {
  const w = working(q);
  const out: Record<string, unknown> = {};
  const changed = (a: string, b: string) => a.trim() !== b.trim();
  if (now.customerId && now.customerId !== start.customerId) {
    out.customerId = now.customerId;
  }
  for (
    const k of [
      "jobName",
      "summary",
      "serviceAddress",
      "effectiveDate",
      "startDate",
      "estimatedCompletionDate",
    ] as const
  ) {
    if (changed(now[k], start[k])) out[k] = now[k].trim();
  }
  if (changed(now.jobNameOther, start.jobNameOther)) {
    out.jobNameByLang = withLang(w.jobNameByLang, now.other, now.jobNameOther);
  }
  if (changed(now.summaryOther, start.summaryOther)) {
    out.summaryByLang = withLang(w.summaryByLang, now.other, now.summaryOther);
  }
  if (detailsText(now.detailsOther) !== detailsText(start.detailsOther)) {
    out.descriptionByLang = withLang(
      w.descriptionByLang,
      now.other,
      detailsText(now.detailsOther),
    );
  }
  const termsChanged = now.terms.length !== start.terms.length ||
    now.terms.some((t, i) => changed(t.value, start.terms[i]?.value ?? ""));
  if (termsChanged) {
    out.terms = now.terms.map((t) => ({ ...t, value: t.value.trim() }));
  }
  return out;
}

/** One bullet per line (REQ-561's rule for the job details). */
function detailsText(text: string): string {
  return text.split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
}

/** An editor row with its translation in the other language. */
export interface QuoteEditLine extends EditableQuoteLine {
  /** the line's text in the other language, as typed */
  other: string;
  /** …and as the form started with it */
  otherStart: string;
}

export function quoteLinesForEdit(q: EditableQuote): QuoteEditLine[] {
  const { other } = quoteLangs(working(q));
  return editableLines(q).map((l) => {
    const t = str(l.descriptionByLang?.[other]);
    return { ...l, other: t, otherStart: t };
  });
}

/**
 * The lines' PUT body (linesPatch: integer cents, the new total). A line
 * whose translation was edited carries its map with the new text; one
 * reworded with its translation untouched carries none (it is stale).
 */
export function quoteLinesPatch(
  lines: readonly QuoteEditLine[],
  other: Lang,
): LinesPatch {
  return linesPatch(lines.map((l) => {
    const { other: text, otherStart, ...row } = l;
    if (text.trim() === otherStart.trim()) return row;
    return {
      ...row,
      descriptionByLang: withLang(row.descriptionByLang, other, text),
      translatedFrom: row.description.trim(),
    };
  }));
}

/** The running total, as typed, with thousands separators ("$2,334.56"). */
export function quoteEditTotal(
  lines: readonly { quantity: string; price: string }[],
): string {
  return fmtMoneyExact(editorTotalCents(lines));
}
