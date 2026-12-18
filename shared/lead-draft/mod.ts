/**
 * REQ-1188 — Hans, on the recorded call of 2026-11-28 (19:40), after sending /landing4's form:
 * "I want to make sure that if they put their name in, if they put their email address, no matter
 * what they put in that, we need to capture that information whether they hit send or not."
 * Raphael: "we can capture on keystroke … we don't have to capture on send." Hans: "let's capture
 * on keystroke, because then that way we can sort of understand what's going on. Like, are they
 * filling out their name and phone number? And then that's when they stop because they're like,
 * Jesus, you're asking too much information. Because if it is, then we'll just put name, phone
 * number."
 *
 * A lead draft: what a person has put into a landing page's demo request so far — the answers, the
 * name, the business, the cell, the email — saved as it changes, sent or not. Two things come out
 * of it: a person who left something to reach them on and never sent the form (the team is told),
 * and where people stop (the count at every step and every field).
 *
 * Read leniently, like the lead's origin (REQ-211): a draft is whatever was typed, so nothing in it
 * is refused — a field is trimmed and cut to its length, an answer that is not an option is
 * dropped, and only a draft whose id cannot be read is no draft at all. Shared: the island
 * (front-end/islands/Landing4Lead.tsx) and the backend (communication/lead-drafts) read this one
 * file. Pure.
 */
import {
  ASSIST_QUESTIONS,
  assistOption,
  type AssistQuestionId,
  assistTradeOtherOf,
} from "../assist-lead/mod.ts";
import { type LeadOrigin, leadOriginOf } from "../lead-origin/mod.ts";

/** the draft's id: made in the browser, kept for the tab — letters and digits only */
export const DRAFT_ID_RE = /^[a-z0-9]{16,40}$/;
export const DRAFT_TEXT_MAX = 120;
export const DRAFT_EMAIL_MAX = 200;
/** the steps of the form: the three questions, then the contact details */
export const DRAFT_STEPS = ASSIST_QUESTIONS.length + 1;
/** how long a draft sits untouched before the team is told about it */
export const DRAFT_IDLE_MS = 10 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** one save from the page */
export interface LeadDraftSave {
  id: string;
  /** the step on view, 1 to DRAFT_STEPS */
  step: number;
  role: string;
  trade: string;
  /** REQ-1285 — what the person typed beside Other; absent with any other trade or nothing typed */
  tradeOther?: string;
  timing: string;
  name: string;
  business: string;
  /** as typed */
  phone: string;
  email: string;
  /** the consent box as it stands — ticked when the page opens; it is a consent only once the form is sent */
  consentBox: boolean;
  lang: "es" | "en";
  origin?: LeadOrigin;
}

/** the draft as it is kept */
export interface LeadDraft extends LeadDraftSave {
  /** the furthest step the person reached */
  furthest: number;
  firstAt: string;
  lastAt: string;
  /** how many times it was saved */
  saves: number;
  /** the form was sent: the request went to the team by itself */
  sentAt?: string;
  /** the team was told about the unsent form */
  alertedAt?: string;
}

const text = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

/** a draft id for a new tab: 24 letters and digits */
export function newDraftId(
  // `as never`: the bytes' buffer type differs between the TypeScripts that read this file
  fill: (bytes: Uint8Array) => unknown = (b) =>
    crypto.getRandomValues(b as never),
): string {
  const bytes = new Uint8Array(24);
  fill(bytes);
  let out = "";
  for (const b of bytes) out += (b % 36).toString(36);
  return out;
}

/** a save out of the page's post; undefined when it carries no readable id */
export function leadDraftSaveOf(input: unknown): LeadDraftSave | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return undefined;
  }
  const b = input as Record<string, unknown>;
  const id = typeof b.id === "string" ? b.id : "";
  if (!DRAFT_ID_RE.test(id)) return undefined;
  const step = Number(b.step);
  const answer = (q: AssistQuestionId) => assistOption(q, b[q]) ?? "";
  const origin = leadOriginOf(b);
  const trade = answer("trade");
  const tradeOther = assistTradeOtherOf(trade, b.tradeOther);
  return {
    id,
    step: Number.isInteger(step) && step >= 1 && step <= DRAFT_STEPS ? step : 1,
    role: answer("role"),
    trade,
    ...(tradeOther ? { tradeOther } : {}),
    timing: answer("timing"),
    name: text(b.name, DRAFT_TEXT_MAX),
    business: text(b.business, DRAFT_TEXT_MAX),
    phone: text(b.phone, 40),
    email: text(b.email, DRAFT_EMAIL_MAX),
    consentBox: b.consentBox === true,
    lang: b.lang === "en" ? "en" : "es",
    ...(origin ? { origin } : {}),
  };
}

