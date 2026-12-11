/**
 * REQ-1275 — a payment from an earlier month stays on the Payments page.
 * Seen on production 2026-12-11: an account with 16 payments (Aug–Nov) read
 * "Nothing's landed yet … No payments logged yet" in December, because the
 * page listed only this month's payments — so an older payment could not be
 * found or edited there, and the "Last 12 weeks" chart was always empty
 * before this month. (Part of REQ-1243: every payment can be edited.)
 */
import * as fs from "fs";
import * as path from "path";
import {
  EARLIER_PAGE,
  earlierPage,
  landedByMonth,
} from "../../front-end/lib/payments-sections";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const pay = (id: string, receivedAt: string, status = "landed") => ({
  id,
  receivedAt,
  status,
});

describe("REQ-1275 which landed payments are this month's and which are earlier", () => {
  const now = new Date(2026, 11, 11, 15, 0, 0); // 11 Dec 2026, local

  test("this month's stay under Just landed; every older one is Earlier — none is dropped", () => {
    const all = [
      pay("a", "2026-12-10"),
      pay("b", "2026-12-01"),
      pay("c", "2026-11-30"),
      pay("d", "2026-08-02"),
      pay("e", "2025-12-25"),
    ];
    const { month, earlier } = landedByMonth(all, now);
    expect(month.map((p) => p.id)).toEqual(["a", "b"]);
    expect(earlier.map((p) => p.id)).toEqual(["c", "d", "e"]);
    expect(month.length + earlier.length).toBe(all.length);
  });

  test("a payment dated the 1st is this month's whatever the clock's zone (a bare day is that day)", () => {
    const { month, earlier } = landedByMonth([pay("first", "2026-12-01")], now);
    expect(month.map((p) => p.id)).toEqual(["first"]);
    expect(earlier).toEqual([]);
  });

  test("a full timestamp is read on the local calendar", () => {
    const localNov30 = new Date(2026, 10, 30, 23, 30, 0).toISOString();
    const localDec1 = new Date(2026, 11, 1, 0, 30, 0).toISOString();
    const { month, earlier } = landedByMonth(
      [pay("dec", localDec1), pay("nov", localNov30)],
      now,
    );
    expect(month.map((p) => p.id)).toEqual(["dec"]);
    expect(earlier.map((p) => p.id)).toEqual(["nov"]);
  });

  test("a charged-back payment is in neither (it has its own section); a later-dated one counts as this month's", () => {
    const { month, earlier } = landedByMonth(
      [pay("cb", "2026-11-02", "reversed"), pay("next", "2027-01-03")],
      now,
    );
    expect(month.map((p) => p.id)).toEqual(["next"]);
    expect(earlier).toEqual([]);
  });

  test("a payment with an unreadable day is still listed (Earlier), never lost", () => {
    const { month, earlier } = landedByMonth([pay("odd", "not-a-day")], now);
    expect(month).toEqual([]);
    expect(earlier.map((p) => p.id)).toEqual(["odd"]);
  });

  test("the order given is kept (the page sorts newest first)", () => {
    const { earlier } = landedByMonth(
      [pay("n1", "2026-11-20"), pay("n2", "2026-10-20"), pay("n3", "2026-09-20")],
      now,
    );
    expect(earlier.map((p) => p.id)).toEqual(["n1", "n2", "n3"]);
  });
});

describe("REQ-1275 a long history shows a page at a time", () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ id: `p${i}` }));

  test("the first page, and how many are left", () => {
    expect(EARLIER_PAGE).toBe(50);
    const first = earlierPage(many, EARLIER_PAGE);
    expect(first.rows.length).toBe(50);
    expect(first.rows[0].id).toBe("p0");
    expect(first.more).toBe(70);
  });

  test("showing more reaches the end; a short list has nothing more", () => {
    expect(earlierPage(many, 150)).toEqual({ rows: many, more: 0 });
    expect(earlierPage(many.slice(0, 3), EARLIER_PAGE).more).toBe(0);
  });
});

