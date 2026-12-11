import { Injectable } from "#danet/core";
import { getKv, readMany } from "@core/data/kv/mod.ts";
import { type InvoiceOpens, nextOpens } from "#documents/invoice-activity.ts";

const PREFIX = "invoice_opens"; // ["invoice_opens", invoiceId] → InvoiceOpens (carries its userId)

/**
 * REQ-1230 — when the customer opened an invoice's link: one small record per invoice, owned by
 * the invoice's account (`userId`, so the account wipe takes it), keyed by the invoice — a read
 * is one KV get, never a scan. Kept apart from the invoice record on purpose: the customer's
 * page writes it, and a write from the public page must never race an owner's edit of the
 * invoice itself.
 */
@Injectable()
export class InvoiceOpensStore {
  async get(invoiceId: string): Promise<InvoiceOpens | null> {
    const kv = await getKv();
    return (await kv.get<InvoiceOpens>([PREFIX, invoiceId])).value;
  }

  /** REQ-1242: several invoices' records at once (a customer's page) — batched gets, never a scan */
  async getMany(invoiceIds: string[]): Promise<Map<string, InvoiceOpens>> {
    const kv = await getKv();
    const recs = await readMany<InvoiceOpens>(kv, invoiceIds.map((id) => [PREFIX, id]));
    const out = new Map<string, InvoiceOpens>();
    recs.forEach((rec, i) => {
      if (rec) out.set(invoiceIds[i], rec);
    });
    return out;
  }

  /**
   * An open at `now`. Resolves what was written — `first` when it is the invoice's first open —
   * or `counted: false` when the rule wrote nothing (a reload inside a minute) or another open
   * won the write (the record is then already right).
   */
  async record(
    o: { invoiceId: string; userId: string; now: number },
  ): Promise<{ counted: boolean; first: boolean; opens: InvoiceOpens | null }> {
    const kv = await getKv();
    const entry = await kv.get<InvoiceOpens>([PREFIX, o.invoiceId]);
    const next = nextOpens(entry.value, o);
    if (!next) return { counted: false, first: false, opens: entry.value };
    const res = await kv.atomic().check(entry).set([PREFIX, o.invoiceId], next).commit();
    if (!res.ok) return { counted: false, first: false, opens: entry.value };
    return { counted: true, first: entry.value === null, opens: next };
  }
}
