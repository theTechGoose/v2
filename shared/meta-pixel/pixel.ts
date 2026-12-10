/**
 * REQ-080 — the Meta Pixel on the ad funnel: Raphael, 2026-10-15, "i want to
 * do facebook adverts here, need a tracking pixel to track conversions".
 *
 * The pure half, shared by the pages that carry the pixel (front-end) and
 * any server-side copy of the same events later (the Conversions API):
 *
 *  - WHICH pages load it: the ad funnel only — the three landings, the code
 *    page, the welcome wizard, the plan and pay pages, settings (the upgrade
 *    comes back there) and login. Never the dashboard, the assistant or a
 *    customer's document: those visitors are the users' customers and would
 *    pollute the ad audiences.
 *  - WHICH loader: Meta's on the real deploy with META_PIXEL_ID set; the
 *    app's own fake (`/meta-pixel-fake.js`, which records every call on
 *    `window.__pmPixel`) when DENO_DEPLOY is unset (REQ-318: the gate, a dev
 *    box and a pin run on fakes); nothing on the real deploy without an id —
 *    ads tracking never takes the site down.
 *  - The three conversions and their stable event ids, so a reload or a
 *    server-side copy of the same moment deduplicates on Meta's side:
 *    Lead (the OTP went out from a landing), CompleteRegistration (a new
 *    account reached /welcome), Subscribe (the receipt brought the person
 *    back with the plan active — with the plan's price).
 */
import { isLandingPage, trimPath } from "../landing-pages/mod.ts";

import { planById } from "../quote-flow/pricing-plans.ts";

export const REAL_PIXEL_LOADER =
  "https://connect.facebook.net/en_US/fbevents.js";
export const FAKE_PIXEL_LOADER = "/meta-pixel-fake.js";
/** fifteen digits, the shape of a real pixel id — obviously not one */
export const FAKE_PIXEL_ID = "000000000000000";

export interface PixelConfig {
  mode: "real" | "fake";
  id: string;
  loader: string;
}

export interface PixelEnv {
  META_PIXEL_ID?: string;
  /** REQ-318's switch (env/prod) … */
  DENO_DEPLOY?: string;
  /** … and the platform's own mark on a Deno Deploy isolate (what this repo's backend reads, REQ-001) */
  DENO_DEPLOYMENT_ID?: string;
}

/**
 * REQ-1211 — the DocuMonster / Nobel meeting of 2026-12-07: "The team identified inaccurate lead
 * counts in the legacy pixel dataset, prompting a transition to a fresh configuration." Nobel made
 * the new data set and invited Raphael to implement it (Meta's notice of 2026-12-09: Events
 * Manager's implementation instructions for data set 1464713341904619). A pixel id is public — it
 * is in every served page — so the production one lives here, as the Tag Manager container's does
 * (REQ-183 AMENDMENT), and is what the real deploy runs on.
 */
export const PROD_PIXEL_ID = "1464713341904619";
/** the legacy data set: an environment that still names it is not listened to */
export const RETIRED_PIXEL_IDS: readonly string[] = ["2171074380473986"];

/** a pixel id Meta would issue (digits only — it is interpolated into an inline script) that is not retired */
function usablePixelId(raw: string | undefined): string {
  const id = raw?.trim() ?? "";
  return /^\d{10,20}$/.test(id) && !RETIRED_PIXEL_IDS.includes(id) ? id : "";
}

/**
 * the real loader on the real deploy — META_PIXEL_ID when it names a usable id (a test data set,
 * a second one), else the production data set (REQ-1211); the fake elsewhere
 */
export function pixelConfig(env: PixelEnv): PixelConfig | null {
  const realDeploy = Boolean(env.DENO_DEPLOY?.trim()) ||
    Boolean(env.DENO_DEPLOYMENT_ID?.trim());
  if (!realDeploy) {
    return { mode: "fake", id: FAKE_PIXEL_ID, loader: FAKE_PIXEL_LOADER };
  }
  return {
    mode: "real",
    id: usablePixelId(env.META_PIXEL_ID) || PROD_PIXEL_ID,
    loader: REAL_PIXEL_LOADER,
  };
}

