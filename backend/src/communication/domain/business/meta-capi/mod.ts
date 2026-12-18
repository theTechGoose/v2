/**
 * REQ-1211 — the launch task list of 2026-12-05, "Configure Meta Pixel and Conversions API":
 * "Configure server-side tracking through the Conversions API. Send the agreed conversion events
 * through both browser and server tracking. Configure event deduplication so conversions are not
 * counted twice. Send Lead events only after successful form submission."
 *
 * The pure half of the server's copy of a conversion. Meta counts a browser event and a server
 * event as ONE when they carry the same `event_name` and the same `event_id` (the browser's
 * `eventID`), so the Lead built here is the pixel's Lead: the same name, the id the page fires
 * with (shared/meta-pixel leadEvent — one per phone). Who the person is goes hashed — SHA-256 of
 * the normalized value, as Meta specifies: the address trimmed and lowercased, the phone as digits
 * with its country code, each name lowercased; what the browser already tells Meta itself (its
 * address, its user agent, the pixel's own `_fbp` / `_fbc` cookies) goes as it is. What is not
 * known is left out, never sent empty. Nothing here reads the environment or the network.
 */

import type { PixelEventName } from "#meta-pixel/pixel.ts";
import { VISITOR_ID_RE } from "#meta-pixel/visitor-id.ts"; // REQ-1287
import { matchValuesOf } from "#meta-pixel/matching.ts"; // REQ-1290

/** a custom_data value as Meta takes it: `value` a number, `content_ids` an array (REQ-1274) */
export type CapiCustomValue = string | number | boolean | string[];

/** one event of the Conversions API's `data` array */
export interface CapiEvent {
  /** REQ-1274 — any of Meta's standard events, named as the browser's pixel names it */
  event_name: PixelEventName;
  /** Unix seconds */
  event_time: number;
  event_id: string;
  action_source: "website";
  event_source_url: string;
  user_data: {
    em?: string[];
    ph?: string[];
    fn?: string[];
    ln?: string[];
    client_ip_address?: string;
    client_user_agent?: string;
    fbp?: string;
    fbc?: string;
    /** REQ-1287 — the browser's own persistent id, as the page's pixel sends it */
    external_id?: string[];
  };
  custom_data?: Record<string, CapiCustomValue>;
}

/** who and where a conversion happened — everything but the event's own name and id */
export interface CapiWho {
  eventTimeMs: number;
  /** the page the moment happened on */
  sourceUrl: string;
  /** E.164 */
  phone?: string;
  email?: string;
  /** the person's name as typed */
  name?: string;
  clientIp?: string;
  userAgent?: string;
  fbp?: string;
  fbc?: string;
  /** REQ-1287 — the browser's persistent id (shared/meta-pixel/visitor-id.ts): 64 hex characters,
   *  sent as it is — the page's pixel sends the same string — and dropped when it is not one */
  externalId?: string;
  /** REQ-1286 — the request came from a browser the team uses: the event is never sent */
  internal?: boolean;
  /** what the moment was: its kind, its page, its campaign, Meta's own keys (value, currency …) */
  custom?: Record<string, CapiCustomValue>;
}

/** REQ-1274 — any standard event: its name and the browser's eventID for the same moment */
export interface CapiEventInput extends CapiWho {
  eventName: PixelEventName;
  eventId: string;
}

export interface CapiLeadInput extends Omit<CapiWho, "custom"> {
  /** the browser's eventID for the same moment */
  eventId: string;
  /** E.164 */
  phone: string;
  /** what the lead was: its kind, its page, its campaign */
  custom?: Record<string, string>;
}

/** SHA-256 of a string, as lowercase hex */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(
    new Uint8Array(digest),
    (b) => b.toString(16).padStart(2, "0"),
  )
    .join("");
}

const hashed = async (value: string): Promise<string[] | undefined> =>
  value ? [await sha256Hex(value)] : undefined;

