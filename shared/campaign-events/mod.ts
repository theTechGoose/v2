/**
 * REQ-1209 — the launch task list of 2026-12-05, "Define conversion events (with Noble)": "Define
 * the event name, trigger condition and destination platform for each event. Confirm the primary
 * conversion event used for campaign optimization. Use successful lead submission as the
 * recommended primary conversion. Track CTA clicks, video views and form starts separately." — and
 * "Configure Google Analytics 4 and Google Tag Manager": "Implement triggers and tags for all agreed
 * conversion and engagement events."
 *
 * The campaign page's events, said once: each has an id the page's code uses, the name Google
 * Analytics 4 receives, the name the Meta Pixel receives (a standard event, a custom one, or none),
 * whether the server sends a copy through Meta's Conversions API (REQ-1211), and the exact moment it
 * fires. One event goes three ways from the browser (trackCampaignEvent):
 *
 *  - Google Analytics 4 — `gtag("event", name, params)`, the Google tag every page already carries
 *    (REQ-124, G-RN3H6L5263);
 *  - Google Tag Manager — an object on `dataLayer` (`{ event: name, …params }`), which is what a
 *    container's Custom Event trigger reads (REQ-183, GTM-5RGD3DP4). The container must NOT answer
 *    these with a GA4 event tag of its own: GA4 already has them from the line above;
 *  - the Meta Pixel — `fbq("track", …)` for a standard event, `fbq("trackCustom", …)` for a custom
 *    one, nothing for an event with no Meta name.
 *
 * The primary conversion is `lead`: it fires only after the server answered the demo request with
 * ok — never on a click of the send button — and once per event id, the id the server's copy
 * carries too, so Meta counts the browser's and the server's as one (REQ-1211). Everything else is
 * a diagnostic. Pure: the window is handed in.
 */
import { firePixelEvent } from "../meta-pixel/pixel.ts";

export type CampaignEventId =
  | "lead"
  | "form_start"
  | "form_step"
  | "form_error"
  | "cta_click"
  | "phone_click"
  | "video_start"
  | "video_progress"
  | "video_complete";

export interface CampaignEventDef {
  id: CampaignEventId;
  /** the event name Google Analytics 4 and Tag Manager's dataLayer receive */
  ga4: string;
  /** the Meta Pixel's event: a standard one (fbq track), a custom one (fbq trackCustom), or none */
  meta: { name: string; kind: "standard" | "custom" } | null;
  /** the server sends a copy through Meta's Conversions API, with the same event id */
  server: boolean;
  /** the conversion the campaign optimizes for */
  primary: boolean;
  /** the exact moment it fires */
  trigger: string;
}

export const PRIMARY_CONVERSION: CampaignEventId = "lead";

export const CAMPAIGN_EVENTS: readonly CampaignEventDef[] = [
  {
    id: "lead",
    ga4: "generate_lead",
    meta: { name: "Lead", kind: "standard" },
    server: true,
    primary: true,
    trigger:
      "The server answered the form's request with ok (the lead is stored, the team is mailed). Never on a click of the send button; once per person's phone.",
  },
  {
    id: "form_start",
    ga4: "form_start",
    meta: { name: "FormStart", kind: "custom" },
    server: false,
    primary: false,
    trigger:
      "The visitor's first answer or first typed character in the lead form; once per page view.",
  },
  {
    id: "form_step",
    ga4: "form_step",
    meta: null,
    server: false,
    primary: false,
    trigger:
      "The form moved forward to a step (2, 3 or 4 of 4); once per step per page view, with the step's number and name.",
  },
  {
    id: "form_error",
    ga4: "form_error",
    meta: null,
    server: false,
    primary: false,
    trigger:
      "The send button was pressed and no lead resulted: a field failed validation, the server refused the request, or the network failed. Carries the kind of error.",
  },
  {
    id: "cta_click",
    ga4: "cta_click",
    meta: { name: "CTAClick", kind: "custom" },
    server: false,
    primary: false,
    trigger:
      "A click on a call-to-action button or link (the header's, the phone bar's, under how it works, a plan's button), with where it is on the page and its text.",
  },
  {
    id: "phone_click",
    ga4: "phone_click",
    // REQ-1274: the pixel's Contact for a phone link is sent by the site-wide events script on
    // EVERY pixel page (shared/meta-pixel/standard-events.ts), this one included — so this event
    // names no Meta event of its own, or one click would be two Contacts.
    meta: null,
    server: false,
    primary: false,
    trigger:
      "A click on a tel: link (the header's number, the team section's button, the plans' line), with where it is on the page.",
  },
  {
    id: "video_start",
    ga4: "video_start",
    meta: { name: "VideoView", kind: "custom" },
    server: false,
    primary: false,
    trigger:
      "The overview video started playing for the first time in this page view.",
  },
  {
    id: "video_progress",
    ga4: "video_progress",
    meta: null,
    server: false,
    primary: false,
    trigger:
      "The overview video's playback crossed 25%, 50% or 75% of its length; once each per page view, with the percentage.",
  },
  {
    id: "video_complete",
    ga4: "video_complete",
    meta: null,
    server: false,
    primary: false,
    trigger: "The overview video played to its end; once per page view.",
  },
];

