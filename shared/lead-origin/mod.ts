/**
 * REQ-211 — Raphael, 2026-11-06: "There is something that says what landing page it is coming
 * from?" — "can you make it so the answer is yes?". The lead origin: the page a landing form was
 * on and the ad that brought the person (`?ad=`, REQ-147). The browser attaches it to every
 * landing post (leadOriginHere); the server reads it leniently (leadOriginOf) — a path of safe
 * characters, a short ad id — and DROPS what it cannot read: the form's job is the lead, the
 * tracking rides along or not. Shared: the front-end's clients and the backend's parsers both
 * read this one file.
 */
export interface LeadOrigin {
  /** the page's pathname: "/", "/landing5" … */
  page: string;
  /** the ad id on the page's URL (`?ad=`), lowercased, when there was one */
  ad?: string;
  /** REQ-1210 — the campaign the visit was tagged with (the UTM parameters, the click ids) */
  utm?: Attribution;
}

/**
 * REQ-1210 — the launch task list of 2026-12-05: "Verify that UTM parameters are captured and
 * attributed correctly. Ensure events also fire correctly when visitors arrive without UTM
 * parameters." … "Confirm that campaign attribution is preserved throughout the process." The
 * campaign a visit was tagged with — the six UTM parameters of the final ad links and the ad
 * platforms' click ids — read off the URL on arrival, kept for the visit, posted with every landing
 * form beside the page and the ad, and carried into the team's email and the CRM's lead source.
 * Read leniently like the rest of the origin: a value is trimmed, stripped of markup and control
 * characters and cut to a length; what cannot be read is dropped, never a refused lead.
 */
export const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "utm_id",
] as const;
/** the ad platforms' own click ids: Meta's and Google's */
export const CLICK_ID_KEYS = ["fbclid", "gclid"] as const;
export type AttributionKey =
  | (typeof UTM_KEYS)[number]
  | (typeof CLICK_ID_KEYS)[number];
export type Attribution = Partial<Record<AttributionKey, string>>;

export const UTM_MAX = 100;
/** a click id is long by nature (Meta's runs past 200 characters) */
export const CLICK_ID_MAX = 500;

function cleanValue(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // deno-lint-ignore no-control-regex
  return v.replace(/<[^>]*>/g, "").replace(/[\u0000-\u001f\u007f<>"'`]/g, "")
    .trim().slice(0, max);
}

/** the campaign in a posted object (or one read off a URL): the known keys, cleaned; nothing when none holds a value */
export function attributionOf(input: unknown): Attribution | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return undefined;
  }
  const b = input as Record<string, unknown>;
  const out: Attribution = {};
  for (const k of UTM_KEYS) {
    const v = cleanValue(b[k], UTM_MAX);
    if (v) out[k] = v;
  }
  for (const k of CLICK_ID_KEYS) {
    const v = cleanValue(b[k], CLICK_ID_MAX);
    if (v) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** the campaign on a URL's query: "?utm_source=facebook&utm_campaign=…" */
export function attributionFromSearch(
  search: string | null | undefined,
): Attribution | undefined {
  const q = new URLSearchParams(search ?? "");
  const raw: Record<string, string> = {};
  for (const k of [...UTM_KEYS, ...CLICK_ID_KEYS]) {
    const v = q.get(k);
    if (v !== null) raw[k] = v;
  }
  return attributionOf(raw);
}

/** "utm_source=facebook, utm_medium=paid_social, utm_campaign=…" — the UTM parameters only, or "" */
export function attributionLabel(a: Attribution | undefined): string {
  if (!a) return "";
  return UTM_KEYS.filter((k) => a[k]).map((k) => `${k}=${a[k]}`).join(", ");
}

export const PAGE_MAX = 80;
export const AD_MAX = 40;
const PAGE_RE = /^\/[A-Za-z0-9\-_./]*$/;
const AD_RE = /^[a-z0-9\-_]+$/;

/** the origin in a form's post — `page` and `ad` fields — or nothing when the page cannot be read */
export function leadOriginOf(input: unknown): LeadOrigin | undefined {
  if (!input || typeof input !== "object") return undefined;
  const b = input as Record<string, unknown>;
  if (typeof b.page !== "string") return undefined;
  const page = b.page.trim().split(/[?#]/)[0];
  if (!page || page.length > PAGE_MAX || !PAGE_RE.test(page)) return undefined;
  const ad = typeof b.ad === "string" ? b.ad.trim().toLowerCase() : "";
  const utm = attributionOf(b.utm); // REQ-1210
  return {
    page,
    ...(ad && ad.length <= AD_MAX && AD_RE.test(ad) ? { ad } : {}),
    ...(utm ? { utm } : {}),
  };
}

/** "/landing5?ad=cumple", "/landing2", or "" for none */
export function leadOriginLabel(origin: LeadOrigin | undefined): string {
  if (!origin) return "";
  return origin.ad ? `${origin.page}?ad=${origin.ad}` : origin.page;
}

/** the CRM's lead source: the base ("paperworkmonster.com") and, when known, the page and the ad after a
 *  separator — "paperworkmonster.com · /landing5?ad=cumple" — never the base as a URL (REQ-086);
 *  REQ-1210 — and the campaign after another: "… · utm_source=facebook, utm_campaign=…" */
export function leadSourceFor(
  base: string,
  origin: LeadOrigin | undefined,
): string {
  const label = leadOriginLabel(origin);
  const campaign = attributionLabel(origin?.utm);
  return [base, label, campaign].filter(Boolean).join(" · ");
}

/** the browser's side: the fields to post from where the page is; nothing on the server.
 *  REQ-1210 — `kept` is the campaign the visit arrived with (front-end/lib/attribution.ts keeps it
 *  for the visit); without one, what the URL says now. */
export function leadOriginHere(
  location: { pathname: string; search: string } | undefined =
    typeof globalThis.location === "object" && globalThis.location
      ? globalThis.location
      : undefined,
  kept?: Attribution,
): { page: string; ad?: string; utm?: Attribution } | Record<never, never> {
  if (!location || typeof location.pathname !== "string") return {};
  const ad = new URLSearchParams(location.search ?? "").get("ad")?.trim()
    .toLowerCase() ?? "";
  const utm = attributionOf(kept) ?? attributionFromSearch(location.search);
  return {
    page: location.pathname,
    ...(ad ? { ad } : {}),
    ...(utm ? { utm } : {}),
  };
}
