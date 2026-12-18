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
 *
 * REQ-1274 — every standard event Meta names now has its moment here or a reason it has none
 * (shared/meta-pixel/standard-events.ts). CompleteRegistration moved to the account's first
 * landing in the app with setup behind it — the dashboard, or the assistant, where the wizard
 * hands a finished or skipped setup (REQ-797): that page loads the pixel for that ONE landing
 * (quietly — no automatic collection) and never again; the company's pages (/contact, /about,
 * /our-clients) carry it too.
 */
import { MATCH_KEYS, type MatchKeys } from "./matching.ts";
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
  // REQ-1274 — the company's own pages: where a Contact happens (the form, the number, the address)
  "/contact",
  "/about",
  "/our-clients",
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
export const IN_REPLICA_FRAME = `window.name===${
  JSON.stringify(REPLICA_FRAME_NAME)
}&&window.parent!==window`;

/**
 * REQ-1289 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action: "Reduce
 * the total blocking time: on the Try Monster Assist landing page from 700 milliseconds to improve
 * page speed performance." Measured on production, 2026-12-18 (Lighthouse's mobile conditions,
 * five cold loads per variant): 140 ms of blocking — Meta's pixel library 110 ms, Google's tags
 * 24 ms, the site's own code 3 ms; with the three trackers blocked, 0 ms. Meta's code cannot be
 * made shorter from here; WHEN it loads can be chosen. `META_PIXEL_LOAD=interaction` in the
 * deploy's environment loads it at the visitor's first touch, key or scroll, or eight seconds
 * after the page has loaded, instead of during the load. What changes for the ads' numbers: a
 * visit that leaves within those seconds without touching the page is not a PageView (a Lead is
 * unaffected — it is sent after a form was filled, and the server sends its own copy). Unset —
 * the default — the snippet is exactly what it was.
 */
export type PixelLoad = "now" | "interaction";
/** how long after the page's load a visitor who touched nothing still gets the library */
export const PIXEL_LOAD_WAIT_MS = 8000;

export function pixelLoadOf(env: { META_PIXEL_LOAD?: string }): PixelLoad {
  return env.META_PIXEL_LOAD?.trim().toLowerCase() === "interaction"
    ? "interaction"
    : "now";
}

/**
 * Meta's own snippet, the loader's url swapped in, its history tracking turned
 * off (REQ-1223), then init + PageView, then
 * the flush of any conversion script that ran BEFORE this one (a page's
 * <Head> content may land in the head ahead of the app's own; see
 * pixelEventScript).
 */
export function pixelBootScript(
  cfg: PixelConfig,
  opts: { quiet?: boolean; load?: PixelLoad } = {},
): string {
  // Meta's snippet makes `fbq` (a queue until the library arrives) and asks for the library.
  // REQ-1289: with the switch on, the asking waits — for the visitor's first touch, key or
  // scroll, or PIXEL_LOAD_WAIT_MS after the page has loaded — and happens once. The queue is
  // Meta's own, so every call the page makes meanwhile is kept and sent when the library runs.
  const request = "t=b.createElement(e);t.async=!0;" +
    "t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)";
  const ask = opts.load === "interaction"
    ? `var g=function(){if(g.d)return;g.d=1;${request}},` +
      `w=function(){setTimeout(g,${PIXEL_LOAD_WAIT_MS})};` +
      "['pointerdown','touchstart','keydown','scroll'].forEach(function(k){" +
      "f.addEventListener(k,g,{capture:true,passive:true,once:true})});" +
      "b.readyState==='complete'?w():f.addEventListener('load',w)"
    : request;
  return `if(!(${IN_REPLICA_FRAME})){` +
    "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?" +
    "n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;" +
    `n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];${ask}}(window,` +
    `document,'script','${cfg.loader}');` +
    // REQ-1223: Meta's script counts a history change as a page — and an in-page #demo link is
    // one to it. No page of the site moves without a full load, so one visit is one PageView.
    "fbq.disablePushState=true;" +
    // REQ-1274: on a page of the app (the dashboard's one registration landing) Meta's own
    // collection of button clicks and page metadata is off — only what the page names is sent.
    // Meta's base code: "fbq('set', 'autoConfig', false, 'FB_PIXEL_ID')" above the init call.
    (opts.quiet ? `fbq('set','autoConfig',false,'${cfg.id}');` : "") +
    // REQ-1290: the pixel starts with NO person data. Meta's library takes a person's details
    // on a later init only when the first carried none (else "Duplicate Pixel ID", and the data
    // is dropped) — so the first start says nothing about anyone, and `__pmPxWho` is the one
    // later start: a form that was accepted hands it the SHA-256 hashes of what was typed
    // (shared/meta-pixel/matching.ts) before its Lead. REQ-1287 REVISION 2: the browser's own
    // persistent id (shared/meta-pixel/visitor-id.ts) is the pixel's external_id from that
    // moment — the same one the server's copy of the conversion sends — not from the page's
    // load. Hashes only (64 hex), once per page, and nothing at all when there is none.
    // A conversion the page itself renders (`pixelEventScript`) may have run before this snippet:
    // its person waits on `__pmPxW` as its event waits on `__pmPxQ`, and is handed over first.
    `fbq('init','${cfg.id}');fbq('track','PageView');` +
    "window.__pmPxWho=function(u){var o={},n=0,k=['em','ph','fn','ln'],i;" +
    "if(window.__pmPxWho.d||!u)return false;" +
    "for(i=0;i<k.length;i++){if(typeof u[k[i]]==='string'&&/^[a-f0-9]{64}$/.test(u[k[i]])){o[k[i]]=u[k[i]];n++}}" +
    "if(!n)return false;if(window.__pmVid)o.external_id=window.__pmVid;" +
    `window.__pmPxWho.d=1;fbq('init','${cfg.id}',o);return true};` +
    "if(window.__pmPxW){window.__pmPxWho(window.__pmPxW);window.__pmPxW=null}" +
    "if(window.__pmPxQ){window.__pmPxQ.forEach(function(e){fbq('track',e[0],e[1],{eventID:e[2]})});window.__pmPxQ=null}}";
}