export function campaignEventDef(id: CampaignEventId): CampaignEventDef {
  return CAMPAIGN_EVENTS.find((e) => e.id === id)!;
}

export type EventParams = Record<string, string | number | undefined>;

/** the parts of a browser window the events go to — each one optional: a page without a tracker loses nothing else */
export interface TrackTarget {
  gtag?: (...args: unknown[]) => void;
  dataLayer?: unknown[];
  fbq?: (...args: unknown[]) => void;
  localStorage?: {
    getItem(k: string): string | null;
    setItem(k: string, v: string): void;
  };
  __pmPxQ?: unknown[][] | null;
}

/** the params with the undefined ones dropped */
function defined(params: EventParams): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/**
 * One event, to Google Analytics 4, Tag Manager's dataLayer and the Meta Pixel. `context` is what
 * every event of the page says (the page's variant, its language); `opts.eventId` is the lead's
 * id: required for the lead, and the lead is sent once per id per browser (the pixel's own
 * once-per-id guard, REQ-080 — a reload, a second tap or a second tab never counts twice). Answers
 * whether the event was sent; never throws — tracking must not break the page.
 */
export function trackCampaignEvent(
  id: CampaignEventId,
  params: EventParams,
  w: TrackTarget | undefined,
  context: EventParams = {},
  opts: { eventId?: string } = {},
): boolean {
  if (!w) return false;
  const def = campaignEventDef(id);
  if (!def) return false;
  const all = defined({ ...params, ...context });
  try {
    if (def.primary) {
      const eventId = opts.eventId;
      // a lead that could not be deduplicated against the server's copy is not sent
      if (!eventId) return false;
      // the pixel's guard is the one guard: false means this id was already counted here
      if (!firePixelEvent({ name: "Lead", eventId, params: all }, w)) {
        return false;
      }
      const withId = { ...all, event_id: eventId };
      if (typeof w.gtag === "function") w.gtag("event", def.ga4, withId);
      if (Array.isArray(w.dataLayer)) {
        w.dataLayer.push({ event: def.ga4, ...withId });
      }
      return true;
    }
    if (typeof w.gtag === "function") w.gtag("event", def.ga4, all);
    if (Array.isArray(w.dataLayer)) {
      w.dataLayer.push({ event: def.ga4, ...all });
    }
    if (def.meta && typeof w.fbq === "function") {
      w.fbq(
        def.meta.kind === "standard" ? "track" : "trackCustom",
        def.meta.name,
        all,
      );
    }
    return true;
  } catch {
    return false;
  }
}

/** the quarters of a video crossed between two readings of its progress (percent played) */
export function videoMilestones(prevPct: number, pct: number): number[] {
  return [25, 50, 75].filter((m) => prevPct < m && pct >= m);
}
