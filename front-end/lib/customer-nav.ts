/**
 * REQ-924 — the sidebar's Customers context: on /customers and /customers/<id> the sidebar rests on a
 * list of the customers instead of the root (Back returns to it). Pure: which pages rest there, the
 * open customer, and the rows — most overdue first, then most owed, then by name — with the kind of
 * status line each shows ("$X overdue", "Owes $X", the repeat visit's schedule, "Paid up"). The
 * island words the line in the live language.
 */

import { compareForNav } from "../../shared/customers/nav-order.ts"; // REQ-1240: one order rule

/** the sidebar path that means "the Customers context" (not a folder of NAV) */
export const CUSTOMERS_CONTEXT = "@customers";

/** /customers rests as "customers"; a customer's page as "customer:<id>" */
export function isCustomersPage(active: string | undefined): boolean {
  return active === "customers" || (active?.startsWith("customer:") ?? false);
}

export function activeCustomerId(active: string | undefined): string | null {
  return active?.startsWith("customer:")
    ? active.slice("customer:".length) || null
    : null;
}

export type CustomerNavTone = "late" | "owes" | "rec" | "paid";

export interface CustomerNavRow {
  id: string;
  name: string;
  initials: string;
  href: string;
  tone: CustomerNavTone;
  /** late: the overdue part; owes: the balance; else 0 */
  amountCents: number;
  /** rec: the active repeat visit's schedule */
  schedule?: { en: string; es: string };
  /** REQ-390: set when another row has the same name — "C-002" / "···0177" / the email */
  tag?: string;
}

export interface NavCard {
  id: string;
  name: string;
  balanceCents: number;
  overdueCents?: number;
  /** what tells two customers of one name apart (REQ-390) */
  number?: string | null;
  phoneNumber?: string | null;
  email?: string | null;
}
export interface NavSub {
  active: boolean;
  schedule: { en: string; es: string };
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "•";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/**
 * REQ-390 (demo-loop cycle 2, M18) — two customers with the same name ("Bob" and "Bob") must not
 * look the same in a list. For every customer whose accent- and case-folded name another one
 * shares, the short tag that tells them apart: the customer's number ("C-002"), else the phone's
 * last four ("···0177"), else the email. A name nobody shares gets nothing.
 */
export function sameNameTags(
  cards: ReadonlyArray<
    Pick<NavCard, "id" | "name" | "number" | "phoneNumber" | "email">
  >,
): Map<string, string> {
  const fold = (s: string | null | undefined) =>
    (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ")
      .trim().toLowerCase();
  const seen = new Map<string, number>();
  for (const c of cards) {
    const k = fold(c.name);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const out = new Map<string, string>();
  for (const c of cards) {
    if ((seen.get(fold(c.name)) ?? 0) < 2) continue;
    const digits = (c.phoneNumber ?? "").replace(/\D/g, "");
    const tag = c.number?.trim() ||
      (digits.length >= 4 ? `···${digits.slice(-4)}` : "") ||
      (c.email ?? "").trim();
    if (tag) out.set(c.id, tag);
  }
  return out;
}

export function customerNavRows(
  cards: readonly NavCard[],
  subsByCustomer: ReadonlyMap<string, readonly NavSub[]> = new Map(),
): CustomerNavRow[] {
  const tags = sameNameTags(cards); // REQ-390
  return [...cards]
    .sort(compareForNav)
    .map((c): CustomerNavRow => {
      const overdue = Math.max(0, c.overdueCents ?? 0);
      const owed = Math.max(0, c.balanceCents);
      const live = (subsByCustomer.get(c.id) ?? []).find((s) => s.active);
      const base = {
        id: c.id,
        name: c.name,
        initials: initialsOf(c.name),
        href: `/customers/${encodeURIComponent(c.id)}`,
        ...(tags.has(c.id) ? { tag: tags.get(c.id) } : {}),
      };
      if (overdue > 0) return { ...base, tone: "late", amountCents: overdue };
      if (owed > 0) return { ...base, tone: "owes", amountCents: owed };
      if (live) {
        return {
          ...base,
          tone: "rec",
          amountCents: 0,
          schedule: live.schedule,
        };
      }
      return { ...base, tone: "paid", amountCents: 0 };
    });
}

/** whole dollars under $1,000, else thousands with one decimal: $980, $4.5k, $12k */
export function shortMoney(cents: number): string {
  const d = Math.round(Math.max(0, cents) / 100);
  if (d < 1000) return `$${d}`;
  const k = d / 1000;
  const s = k >= 10 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, "");
  return `$${s}k`;
}
