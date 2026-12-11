/**
 * REQ-1269 — a conversation can be renamed. Pure rules for the two lists that show conversations:
 * the assistant's thread list (the name lives on the thread record, PUT /agents/conversations/:id)
 * and the Communications inbox (a number that is not a customer's gets a name on OUR thread record,
 * PUT /communications/threads/:id — the phone company never sees it; a customer's thread reads the
 * customer's name and points to the customer's own Edit).
 */
import { THREAD_NAME_MAX } from "../../shared/quote-flow/thread-title.ts";

export { THREAD_NAME_MAX };

/** the name box's error key, or null; blank is fine (it clears the name) */
export function threadNameError(typed: string): string | null {
  return typed.trim().length > THREAD_NAME_MAX
    ? "asstThreads.rename.tooLong"
    : null;
}

/** a Communications thread's title: the customer's name, else the name given to it, else the number */
export function commsThreadTitle(
  th: {
    peer: string;
    name?: string | null;
    customerId?: string | null;
    customerName?: string | null;
  },
  formatPhone: (peer: string) => string,
): string {
  const customer = th.customerId ? (th.customerName ?? "").trim() : "";
  return customer || (th.name ?? "").trim() || formatPhone(th.peer);
}

/** a customer's thread: its Edit is the customer's own (the page opens with the form); else null */
export function commsThreadEditHref(
  th: { customerId?: string | null },
): string | null {
  return th.customerId
    ? `/customers/${encodeURIComponent(th.customerId)}?edit=1`
    : null;
}
