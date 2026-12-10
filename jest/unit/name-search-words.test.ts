/**
 * REQ-1217 — a typed name finds the customer in every search box. The client's
 * sheet (12/2/2026): "Fix search bar with customers, is not reading when typing
 * the names". Reproduced on 2026-12-10 in the New invoice client box: "davis
 * karen" (Karen Davis), "jose rodriguez" (Jose Luis Rodriguez), "smith sons"
 * (Smith & Sons Roofing) and "obrien" (Robert O'Brien) all answered with no
 * rows, while the top bar found the first three. Root cause: the picker's
 * `filterOptions` matched the whole typed text as ONE unbroken substring, and
 * neither search ignored punctuation.
 */
import * as fs from "fs";
import * as path from "path";
import { filterOptions } from "../../front-end/lib/search-select";
import {
  customerMatchesQuery,
  foldWords,
  textsMatchAllWords,
} from "../../shared/quote-flow/customer-search";
import { searchRecords } from "../../shared/documents/search";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const options = [
  { id: "1", label: "C-001 · Karen Davis", hint: "108 Main St, Austin, TX" },
  { id: "2", label: "C-002 · Jose Luis Rodriguez", hint: "106 Oak Ave" },
  { id: "3", label: "C-003 · Smith & Sons Roofing", hint: "107 Elm St" },
  { id: "4", label: "C-004 · Robert O'Brien", hint: "105 Pine Rd" },
  { id: "5", label: "C-005 · María José Peña", hint: "101 Main St" },
  { id: "6", label: "C-006 · Davis Karenina", hint: "9 Lake Dr" },
];
const ids = (q: string) => filterOptions(options, q, 50).items.map((o) => o.id);

describe("REQ-1217 the picker matches a name word by word", () => {
  test("the words in another order: 'davis karen' finds Karen Davis", () => {
    expect(ids("davis karen")).toContain("1");
  });

  test("a skipped middle name: 'jose rodriguez' finds Jose Luis Rodriguez", () => {
    expect(ids("jose rodriguez")).toEqual(["2"]);
  });

  test("punctuation left out: 'smith sons' and 'obrien' find Smith & Sons and O'Brien", () => {
    expect(ids("smith sons")).toEqual(["3"]);
    expect(ids("obrien")).toEqual(["4"]);
    expect(ids("o'brien")).toEqual(["4"]);
    expect(ids("o brien")).toEqual(["4"]);
  });

  test("accents and a skipped word together: 'maria pena' finds María José Peña", () => {
    expect(ids("maria pena")).toEqual(["5"]);
  });

  test("a word of the name and a word of the address: 'karen main' finds Karen Davis", () => {
    expect(ids("karen main")).toEqual(["1"]);
  });

  test("the customer number still finds its row, with or without the dash", () => {
    expect(ids("C-004")).toEqual(["4"]);
    expect(ids("c004")).toEqual(["4"]);
  });

  test("an exact run of text ranks above scattered words", () => {
    // "karen davis" is the name of row 1 as typed; row 6 only carries both words apart
    expect(ids("davis karen").slice(0, 2)).toEqual(["6", "1"]);
    expect(ids("karen davis")[0]).toBe("1");
  });

  test("a word nobody carries still finds nothing", () => {
    expect(ids("karen zzz")).toEqual([]);
  });

  test("punctuation alone is still searched as typed", () => {
    expect(ids("&")).toEqual(["3"]);
  });
});

describe("REQ-1217 the shared customer search ignores punctuation", () => {
  test("foldWords drops punctuation and symbols, keeps letters of any script", () => {
    expect(foldWords("  Robert O'Brien ")).toBe("robert obrien");
    expect(foldWords("Smith & Sons, LLC.")).toBe("smith sons llc");
    expect(foldWords("María-José")).toBe("mariajose");
    expect(foldWords("李 小龙")).toBe("李 小龙");
  });

  test("'obrien' finds Robert O'Brien; 'smith sons' finds Smith & Sons Roofing", () => {
    expect(customerMatchesQuery({ name: "Robert O'Brien" }, "obrien")).toBe(
      true,
    );
    expect(customerMatchesQuery({ name: "Robert O’Brien" }, "o'brien")).toBe(
      true,
    );
    expect(customerMatchesQuery({ name: "Smith & Sons Roofing" }, "smith sons"))
      .toBe(true);
    expect(customerMatchesQuery({ name: "Mary-Ann Lee" }, "mary ann")).toBe(
      true,
    );
    expect(customerMatchesQuery({ name: "Robert O'Brien" }, "oconnor")).toBe(
      false,
    );
  });

  test("an email is still found as typed", () => {
    expect(textsMatchAllWords(["ops@acme.test"], "ops@")).toBe(true);
    expect(textsMatchAllWords(["ops@acme.test"], "ops@acme.test")).toBe(true);
    expect(textsMatchAllWords(["ops@acme.test"], "sales@acme")).toBe(false);
  });

  test("the top bar's search finds the customer without the apostrophe", () => {
    const hits = searchRecords(
      {
        customers: [
          {
            id: "c-1",
            name: "Robert O'Brien",
            number: "C-001",
            seq: 1,
            createdAt: "2026-12-01T10:00:00.000Z",
          },
          {
            id: "c-2",
            name: "Karen Davis",
            number: "C-002",
            seq: 2,
            createdAt: "2026-12-01T10:00:00.000Z",
          },
        ],
        quotes: [],
        invoices: [],
        changeOrders: [],
        workOrders: [],
        // deno-lint-ignore no-explicit-any
      } as any,
      "obrien",
    );
    expect(hits.map((h) => h.label)).toEqual(["Robert O'Brien"]);
  });
});

describe("REQ-1217 the assistant's swap-customer picker uses the shared rule", () => {
  test("no hand-rolled toLowerCase().includes() over the customer's name there", () => {
    const src = read("front-end/islands/AsstChat.tsx");
    expect(src).toMatch(
      /customerPickerList \?\? \[\]\)\.filter\([\s\S]{0,400}customerMatchesQuery\(\s*c,\s*customerPickerSearch/,
    );
    expect(src).not.toMatch(/c\.name\.toLowerCase\(\)\.includes\(\s*q,?\s*\)/);
  });
});
