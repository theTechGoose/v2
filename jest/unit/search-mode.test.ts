/**
 * REQ-1225 — simple search and full search, the person's own choice in
 * Settings. The client's sheet (12/7/26): "They want the search bar to just
 * show the name of the client and get to their history of services" —
 * DocuMonster: "Rafa will create simple search and complex search
 * configuration in setting". Simple: the top bar finds CLIENTS BY NAME only,
 * each row is the client's name, a click opens the client's page (their
 * history). Full: what the search did before.
 */
import * as fs from "fs";
import * as path from "path";
import {
  isSearchMode,
  SEARCH_MODES,
  searchModeOf,
} from "../../shared/search-mode/mod";
import { searchRecords } from "../../shared/documents/search";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const customers = [
  { id: "c1", userId: "u", name: "Karen Davis", number: "C-001", address: "12 Smith St, Austin, TX", email: "karen@example.com", phoneNumber: "+15125550101", seq: 1 },
  { id: "c2", userId: "u", name: "Bob Smith", number: "C-002", address: "9 Oak Ave, Austin, TX", seq: 2 },
  { id: "c3", userId: "u", name: "Anna Lopez", businessName: "Smith & Sons Roofing", number: "C-003", seq: 3 },
  { id: "c4", userId: "u", name: "Smith Jones", number: "C-004", seq: 4 },
  { id: "c5", userId: "u", name: "Robert O'Brien", number: "C-005", seq: 5 },
];
const invoices = [
  { id: "i1", userId: "u", customerId: "c1", number: "INV-001", jobName: "Smith fence repair", amount: 6500, status: "sent", seq: 1 },
];
// deno-lint-ignore no-explicit-any
const data: any = { customers, quotes: [], invoices };

describe("REQ-1225 the setting", () => {
  test("two modes; full is the default for a person who never chose", () => {
    expect([...SEARCH_MODES]).toEqual(["full", "simple"]);
    expect(isSearchMode("simple")).toBe(true);
    expect(isSearchMode("full")).toBe(true);
    expect(isSearchMode("complex")).toBe(false);
    expect(isSearchMode(undefined)).toBe(false);
    expect(searchModeOf(null)).toBe("full");
    expect(searchModeOf({})).toBe("full");
    expect(searchModeOf({ searchMode: "simple" })).toBe("simple");
    expect(searchModeOf({ searchMode: "nonsense" })).toBe("full");
  });

  test("while acting in someone's account it is the PERSON's own choice, never the owner's", () => {
    expect(searchModeOf({ searchMode: "simple", actor: {} })).toBe("full");
    expect(
      searchModeOf({ searchMode: "full", actor: { searchMode: "simple" } }),
    ).toBe("simple");
  });
});

describe("REQ-1225 names only", () => {
  const names = (q: string) =>
    searchRecords(data, q, { namesOnly: true, limit: 12 });

  test("only clients come back — never an invoice — and only by NAME or business name", () => {
    const hits = names("smith");
    expect(hits.every((h) => h.type === "customer")).toBe(true);
    // Karen Davis lives on Smith St and has a "Smith fence repair" invoice: neither is her name
    expect(hits.map((h) => h.label).sort()).toEqual([
      "Anna Lopez",
      "Bob Smith",
      "Smith Jones",
    ]);
  });

  test("an address, an email, a phone or a customer number finds no one", () => {
    expect(names("austin")).toEqual([]);
    expect(names("karen@example.com")).toEqual([]);
    expect(names("5125550101")).toEqual([]);
    expect(names("C-002")).toEqual([]);
  });

  test("a name that starts with what was typed comes first, then the rest A to Z", () => {
    expect(names("smith").map((h) => h.label)).toEqual([
      "Smith Jones",
      "Anna Lopez",
      "Bob Smith",
    ]);
  });

  test("words in any order and punctuation left out still find the client (REQ-1217)", () => {
    expect(names("davis karen").map((h) => h.label)).toEqual(["Karen Davis"]);
    expect(names("obrien").map((h) => h.label)).toEqual(["Robert O'Brien"]);
  });

  test("a row opens the client's own page — their history — not the roster sheet (REQ-1240: the full search opens it too)", () => {
    const [hit] = names("karen");
    expect(hit.url).toBe("/customers/c1");
    expect(hit.sub).toBeUndefined();
    // REQ-1240: there is no roster sheet — the full search opens the customer's page as well
    const full = searchRecords(data, "karen", { types: ["customer"] });
    expect(full[0].url).toBe("/customers/c1");
  });

  test("the cap is honoured", () => {
    expect(searchRecords(data, "s", { namesOnly: true, limit: 2 })).toHaveLength(2);
  });
});

describe("REQ-1225 wiring", () => {
  test("the top bar asks for names when the person chose simple, and reads the choice from the page", () => {
    const src = read("front-end/islands/GlobalSearch.tsx");
    expect(src).toMatch(/names:\s*true/);
    expect(src).toMatch(/searchModeOnPage\(document\)/);
    expect(src).toMatch(/SEARCH_MODE_EVENT/);
  });

  test("the app shell writes the person's choice in a head meta, leaving <html> and <body> as older rules pin them", () => {
    const src = read("front-end/routes/_app.tsx");
    expect(src).toMatch(/name=\{SEARCH_MODE_META\}/);
    expect(src).toMatch(/searchModeOf\(ctx\.state\.user\)/);
    expect(src).toMatch(/<html lang=\{lang\}>/); // REQ-812
    expect(src).toMatch(/<body>/); // REQ-183
  });

  test("both languages carry the new strings", () => {
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      for (
        const key of [
          "search.simple.placeholder",
          "search.simple.noResults",
          "search.simple.footer",
          "search.simple.everything",
          "settings.search.title",
          "settings.search.label",
          "settings.search.full",
          "settings.search.simple",
          "settings.search.hint",
        ]
      ) {
        expect(typeof dict[key]).toBe("string");
      }
    }
  });
});