/** the data set the server's Conversions API copy goes to: the one the page's pixel runs on (REQ-1211) */
export function pixelDatasetId(env: PixelEnv): string {
  return usablePixelId(env.META_PIXEL_ID) || PROD_PIXEL_ID;
}

const PIXEL_PAGES = new Set([
  "/",
  "/landing",
  "/landing2",
  "/landing3",
  "/landing4",
  "/landing5",
  "/verify",
  "/welcome",
  "/login",
  "/signup", // REQ-1200 — the pricing buttons' sign-up page
  "/settings",
]);
const PIXEL_PREFIXES = ["/plan/", "/pay/"];

/**
 * the ad funnel's pages — the only ones that load the pixel. REQ-1189: a landing page made later
 * (/landing6 …) is one of them without being added here (shared/landing-pages).
 */
export function isPixelPage(pathname: string): boolean {
  const p = trimPath(pathname);
  return PIXEL_PAGES.has(p) || isLandingPage(p) ||
    PIXEL_PREFIXES.some((prefix) => p.startsWith(prefix));
}

/**
 * REQ-229 — the demo stage's old replica frame (REQ-187 named its iframe so, and the name survived
 * every navigation inside it). That frame was the customer's page rendered in the STAFF's browser:
 * no PageView and no conversion from it. REQ-242 replaced it with a script-less mirror frame (no
 * pixel can run there at all); the guard stays for any browser still holding a replica window.
 */
export const REPLICA_FRAME_NAME = "pm-demo-replica";
const IN_REPLICA_FRAME = `window.name===${
  JSON.stringify(REPLICA_FRAME_NAME)
}&&window.parent!==window`;

/**
 * Meta's own snippet, the loader's url swapped in, its history tracking turned
 * off (REQ-1223), then init + PageView, then
 * the flush of any conversion script that ran BEFORE this one (a page's
 * <Head> content may land in the head ahead of the app's own; see
 * pixelEventScript).
 */
export function pixelBootScript(cfg: PixelConfig): string {
  return `if(!(${IN_REPLICA_FRAME})){` +
    "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?" +
    "n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;" +
    "n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;" +
    "t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window," +
    `document,'script','${cfg.loader}');` +
    // REQ-1223: Meta's script counts a history change as a page — and an in-page #demo link is
    // one to it. No page of the site moves without a full load, so one visit is one PageView.
    "fbq.disablePushState=true;" +
    `fbq('init','${cfg.id}');fbq('track','PageView');` +
    "if(window.__pmPxQ){window.__pmPxQ.forEach(function(e){fbq('track',e[0],e[1],{eventID:e[2]})});window.__pmPxQ=null}}";
}

/** the no-script image Meta prescribes next to the snippet (the real loader only) */
export function pixelNoscriptSrc(id: string): string {
  return `https://www.facebook.com/tr?id=${
    encodeURIComponent(id)
  }&ev=PageView&noscript=1`;
}

export type PixelEventName = "Lead" | "CompleteRegistration" | "Subscribe";

export interface PixelEvent {
  name: PixelEventName;
  /** stable per moment: the same id on a reload (the browser guard) and on a server-side copy (Meta dedups) */
  eventId: string;
  params?: Record<string, string | number>;
}

/** FNV-1a, 32 bits, as eight hex digits — a key for a phone that is not the phone */
function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** Lead — the code went out to this phone from a landing page */
export function leadEvent(phoneE164: string): PixelEvent {
  return {
    name: "Lead",
    eventId: `lead:${fnv1a(phoneE164.replace(/\D/g, ""))}`,
  };
}

/** CompleteRegistration — a new account reached the welcome wizard */
export function registrationEvent(userId: string): PixelEvent {
  return { name: "CompleteRegistration", eventId: `reg:${userId}` };
}

/** the session's own context, as GET /admin/whoami answers it */
export interface PixelSession {
  authenticated?: boolean;
  user?: { id: string };
  superAdmin?: boolean;
  impersonating?: boolean;
}