describe("REQ-1275 the Payments page lists them", () => {
  const page = read("front-end/islands/PaymentsPage.tsx");

  test("the page takes both lists from the one rule", () => {
    expect(page).toMatch(/landedByMonth\(\s*enriched,\s*now\s*\)/);
    expect(page).not.toMatch(/new Date\(p\.receivedAt\) >= monthCutoff/);
  });

  test("an Earlier section of rows, each with the row's Edit, and a Show more", () => {
    expect(page).toContain('data-cy="payments-earlier-track"');
    expect(page).toContain('"paymentsPage.track.earlier"');
    expect(page).toContain('data-cy="payments-earlier-more"');
    const section = page.slice(page.indexOf('data-cy="payments-earlier-track"'));
    expect(section.slice(0, 900)).toMatch(/<LandedRow[\s\S]{0,400}onEdit=\{setEditing\}/);
  });

  test("with older payments on the books the empty line no longer says none were ever logged", () => {
    expect(page).toContain('"paymentsPage.track.landedEmptyMonth"');
  });

  test("the 12-week chart reads the older payments too", () => {
    expect(page).toMatch(/<PSideFlow[\s\S]{0,120}\.\.\.earlier/);
  });

  test("both languages have the words", () => {
    const en = JSON.parse(read("lang/en.json"));
    const es = JSON.parse(read("lang/es.json"));
    expect(en["paymentsPage.track.earlier"]).toBe("Earlier");
    expect(es["paymentsPage.track.earlier"]).toBe("Anteriores");
    expect(en["paymentsPage.track.earlierMore"]).toContain("{n}");
    expect(es["paymentsPage.track.earlierMore"]).toContain("{n}");
    expect(en["paymentsPage.track.landedEmptyMonth"]).toMatch(/this month/i);
    expect(es["paymentsPage.track.landedEmptyMonth"]).toMatch(/este mes/i);
  });
});

describe("REQ-1275 a payment's row reads as a row (seen in the story's screenshots)", () => {
  const page = read("front-end/islands/PaymentsPage.tsx");
  const css = read("front-end/static/payments.css");
  const rule = (sel: string) => {
    const i = css.indexOf(`\n${sel} {`);
    return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
  };

  test("payment rows are one full-width column, in Earlier and in Just landed", () => {
    expect(page.match(/class="qdone qdone--pay"/g)?.length).toBe(2);
    expect(rule(".qdone--pay")).toMatch(/grid-template-columns:\s*1fr;/);
  });

  test("the row's second line has a style of its own (it had none: default 16px text)", () => {
    expect(rule(".qdone__sub")).toMatch(/font-size:\s*12(\.5)?px/);
    expect(rule(".qdone__sub")).toMatch(/color:/);
  });

  test("on a phone the buttons go under the text, in a row, tall enough to tap", () => {
    const phone = css.slice(css.indexOf("/* REQ-1275: phone"));
    expect(phone).toMatch(/@media \(max-width: 640px\)/);
    expect(phone).toMatch(/\.qdone--pay \.pcard__row-acts \{[^}]*grid-column:\s*1 \/ -1;/);
    expect(phone).toMatch(/\.qdone--pay \.pcard__cb-btn \{[^}]*min-height:\s*34px;/);
  });
});

describe("REQ-1275 with older payments on the books the page says nothing false", () => {
  const page = read("front-end/islands/PaymentsPage.tsx");
  const en = JSON.parse(read("lang/en.json"));
  const es = JSON.parse(read("lang/es.json"));

  test("average days to pay counts every landed payment (its tile reads 'across landed payments')", () => {
    expect(page).toMatch(/const daysToPay = \[\.\.\.landed, \.\.\.earlier\]\.flatMap\(/);
  });

  test("the hero says this month is empty — not that nothing ever landed", () => {
    expect(page).toMatch(/hasEarlier=\{earlier\.length > 0\}/);
    expect(page).toContain('"paymentsPage.hero.freshTitlePreMonth"');
    expect(page).toContain('"paymentsPage.hero.freshSubMonth"');
    expect(en["paymentsPage.hero.freshTitlePreMonth"]).toMatch(/this month/i);
    expect(es["paymentsPage.hero.freshTitlePreMonth"]).toMatch(/este mes/i);
    expect(en["paymentsPage.hero.freshSubMonth"]).toMatch(/earlier payments/i);
    expect(es["paymentsPage.hero.freshSubMonth"]).toMatch(/pagos anteriores/i);
  });

  test("Top payors this month, when empty, says so about the month", () => {
    const payors = page.slice(page.indexOf("function PSideTopPayors("), page.indexOf("function PSideMix("));
    expect(payors).toMatch(/hasEarlier\s*\?\s*"paymentsPage\.mix\.empty"\s*:\s*"paymentsPage\.payors\.empty"/);
  });
});

