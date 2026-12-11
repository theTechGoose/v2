/**
 * REQ-1240 — Customers opens the customer page: there is no board of cards. Pure: where `/customers`
 * (and its alias `/clients`) goes for a query — a customer's page (`?open=<id>`, the old card links),
 * the customer form in the new view (`?new=1`), or the roster's first customer in the left bar's
 * order (the server answers which: GET /clients/first, shared/customers/nav-order.ts) — and the
 * one-line message a page leaves for the next one ("<name> deleted").
 */
export type CustomersEntry =
  /** go to this customer's page */
  | { kind: "page"; href: string }
  /** the customer form, in the new view */
  | { kind: "new" }
  /** read the roster: its first customer's page, or the empty state */
  | { kind: "roster" };

export function customersEntry(
  search: string | URLSearchParams | null | undefined,
): CustomersEntry {
  const q = typeof search === "string" || search == null
    ? new URLSearchParams(search ?? "")
    : search;
  const open = q.get("open");
  if (open) return { kind: "page", href: customerHref(open) };
  if (q.get("new") === "1") return { kind: "new" };
  return { kind: "roster" };
}

export function customerHref(id: string): string {
  return `/customers/${encodeURIComponent(id)}`;
}

/** a message for the next customer page to say once (a deleted customer's page is gone) */
const FLASH_KEY = "pm:customers-flash";
export function putFlash(text: string): void {
  try {
    globalThis.sessionStorage?.setItem(FLASH_KEY, text);
  } catch { /* storage off — the next page simply says nothing */ }
}
export function takeFlash(): string | null {
  try {
    const text = globalThis.sessionStorage?.getItem(FLASH_KEY) ?? null;
    if (text) globalThis.sessionStorage?.removeItem(FLASH_KEY);
    return text;
  } catch {
    return null;
  }
}
