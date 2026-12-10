/**
 * REQ-136 — the pure rules behind the SearchSelect island: what a query matches,
 * in what order, how many rows the list draws, and where the keyboard highlight goes.
 */

export interface SearchOption {
  id: string;
  label: string;
  /** A second line (city, email, company…) — searched, drawn smaller. */
  hint?: string;
}

export interface SearchResult<T extends SearchOption> {
  /** The rows to draw: the best `limit` matches, in rank order. */
  items: T[];
  /** Every match, drawn or not. */
  total: number;
}

/** The rows a thousand-row list draws at once. */
export const SEARCH_SELECT_LIMIT = 50;

/** lower-case, accents stripped, whitespace collapsed */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(
    /\s+/g,
    " ",
  ).trim();
}

/**
 * REQ-1217 — what a row is matched on: `fold`, with punctuation and symbols
 * dropped, so "obrien" finds "O'Brien", "smith sons" finds "Smith & Sons" and
 * "c004" finds "C-004 · …". Letters of every script are kept.
 */
export function foldLoose(s: string): string {
  return fold(s).replace(/[\p{P}\p{S}]/gu, "").replace(/\s+/g, " ").trim();
}

/** REQ-1217 — the words a row can be found by: its text split where punctuation
 *  stands ("O'Brien" → o, brien; "Mary-Ann" → mary, ann) and with punctuation
 *  dropped (obrien, maryann), so either way of typing it finds the row. */
function wordsOf(s: string): string[] {
  const spaced = fold(s).replace(/[\p{P}\p{S}]/gu, " ").split(/\s+/);
  return [...new Set([...spaced, ...foldLoose(s).split(" ")])].filter(Boolean);
}

interface Row {
  label: string;
  hint: string;
  labelWords: string[];
  hintWords: string[];
}

/** 0 = the label starts with the query, 1 = a word of the label does, 2 = the label contains it,
 *  3 = every word of the query starts a word of the label (any order, words may be
 *  skipped: "davis karen", "jose rodriguez" for Jose Luis Rodriguez — REQ-1217),
 *  4 = the hint contains the query, 5 = every word starts a word of the label or the hint,
 *  -1 = no match. */
function rank(row: Row, q: string): number {
  if (row.label.startsWith(q)) return 0;
  if (row.label.includes(` ${q}`)) return 1;
  if (row.label.includes(q)) return 2;
  const words = q.split(" ");
  const inLabel = (w: string) => row.labelWords.some((t) => t.startsWith(w));
  if (words.every(inLabel)) return 3;
  if (row.hint.includes(q)) return 4;
  const inHint = (w: string) => row.hintWords.some((t) => t.startsWith(w));
  return words.every((w) => inLabel(w) || inHint(w)) ? 5 : -1;
}

export function filterOptions<T extends SearchOption>(
  options: readonly T[],
  query: string,
  limit = SEARCH_SELECT_LIMIT,
): SearchResult<T> {
  if (!fold(query)) {
    return { items: options.slice(0, limit), total: options.length };
  }
  // REQ-1217: a query that is ONLY punctuation ("&") has nothing left once
  // punctuation is dropped, so it is matched as typed
  const loose = foldLoose(query);
  const f = loose ? foldLoose : fold;
  const q = loose || fold(query);
  const ranked: { o: T; r: number; i: number }[] = [];
  options.forEach((o, i) => {
    const hint = o.hint ?? "";
    const r = rank({
      label: f(o.label),
      hint: f(hint),
      labelWords: wordsOf(o.label),
      hintWords: wordsOf(hint),
    }, q);
    if (r >= 0) ranked.push({ o, r, i });
  });
  ranked.sort((a, b) => a.r - b.r || a.i - b.i);
  return {
    items: ranked.slice(0, limit).map((x) => x.o),
    total: ranked.length,
  };
}

/** The next highlighted row: wraps at both ends; -1 when there are no rows. */
export function moveActive(
  current: number,
  delta: number,
  count: number,
): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return (current + delta + count) % count;
}

/** REQ-283 — the name a "+ Add …" row offers to create: the trimmed query, or null when it is
 *  blank or already an option's label (case, accents and spacing ignored). */
export function createOffer(
  options: readonly SearchOption[],
  query: string,
): string | null {
  const name = query.trim().replace(/\s+/g, " ");
  if (!name) return null;
  const q = fold(name);
  return options.some((o) => fold(o.label) === q) ? null : name;
}
