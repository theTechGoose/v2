/**
 * REQ-924 / REQ-1240 — the order of the Customers left bar, shared by the page that draws it and the
 * server that answers which customer `/customers` opens (GET /clients/first): most overdue first,
 * then most owed, then by name. One rule, so the customer that opens is always the list's first row.
 */
export interface NavOrderCard {
  id: string;
  name: string;
  balanceCents: number;
  overdueCents?: number;
}

/** 0: something is overdue · 1: owes, none of it overdue · 2: owes nothing */
export function navRank(c: NavOrderCard): 0 | 1 | 2 {
  if (Math.max(0, c.overdueCents ?? 0) > 0) return 0;
  if (Math.max(0, c.balanceCents) > 0) return 1;
  return 2;
}

/** the amount the row is ranked by: the overdue part, else the balance, else 0 */
export function navAmountCents(c: NavOrderCard): number {
  const overdue = Math.max(0, c.overdueCents ?? 0);
  if (overdue > 0) return overdue;
  return Math.max(0, c.balanceCents);
}

export function compareForNav(a: NavOrderCard, b: NavOrderCard): number {
  return navRank(a) - navRank(b) ||
    navAmountCents(b) - navAmountCents(a) ||
    a.name.localeCompare(b.name);
}

/** the left bar's first customer, or null for an empty roster */
export function firstForNav<T extends NavOrderCard>(
  cards: readonly T[],
): T | null {
  let first: T | null = null;
  for (const c of cards) {
    if (!first || compareForNav(c, first) < 0) first = c;
  }
  return first;
}
