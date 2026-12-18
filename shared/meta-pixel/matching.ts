/**
 * REQ-1290 — Raphael, 2026-12-18. Meta's "automatic advanced matching" was switched on that day
 * (the meeting's action item) and its library began sending, with every visitor's page view, a
 * hash of the site's own phone number (read out of the page's structured data) and of a sample
 * customer's e-mail (read out of the page's text) as if they were the visitor's: "why would we
 * do this and not send the real phone number when we get it?" … "is this normal, it doesnt seem
 * like it is." To "turn the automatic setting off and send the typed details to the pixel
 * ourselves at submit": "okay do that."
 *
 * So the site says who a person is itself, at the one moment it knows — a form was accepted:
 *
 *  - HOW a person is written before hashing is one rule, here, for the browser's pixel and the
 *    server's Conversions API copy alike (backend …/business/meta-capi), so the two copies of a
 *    Lead name one person: the e-mail trimmed and lowercase; the phone its digits, country code
 *    first — by the app's one rule for a number that can be dialled (shared/quote-flow
 *    `customerPhoneE164`: ten digits are a +1 number), and a number that cannot be dialled is no
 *    key; the first and the last word of the name, lowercase.
 *  - WHAT the pixel is given is SHA-256 hashes only (64 hex characters, which Meta's library
 *    sends on as they are) — never the text.
 *  - HOW it is handed over: the pixel's snippet (shared/meta-pixel/pixel.ts) starts the pixel
 *    with no person data and leaves `window.__pmPxWho`; `tellPixelWho` calls it, once, before the
 *    form's Lead. Meta's library takes a person on a later `init` only when the first carried
 *    none (its own rule: otherwise "Duplicate Pixel ID" and the data is dropped — read in its
 *    code and seen on production, 2026-12-18), which is why the first start says nothing and
 *    the browser's own id (REQ-1287) travels with the person instead.
 *
 * Pure but for the browser's own SHA-256; no environment.
 */
import { customerPhoneE164 } from "../quote-flow/customer-contact.ts";

export interface MatchWho {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface MatchKeys {
  em?: string;
  ph?: string;
  fn?: string;
  ln?: string;
}

/** Meta's names for the four, in the order they are sent */
export const MATCH_KEYS = ["em", "ph", "fn", "ln"] as const;

/** a person's details the way they are hashed — only the ones there are */
export function matchValuesOf(who: MatchWho): MatchKeys {
  const names = (who.name ?? "").trim().toLowerCase().split(/\s+/).filter(
    Boolean,
  );
  const em = (who.email ?? "").trim().toLowerCase();
  const ph = (customerPhoneE164(who.phone ?? "") ?? "").replace(/\D/g, "");
  const fn = names[0] ?? "";
  const ln = names.length > 1 ? names[names.length - 1] : "";
  return {
    ...(em ? { em } : {}),
    ...(ph ? { ph } : {}),
    ...(fn ? { fn } : {}),
    ...(ln ? { ln } : {}),
  };
}

/** the part of the Web Crypto API this needs */
export type MatchSubtle = Pick<SubtleCrypto, "digest">;

const ownSubtle = (): MatchSubtle | undefined =>
  (globalThis as { crypto?: { subtle?: MatchSubtle } }).crypto?.subtle;

async function sha256Hex(subtle: MatchSubtle, value: string): Promise<string> {
  const digest = await subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest)).map((b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

/**
 * The four as SHA-256 hashes. `subtle` is the runtime's own unless one is given; `null` — or a
 * runtime with none (an old browser, a page not on https) — is no way to hash, and no keys.
 */
export async function matchKeysOf(
  who: MatchWho,
  subtle?: MatchSubtle | null,
): Promise<MatchKeys> {
  const hasher = subtle === undefined ? ownSubtle() : subtle;
  if (!hasher) return {};
  const values = matchValuesOf(who);
  const keys: MatchKeys = {};
  for (const k of MATCH_KEYS) {
    const v = values[k];
    if (v) keys[k] = await sha256Hex(hasher, v);
  }
  return keys;
}

/** how long a form waits for the hashing before its Lead goes on without it */
export const TELL_PIXEL_WAIT_MS = 1500;

/**
 * A form that was accepted tells the pixel who the person is — hashes only — before its Lead.
 * True when the pixel took it. Never throws and never holds the form: a page with no pixel (an
 * internal visit), a browser that cannot hash, a hand-over that fails or is slow all answer
 * false, and the Lead goes out as it always did.
 */
export async function tellPixelWho(
  w: { __pmPxWho?: (keys: MatchKeys) => unknown } | null | undefined,
  who: MatchWho,
  subtle?: MatchSubtle | null,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!w || typeof w.__pmPxWho !== "function") return false;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), TELL_PIXEL_WAIT_MS);
    });
    const keys = await Promise.race([matchKeysOf(who, subtle), late]);
    if (!keys || Object.keys(keys).length === 0) return false;
    return w.__pmPxWho(keys) === true;
  } catch {
    return false;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