/** whether a save says anything: an answer or a field with something in it */
export function draftHasContent(
  s: Pick<
    LeadDraftSave,
    "role" | "trade" | "timing" | "name" | "business" | "phone" | "email"
  >,
): boolean {
  return [s.role, s.trade, s.timing, s.name, s.business, s.phone, s.email]
    .some((v) => v !== "");
}

/**
 * The draft after a save: the latest save's words (a field the person emptied is empty), the
 * furthest step kept, the first time kept, and what the team already knows about it kept.
 */
export function mergeLeadDraft(
  prev: LeadDraft | null | undefined,
  save: LeadDraftSave,
  nowIso: string,
): LeadDraft {
  return {
    ...save,
    ...(save.origin ?? prev?.origin
      ? { origin: save.origin ?? prev?.origin }
      : {}),
    furthest: Math.max(prev?.furthest ?? 0, save.step),
    firstAt: prev?.firstAt ?? nowIso,
    lastAt: nowIso,
    saves: (prev?.saves ?? 0) + 1,
    ...(prev?.sentAt ? { sentAt: prev.sentAt } : {}),
    ...(prev?.alertedAt ? { alertedAt: prev.alertedAt } : {}),
  };
}

/** what the draft leaves to reach the person on: a cell of ten digits or more, an address */
export function draftReach(
  d: Pick<LeadDraftSave, "phone" | "email">,
): { phone?: string; email?: string } {
  const digits = d.phone.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1")
    ? digits.slice(1)
    : digits;
  const phone = ten.length === 10 ? `+1${ten}` : undefined;
  const email = EMAIL_RE.test(d.email) ? d.email : undefined;
  return { ...(phone ? { phone } : {}), ...(email ? { email } : {}) };
}

/** the form was left: not sent, the team not told yet, a way to reach the person, untouched long enough */
export function isLeftDraft(
  d: LeadDraft,
  nowMs: number,
  idleMs: number = DRAFT_IDLE_MS,
): boolean {
  if (d.sentAt || d.alertedAt) return false;
  const reach = draftReach(d);
  if (!reach.phone && !reach.email) return false;
  return nowMs - Date.parse(d.lastAt) >= idleMs;
}

const STEP_LABEL = [
  "question 1 (role)",
  "question 2 (trade)",
  "question 3 (when)",
  "the contact details",
];
const CONTACT_FIELDS = ["name", "business", "phone", "email"] as const;

/** where the person stopped, in the team's words: the step, and on the last one what was filled */
export function draftStop(d: LeadDraft): string {
  const at = STEP_LABEL[Math.min(d.furthest, DRAFT_STEPS) - 1] ??
    STEP_LABEL[0];
  if (d.furthest < DRAFT_STEPS) return at;
  const filled = CONTACT_FIELDS.filter((f) => d[f] !== "");
  const empty = CONTACT_FIELDS.filter((f) => d[f] === "");
  if (empty.length === 0) return `${at}: everything filled, not sent`;
  if (filled.length === 0) return `${at}: nothing filled`;
  return `${at}: ${filled.join(", ")} filled; ${empty.join(", ")} empty`;
}

/** how many drafts got how far — each count includes everyone who went further */
export interface DraftFunnel {
  /** drafts in all: people who answered or typed something */
  started: number;
  /** answered each question */
  role: number;
  trade: number;
  timing: number;
  /** reached the contact details */
  contact: number;
  /** typed each field */
  name: number;
  business: number;
  phone: number;
  email: number;
  /** left a cell or an address the team can use */
  reachable: number;
  sent: number;
}

export function draftFunnel(drafts: readonly LeadDraft[]): DraftFunnel {
  const n = (ok: (d: LeadDraft) => boolean) => drafts.filter(ok).length;
  return {
    started: drafts.length,
    role: n((d) => d.role !== ""),
    trade: n((d) => d.trade !== ""),
    timing: n((d) => d.timing !== ""),
    contact: n((d) => d.furthest >= DRAFT_STEPS),
    name: n((d) => d.name !== ""),
    business: n((d) => d.business !== ""),
    phone: n((d) => d.phone !== ""),
    email: n((d) => d.email !== ""),
    reachable: n((d) => {
      const r = draftReach(d);
      return Boolean(r.phone || r.email);
    }),
    sent: n((d) => Boolean(d.sentAt)),
  };
}
