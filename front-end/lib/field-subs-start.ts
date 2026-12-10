/**
 * REQ-1234 — a repeat visit takes the date picked for its first visit (the client's sheet,
 * 12/7/26: "is not taking the dates of the days of services"). The New repeat visit form opened
 * on today with today's weekday ticked; moving "First visit" left that weekday ticked, so the
 * first visit fell on another day than the one picked.
 *
 * The automatic weekday / day of the month (and the annual month) follow the first visit's date
 * until the office picks days by hand. `firstVisit` is the day the first visit really falls on —
 * a mirror of the backend's `isDue` (backend/src/field/domain/business/schedule/mod.ts). Pure.
 */

export interface StartPicks {
  /** the cadence <select>'s value: an interval in weeks, monthly or annual */
  cadence: "1" | "2" | "3" | "4" | "monthly" | "annual";
  startDate: string;
  /** weekdays, 0 = Sunday */
  days: number[];
  daysOfMonth: number[];
  /** annual: the month, 1–12 */
  month: number;
  /** the weekdays were ticked by hand, or saved with the visit — they no longer follow the date */
  daysPicked: boolean;
  /** the same for the days of the month and the annual month */
  domPicked: boolean;
}

const DAY_MS = 86_400_000;
const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** a real calendar day, YYYY-MM-DD */
function isDay(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const ms = at(iso);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === iso;
}

const dayNum = (iso: string) => Math.round(at(iso) / DAY_MS);
const weekday = (iso: string) => new Date(at(iso)).getUTCDay();
/** Monday-based week number, as the backend counts "every N weeks" */
const weekNum = (iso: string) =>
  Math.floor((dayNum(iso) - ((weekday(iso) + 6) % 7)) / 7);

/**
 * the form after "First visit" changed to `v`: the date always; the days it was showing only
 * while they are still the automatic ones. A blank or half-typed date changes the date alone.
 */
export function withStartDate<T extends StartPicks>(f: T, v: string): T {
  if (!isDay(v)) return { ...f, startDate: v };
  return {
    ...f,
    startDate: v,
    days: f.daysPicked && f.days.length ? f.days : [weekday(v)],
    ...(f.domPicked && f.daysOfMonth.length
      ? {}
      : {
        daysOfMonth: [Number(v.slice(8, 10))],
        month: Number(v.slice(5, 7)),
      }),
  };
}

/** is a visit due on `date`? — the backend's rule, for the form's picks */
function isDue(f: StartPicks, date: string): boolean {
  if (date < f.startDate) return false;
  const month = Number(date.slice(5, 7));
  if (f.cadence === "annual" && month !== f.month) return false;
  if (f.cadence === "monthly" || f.cadence === "annual") {
    const last = new Date(Date.UTC(Number(date.slice(0, 4)), month, 0))
      .getUTCDate();
    const day = Number(date.slice(8, 10));
    return f.daysOfMonth.some((wanted) => day === Math.min(wanted, last));
  }
  if (!f.days.includes(weekday(date))) return false;
  return (weekNum(date) - weekNum(f.startDate)) % Number(f.cadence) === 0;
}

/**
 * the day the first visit falls on: the first due day on or after the first-visit date — null
 * when the date is not one yet or no day is picked
 */
export function firstVisit(f: StartPicks): string | null {
  if (!isDay(f.startDate)) return null;
  const from = at(f.startDate);
  for (let i = 0; i < 800; i++) { // an annual visit is at most a year and a month away
    const d = new Date(from + i * DAY_MS).toISOString().slice(0, 10);
    if (isDue(f, d)) return d;
  }
  return null;
}

/** "Thursday, December 17" / "jueves, 17 de diciembre" */
export function longWeekday(iso: string, lang: "en" | "es"): string {
  return new Date(at(iso)).toLocaleDateString(
    lang === "es" ? "es-MX" : "en-US",
    { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" },
  );
}
