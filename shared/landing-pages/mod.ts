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

/**
 * REQ-1202 — the DocuMonster / Nobel meeting of 2026-12-07: "Raphael changed the landing page URL
 * path to /try-monster-assist in English to maximize international exposure." A campaign's page has
 * a name of its own instead of a number; it is a landing page like the numbered ones, so the
 * trackers, the Spanish-first shell, the sitemap's test and the return link of the footer's pages
 * (REQ-1206) all know it from this one list.
 */
export const CAMPAIGN_PAGES: readonly string[] = ["/try-monster-assist"];

/** a pathname with its trailing slash dropped ("/" stays "/") */
export function trimPath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith("/")
    ? pathname.slice(0, -1)
    : pathname;
}

/** the front page, /landing, /landing<number>, or a campaign's named page */
export function isLandingPage(pathname: string): boolean {
  const p = trimPath(pathname);
  return p === "/" || LANDING_RE.test(p) || CAMPAIGN_PAGES.includes(p);
}

/**
 * REQ-1206 — the task list of 2026-12-05, "Fix footer-page navigation": "Add a working header and
 * a clear link back to the landing page on each page. Ensure visitors can return without using the
 * browser's Back button." The landing page a visitor of a footer page (a policy, /about,
 * /our-clients, /contact) came from: the `?from=` the link carried, else the page the browser says
 * it came from (the Referer, same host only). Only ever a landing page of this site — never the
 * front page (the header's brand already goes there), never anything else a URL could name.
 */
export function landingReturnPath(
  input: {
    from?: string | null;
    referer?: string | null;
    host?: string | null;
  },
): string | null {
  const ok = (path: string | null | undefined): string | null => {
    if (!path || !path.startsWith("/") || path.startsWith("//")) return null;
    const p = trimPath(path.split(/[?#]/)[0]);
    return p !== "/" && isLandingPage(p) ? p : null;
  };
  const named = ok(input.from?.trim());
  if (named) return named;
  if (!input.referer || !input.host) return null;
  try {
    const ref = new URL(input.referer);
    return ref.host === input.host ? ok(ref.pathname) : null;
  } catch {
    return null;
  }
}
