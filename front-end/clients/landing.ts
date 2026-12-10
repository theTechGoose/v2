/**
 * HTTP client for the landing page.
 *
 * Surfaces only the endpoint(s) landing actually calls.
 * Backend reference: backend/src/users/entrypoints/auth-controller/mod.ts
 */
import { api, type ApiOptions } from "../lib/api.ts";
import type { Lang } from "../lib/lang.ts";
import {
  type Attribution,
  leadOriginHere,
} from "../../shared/lead-origin/mod.ts";
import { readAttribution } from "../lib/attribution.ts";
import type {
  AssistRole,
  AssistTiming,
  AssistTrade,
} from "../../shared/assist-lead/mod.ts";
import type { LeadDraftSave } from "../../shared/lead-draft/mod.ts";

/** REQ-211 — every landing post also says the page it was made on and the ad on its URL (`?ad=`),
 *  read from the browser's location; on the server (no location) the input goes as it is.
 *  REQ-1210 — and the campaign the visit was tagged with (`utm`): what the page kept on arrival
 *  (lib/attribution.ts), else what the URL says now; nothing when the visit had none. */
export function withLeadOrigin<T extends object>(
  input: T,
): T & { page?: string; ad?: string; utm?: Attribution } {
  return { ...input, ...leadOriginHere(undefined, readAttribution()) };
}

export interface SendOtpInput {
  phoneNumber: string;
  language?: Lang;
  /** REQ-211 — attached by the client from the browser's location */
  page?: string;
  ad?: string;
}

export interface SendOtpResult {
  sent: true;
  /** REQ-082 — on the fakes only: the code the server stored, for the page to show. */
  devCode?: string;
}

export interface ContactInput {
  name: string;
  email: string;
  /** REQ-068 — optional; the number the person may be texted on. */
  phone?: string;
  subject: string;
  message: string;
  /** REQ-068 — the SMS consent box, unchecked by default, never required. */
  smsConsent: boolean;
  /** REQ-211 — attached by the client from the browser's location */
  page?: string;
  ad?: string;
}

export interface ContactResult {
  ok: boolean;
  reason?: string;
  retryAfterMs?: number;
}

/** REQ-081/090/108 — a demo booking from /landing2: a specific day and time, who, how to reach them, the consent */
export interface DemoRequestInput {
  /** REQ-117 — a demo on a day and a time, or a call as soon as possible with just a cell;
   *  REQ-1172 — or /landing4's Monster Assist demo request: the qualifying answers and the contact details */
  mode: "demo" | "call" | "assist";
  /** "" for a call */
  name: string;
  phone: string;
  /** "" for a call */
  email: string;
  /** YYYY-MM-DD, tomorrow (Eastern) at the earliest; "" for a call and for an assist request */
  day: string;
  /** HH:MM Eastern, one of DEMO_TIMES (8:00 AM to 7:30 PM); "" for a call and for an assist request */
  time: string;
  /** REQ-1172 — an assist request only: the business's name and one answer to each of the three
   *  qualifying questions (shared/assist-lead) */
  business?: string;
  role?: AssistRole;
  trade?: AssistTrade;
  timing?: AssistTiming;
  lang: Lang;
  /** the TCPA consent box — the page only posts once it is ticked */
  consent: boolean;
  /** REQ-1188 — the draft the page saved while this request was typed; the request marks it sent */
  draft?: string;
  /** REQ-211 — attached by the client from the browser's location */
  page?: string;
  ad?: string;
}

/** REQ-1188 — one save of what the demo request holds so far (shared/lead-draft); the page and the
 *  ad are attached by the client from the browser's location */
export type LeadDraftInput = Omit<LeadDraftSave, "origin">;

export type DemoRequestResult =
  | {
    ok: true;
    mode: "demo" | "call" | "assist";
    day: string;
    time: string;
    emailed: boolean;
    texted: boolean;
    lead: boolean;
    /** REQ-1211 — the conversion's event id: the one the server's Conversions API copy carries,
     *  for the browser's pixel to fire the same Lead with (Meta counts the two as one) */
    eventId?: string;
  }
  | { ok: false; reason: "invalid"; field: string }
  | { ok: false; reason: "too_many_attempts"; retryAfterMs: number }
  | { ok: false; reason: string };

export const landingClient = {
  /** POST /auth/send-otp — initiate OTP login flow. */
  sendOtp(input: SendOtpInput, opts: ApiOptions = {}): Promise<SendOtpResult> {
    return api.post<SendOtpResult>(
      "/auth/send-otp",
      withLeadOrigin(input),
      opts,
    );
  },

  /**
   * REQ-1188 — POST /lead-draft — what the demo request holds so far, saved as it is typed
   * (backend LeadDraftController). `keepalive` for the save a tab sends as it is hidden.
   */
  saveLeadDraft(
    input: LeadDraftInput,
    opts: ApiOptions = {},
  ): Promise<{ ok: boolean; reason?: string }> {
    return api.post<{ ok: boolean; reason?: string }>(
      "/lead-draft",
      withLeadOrigin(input),
      opts,
    );
  },

  /** REQ-081/090/108 — POST /demo-request — the demo booking (backend DemoRequestController). */
  requestDemo(
    input: DemoRequestInput,
    opts: ApiOptions = {},
  ): Promise<DemoRequestResult> {
    return api.post<DemoRequestResult>(
      "/demo-request",
      withLeadOrigin(input),
      opts,
    );
  },

  /** POST /contact — public inquiry form (backend ContactPublicController). */
  submitContact(
    input: ContactInput,
    opts: ApiOptions = {},
  ): Promise<ContactResult> {
    return api.post<ContactResult>("/contact", withLeadOrigin(input), opts);
  },
};
