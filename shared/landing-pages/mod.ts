/**
 * REQ-1189 — Hans, on the recorded call of 2026-11-28 (20:56), about Tag Manager, Crazy Egg and
 * Google Analytics: "no matter what page we make. Like if we put any page on here, Google and all
 * of it should be on there. It's not, there's a problem."
 *
 * What a landing page is, said once: the front page, /landing, and /landing with a number. The
 * trackers that load on the landing pages (the Meta Pixel, Crazy Egg) and the app shell (which
 * renders a landing page Spanish-first) all ask here, so a page made later — /landing6 — carries
 * everything the day its route exists, with no list to remember. Pure.
 */
const LANDING_RE = /^\/landing\d*$/;

/** a pathname with its trailing slash dropped ("/" stays "/") */
export function trimPath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/")
    ? pathname.slice(0, -1)
    : pathname;
}

/** the front page, /landing, or /landing<number> */
export function isLandingPage(pathname: string): boolean {
  const p = trimPath(pathname);
  return p === "/" || LANDING_RE.test(p);
}
