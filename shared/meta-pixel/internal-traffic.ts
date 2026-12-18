/**
 * REQ-1286 — the DocuMonster / Nobel meeting notes of 2026-12-16: "The tracking pixel captures
 * internal backend dashboard activity, skewing analytics data with administrative noise. GA4 and
 * GTM configurations lack granular differentiation between specific landing pages and backend
 * admin traffic." Raphael's own action: "Remove the tracking pixel: from the backend dashboard
 * pages and non-target website sections to avoid capturing internal demo noise in the analytics
 * data."
 *
 * Two things, said once and shared by the shell, the islands that learn who is signed in, and the
 * server's copies of a conversion:
 *
 *  - WHO is internal: a browser the team uses. It is marked with a first-party cookie
 *    (`pm_internal=1`) the moment the app knows — a staff member is signed in, a staff member
 *    acts as an account, the shared demo account is signed in — or when its address says so
 *    (`?internal=1` on any page marks it; `?internal=0` takes the mark off). A marked browser gets
 *    no Meta Pixel and no Crazy Egg on any page, no server-side copy of its conversions, and says
 *    `traffic_type: internal` to Google Analytics and Tag Manager (the value Analytics' own
 *    internal-traffic filter reads). Its leads are still leads: the form, the team's email and
 *    the CRM do not look at the mark.
 *  - WHERE a page is: `pageAreaOf` — a landing page, the site, signing in, the app, a customer's
 *    document, the staff's pages — put on the dataLayer (`page_area`) and given to Google
 *    Analytics as the page's content group, so a report or a trigger can tell an ad's landing
 *    page from the app.
 *
 * Pure: no window, no environment. The scripts are built from fixed words only (never a request's
 * text), in ES5, for the head of every page.
 */
import { isLandingPage, trimPath } from "../landing-pages/mod.ts";

export const INTERNAL_COOKIE = "pm_internal";
/** the address's switch: `?internal=1` marks the browser, `?internal=0` unmarks it */
export const INTERNAL_PARAM = "internal";
/** 400 days — the longest a browser keeps a cookie; every internal page load starts it again */
export const INTERNAL_MAX_AGE_S = 400 * 24 * 3600;

/** whether a request's Cookie header carries the mark */
export function isInternalCookie(header: string | null | undefined): boolean {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === INTERNAL_COOKIE) {
      return part.slice(at + 1).trim() === "1";
    }
  }
  return false;
}

/** what the address asks for: mark this browser, unmark it, or nothing */
export function internalSwitchOf(search: string): "on" | "off" | null {
  let value: string | null = null;
  try {
    value = new URLSearchParams(search).get(INTERNAL_PARAM);
  } catch {
    return null;
  }
  return value === "1" ? "on" : value === "0" ? "off" : null;
}

/**
 * whether this page load is the team's: a staff member's session always is; else the address's
 * switch decides when it is there; else the browser's mark
 */
export function isInternalVisit(
  v: { cookie?: string | null; search?: string; staff?: boolean },
): boolean {
  if (v.staff === true) return true;
  const flip = internalSwitchOf(v.search ?? "");
  if (flip) return flip === "on";
  return isInternalCookie(v.cookie);
}

/** the parts of the site a report tells apart */
export type PageArea =
  | "landing"
  | "site"
  | "auth"
  | "app"
  | "customer"
  | "admin";

const SITE_PAGES = new Set([
  "/",
  "/about",
  "/contact",
  "/our-clients",
  "/privacy",
  "/terms",
  "/refund-policy",
  "/sms-terms",
]);
const AUTH_PAGES = new Set([
  "/login",
  "/signup",
  "/verify",
  "/login-internal",
  "/verify-internal",
]);
/** the pages a business's own customers, hires and workers open: never the account's person */
const CUSTOMER_ROOTS = ["/q", "/i", "/co", "/s", "/pay", "/sign", "/worker"];
/** the staff's own pages */
const ADMIN_ROOTS = [
  "/admin",
  "/admins",
  "/accounts-manager",
  "/ops",
  "/dev",
  "/demo",
];
const under = (p: string, roots: readonly string[]) =>
  roots.some((r) => p === r || p.startsWith(`${r}/`));

/** which part of the site a path is; a page made later is the app's until it is named here */
export function pageAreaOf(pathname: string): PageArea {
  const p = trimPath(pathname);
  if (isLandingPage(p)) return "landing";
  if (SITE_PAGES.has(p)) return "site";
  if (AUTH_PAGES.has(p)) return "auth";
  if (under(p, CUSTOMER_ROOTS)) return "customer";
  if (under(p, ADMIN_ROOTS)) return "admin";
  return "app";
}

/**
 * The page's context, on the dataLayer BEFORE Tag Manager's snippet and Google's tag run: plain
 * values for Tag Manager's variables (`page_area`, and `traffic_type` for an internal visit), and
 * the same for Google Analytics as gtag's own `set` command — its content group, and
 * `traffic_type: internal`, on every event of the page.
 */
export function pageContextScript(
  c: { area: PageArea; internal: boolean },
): string {
  const inside = c.internal ? ',"traffic_type":"internal"' : "";
  return "(function(){var d=window.dataLayer=window.dataLayer||[];" +
    `d.push({"page_area":"${c.area}"${inside}});` +
    `(function(){d.push(arguments)})("set",{"content_group":"${c.area}"${inside}});` +
    "})();";
}

const cookieText = (state: "on" | "off") =>
  `${INTERNAL_COOKIE}=${state === "on" ? "1" : ""};path=/;max-age=${
    state === "on" ? INTERNAL_MAX_AGE_S : 0
  };samesite=lax`;

/** the inline script that marks this browser (and keeps the mark fresh), or takes the mark off */
export function internalCookieScript(state: "on" | "off"): string {
  return `try{document.cookie="${
    cookieText(state)
  }"+(location.protocol==="https:"?";secure":"")}catch(e){}`;
}

/**
 * The same mark from a page that is already running: an island that just learned the session is
 * a staff member acting as an account, or the shared demo account. `w` is the window; a server
 * has none and nothing happens.
 */
export function markInternalBrowser(
  w:
    | { document?: { cookie: string }; location?: { protocol?: string } }
    | undefined,
): void {
  try {
    if (!w?.document) return;
    w.document.cookie = cookieText("on") +
      (w.location?.protocol === "https:" ? ";secure" : "");
  } catch {
    // a browser that refuses cookies: nothing to mark
  }
}
