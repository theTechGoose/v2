/**
 * REQ-124 — the Google tag (gtag.js) on every page: Raphael, 2026-10-28,
 * "i need to add this" — Google's snippet for the property G-RN3H6L5263 —
 * "and make sure google analytics works".
 *
 * The pure half, shared by the app shell (front-end) and the tests:
 *
 *  - WHICH id: the one property, pinned here — the measurement id is public
 *    (every visitor's browser sees it) and no env var has a say.
 *  - WHICH loader: Google's on the real deploy (DENO_DEPLOY / the platform's
 *    DENO_DEPLOYMENT_ID set); the app's own fake (`/google-tag-fake.js`,
 *    which only marks the document) when neither is — REQ-318: the gate, a
 *    dev box and a pin run on fakes, so test traffic never lands in the
 *    property's reports.
 *  - WHICH pages: every page. Site analytics, unlike the Meta Pixel's ad
 *    funnel (REQ-080) — the shell renders it with no path gate.
 *  - The inline snippet, exactly as Google prescribes it: the dataLayer, the
 *    gtag() function, `js` with the time, then `config` with the id.
 */
export const GA_MEASUREMENT_ID = "G-RN3H6L5263";
export const REAL_GTAG_LOADER = "https://www.googletagmanager.com/gtag/js";
export const FAKE_GTAG_LOADER = "/google-tag-fake.js";

export interface GoogleTagConfig {
  mode: "real" | "fake";
  id: string;
  loader: string;
}

export interface GoogleTagEnv {
  /** REQ-318's switch (env/prod) … */
  DENO_DEPLOY?: string;
  /** … and the platform's own mark on a Deno Deploy isolate (REQ-001) */
  DENO_DEPLOYMENT_ID?: string;
}

/** Google's loader on the real deploy; the fake elsewhere — the tag always loads */
export function googleTagConfig(env: GoogleTagEnv): GoogleTagConfig {
  const realDeploy = Boolean(env.DENO_DEPLOY?.trim()) ||
    Boolean(env.DENO_DEPLOYMENT_ID?.trim());
  return realDeploy
    ? { mode: "real", id: GA_MEASUREMENT_ID, loader: REAL_GTAG_LOADER }
    : { mode: "fake", id: GA_MEASUREMENT_ID, loader: FAKE_GTAG_LOADER };
}

/** the async loader's url — the id rides it, as in Google's snippet */
export function googleTagLoaderSrc(cfg: GoogleTagConfig): string {
  return `${cfg.loader}?id=${encodeURIComponent(cfg.id)}`;
}

/**
 * Google's inline snippet: dataLayer, gtag(), js, config — verbatim when nothing is said about
 * the page. What the shell says goes in the CONFIG call's own parameters, the one place
 * Analytics reads them from (REQ-1286 / REQ-1287 REVISION, 2026-12-18: the same values pushed
 * on the dataLayer as a gtag `set` — before `js` or after it — reached no hit on production;
 * as config parameters they are on the page_view: `ep.content_group`, `ep.visitor_id`):
 *
 *  - `area` — the page's part of the site, as Analytics' content group (REQ-1286), and with it
 *    the browser's persistent id off the window (REQ-1287, shared/meta-pixel/visitor-id.ts —
 *    its script runs first in the head; a browser that has none sends none);
 *  - `internal` — a browser the team uses (shared/meta-pixel/internal-traffic.ts):
 *    `traffic_type: internal`, the value Analytics' own internal-traffic filter reads ("Filter
 *    out internal traffic": the parameter can be added by hand to the Google tag's config).
 */
export function googleTagBootScript(
  id: string,
  opts: { internal?: boolean; area?: string } = {},
): string {
  const params: string[] = [];
  // one plain word, or nothing: the area is the shell's own, never text from a request
  if (opts.area && /^[a-z]+$/.test(opts.area)) {
    params.push(`'content_group': '${opts.area}'`);
    params.push("'visitor_id': window.__pmVid");
  }
  if (opts.internal) params.push("'traffic_type': 'internal'");
  return "window.dataLayer = window.dataLayer || [];\n" +
    "function gtag(){dataLayer.push(arguments);}\n" +
    "gtag('js', new Date());\n" +
    (params.length
      ? `gtag('config', '${id}', {${params.join(", ")}});`
      : `gtag('config', '${id}');`);
}
