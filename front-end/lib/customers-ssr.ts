/**
 * REQ-1240 REVISION (2026-12-15): what the customers routes read on the page
 * server — in process on Deno Deploy (`ssrBackendGetAuthed`), where an HTTP
 * read of `BACKEND_URL` reaches nothing. Read through the HTTP client they
 * failed on production and the routes swallowed it: `/customers` drew the
 * "New customer" view instead of opening the first customer, and a customer's
 * page was titled "Customers".
 */
import { ssrBackendGetAuthed } from "./backend-fetch.ts";

/**
 * The customer `/customers` opens (GET /clients/first, the left bar's first).
 * `{ id }`: open her page; `{ id: null }`: the account has no customer yet;
 * `null`: the roster could not be read (the route draws the home, whose left
 * bar says so — never a broken redirect).
 */
export async function firstCustomer(
  sessionId: string | undefined,
): Promise<{ id: string | null } | null> {
  if (!sessionId) return null;
  const res = await ssrBackendGetAuthed<{ id?: unknown }>(
    "/clients/first",
    sessionId,
  ).catch(() => null);
  if (!res?.ok || !res.data) return null;
  const id = res.data.id;
  if (id === null) return { id: null };
  return typeof id === "string" && id.length > 0 ? { id } : null;
}

/** A customer's name for her page's tab title and the search's "In <name>"; "" when it cannot be read. */
export async function customerName(
  id: string,
  sessionId: string | undefined,
): Promise<string> {
  if (!sessionId) return "";
  const res = await ssrBackendGetAuthed<{ name?: unknown }>(
    `/customers/${encodeURIComponent(id)}`,
    sessionId,
  ).catch(() => null);
  const name = res?.ok ? res.data?.name : undefined;
  return typeof name === "string" ? name : "";
}