/** the no-script image Meta prescribes next to the snippet (the real loader only) */
export function pixelNoscriptSrc(id: string): string {
  return `https://www.facebook.com/tr?id=${
    encodeURIComponent(id)
  }&ev=PageView&noscript=1`;
}

/**
 * REQ-1274 — Meta's standard events, every one of them, by the names `fbq("track", …)` takes
 * ("Specifications for Meta Pixel standard events", Business Help Center 402791146561655; the
 * same seventeen as developers.facebook.com/docs/meta-pixel/reference). What each one is HERE —
 * its moment, or why the product has none — is shared/meta-pixel/standard-events.ts.
 */
export const STANDARD_EVENT_NAMES = [
  "AddPaymentInfo",
  "AddToCart",
  "AddToWishlist",
  "CompleteRegistration",
  "Contact",
  "CustomizeProduct",
  "Donate",
  "FindLocation",
  "InitiateCheckout",
  "Lead",
  "Purchase",
  "Schedule",
  "Search",
  "StartTrial",
  "SubmitApplication",
  "Subscribe",
  "ViewContent",
] as const;
export type PixelEventName = (typeof STANDARD_EVENT_NAMES)[number];

/** an event's object properties: Meta's own keys (value, currency, content_ids, status …) */
export type PixelParams = Record<string, string | number | boolean | string[]>;

export interface PixelEvent {
  name: PixelEventName;
  /** stable per moment: the same id on a reload (the browser guard) and on a server-side copy (Meta dedups) */
  eventId: string;
  params?: PixelParams;
  /** REQ-1290 — who the event is about, as SHA-256 hashes only (shared/meta-pixel/matching.ts):
   *  a page that renders the event hands them to the pixel before it (`pixelEventScript`) */
  who?: MatchKeys;
}

/** REQ-1290 — a person's keys as the text an inline script may carry: hashes only, else "" */
function whoText(who: MatchKeys | undefined): string {
  const out: Record<string, string> = {};
  for (const k of MATCH_KEYS) {
    const v = who?.[k];
    if (typeof v === "string" && /^[a-f0-9]{64}$/.test(v)) out[k] = v;
  }
  return Object.keys(out).length ? JSON.stringify(out) : "";
}

/** FNV-1a, 32 bits, as eight hex digits — a key for a phone that is not the phone */
export function fnv1a(s: string): string {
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

/**
 * CompleteRegistration — REQ-1274, Raphael, 2026-12-11: "the biggest thing is register complete
 * that happens when the user lands on the dashboard." The account's own first landing in the app
 * once setup is behind it: the dashboard — or the assistant, which is where the wizard sends a
 * person who finished or skipped setup (REQ-080 had it at the welcome wizard, before a single
 * question was answered).
 */
export function registrationEvent(userId: string): PixelEvent {
  return {
    name: "CompleteRegistration",
    eventId: `reg:${userId}`,
    params: { status: true },
  };
}

/**
 * REQ-1274 — accounts made before this instant counted their registration at the wizard (the
 * old rule, the same `reg:<id>`), so they are never counted again at the dashboard; every account
 * made from here on counts once, at its first dashboard landing. The instant is when the rule's
 * release went live on production (Deno Deploy "Build succeeded", 2026-12-11 23:40:45Z).
 */
export const REGISTRATION_AT_DASHBOARD_SINCE = "2026-12-11T23:40:45.000Z";

/** what the registration rule reads off an account's record */
export interface RegistrationAccount {
  id: string;
  createdAt?: string;
  superAdmin?: boolean | null;
  /** when its registration was counted (the server's stamp) — once set, never again */
  registrationReportedAt?: string | null;
}

/**
 * REQ-1274 — whether a dashboard landing is this account's registration: its own person on it
 * (never staff, never a staff member acting as the person, never an invited editor acting in
 * someone else's account — REQ-229's rule, kept), made since the rule began, and not counted yet.
 */
export function registrationDue(
  account: RegistrationAccount | null | undefined,
  session: { impersonating: boolean; acting: boolean },
): boolean {
  if (!account?.id) return false;
  if (account.superAdmin === true) return false;
  if (session.impersonating || session.acting) return false;
  if (account.registrationReportedAt) return false;
  const made = Date.parse(account.createdAt ?? "");
  return Number.isFinite(made) &&
    made >= Date.parse(REGISTRATION_AT_DASHBOARD_SINCE);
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
  // REQ-1290 — who the event is about (hashes only) goes to the pixel first: straight to the
  // snippet's hand-over, or left on `__pmPxW` for a snippet that has not run yet
  const who = whoText(ev.who);
  return `(function(){if(${IN_REPLICA_FRAME})return;` +
    "try{if(localStorage.getItem(" + key +
    "))return;localStorage.setItem(" + key +
    ',"1")}catch(e){}' +
    (who
      ? `if(window.__pmPxWho){window.__pmPxWho(${who})}else{window.__pmPxW=${who}}`
      : "") +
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
