import { type Lang, tFor } from "../lib/i18n.ts";
import { CAMPAIGN_PAGES } from "../../shared/landing-pages/mod.ts";

/**
 * REQ-1206 — the launch task list of 2026-12-05, "Fix footer-page navigation": "Review every page
 * accessible through the footer. Add a working header and a clear link back to the landing page on
 * each page. Ensure visitors can return without using the browser's Back button."
 *
 * A visitor who opened a policy, /about, /our-clients or /contact from a landing page gets a bar
 * under that page's header with one link back to the landing page they came from, in the language
 * they are reading (`back` is lib/public-page.ts's: the link's `?from=`, else the Referer — only
 * ever a landing page of this site). The bar sits inside the header's sticky wrap on the pages that
 * have one, so the way back stays on view while a long policy scrolls. No `back`, no bar: a visitor
 * who came from anywhere else sees the page as it always was.
 */

/** the landing page's URL to return to, in the reader's language */
export function backHref(back: string, lang: Lang): string {
  return `${back}?lang=${lang}`;
}

/** a link of a footer page, carrying where the visitor came from on to the next footer page */
export function withFrom(
  href: string,
  back: string | null | undefined,
): string {
  if (!back) return href;
  return `${href}${href.includes("?") ? "&" : "?"}from=${
    encodeURIComponent(back)
  }`;
}

export default function BackToLanding(
  { back, lang, card = false }: {
    back: string | null | undefined;
    lang: Lang;
    /** inside a card page (/contact): a plain link, no bar */
    card?: boolean;
  },
) {
  if (!back) return null;
  const key = CAMPAIGN_PAGES.includes(back)
    ? "publicPage.backTo.tma"
    : "publicPage.backTo.landing";
  const link = (
    <a
      href={backHref(back, lang)}
      data-cy="back-to-landing"
      style="display:inline-flex;align-items:center;min-height:36px;font-weight:800;font-size:15px;color:#144852;text-decoration:underline;text-underline-offset:3px"
    >
      {tFor(lang, key)}
    </a>
  );
  if (card) return <div style="margin:0 0 4px">{link}</div>;
  return (
    <div
      data-cy="back-to-landing-bar"
      style="background:#fff3d6;border-top:1px solid rgba(20,72,82,.15)"
    >
      <div class="container" style="padding-top:4px;padding-bottom:4px">
        {link}
      </div>
    </div>
  );
}
