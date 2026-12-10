/**
 * REQ-1224 — the worker's assignment digest. Pure.
 *
 * Every assignment a person makes collects into ONE pending record per worker; it goes out as one
 * text and one email once the office has been quiet for DIGEST_QUIET_MS after the last assignment,
 * and never later than DIGEST_MAX_WAIT_MS after the first. At send time only the tasks that are
 * still the worker's, still open and not in the past are named.
 */
import { type Lang, t, tn } from "@core/i18n/mod.ts";
import { shortDate } from "@field/domain/business/notices/mod.ts";
import { lastDayOf, onTask } from "@field/domain/business/job-span/mod.ts";
import type { FieldTask } from "@field/dto/field.ts";

/** the quiet period: the digest waits this long after the LAST assignment to the worker */
export const DIGEST_QUIET_MS = 2 * 60_000;
/** the cap: never later than this after the FIRST assignment, however steady the trickle */
export const DIGEST_MAX_WAIT_MS = 10 * 60_000;
/** how many tasks a text names before "+N more" (the email names them all) */
export const DIGEST_SMS_ITEMS = 3;

/** one worker's pending digest — owned: it carries the account's `userId` */
export interface PendingDigest {
  userId: string;
  workerId: string;
  /** in the order they were assigned, each once */
  taskIds: string[];
  /** ISO instants of the first and the last assignment */
  firstAt: string;
  lastAt: string;
}

export interface DigestItem {
  /** the service's name */
  type: string;
  customer: string;
  /** YYYY-MM-DD — the task's (first) day */
  date: string;
}

/** adds one assignment to the worker's pending digest (a new one when there is none) */
export function collect(
  p: PendingDigest | null,
  a: { userId: string; workerId: string; taskId: string; at: Date },
): PendingDigest {
  const at = a.at.toISOString();
  if (!p) {
    return {
      userId: a.userId,
      workerId: a.workerId,
      taskIds: [a.taskId],
      firstAt: at,
      lastAt: at,
    };
  }
  return {
    ...p,
    taskIds: p.taskIds.includes(a.taskId)
      ? p.taskIds
      : [...p.taskIds, a.taskId],
    lastAt: at,
  };
}

/** when it goes: the quiet period after the last assignment, capped from the first (epoch ms) */
export function dueAt(p: PendingDigest): number {
  return Math.min(
    Date.parse(p.lastAt) + DIGEST_QUIET_MS,
    Date.parse(p.firstAt) + DIGEST_MAX_WAIT_MS,
  );
}

export const isDue = (p: PendingDigest, now: Date): boolean =>
  now.getTime() >= dueAt(p);

/**
 * is the task still news for this worker: the account's, not deleted, open ("assigned"), the worker
 * on it (lead or crew), and not over — a job of several days still running counts
 */
export function stillAssigned(
  task: FieldTask | null | undefined,
  p: { userId: string; workerId: string },
  today: string,
): boolean {
  return !!task && task.userId === p.userId && !task.deleted &&
    task.status === "assigned" && onTask(p.workerId, task) &&
    lastDayOf(task) >= today;
}

/** who is on the task now and was not before — everyone on a new task (`before` null) */
export function newcomers(
  before: Pick<FieldTask, "workerId" | "crewIds"> | null | undefined,
  after: Pick<FieldTask, "workerId" | "crewIds">,
): string[] {
  const now = [...new Set([after.workerId, ...(after.crewIds ?? [])])].filter(
    Boolean,
  );
  return before ? now.filter((id) => !onTask(id, before)) : now;
}

/** soonest first, then by service */
const ordered = (items: DigestItem[]) =>
  [...items].sort((a, b) =>
    a.date.localeCompare(b.date) || a.type.localeCompare(b.type)
  );

const itemLine = (lang: Lang, i: DigestItem) =>
  t(lang, "field.digest.item", {
    type: i.type,
    customer: i.customer,
    date: shortDate(i.date, lang),
  });

/** the text: "3 new tasks from A2Z: Mowing for Ana (Dec 10); … +2 more. Open: <link>" */
export function digestText(
  lang: Lang,
  v: { business: string; items: DigestItem[]; link: string },
): string {
  const all = ordered(v.items);
  const shown = all.slice(0, DIGEST_SMS_ITEMS).map((i) => itemLine(lang, i));
  const more = all.length - shown.length;
  const list = shown.join("; ") +
    (more > 0 ? ` … ${t(lang, "field.digest.more", { n: more })}` : "");
  return tn(lang, "field.digest.sms", all.length, {
    business: v.business,
    list,
    link: v.link,
  });
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** the email: a subject with the count and the business; every task listed; a button to the worker's page */
export function digestEmail(
  lang: Lang,
  v: { business: string; worker: string; items: DigestItem[]; link: string },
): { subject: string; html: string } {
  const all = ordered(v.items);
  const subject = tn(lang, "field.digest.subject", all.length, {
    business: v.business,
  });
  const rows = all.map((i) =>
    `<li style="margin:0 0 6px">${esc(itemLine(lang, i))}</li>`
  )
    .join("");
  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2a1c">`,
    `<p style="margin:0 0 12px">${
      esc(
        t(lang, "field.digest.hello", { name: v.worker, business: v.business }),
      )
    }</p>`,
    `<ul style="margin:0 0 16px;padding-left:20px">${rows}</ul>`,
    `<p style="margin:0"><a href="${
      esc(v.link)
    }" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#519843;color:#fff;text-decoration:none;font-weight:700">${
      esc(t(lang, "field.digest.open"))
    }</a></p>`,
    `</div>`,
  ].join("");
  return { subject, html };
}
