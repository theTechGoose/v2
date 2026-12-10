import { page } from "fresh";
import { define } from "../utils.ts";
import type { Lang } from "./lang.ts";
import { resolvePageLang } from "./page-lang.ts";
import { loadUser } from "./auth.ts";
import { readSessionCookie } from "./api.ts";
import { landingReturnPath } from "../../shared/landing-pages/mod.ts";

/** The response headers that persist an explicit ?lang= pick to pm_lang —
 *  none when the URL named no language (REQ-122; REQ-414 /login, /verify). */
export function pickedLangHeaders(picked: Lang | null): Record<string, string> {
  return picked
    ? { "set-cookie": `pm_lang=${picked};path=/;max-age=31536000;samesite=lax` }
    : {};
}

/**
 * REQ-066/122 — the one GET handler the public pages share: the four legal
 * pages (/terms, /refund-policy, /privacy, /sms-terms) and /contact.
 *
 * The language is resolvePageLang's: an explicit ?lang= wins and is persisted
 * to pm_lang like every other language pick in the app, then the visitor's
 * saved choice, then the same Spanish-first default the other public pages
 * use (REQ-043 amendment). It is recorded on ctx.state.lang so the app shell
 * labels <html> with the language the page actually paints (REQ-122), and
 * handed to the page as { lang }.
 *
 * REQ-510 (demo cycle 3, m35) — and whether the visitor is signed in, so the
 * legal pages' header offers "Back to app" instead of "Log in" to a signed-in
 * contractor. Cookie-gated: a visitor with no pm_session costs no /me lookup.
 *
 * REQ-1206 — and the landing page the visitor came from (`back`: the link's `?from=`, else the
 * Referer of this same host — shared/landing-pages landingReturnPath), so the page can offer a
 * clear link back to it; null for a visitor who came from anywhere else.
 */
export const publicPageHandler = define.handlers({
  async GET(ctx) {
    const { lang, picked } = resolvePageLang(ctx.req);
    ctx.state.lang = lang;
    const signedIn = readSessionCookie(ctx.req.headers.get("cookie"))
      ? Boolean(await loadUser(ctx.req))
      : false;
    const url = new URL(ctx.req.url);
    const back = landingReturnPath({
      from: url.searchParams.get("from"),
      referer: ctx.req.headers.get("referer"),
      host: url.host,
    });
    return page({ lang, signedIn, back }, {
      headers: pickedLangHeaders(picked),
    });
  },
});
