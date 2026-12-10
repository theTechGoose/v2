/**
 * REQ-1225 — the person's top-bar search choice as the page carries it: the app shell serves
 * `<meta name="pm-search-mode" content="simple|full">`; the search island reads it on mount and
 * Settings rewrites it on save. Browser-only (the shared module is also the backend's, which
 * has no DOM types).
 */
import { SEARCH_MODE_META, type SearchMode } from "../../shared/search-mode/mod.ts";

/** the choice the page was served with (undefined off a signed-in page) */
export function searchModeOnPage(doc: Document): string | undefined {
  return doc.querySelector(`meta[name="${SEARCH_MODE_META}"]`)?.getAttribute("content") ??
    undefined;
}

/** Settings saved a new choice: the page's record follows, for islands that mount later */
export function writeSearchModeOnPage(doc: Document, mode: SearchMode): void {
  let meta = doc.querySelector(`meta[name="${SEARCH_MODE_META}"]`);
  if (!meta) {
    meta = doc.createElement("meta");
    meta.setAttribute("name", SEARCH_MODE_META);
    doc.head.appendChild(meta);
  }
  meta.setAttribute("content", mode);
}
