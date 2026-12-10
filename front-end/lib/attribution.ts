/**
 * REQ-1210 — the launch task list of 2026-12-05: "Verify that UTM parameters are captured and
 * attributed correctly" … "Confirm that campaign attribution is preserved throughout the process."
 *
 * The browser's half of the campaign a visit was tagged with (shared/lead-origin's Attribution: the
 * six UTM parameters and the ad platforms' click ids). An ad link carries them on the URL of the
 * page the visitor lands on — and only there: a tap on the language toggle, a policy opened from
 * the footer and the way back all load a URL without them. So the page keeps what it arrived with:
 *
 *  - for the visit, in sessionStorage (`pm:attr`) — every landing form's post reads it there
 *    (clients/landing.ts withLeadOrigin), so the lead names its campaign wherever in the visit the
 *    form was sent;
 *  - for a return within thirty days, in localStorage (`pm:attr:last`, with the day it was kept):
 *    a visitor who came from an ad on Monday and sends the form on Thursday from a bookmark is
 *    still that ad's lead. A newer tagged visit replaces it (the last tagged click wins); older
 *    than thirty days it is forgotten.
 *
 * A visit with no UTM parameters keeps nothing and posts nothing extra — the lead's origin is the
 * page alone, as before. Storage that is off (a private window, a strict browser) costs the
 * memory, never the form: every read and write is guarded.
 */
import {
  type Attribution,
  attributionFromSearch,
  attributionOf,
} from "../../shared/lead-origin/mod.ts";

export const ATTR_SESSION_KEY = "pm:attr";
export const ATTR_KEPT_KEY = "pm:attr:last";
/** a tagged visit is remembered this long */
export const ATTR_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

function parse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** what is kept: this visit's, else a tagged visit of the last thirty days */
export function readAttribution(
  now: number = Date.now(),
): Attribution | undefined {
  try {
    const here = attributionOf(parse(sessionStorage.getItem(ATTR_SESSION_KEY)));
    if (here) return here;
  } catch {
    // no session storage
  }
  try {
    const kept = parse(localStorage.getItem(ATTR_KEPT_KEY)) as
      | { at?: unknown; utm?: unknown }
      | null;
    if (
      kept && typeof kept.at === "number" && now - kept.at <= ATTR_KEEP_MS &&
      now >= kept.at
    ) {
      return attributionOf(kept.utm);
    }
  } catch {
    // no local storage
  }
  return undefined;
}

/**
 * On arrival: the campaign on this URL is kept (replacing an older one); a URL without one changes
 * nothing. Answers what the visit is attributed to now.
 */
export function captureAttribution(
  search: string = typeof location === "object" ? location.search : "",
  now: number = Date.now(),
): Attribution | undefined {
  const fresh = attributionFromSearch(search);
  if (!fresh) return readAttribution(now);
  try {
    sessionStorage.setItem(ATTR_SESSION_KEY, JSON.stringify(fresh));
  } catch {
    // no session storage
  }
  try {
    localStorage.setItem(
      ATTR_KEPT_KEY,
      JSON.stringify({ at: now, utm: fresh }),
    );
  } catch {
    // no local storage
  }
  return fresh;
}