/** a custom value worth sending: a non-empty string, a finite number, a boolean, a list of non-empty strings */
function keptValue(v: unknown): CapiCustomValue | undefined {
  if (typeof v === "string") return v !== "" ? v : undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "boolean") return v;
  if (Array.isArray(v)) {
    const list = v.filter((x): x is string =>
      typeof x === "string" && x !== ""
    );
    return list.length > 0 ? list : undefined;
  }
  return undefined;
}

/** REQ-1274 — any standard event, as Meta's Conversions API takes it */
export async function capiEvent(input: CapiEventInput): Promise<CapiEvent> {
  // REQ-1290 — the person, written by the one rule the browser's pixel is handed them by
  // (shared/meta-pixel/matching.ts), so the two copies of a conversion carry the same hashes
  const who = matchValuesOf(input);
  const em = await hashed(who.em ?? "");
  const ph = await hashed(who.ph ?? "");
  const fn = await hashed(who.fn ?? "");
  const ln = await hashed(who.ln ?? "");
  const ip = publicIp(input.clientIp);
  const user_data: CapiEvent["user_data"] = {
    ...(em ? { em } : {}),
    ...(ph ? { ph } : {}),
    ...(fn ? { fn } : {}),
    ...(ln ? { ln } : {}),
    ...(ip ? { client_ip_address: ip } : {}),
    ...(input.userAgent?.trim()
      ? { client_user_agent: input.userAgent.trim() }
      : {}),
    ...(input.fbp?.trim() ? { fbp: input.fbp.trim() } : {}),
    ...(input.fbc?.trim() ? { fbc: input.fbc.trim() } : {}),
    ...(VISITOR_ID_RE.test(input.externalId ?? "")
      ? { external_id: [input.externalId as string] }
      : {}),
  };
  const custom: Record<string, CapiCustomValue> = {};
  for (const [k, v] of Object.entries(input.custom ?? {})) {
    const kept = keptValue(v);
    if (kept !== undefined) custom[k] = kept;
  }
  return {
    event_name: input.eventName,
    event_time: Math.floor(input.eventTimeMs / 1000),
    event_id: input.eventId,
    action_source: "website",
    event_source_url: input.sourceUrl,
    user_data,
    ...(Object.keys(custom).length > 0 ? { custom_data: custom } : {}),
  };
}

/** the Lead, as Meta's Conversions API takes it */
export function capiLeadEvent(input: CapiLeadInput): Promise<CapiEvent> {
  return capiEvent({ ...input, eventName: "Lead" });
}

/** what a page may forward of its browser (REQ-1274: the dashboard's server-side render) */
export interface BrowserContext {
  sourceUrl: string;
  userAgent?: string;
  clientIp?: string;
  fbp?: string;
  fbc?: string;
  /** REQ-1287 — the browser's persistent id, when the page forwarded one */
  externalId?: string;
}

const MAX_USER_AGENT = 512;

/**
 * REQ-1274 — the browser context a page forwards in a POST body, cleaned: it is untrusted, so only
 * an absolute http(s) page (else `fallbackUrl`), a public address, the pixel's own cookie shapes
 * and a bounded user agent are kept; anything else is dropped, never sent.
 */
export function browserContextOf(
  body: unknown,
  fallbackUrl: string,
): BrowserContext {
  const b = body && typeof body === "object" && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  let sourceUrl = fallbackUrl;
  const raw = str(b.sourceUrl);
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "https:" || u.protocol === "http:") sourceUrl = u.href;
    } catch {
      // not a URL: the fallback
    }
  }
  const userAgent = str(b.userAgent).slice(0, MAX_USER_AGENT);
  const clientIp = publicIp(str(b.clientIp));
  const fbp = fbpOf(str(b.fbp));
  const fbc = fbpOf(str(b.fbc)); // the click id's cookie has the same shape; a bare fbclid is not one
  const externalId = VISITOR_ID_RE.test(str(b.externalId))
    ? str(b.externalId)
    : ""; // REQ-1287
  return {
    sourceUrl,
    ...(userAgent ? { userAgent } : {}),
    ...(clientIp ? { clientIp } : {}),
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
    ...(externalId ? { externalId } : {}),
  };
}

