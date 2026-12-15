/**
 * REQ-1283 — Raphael (2026-12-15): "can you make it so that if a reference number is entered twice
 * for a payment it rejects and shows a pop up that that payment already exists".
 *
 * The server's half of the rule (#documents/payment-reference.ts is the pure half): read the
 * account's payments, find the one that already carries the entered number, and say enough about
 * it for the pop-up — amount, method, day, invoice number, customer. No stored index: the read is
 * the one the Payments page makes, so payments recorded before the rule count from the first day.
 *
 * `recordOnce` is how a payment is written under the rule: check, then write, with a KV lock per
 * (account, reference number) held across the two, so two requests carrying the same number at the
 * same moment cannot both pass the check. The lock's key and record carry the account's `userId`.
 *
 * Module functions, taking the stores: the payment controller, ConfirmPayment and the recorders
 * all hold these three already (and Danet routes every method of a controller class).
 */
import { getKv } from "@core/data/kv/mod.ts";
import type { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import type { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import type { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { customerOnDocument } from "@paperwork/domain/business/doc-render/mod.ts";
import type { Invoice } from "@paperwork/dto/invoice.ts";
import {
  type DuplicatePayment,
  findDuplicateReference,
  referenceKey,
} from "#documents/payment-reference.ts";

export interface ReferenceStores {
  payments: PaymentStore;
  invoices: InvoiceStore;
  customers: CustomerStore;
}

/** a reference a person entered, and what the rule needs to know around it */
export interface ReferenceEntry {
  reference?: string;
  /** how the payment was made, as it is stored ("check", "zelle", …) */
  method: string;
  /** the customer of the invoice the payment is for, when it has one */
  customerId?: string;
  /** the payment being corrected — it is not its own duplicate */
  paymentId?: string;
}

/** the payment of this account that already carries the entry's reference number, or null */
export async function findDuplicatePayment(
  s: ReferenceStores,
  userId: string,
  entry: ReferenceEntry,
): Promise<DuplicatePayment | null> {
  const key = referenceKey(entry.reference);
  if (!key) return null;
  const same = (await s.payments.listByUserAll(userId)) // charged-back ones too: they still exist
    .filter((p) =>
      p.id !== entry.paymentId && referenceKey(p.reference) === key
    )
    .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  if (!same.length) return null;
  // the invoices of the few that share the number: whose payment each one is
  const invoices = new Map<string, Invoice | null>();
  for (const id of new Set(same.map((p) => p.invoiceId))) {
    invoices.set(id, await s.invoices.getOwned(id, userId).catch(() => null));
  }
  const hit = findDuplicateReference(
    {
      id: entry.paymentId,
      reference: entry.reference,
      method: entry.method,
      customerId: entry.customerId,
    },
    same.map((p) => ({
      id: p.id,
      reference: p.reference,
      method: p.method,
      customerId: invoices.get(p.invoiceId)?.customerId,
    })),
  );
  if (!hit) return null;
  const p = same.find((x) => x.id === hit.id)!;
  const invoice = invoices.get(p.invoiceId) ?? null;
  const live = invoice?.customerId
    ? await s.customers.getOwned(invoice.customerId, userId).catch(() =>
      undefined
    )
    : undefined;
  const onBill = invoice ? customerOnDocument(invoice, live) : live;
  const customerName = (onBill?.name ?? onBill?.businessName)?.trim();
  return {
    paymentId: p.id,
    invoiceId: p.invoiceId,
    ...(invoice?.number ? { invoiceNumber: invoice.number } : {}),
    ...(customerName ? { customerName } : {}),
    amountCents: p.amount,
    method: p.method,
    receivedAt: p.receivedAt,
    reference: p.reference ?? "",
    ...(p.reversedAt ? { reversed: true } : {}),
  };
}

/** what `recordOnce` answers: the payment that already has the number, or what the write made */
export type Once<T> =
  | { duplicate: DuplicatePayment; value?: undefined }
  | { duplicate?: undefined; value: T };

/**
 * Write a payment under the rule: when the entry's reference number is already on a payment the
 * write never runs and that payment is answered; else `write` runs and its result is. An entry
 * with no reference number (blank, a note, or a correction that leaves the reference alone —
 * hand in `reference: undefined`) is simply written.
 */
export async function recordOnce<T>(
  s: ReferenceStores,
  userId: string,
  entry: ReferenceEntry,
  write: () => Promise<T>,
): Promise<Once<T>> {
  const key = referenceKey(entry.reference);
  if (!key) return { value: await write() };
  const release = await lock(userId, key);
  try {
    const duplicate = await findDuplicatePayment(s, userId, entry);
    if (duplicate) return { duplicate };
    return { value: await write() };
  } finally {
    await release();
  }
}

const LOCK = "payment_reference_lock";
/** a holder that died mid-write: its lock is taken over after this long */
const LOCK_STALE_MS = 30_000;
/** a writer never waits longer than this for another's lock — it then goes ahead without one */
const LOCK_WAIT_MS = 5_000;
const LOCK_POLL_MS = 25;

interface ReferenceLock {
  userId: string;
  token: string;
  at: number;
}

/** takes the (account, number) lock, waiting out another holder; answers how to give it back */
async function lock(userId: string, key: string): Promise<() => Promise<void>> {
  const none = () => Promise.resolve();
  try {
    const kv = await getKv();
    const k = [LOCK, userId, key.slice(0, 200)]; // a KV key part has a size limit
    const token = crypto.randomUUID();
    const giveUp = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      const cur = await kv.get<ReferenceLock>(k);
      if (!cur.value || Date.now() - cur.value.at > LOCK_STALE_MS) {
        const mine: ReferenceLock = { userId, token, at: Date.now() };
        const took = await kv.atomic().check(cur).set(k, mine, {
          expireIn: LOCK_STALE_MS,
        }).commit();
        if (took.ok) {
          return async () => {
            try {
              const held = await kv.get<ReferenceLock>(k);
              if (held.value?.token === token) {
                await kv.atomic().check(held).delete(k).commit();
              }
            } catch { /* it expires on its own */ }
          };
        }
      }
      if (Date.now() >= giveUp) {
        console.warn(
          `[payments] reference lock for account ${userId} still held after ${LOCK_WAIT_MS} ms — going ahead without it`,
        );
        return none;
      }
      await new Promise((r) => setTimeout(r, LOCK_POLL_MS));
    }
  } catch (e) {
    // a payment is never refused because the lock could not be taken
    console.warn(`[payments] reference lock failed: ${(e as Error).message}`);
    return none;
  }
}
