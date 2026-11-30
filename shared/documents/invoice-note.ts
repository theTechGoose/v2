/**
 * REQ-1177 — an invoice's own description, in the business's words: `note`.
 *
 * Any invoice may carry one (a standalone bill, one drawn from a quote, a
 * repeat-visit batch). It is its own field because `description` is not the
 * business's words on two of those: a quote-drawn invoice's `description` is
 * a copy of the quote's job details, and a batch's is the generated visit
 * list (rewritten whenever a visit is removed).
 *
 * `noteByLang` holds the note per language (TranslateInvoice): the slot of
 * the language it was typed in is the typed text, the others its
 * translations. The map counts only while one of its slots still equals the
 * note, so an edited note never shows an older translation. Pure; shared by
 * the front end and the backend.
 */
import { groupVisits, visitPeriodOf } from "../quote-flow/visit-groups.ts";
import { normalizeDescription } from "./invoice-lang.ts";

/** The longest description an invoice takes. */
export const INVOICE_NOTE_MAX = 2000;

/** The fields this module reads off an invoice. */
export interface InvoiceNoteFields {
  note?: string | null;
  noteByLang?: Record<string, string> | null;
}

/** The note as typed (trimmed, line breaks kept) — undefined when there is none. */
export function cleanNote(text: unknown): string | undefined {
  if (typeof text !== "string") return undefined;
  const v = text.trim();
  return v ? v : undefined;
}

/** A note as the translator sees it and as its cache is keyed: trimmed lines, no blank ones. */
export function normalizeNote(text: string | null | undefined): string {
  return normalizeDescription(text);
}

/** The per-language texts, only while one of them is still the note as typed. */
export function currentNoteByLang(
  inv: InvoiceNoteFields | null | undefined,
): Record<string, string> | undefined {
  const typed = normalizeNote(inv?.note);
  const map = inv?.noteByLang;
  if (!typed || !map) return undefined;
  return Object.values(map).some((v) => normalizeNote(v) === typed)
    ? map
    : undefined;
}

/**
 * The invoice's description for a document in `lang`: its translation while
 * that is current, else exactly what was typed (the typed language keeps its
 * blank lines — the cache stores it without). undefined when there is none.
 */
export function invoiceNoteFor(
  inv: InvoiceNoteFields | null | undefined,
  lang: string | null | undefined,
): string | undefined {
  const typed = cleanNote(inv?.note);
  if (!typed) return undefined;
  const other = lang ? currentNoteByLang(inv)?.[lang]?.trim() : undefined;
  if (!other || normalizeNote(other) === normalizeNote(typed)) return typed;
  return other;
}

/** A record with no note keeps neither an empty `note` nor its translations. */
export function withoutEmptyNote<T extends InvoiceNoteFields>(inv: T): T {
  if (cleanNote(inv.note)) return inv;
  const { note: _note, noteByLang: _byLang, ...rest } = inv;
  return rest as T;
}

/** What the edit form reads off an invoice to fill its Description box. */
export interface NoteEditFields extends InvoiceNoteFields {
  quoteId?: string | null;
  description?: string | null;
  lineItems?: Parameters<typeof groupVisits>[0];
  serviceDateFrom?: string;
  serviceDateTo?: string;
  createdAt?: string;
}

/**
 * The field the Description box edits. The note — except on a standalone
 * invoice that has no note but has a `description` of its own typed text
 * (made in the assistant, or edited before REQ-1177): that one keeps editing
 * its description, which is printed where it always was.
 */
export function noteEditField(inv: NoteEditFields): "note" | "description" {
  if (cleanNote(inv.note)) return "note";
  if (inv.quoteId || !inv.description?.trim()) return "note";
  return groupVisits(inv.lineItems, visitPeriodOf(inv))
    ? "note"
    : "description";
}

/** What the Description box starts with. */
export function noteDraft(inv: NoteEditFields): string {
  return noteEditField(inv) === "note"
    ? cleanNote(inv.note) ?? ""
    : inv.description?.trim() ?? "";
}

/**
 * The PUT fragment for what the box holds now: nothing when it is unchanged,
 * the trimmed text when it changed, an empty string when it was emptied (the
 * server removes an empty note).
 */
export function notePatch(
  inv: NoteEditFields,
  typed: string,
): { note?: string; description?: string } {
  const next = typed.trim();
  if (next === noteDraft(inv)) return {};
  return noteEditField(inv) === "note" ? { note: next } : { description: next };
}
