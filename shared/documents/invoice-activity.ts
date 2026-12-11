/**
 * REQ-1230 — "add invoice activity, they want to know if their customer viewed their email
 * (invoice)". Two pure rules, shared by the server (which records and assembles) and the tests:
 * how opens of the customer's invoice link are counted, and how an invoice's activity list is
 * put together from what the account already keeps (its outbox, the claim, its payments).
 *
 * "Opened" means the customer's BROWSER showed the invoice page (the link in the email or the
 * text). An email client merely displaying the message is not tracked: those signals are
 * unreliable (mail apps pre-load them) — the link is what proves a person looked.
 */

/** at most one counted open per hour (the quote cards' rule) */
export const OPEN_BUCKET_MS = 3_600_000;
/** inside a minute of the last one nothing is written at all (a reload, a double load) */
export const OPEN_QUIET_MS = 60_000;

/** one invoice's opens — a record of its own, owned by the invoice's account */
export interface InvoiceOpens {
  invoiceId: string;
  userId: string;
  firstAt: string;
  lastAt: string;
  /** when `count` last went up */
  countedAt: string;
  count: number;
}

/** the record after an open at `now` (epoch ms) — or null when nothing is to be written */
export function nextOpens(
  prev: InvoiceOpens | null,
  o: { invoiceId: string; userId: string; now: number },
): InvoiceOpens | null {
  const at = new Date(o.now).toISOString();
  if (!prev) {
    return {
      invoiceId: o.invoiceId,
      userId: o.userId,
      firstAt: at,
      lastAt: at,
      countedAt: at,
      count: 1,
    };
  }
  if (o.now - Date.parse(prev.lastAt) < OPEN_QUIET_MS) return null;
  const counts = o.now - Date.parse(prev.countedAt) >= OPEN_BUCKET_MS;
  return {
    ...prev,
    lastAt: at,
    ...(counts ? { countedAt: at, count: prev.count + 1 } : {}),
  };
}

export type ActivityKind =
  | "sent"
  | "reminder"
  | "receipt"
  | "not_sent"
  | "opened"
  | "not_opened"
  | "claimed"
  | "payment";

export interface ActivityEvent {
  kind: ActivityKind;
  /** when it happened (absent on "not_opened": it has not) */
  at?: string;
  channel?: "email" | "text";
  /** the address or number a message went (or was meant to go) to */
  to?: string;
  /** why a message did not go, as the outbox codes it */
  reasonCode?: string;
  /** opened: how many times (one per hour at most), and the latest */
  count?: number;
  lastAt?: string;
  method?: string;
  amountCents?: number;
  /**
   * REQ-1263 — on a "payment": the payment's own record, so its row can open
   * the payment's edit form — its id, the day/time as stored on it (`at` may
   * be the moment it was recorded instead), its reference, the processor that
   * took it, and when it was charged back (such a payment is not edited).
   */
  paymentId?: string;
  receivedAt?: string;
  reference?: string;
  processor?: string;
  reversedAt?: string;
}

/** the outbox facts the list reads */
export interface ActivityOutboxEntry {
  createdAt: string;
  channel: string;
  status: string;
  kind: string;
  to?: string;
  reasonCode?: string;
}

const MESSAGE_KIND: Record<string, ActivityKind> = {
  invoice: "sent",
  reminder: "reminder",
  receipt: "receipt",
  invoicePaid: "receipt",
};
/**
 * The statuses in which the customer has the invoice and has not finished with it (of
 * scheduled | draft | sent | viewed | claimed | paid | void). "viewed" is in the type but
 * nothing writes it; it is read here like "sent" in case something ever does.
 */
const WAITING = new Set(["sent", "viewed", "claimed"]);

/**
 * REQ-1230 REVISION 2 — a day with no time of day ("2026-12-05"): what the Record-payment form
 * sends for "received on". Read as a timestamp it would be midnight UTC — the evening before in
 * the Americas — and as a string it sorts ahead of everything timed on that same day.
 */
