/**
 * REQ-1233 — the same service on several SEPARATE days (the client's sheet, 12/7/26: "queremos
 * agregar multiples dias de mowing y no nos deja"). Not a job of several days in a row (REQ-785,
 * ONE task with a last day): here every day is its own one-off task, done and billed on its own.
 * This is the list of days the office sent, made safe. Pure.
 */
import { isValidDate } from "@field/domain/business/schedule/mod.ts";

/** the most days one request makes tasks for */
export const MAX_TASK_DAYS = 31;

export type TaskDaysResult =
  | { ok: true; dates: string[] }
  | {
    ok: false;
    error: string;
    code: "no_days" | "bad_dates" | "too_many_days";
  };

/** the days, each a real YYYY-MM-DD, each once, first to last — or what is wrong with them */
export function taskDaysFrom(v: unknown): TaskDaysResult {
  if (!Array.isArray(v) || v.length === 0) {
    return { ok: false, error: "dates required", code: "no_days" };
  }
  if (!v.every((d) => isValidDate(d))) {
    return {
      ok: false,
      error: "every date must be YYYY-MM-DD",
      code: "bad_dates",
    };
  }
  const dates = [...new Set(v as string[])].sort();
  if (dates.length > MAX_TASK_DAYS) {
    return {
      ok: false,
      error: `at most ${MAX_TASK_DAYS} days at a time`,
      code: "too_many_days",
    };
  }
  return { ok: true, dates };
}
