/**
 * REQ-279 (demo M32) — one customer search, accent- and case-blind, for the
 * back end (GET /customers ?q=, the /customers page) and the assistant's
 * "Choose a customer" picker alike. "maria" finds "María José Peña", and
 * "María" finds "Maria": a contractor typing without accents must see the
 * customer who is already there, not an offer to create a duplicate.
 */

/** lower-case, accents stripped (NFD + combining marks), whitespace collapsed */
export function foldSearch(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/\s+/g, " ").trim();
}

/**
 * REQ-1217 — the fold a NAME is matched on: `foldSearch`, and punctuation and
 * symbols dropped (not spaced), so a name typed without them is still found:
 * "obrien" and "o brien" both sit inside "obrien" (O'Brien), "smith sons"
 * inside "smith sons" (Smith & Sons), "mary ann" inside "maryann" (Mary-Ann).
 * Letters of every script are kept.
 */
export function foldWords(s: string): string {
  return foldSearch(s).replace(/[\p{P}\p{S}]/gu, "").replace(/\s+/g, " ")
    .trim();
}

export interface SearchableCustomer {
  name?: string | null;
  businessName?: string | null;
  email?: string | null;
  phoneNumber?: string | null;
  /** REQ-1220: the second email and phone are searched like the first */
  email2?: string | null;
  phoneNumber2?: string | null;
  address?: string | null;
  notes?: string | null;
}

/**
 * REQ-519 (demo cycle 3, M33) — does every word of `q` appear somewhere in
 * `hays`? Accent- and case-blind, any order, words may be skipped: "maria pena"
 * finds "María José Peña". A blank query matches. REQ-1217: punctuation is
 * ignored too — "obrien" finds "O'Brien".
 */
export function textsMatchAllWords(
  hays: ReadonlyArray<string | undefined | null>,
  q: string,
): boolean {
  const texts = hays.filter((h): h is string => typeof h === "string");
  // REQ-1217: punctuation-blind on both sides; a query that is ONLY punctuation
  // ("&") has no words left, so it is matched as typed
  const words = foldWords(q).split(" ").filter(Boolean);
  if (words.length > 0) {
    const folded = texts.map(foldWords);
    return words.every((w) => folded.some((h) => h.includes(w)));
  }
  const typed = foldSearch(q).split(" ").filter(Boolean);
  const folded = texts.map(foldSearch);
  return typed.every((w) => folded.some((h) => h.includes(w)));
}

/** a blank query matches all; otherwise every word of it in name, business, email,
 *  address or notes (accent- and case-blind, any order — REQ-519), or the phone by
 *  its digits (three or more). REQ-1220: the second email and second phone count
 *  exactly like the first. */
export function customerMatchesQuery(
  c: SearchableCustomer,
  q: string | undefined | null,
): boolean {
  const needle = foldSearch(q ?? "");
  if (!needle) return true;
  const texts = [c.name, c.businessName, c.email, c.email2, c.address, c.notes];
  if (textsMatchAllWords(texts, needle)) return true;
  const digits = needle.replace(/\D/g, "");
  return digits.length >= 3 &&
    [c.phoneNumber, c.phoneNumber2].some((p) =>
      (p ?? "").replace(/\D/g, "").includes(digits)
    );
}
