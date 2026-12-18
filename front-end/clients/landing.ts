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
import { firePixelEvent } from "../../shared/meta-pixel/pixel.ts"; // REQ-1274
import { tellPixelWho } from "../../shared/meta-pixel/matching.ts"; // REQ-1290
import {
  contactFormEvent,
  demoRequestEvents,
} from "../../shared/meta-pixel/standard-events.ts"; // REQ-1274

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
  /** REQ-1285 — what the person typed beside Other on the trade question, when anything */
  tradeOther?: string;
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

/** the browser's window as the pixel's helpers take it; undefined on a server */
function pixelWindow(): Parameters<typeof firePixelEvent>[1] {
  return typeof document === "undefined"
    ? undefined
    : globalThis as unknown as Parameters<typeof firePixelEvent>[1];
}

/**
 * REQ-1274 — every landing form posts through this client, so this is where a request the SERVER
 * TOOK becomes the ads' event, once per id per browser (the pixel's own guard): a demo on a day →
 * Schedule, a call-me → Contact, a Monster Assist request → SubmitApplication — keyed by the
 * Lead's id the server answered, the id the server's own copy carries. The Lead itself is sent
 * here for a demo and a call (their forms never sent one); the Monster Assist form sends its own,
 * as one with Google's (shared/campaign-events). Never on a refused request; never throws.
 */
async function reportDemoRequest(
  input: DemoRequestInput,
  res: DemoRequestResult,
) {
  try {
    const w = pixelWindow();
    if (!w || !res?.ok) return;
    // REQ-1290 — who this is, to the pixel, as hashes of what was typed: before any event of
    // theirs (these, and the Lead the Monster Assist form sends once this has answered)
    await tellPixelWho(
      w as unknown as Parameters<typeof tellPixelWho>[0],
      { name: input.name, email: input.email, phone: input.phone },
    );
    if (!res.eventId) return;
    if (input.mode !== "assist") {
      firePixelEvent({ name: "Lead", eventId: res.eventId }, w);
    }
    for (const event of demoRequestEvents(input.mode, res.eventId, input.day)) {
      firePixelEvent(event, w);
    }
  } catch { /* tracking never breaks a form */ }
}

/** REQ-1274 — the contact form the server took is the ads' Contact, keyed by a hash of the address */
async function reportContact(input: ContactInput, res: ContactResult) {
  try {
    const w = pixelWindow();
    if (!w || !res?.ok) return;
    // REQ-1290 — who wrote, to the pixel, as hashes of what was typed — before their Contact
    await tellPixelWho(
      w as unknown as Parameters<typeof tellPixelWho>[0],
      { name: input.name, email: input.email, phone: input.phone },
    );
    const event = contactFormEvent({ email: input.email, phone: input.phone });
    if (event) firePixelEvent(event, w);
  } catch { /* tracking never breaks a form */ }
}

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
    ).then(async (res) => {
      await reportDemoRequest(input, res);
      return res;
    });
  },

  /** POST /contact — public inquiry form (backend ContactPublicController). */
  submitContact(
    input: ContactInput,
    opts: ApiOptions = {},
  ): Promise<ContactResult> {
    return api.post<ContactResult>("/contact", withLeadOrigin(input), opts)
      .then(async (res) => {
        await reportContact(input, res);
        return res;
      });
  },
};
