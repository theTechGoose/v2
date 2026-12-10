/**
 * REQ-1225 — simple search and full search, the person's own choice (Settings → Search).
 * One rule for the backend's PUT /me validation, the Settings picker, the app shell and the
 * top-bar search.
 *
 * - "full" (the default — an unset record is full): numbers, customers, addresses, dates and
 *   every document, grouped by type (REQ-207).
 * - "simple": clients by NAME only; each row is the client's name and opens the client's own
 *   page — their history.
 */
export const SEARCH_MODES = ["full", "simple"] as const;
export type SearchMode = typeof SEARCH_MODES[number];

/** rows the simple search shows */
export const SIMPLE_SEARCH_LIMIT = 12;

export function isSearchMode(v: unknown): v is SearchMode {
  return typeof v === "string" &&
    (SEARCH_MODES as readonly string[]).includes(v);
}

/** the person's own setting: the actor's while acting (never the owner's); unset/bad → "full" */
export function searchModeOf(
  u?: {
    searchMode?: unknown;
    actor?: { searchMode?: unknown } | null;
  } | null,
): SearchMode {
  if (!u) return "full";
  const v = u.actor ? u.actor.searchMode : u.searchMode;
  return isSearchMode(v) ? v : "full";
}

/** window event Settings fires after a save, so the top bar follows without a reload */
export const SEARCH_MODE_EVENT = "pm:search-mode";

/**
 * REQ-1225 — where the app shell writes the person's choice for the top-bar search to read on
 * mount: `<meta name="pm-search-mode" content="simple|full">` in the head. (Not an attribute on
 * `<html>`/`<body>`: REQ-812 and REQ-183 pin those two tags as they are.)
 */
export const SEARCH_MODE_META = "pm-search-mode";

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
