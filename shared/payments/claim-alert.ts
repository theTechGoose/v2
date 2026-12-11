/**
 * REQ-1227 — "Venmo, Zelle, or Check, they want confirmation if they paid." When a customer
 * says they paid (the "I sent it" on the invoice link), the owner is told by text and email.
 * This is the rule for WHEN: the claim route is open to anyone holding the invoice link, so it
 * must never be a way to text the owner over and over.
 *
 *  - no open claim on the invoice (it is not `claimed`) → told. Only the owner can close a claim
 *    (confirm it, or "Didn't get it"), so this is at most one alert per answer of theirs.
 *  - the open claim sent again unchanged (a double tap, a reload) → not told again.
 *  - the open claim changed (another method, another reference) → told again, but at most once
 *    per quiet window. The app's bell always shows the latest claim.
 */
export const CLAIM_ALERT_QUIET_MS = 10 * 60_000;

/** the invoice as it stood before this claim */
export interface ClaimAlertBefore {
  status?: string;
  paymentIntent?: { method?: string; amount?: number; reference?: string } | null;
  /** when the owner was last told about a claim on it */
  claimAlertedAt?: string | null;
}

export function claimAlertDue(o: {
  before: ClaimAlertBefore;
  claim: { method: string; amountCents: number; reference?: string };
  /** epoch ms */
  now: number;
}): boolean {
  const { before, claim } = o;
  if (before.status !== "claimed") return true;
  const open = before.paymentIntent;
  const same = !!open && open.method === claim.method &&
    open.amount === claim.amountCents &&
    (open.reference ?? "") === (claim.reference ?? "");
  if (same) return false;
  const alerted = before.claimAlertedAt ? Date.parse(before.claimAlertedAt) : NaN;
  if (!Number.isFinite(alerted)) return true;
  return o.now - alerted >= CLAIM_ALERT_QUIET_MS;
}
