/**
 * Thread title (UX-14) — the assistant thread list names each conversation
 * by what it is about: "«jobName» · «customerName»", never a wall of
 * "Nueva conversación" rows.
 *
 * Pure logic, no side effects. The fallback strings mirror the dictionaries'
 * asstThreads.newConversation (lang/en.json / lang/es.json) — keep in sync.
 */

export interface ThreadTitleParts {
  /** REQ-1269: the name the person gave the thread — wins over everything */
  name?: string | null;
  jobName?: string | null;
  customerName?: string | null;
  title?: string | null;
}

/** REQ-1269: the longest name a person can give a conversation */
export const THREAD_NAME_MAX = 80;

const NEW_CONVERSATION: Record<"en" | "es", string> = {
  en: "New conversation",
  es: "Nueva conversación",
};

function part(value: string | null | undefined): string | undefined {
  const v = (value ?? "").trim();
  return v.length > 0 ? v : undefined;
}

/**
 *   job + customer → "«jobName» · «customerName»"
 *   customer only  → customerName; job only → jobName
 *   neither        → title when present, else the localized fallback.
 */
export function threadTitle(
  parts: ThreadTitleParts,
  lang: "en" | "es",
): string {
  return threadLabel(parts) ?? NEW_CONVERSATION[lang];
}

/**
 * REQ-447 (demo-loop cycle 3, p8-pair10-d / m14): the thread's literal
 * label — its name (job, then "· customer"), else its stored conversation
 * title — or undefined when it has none and the caller shows its own
 * "New conversation". The list (`threadTitle`) and the chat header
 * (`deriveChatHeader`) both read this, so a thread with messages but no
 * quote is titled the same in both places.
 */
export function threadLabel(parts: ThreadTitleParts): string | undefined {
  // REQ-1269: a name the person gave the thread comes first
  return part(parts.name) ?? threadName(parts) ?? part(parts.title);
}

/**
 * REQ-385 (demo-loop cycle 2, m6): the thread's name from its job and its
 * customer — the job name, then "· customer" appended — or undefined when it
 * has neither. The chat header (`deriveChatHeader`) and the list
 * (`threadTitle`) both name a thread through this, so the title only ever
 * grows; it never swaps the job for the customer.
 */
export function threadName(
  parts: Pick<ThreadTitleParts, "jobName" | "customerName">,
): string | undefined {
  const job = part(parts.jobName);
  const customer = part(parts.customerName);
  if (job && customer) return `${job} · ${customer}`;
  return job ?? customer;
}
