/**
 * REQ-1233 — the client's issue sheet, 12/7/26: "is not taking the dates of the days of services";
 * asked why: "Porque queremos agregar multiples dias de mowing y no nos deja."
 *
 * /field/tasks → Add task took a first day and a last day: one day, or a run of days in a row as
 * ONE task. Mowing on Dec 10, Dec 17 and Dec 24 could not be entered. The form now has "More
 * days": every picked day is its own task. Here: the form's pure rules (front-end/lib/
 * field-task-days.ts), the words in both languages, and the island's wiring.
 */
import * as fs from "fs";
import * as path from "path";
import {
  addedDaysNotice,
  MAX_TASK_DAYS,
  taskDays,
  taskDaysProblem,
  withDay,
  withoutDay,
} from "../../front-end/lib/field-task-days";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
const island = read("front-end/islands/FieldTasksPage.tsx");
const client = read("front-end/clients/field.ts");

describe("REQ-1233 the same service on several separate days is one task per day", () => {
  test("REQ-1233 a picked day joins the list in order, once; a blank or a half-typed date does not", () => {
    expect(withDay([], "2026-12-17")).toEqual(["2026-12-17"]);
    expect(withDay(["2026-12-24"], "2026-12-17")).toEqual([
      "2026-12-17",
      "2026-12-24",
    ]);
    expect(withDay(["2026-12-17"], "2026-12-17")).toEqual(["2026-12-17"]);
    expect(withDay(["2026-12-17"], "")).toEqual(["2026-12-17"]);
    expect(withDay(["2026-12-17"], "0002-12-24x")).toEqual(["2026-12-17"]);
    expect(withDay(["2026-12-17"], "2026-02-30")).toEqual(["2026-12-17"]);
  });

  test("REQ-1233 a day is taken off the list without touching the others", () => {
    const days = ["2026-12-17", "2026-12-24"];
    expect(withoutDay(days, "2026-12-17")).toEqual(["2026-12-24"]);
    expect(withoutDay(days, "2026-12-31")).toEqual(days);
    expect(days).toEqual(["2026-12-17", "2026-12-24"]);
  });

  test("REQ-1233 the days Save makes tasks for: the first day and every more day, in order, each once — a day picked but not yet added counts", () => {
    expect(taskDays("2026-12-10", [], "")).toEqual(["2026-12-10"]);
    expect(taskDays("2026-12-10", ["2026-12-24", "2026-12-17"], "")).toEqual([
      "2026-12-10",
      "2026-12-17",
      "2026-12-24",
    ]);
    // the first day picked again under More days is still one task
    expect(taskDays("2026-12-10", ["2026-12-10", "2026-12-17"], "")).toEqual([
      "2026-12-10",
      "2026-12-17",
    ]);
    // typed in the box, Add day never pressed
    expect(taskDays("2026-12-10", ["2026-12-17"], "2026-12-03")).toEqual([
      "2026-12-03",
      "2026-12-10",
      "2026-12-17",
    ]);
  });

  test("REQ-1233 31 days at a time is the most, said in words", () => {
    const day = (n: number) =>
      new Date(Date.UTC(2026, 11, 1) + n * 86_400_000).toISOString().slice(
        0,
        10,
      );
    const full = Array.from({ length: MAX_TASK_DAYS }, (_, i) => day(i));
    expect(MAX_TASK_DAYS).toBe(31);
    expect(taskDaysProblem(full)).toBeNull();
    expect(taskDaysProblem([...full, day(40)])).toEqual({
      key: "field.tk.tooManyDays",
      vars: { max: "31" },
    });
  });

  test("REQ-1233 after Save the flash counts the tasks and names their days; the list stays on the viewed day when it is one of them, else moves to the first", () => {
    const days = ["2026-12-10", "2026-12-17", "2026-12-24"];
    expect(addedDaysNotice(days, "2026-12-17", "en")).toEqual({
      goTo: null,
      key: "field.tk.addedDays",
      vars: { n: "3", days: "Thu, Dec 10 · Thu, Dec 17 · Thu, Dec 24" },
    });
    expect(addedDaysNotice(days, "2026-12-09", "en").goTo).toBe("2026-12-10");
    expect(addedDaysNotice(days, "2026-12-09", "es").vars.n).toBe("3");
  });

  test("REQ-1233 the words exist in English and Spanish, with their blanks", () => {
    for (
      const k of [
        "field.tk.moreDays",
        "field.tk.moreDaysAdd",
        "field.tk.moreDaysHint",
        "field.tk.moreDaysCount",
        "field.tk.moreDaysRemove",
        "field.tk.lastDayOff",
        "field.tk.tooManyDays",
        "field.tk.addedDays",
      ]
    ) {
      expect(en[k]).toBeTruthy();
      expect(es[k]).toBeTruthy();
      expect(es[k]).not.toBe(en[k]);
    }
    for (const d of [en, es]) {
      expect(d["field.tk.moreDaysCount"]).toContain("{n}");
      expect(d["field.tk.moreDaysCount"]).toContain("{days}");
      expect(d["field.tk.addedDays"]).toContain("{n}");
      expect(d["field.tk.addedDays"]).toContain("{days}");
      expect(d["field.tk.tooManyDays"]).toContain("{max}");
      expect(d["field.tk.moreDaysRemove"]).toContain("{day}");
    }
    // the dictionaries' tail stays where REQ-920 pins it
    expect(Object.keys(en).pop()!.startsWith("comms.a2p.")).toBe(true);
    expect(Object.keys(es).pop()!.startsWith("comms.a2p.")).toBe(true);
  });

  test("REQ-1233 the Add task form has the More days picker and posts the days in one request", () => {
    for (
      const cy of [
        "tk-add-more-date",
        "tk-add-more",
        "tk-add-day",
        "tk-add-day-remove",
        "tk-add-days-count",
      ]
    ) {
      expect(island).toContain(`data-cy="${cy}"`);
    }
    expect(island).toContain("fieldClient.createTasksOnDays(");
    expect(client).toMatch(
      /createTasksOnDays:[\s\S]{0,200}"\/field\/tasks\/days"/,
    );
  });
});
