/**
 * REQ-1233 — the client's issue sheet, 12/7/26: "is not taking the dates of the days of services";
 * asked why: "Porque queremos agregar multiples dias de mowing y no nos deja." Add task took one
 * day, or a run of days in a row as ONE task. The same service on several SEPARATE days is one
 * task per day: here, the days the office sent — valid, each once, in order, 31 at most.
 */
import { assertEquals } from "#std/assert";
import { MAX_TASK_DAYS, taskDaysFrom } from "./mod.ts";

Deno.test("REQ-1233 the days of a service: in order, each once", () => {
  assertEquals(
    taskDaysFrom(["2026-12-24", "2026-12-10", "2026-12-17", "2026-12-10"]),
    { ok: true, dates: ["2026-12-10", "2026-12-17", "2026-12-24"] },
  );
  assertEquals(taskDaysFrom(["2026-12-10"]), {
    ok: true,
    dates: ["2026-12-10"],
  });
});

Deno.test("REQ-1233 no days, or something that is not a list of days, is refused by name", () => {
  for (const v of [undefined, null, "", [], "2026-12-10", {}, 3]) {
    const r = taskDaysFrom(v);
    assertEquals(
      [r.ok, !r.ok && r.code],
      [false, "no_days"],
      JSON.stringify(v),
    );
  }
  for (
    const v of [
      ["2026-12-10", "12/17/2026"],
      ["2026-02-30"],
      ["2026-12-10", 5],
      [""],
    ]
  ) {
    const r = taskDaysFrom(v);
    assertEquals(
      [r.ok, !r.ok && r.code],
      [false, "bad_dates"],
      JSON.stringify(v),
    );
  }
});

Deno.test("REQ-1233 31 days at a time is the most; a repeated day does not count twice", () => {
  const day = (n: number) =>
    new Date(Date.UTC(2026, 11, 1) + n * 86_400_000).toISOString().slice(0, 10);
  const full = Array.from({ length: MAX_TASK_DAYS }, (_, i) => day(i));
  assertEquals(MAX_TASK_DAYS, 31);
  assertEquals(taskDaysFrom(full), { ok: true, dates: full });
  assertEquals(taskDaysFrom([...full, full[0], full[3]]), {
    ok: true,
    dates: full,
  });
  const r = taskDaysFrom([...full, day(MAX_TASK_DAYS)]);
  assertEquals([r.ok, !r.ok && r.code], [false, "too_many_days"]);
});