/**
 * REQ-229 (demo issues test-setup-claims-pixel-staff-registration, demo-lifecycle-m4) — WHO
 * reached /welcome decides whether it is a CompleteRegistration: the person on their own account.
 * Never a super admin (a staff login whose onboarding is still open), never an impersonation (a
 * staff member acting as the person — the session the demo stage's frame runs on), and never a
 * session this cannot read: an ads conversion that cannot be shown to be the account's own is
 * not sent.
 */
export function registrationEventFor(
  who: PixelSession | null | undefined,
): PixelEvent | null {
  if (!who || who.authenticated !== true || !who.user?.id) return null;
  if (who.superAdmin !== false || who.impersonating !== false) return null;
  return registrationEvent(who.user.id);
}

export interface SubscribedPlan {
  planId: string;
  status: "free" | "pending" | "active" | "past_due";
  dueId?: string;
  subscriptionId?: string;
}

/** the one query value /plan/return puts on its way back when the plan came back active */
export function subscribeMarker(plan: SubscribedPlan): string | null {
  if (plan.status !== "active") return null;
  const paid = (() => {
    try {
      return planById(plan.planId).priceCents > 0;
    } catch {
      return false;
    }
  })();
  if (!paid) return null;
  return `sub:${plan.planId}:${plan.dueId ?? plan.subscriptionId ?? "active"}`;
}

/** Subscribe — read back from the marker by the page the receipt lands on; null for anything else */
export function subscribeEventFrom(
  marker: string | null | undefined,
): PixelEvent | null {
  if (!marker) return null;
  const m = /^sub:([a-z0-9-]+):([^:]+)$/.exec(marker);
  if (!m) return null;
  let value: number;
  try {
    const plan = planById(m[1]);
    if (plan.priceCents <= 0) return null;
    value = plan.priceCents / 100;
  } catch {
    return null;
  }
  return {
    name: "Subscribe",
    eventId: marker,
    params: {
      value,
      currency: "USD",
      predicted_ltv: value * 12,
      content_name: m[1],
    },
  };
}

/**
 * The inline script a page renders for one conversion. Once per browser: a
 * localStorage key by event id (a reload of the code page, of the wizard or
 * of the receipt's landing never counts twice). If the snippet has not run
 * yet (head order), the call waits on `__pmPxQ` and the snippet flushes it.
 * Nothing at all inside the demo stage's replica frame (REQ-229).
 */
export function pixelEventScript(ev: PixelEvent): string {
  const key = JSON.stringify(`pm:px:${ev.eventId}`);
  const params = JSON.stringify(ev.params ?? {});
  const id = JSON.stringify(ev.eventId);
  return `(function(){if(${IN_REPLICA_FRAME})return;` +
    "try{if(localStorage.getItem(" + key +
    "))return;localStorage.setItem(" + key +
    ',"1")}catch(e){}' +
    `if(window.fbq){fbq("track",${
      JSON.stringify(ev.name)
    },${params},{eventID:${id}})}` +
    `else{(window.__pmPxQ=window.__pmPxQ||[]).push([${
      JSON.stringify(ev.name)
    },${params},${id}])}})();`;
}

/**
 * REQ-081 — the same conversion fired from a page that is already running
 * (the /landing2 signup keeps the code step on the page, so there is no code
 * page whose <Head> could carry the script): the same once-per-browser guard
 * by event id, the same call, the same queue when the snippet has not run
 * yet. `w` is the window; a server has none and nothing fires.
 */
export function firePixelEvent(
  ev: PixelEvent,
  w: {
    localStorage?: {
      getItem(k: string): string | null;
      setItem(k: string, v: string): void;
    };
    fbq?: (...args: unknown[]) => void;
    __pmPxQ?: unknown[][] | null;
  } | undefined,
): boolean {
  if (!w) return false;
  const key = `pm:px:${ev.eventId}`;
  try {
    if (w.localStorage?.getItem(key)) return false;
    w.localStorage?.setItem(key, "1");
  } catch { /* private mode: fire anyway, once per page */ }
  const params = ev.params ?? {};
  if (typeof w.fbq === "function") {
    w.fbq("track", ev.name, params, { eventID: ev.eventId });
  } else {
    (w.__pmPxQ = w.__pmPxQ || []).push([ev.name, params, ev.eventId]);
  }
  return true;
}