export function isDayOnly(at: string | undefined): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(at ?? "");
}

/**
 * When a payment happened, as exactly as its record knows: `receivedAt` when it carries a time (a
 * confirmed claim, a card payment); when it is a day only and the payment was recorded on that
 * very day, the moment it was recorded; else the day alone (a payment dated by hand).
 */
export function paymentMoment(p: { receivedAt?: string; createdAt?: string }): string | undefined {
  if (!p.receivedAt) return p.createdAt;
  if (!isDayOnly(p.receivedAt)) return p.receivedAt;
  return p.createdAt?.startsWith(p.receivedAt) ? p.createdAt : p.receivedAt;
}

/** where an event sorts: a day with no time is the end of that day (after what is timed on it) */
const sortKey = (at: string | undefined) => (isDayOnly(at) ? `${at}T23:59:59.999Z` : at ?? "");

/**
 * REQ-1242 — the one event a list shows while it is closed (a customer's page, under each
 * invoice): whether the customer opened it — "opened", or "not opened yet" while they have it
 * and never looked — else the latest thing that happened. None when nothing happened.
 */
export function activityHeadline(events: ActivityEvent[]): ActivityEvent | null {
  return events.find((e) => e.kind === "opened") ??
    events.find((e) => e.kind === "not_opened") ??
    events[events.length - 1] ??
    null;
}

/**
 * An invoice's activity, oldest first: every email and text about it (sent, or not and why),
 * the customer's first open (with the count and the latest), an open "says they paid" claim,
 * and each payment. While the customer has the invoice and never opened it, the list ends with
 * "not opened yet".
 */
export function buildInvoiceActivity(input: {
  invoice: {
    status?: string;
    paymentIntent?: { method?: string; amount?: number; claimedAt?: string } | null;
  };
  outbox: ActivityOutboxEntry[];
  opens: InvoiceOpens | null;
  payments: {
    id?: string;
    receivedAt?: string;
    createdAt?: string;
    amount: number;
    method?: string;
    reference?: string;
    processor?: string;
    reversedAt?: string;
  }[];
}): ActivityEvent[] {
  const { invoice, outbox, opens, payments } = input;
  const events: ActivityEvent[] = [];
  for (const m of outbox) {
    const kind = MESSAGE_KIND[m.kind];
    if (!kind) continue;
    const channel = m.channel === "text" ? "text" : "email";
    events.push({
      kind: m.status === "sent" ? kind : "not_sent",
      at: m.createdAt,
      channel,
      ...(m.to ? { to: m.to } : {}),
      ...(m.status !== "sent" && m.reasonCode ? { reasonCode: m.reasonCode } : {}),
    });
  }
  if (opens) {
    events.push({ kind: "opened", at: opens.firstAt, count: opens.count, lastAt: opens.lastAt });
  }
  const claim = invoice.status === "claimed" ? invoice.paymentIntent : null;
  if (claim?.claimedAt) {
    events.push({
      kind: "claimed",
      at: claim.claimedAt,
      ...(claim.method ? { method: claim.method } : {}),
      ...(typeof claim.amount === "number" ? { amountCents: claim.amount } : {}),
    });
  }
  for (const p of payments) {
    events.push({
      kind: "payment",
      at: paymentMoment(p),
      amountCents: p.amount,
      ...(p.method ? { method: p.method } : {}),
      // REQ-1263: the payment itself, for its row's Edit
      ...(p.id ? { paymentId: p.id } : {}),
      ...(p.id && p.receivedAt ? { receivedAt: p.receivedAt } : {}),
      ...(p.id && p.reference ? { reference: p.reference } : {}),
      ...(p.id && p.processor ? { processor: p.processor } : {}),
      ...(p.id && p.reversedAt ? { reversedAt: p.reversedAt } : {}),
    });
  }
  events.sort((a, b) => sortKey(a.at).localeCompare(sortKey(b.at)));
  if (!opens && WAITING.has(invoice.status ?? "")) events.push({ kind: "not_opened" });
  return events;
}
