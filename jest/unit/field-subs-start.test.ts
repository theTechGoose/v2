/**
 * REQ-1234 — the client's issue sheet, 12/7/26: "is not taking the dates of the days of services."
 *
 * Reproduced on /field/subscriptions → New repeat visit: the form opens on today (Thursday
 * 2026-12-10) with Thursday ticked. Moving "First visit" to Monday 2026-12-14 left Thursday
 * ticked, so the first visit fell on Thursday the 17th — the picked date was not taken.
 * `onStartDate` kept whatever weekday was already there
 * (`days: f.days.length ? f.days : [weekdayOf(v)]`).
 *
 * Now the automatic weekday / day of the month follows the first visit's date until the office
 * picks days by hand; and when the picked days do not include that date, the form says which day
 * the first visit really is. The rules: front-end/lib/field-subs-start.ts (a mirror of the
 * backend's schedule, backend/src/field/domain/business/schedule/mod.ts).
 */
import * as fs from "fs";
import * as path from "path";
import {
  firstVisit,
  longWeekday,
  type StartPicks,
  withStartDate,
} from "../../front-end/lib/field-subs-start";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
const island = read("front-end/islands/FieldSubscriptionsPage.tsx");

/** the form as it opens on Thursday 2026-12-10 */
const fresh = (over: Partial<StartPicks> = {}): StartPicks => ({
  cadence: "1",
  startDate: "2026-12-10",
  days: [4],
  daysOfMonth: [10],
  month: 12,
  daysPicked: false,
  domPicked: false,
  ...over,
});

describe("REQ-1234 a repeat visit takes the date picked for its first visit", () => {
  test("REQ-1234 the reproduction: First visit moved to Monday Dec 14 → Monday is the weekday, the 14th the day of the month", () => {
    const f = withStartDate(fresh(), "2026-12-14");
    expect(f.startDate).toBe("2026-12-14");
    expect(f.days).toEqual([1]);
    expect(f.daysOfMonth).toEqual([14]);
    expect(f.month).toBe(12);
    expect(firstVisit(f)).toBe("2026-12-14");
  });

  test("REQ-1234 another month: the annual month follows too", () => {
    const f = withStartDate(fresh({ cadence: "annual" }), "2027-03-05");
    expect([f.daysOfMonth, f.month]).toEqual([[5], 3]);
    expect(firstVisit(f)).toBe("2027-03-05");
  });

  test("REQ-1234 days picked by hand are kept when the date moves — weekdays and days of the month each on their own", () => {
    const f = withStartDate(
      fresh({ days: [2, 4], daysPicked: true }),
      "2026-12-14",
    );
    expect(f.days).toEqual([2, 4]);
    expect(f.daysOfMonth).toEqual([14]); // never touched: still automatic
    const m = withStartDate(
      fresh({ cadence: "monthly", daysOfMonth: [1, 15], domPicked: true }),
      "2026-12-14",
    );
    expect(m.daysOfMonth).toEqual([1, 15]);
    expect(m.days).toEqual([1]);
  });

  test("REQ-1234 a blank or half-typed date changes the date only — the days stay", () => {
    for (const v of ["", "2026-1", "2026-02-30"]) {
      const f = withStartDate(fresh(), v);
      expect([f.startDate, f.days, f.daysOfMonth, f.month]).toEqual([
        v,
        [4],
        [10],
        12,
      ]);
      expect(firstVisit(f)).toBeNull();
    }
  });

  test("REQ-1234 the first visit is the first picked day on or after the date — as the server schedules it", () => {
    // weekly, Tue + Thu, from Monday the 14th → Tuesday the 15th
    expect(
      firstVisit(fresh({ startDate: "2026-12-14", days: [2, 4] })),
    ).toBe("2026-12-15");
    // every 2 weeks counts whole Monday-based weeks from the start's week: from Friday the 11th,
    // Thursday of that same week is behind it, the next week is skipped → Thursday the 24th
    expect(
      firstVisit(fresh({ cadence: "2", startDate: "2026-12-11", days: [4] })),
    ).toBe("2026-12-24");
    // monthly on the 5th, from Dec 14 → Jan 5; the 31st in February is its last day
    expect(
      firstVisit(
        fresh({
          cadence: "monthly",
          startDate: "2026-12-14",
          daysOfMonth: [5],
        }),
      ),
    ).toBe("2027-01-05");
    expect(
      firstVisit(
        fresh({
          cadence: "monthly",
          startDate: "2027-02-01",
          daysOfMonth: [31],
        }),
      ),
    ).toBe("2027-02-28");
    // annual in March on the 5th, from Dec 14 → next March
    expect(
      firstVisit(
        fresh({
          cadence: "annual",
          startDate: "2026-12-14",
          month: 3,
          daysOfMonth: [5],
        }),
      ),
    ).toBe("2027-03-05");
    // nothing picked: no first visit to name
    expect(firstVisit(fresh({ days: [] }))).toBeNull();
  });

  test("REQ-1234 the form says the real first visit in both languages", () => {
    for (const d of [en, es]) {
      expect(d["field.subs.firstVisitOn"]).toContain("{day}");
    }
    expect(es["field.subs.firstVisitOn"]).not.toBe(
      en["field.subs.firstVisitOn"],
    );
    expect(longWeekday("2026-12-17", "en")).toBe("Thursday, December 17");
    expect(longWeekday("2026-12-17", "es")).toBe("jueves, 17 de diciembre");
  });

  test("REQ-1234 the island uses the rule, marks hand-picked days, and shows the first visit", () => {
    expect(island).toContain("withStartDate(");
    expect(island).toContain('data-cy="subs-first-visit"');
    expect(island).toMatch(/daysPicked: true/);
    expect(island).toMatch(/domPicked: true/);
    // the old rule is gone
    expect(island).not.toContain("f.days.length ? f.days : [weekdayOf(v)]");
  });
});
