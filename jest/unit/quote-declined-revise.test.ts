/**
 * REQ-1276 — a declined quote can be revised and sent again (part of
 * REQ-1243: "need to be able to edit any object in this application").
 *
 * Until now a declined quote's row read "Declined · not editable": the only
 * way to answer "too expensive" was to type the whole quote again. Now it is
 * edited as its next version; publishing that version puts the quote on offer
 * again, and the customer's decline stays on file.
 */
import * as fs from "fs";
import * as path from "path";
import { reopenDeclined } from "../../shared/documents/versions";
import { canReviseQuote } from "../../front-end/lib/quote-line-edit";
import { quoteCardEdit, quoteEditMode } from "../../front-end/lib/quote-edit";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const SENT = "2026-12-01T10:00:00.000Z";
const LOST = "2026-12-05T09:30:00.000Z";

describe("REQ-1276 publishing a new version of a declined quote reopens it", () => {
  const declined = {
    id: "q1",
    userId: "u1",
    status: "lost",
    sentAt: SENT,
    lostAt: LOST,
    declineReason: "price",
    declineNote: "Too high for us",
    declinedName: "Ana Torres",
    version: 2, // the version being published
    estimatedTotal: 80000,
  };

  test("it is on offer again: sent, with no decline on the live quote", () => {
    const next = reopenDeclined(declined) as Record<string, unknown>;
    expect(next.status).toBe("sent");
    for (const k of ["lostAt", "declineReason", "declineNote", "declinedName"]) {
      expect(k in next).toBe(false);
    }
    expect(next.sentAt).toBe(SENT);
    expect(next.estimatedTotal).toBe(80000);
    expect(next.version).toBe(2);
  });

  test("the customer's answer stays on file, against the version they declined", () => {
    expect(reopenDeclined(declined).declines).toEqual([
      { at: LOST, reason: "price", note: "Too high for us", name: "Ana Torres", version: 1 },
    ]);
  });

  test("a second decline is added after the first", () => {
    const again = reopenDeclined({
      ...declined,
      version: 3,
      lostAt: "2026-12-09T08:00:00.000Z",
      declineReason: "timing",
      declineNote: undefined,
      declinedName: undefined,
      declines: [{ at: LOST, reason: "price", version: 1 }],
    });
    expect(again.declines).toEqual([
      { at: LOST, reason: "price", version: 1 },
      { at: "2026-12-09T08:00:00.000Z", reason: "timing", version: 2 },
    ]);
  });

  test("a quote that was not declined is left exactly as it is", () => {
    const sent = { id: "q2", userId: "u1", status: "sent", sentAt: SENT, version: 2 };
    expect(reopenDeclined(sent)).toBe(sent);
    const signed = { id: "q3", userId: "u1", status: "accepted", acceptedAt: SENT, version: 2 };
    expect(reopenDeclined(signed)).toBe(signed);
  });

  test("the input is not changed", () => {
    const copy = JSON.parse(JSON.stringify(declined));
    reopenDeclined(declined);
    expect(declined).toEqual(copy);
  });
});

describe("REQ-1276 a declined quote is editable", () => {
  test("it can be revised; a signed or void one still cannot", () => {
    expect(canReviseQuote({ status: "lost", sentAt: SENT })).toBe(true);
    expect(canReviseQuote({ status: "accepted", sentAt: SENT })).toBe(false);
    expect(canReviseQuote({ status: "void", sentAt: SENT })).toBe(false);
    expect(canReviseQuote({ status: "lost", sentAt: SENT, isSample: true })).toBe(false);
  });

  test("its row carries Edit, and the panel edits it as the next version", () => {
    expect(quoteCardEdit({ stage: "lost" })).toBe("edit");
    expect(quoteCardEdit({ stage: "won" })).toBe("signed");
    expect(quoteEditMode({ status: "lost", sentAt: SENT })).toBe("revision");
  });
});

describe("REQ-1276 wiring", () => {
  const sections = read("front-end/components/QuotesSections.tsx");
  const page = read("front-end/islands/QuotesPage.tsx");
  const store = read("backend/src/paperwork/domain/data/quote-store/mod.ts");
  const en = JSON.parse(read("lang/en.json"));
  const es = JSON.parse(read("lang/es.json"));

  test("the server reopens a declined quote as part of the publish", () => {
    const publish = store.slice(store.indexOf("async publishRevision("), store.indexOf("async listVersions("));
    expect(publish).toMatch(/finish:\s*\(?\w*\)?\s*=>\s*reopenDeclined\(|finish:\s*reopenDeclined/);
  });

  test("the declined row shows Edit (its word visible), the signed row keeps its note", () => {
    const row = sections.slice(sections.indexOf("export function DecidedRow("), sections.indexOf("interface QSideBigProps"));
    expect(row).toContain('data-cy="qcard-edit"');
    expect(row).toContain('tFor(lang, "quoteCard.edit")');
    expect(row).toContain('"quoteCard.editSigned"');
    expect(row).not.toContain("quoteCard.editDeclined");
    expect(page).toMatch(/<DecidedRow[\s\S]{0,160}onEdit=\{editQuote\}/);
  });

  test("the form says what publishing does to a declined quote", () => {
    expect(page).toContain('data-cy="quote-declined-note"');
    expect(en["quotesPage.edit.declinedNote"]).toMatch(/declined/i);
    expect(en["quotesPage.edit.declinedNote"]).toMatch(/again/i);
    expect(es["quotesPage.edit.declinedNote"]).toMatch(/rechaz/i);
  });

  test("the words that said it could not be edited are gone", () => {
    expect("quoteCard.editDeclined" in en).toBe(false);
    expect("quoteCard.editDeclined" in es).toBe(false);
  });
});
