/**
 * REQ-1233 — the same service on several SEPARATE days (the client's sheet, 12/7/26: "queremos
 * agregar multiples dias de mowing y no nos deja"). /field/tasks → Add task has "More days":
 * every picked day is its own task. The form's pure rules; the backend's are
 * backend/src/field/domain/business/task-days/mod.ts.
 */
import { fmtDay } from "./field.ts";
import type { Lang } from "./lang.ts";

/** the most days one Save makes tasks for (the backend refuses more) */
export const MAX_TASK_DAYS = 31;

/** a real calendar day, YYYY-MM-DD */
function isDay(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const at = Date.parse(`${iso}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === iso;
}

/** the list with `day` in it — in order, once; a blank or a half-typed date changes nothing */
export function withDay(days: readonly string[], day: string): string[] {
  if (!isDay(day) || days.includes(day)) return [...days];
  return [...days, day].sort();
}

/** the list without `day` */
export function withoutDay(days: readonly string[], day: string): string[] {
  return days.filter((d) => d !== day);
}

/**
 * the days Save makes a task for: the first day, every more day, and a day typed in the box but
 * not yet added — in order, each once
 */
export function taskDays(
  first: string,
  more: readonly string[],
  pending: string,
): string[] {
  return withDay(withDay(more.filter(isDay), first), pending);
}

/** why these days cannot be saved — null when they can */
export function taskDaysProblem(
  days: readonly string[],
): null | { key: "field.tk.tooManyDays"; vars: { max: string } } {
  return days.length > MAX_TASK_DAYS
    ? { key: "field.tk.tooManyDays", vars: { max: String(MAX_TASK_DAYS) } }
    : null;
}

/** "Thu, Dec 10 · Thu, Dec 17 · Thu, Dec 24"; past six days the rest are counted ("+3") */
export function dayList(days: readonly string[], lang: Lang): string {
  const shown = days.slice(0, 6).map((d) => fmtDay(d, lang));
  if (days.length > shown.length) shown.push(`+${days.length - shown.length}`);
  return shown.join(" · ");
}

/**
 * what Save does once the tasks are made: the flash counts them and names their days; the list
 * stays on the viewed day when it is one of them, else moves to the first (as REQ-526 does for one)
 */
export function addedDaysNotice(
  days: readonly string[],
  viewedDate: string,
  lang: Lang,
): { goTo: string | null; key: string; vars: Record<string, string> } {
  return {
    goTo: days.includes(viewedDate) ? null : days[0] ?? null,
    key: "field.tk.addedDays",
    vars: { n: String(days.length), days: dayList(days, lang) },
  };
}