/** the pixel's cookie shape: fb.<subdomain index>.<creation ms>.<value> */
const FB_COOKIE_RE = /^fb\.\d\.\d{10,16}\.[\w-]{1,600}$/;
const FBCLID_RE = /^[\w-]{1,500}$/;

/**
 * Meta's click id (`fbc`): the pixel's own `_fbc` cookie when the browser has one; else built, in
 * the cookie's format, from the `fbclid` the ad's link carried (the pixel writes the cookie only
 * once it has loaded on a page whose URL still has the parameter); else nothing.
 */
export function fbcOf(
  input: { cookie?: string | null; fbclid?: string | null; nowMs: number },
): string | undefined {
  const cookie = input.cookie?.trim() ?? "";
  if (FB_COOKIE_RE.test(cookie)) return cookie;
  const fbclid = input.fbclid?.trim() ?? "";
  return FBCLID_RE.test(fbclid) ? `fb.1.${input.nowMs}.${fbclid}` : undefined;
}

/** the pixel's browser id (`_fbp`), when it has the pixel's shape */
export function fbpOf(cookie: string | null | undefined): string | undefined {
  const v = cookie?.trim() ?? "";
  return FB_COOKIE_RE.test(v) ? v : undefined;
}

/** one cookie's value off a Cookie header */
export function cookieValue(
  header: string | null | undefined,
  name: string,
): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    if (part.slice(0, at).trim() === name) {
      const v = part.slice(at + 1).trim();
      try {
        return decodeURIComponent(v) || undefined;
      } catch {
        return v || undefined;
      }
    }
  }
  return undefined;
}

const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6_RE = /^[0-9a-f:]{2,39}$/i;

/** an address Meta can use: a well-formed public IPv4 or IPv6 — never loopback, private or link-local */
export function publicIp(raw: string | null | undefined): string | undefined {
  const ip = raw?.trim() ?? "";
  const v4 = IPV4_RE.exec(ip);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return undefined;
    if (a === 10 || a === 127 || a === 0) return undefined;
    if (a === 172 && b >= 16 && b <= 31) return undefined;
    if (a === 192 && b === 168) return undefined;
    if (a === 169 && b === 254) return undefined;
    return ip;
  }
  if (ip.includes(":") && IPV6_RE.test(ip)) {
    const low = ip.toLowerCase();
    if (low === "::1" || low === "::") return undefined;
    if (/^f[cd]/.test(low) || /^fe[89ab]/.test(low)) return undefined;
    return ip;
  }
  return undefined;
}

/**
 * The visitor's address: the one the site's own proxy saw on the connection (`x-pm-client-ip`,
 * front-end/routes/api — always overwritten there, so a browser cannot name it), else the first of
 * the forwarded chain.
 */
export function clientIpOf(
  header: (name: string) => string | null | undefined,
): string | undefined {
  return publicIp(header("x-pm-client-ip")) ??
    publicIp((header("x-forwarded-for") ?? "").split(",")[0]);
}

const GRAPH = "https://graph.facebook.com";

/**
 * The data set's events edge. Unversioned by default — the Graph API answers an unversioned call
 * with a version it still serves (`facebook-api-version: v21.0` on 2026-12-10, not its newest), so
 * nothing here goes stale when Meta retires one; a version is pinned only when one is named
 * (META_GRAPH_VERSION, "v21.0"). "" when the data set id is not one.
 */
export function capiEventsUrl(
  datasetId: string,
  version?: string | null,
): string {
  if (!/^\d{10,20}$/.test(datasetId)) return "";
  const v = version?.trim() ?? "";
  return /^v\d{1,3}\.\d{1,2}$/.test(v)
    ? `${GRAPH}/${v}/${datasetId}/events`
    : `${GRAPH}/${datasetId}/events`;
}
