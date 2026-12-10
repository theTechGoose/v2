import { Injectable } from "#danet/core";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import {
  balanceDue,
  openInvoiceStatus,
} from "@paperwork/domain/business/invoice-balance/mod.ts"; // REQ-1215
import { MarkInvoicePaid } from "@paperwork/domain/coordinators/mark-invoice-paid/mod.ts";
import { invoiceBalance } from "#documents/versions.ts";
import { paidMethodsOf } from "#documents/paid-how.ts"; // REQ-928

export interface InvoiceBalanceResult {
  invoiceId: string;
  /** Invoice total. INTEGER CENTS (audit1 #3). */
  amount: number;
  /** Sum of payments. INTEGER CENTS. */
  paidTotal: number;
  /** Outstanding balance. INTEGER CENTS — `amount - paidTotal`. */
  balance: number;
  /** REQ-202: payments beyond the amount, flagged rather than hidden. */
  overpaidCents: number;
  status: string;
}

/**
 * ComputeInvoiceBalance — single source of truth for an invoice's paid state.
 *
 * Sums all payments tied to the invoice and projects the lifecycle:
 *   - balance > 0 → status "pending" while part-paid, paidAt cleared
 *     (REQ-1215: nothing paid → back to "sent"; draft/scheduled/claimed/void
 *     keep theirs — `openInvoiceStatus`)
 *   - balance ≤ 0 → status "paid", paidAt = latest payment receivedAt
 *
 * Trigger after every payment create/update/delete so the invoice DTO stays
 * consistent with the payment ledger.
 */
@Injectable()
export class ComputeInvoiceBalance {
  constructor(
    private invoices: InvoiceStore,
    private payments: PaymentStore,
    private markPaid: MarkInvoicePaid,
  ) {}

  async run(
    invoiceId: string,
    userId: string,
    /** REQ-1215: `notify: false` — a correction (PUT / DELETE /payments/:id)
     *  messages nobody: no PAID invoice when the edit closes the balance. */
    opts: { notify?: boolean } = {},
  ): Promise<InvoiceBalanceResult> {
    const invoice = await this.invoices.getOwned(invoiceId, userId);
    const payments = await this.payments.listByInvoice(invoiceId, userId);
    const paidTotal = payments.reduce((sum, p) => sum + (p.amount ?? 0), 0);
    const amount = invoice.amount ?? 0;
    const balance = balanceDue(invoice, paidTotal);
    const { overpaidCents } = invoiceBalance(amount, paidTotal);
    const closed = balance <= 0 && amount > 0;
    const desiredStatus = closed
      ? "paid"
      : openInvoiceStatus(invoice.status, paidTotal);
    const desiredPaidAt = closed ? latestReceivedAt(payments) : undefined;
    // REQ-928: how it was paid, recorded beside when
    const desiredMethods = closed ? paidMethodsOf(payments) : null;
    const methodsChanged = JSON.stringify(invoice.paidMethods ?? null) !==
      JSON.stringify(desiredMethods);

    const statusChanged = invoice.status !== desiredStatus;
    const paidAtChanged = (invoice.paidAt ?? undefined) !== desiredPaidAt;
    const paidChanged = (invoice.paidCents ?? 0) !== paidTotal ||
      (invoice.overpaidCents ?? 0) !== overpaidCents;
    if (statusChanged || paidAtChanged || paidChanged || methodsChanged) {
      await this.invoices.update(invoiceId, userId, {
        status: desiredStatus,
        // `null` clears a stale paidAt when the bill reopens (undefined is "leave it")
        paidAt: desiredPaidAt ?? (null as unknown as undefined),
        paidCents: paidTotal,
        overpaidCents: overpaidCents > 0 ? overpaidCents : null,
        paidMethods: desiredMethods,
      });
    }
    // REQ-020 (NW-29): the moment the balance closes, the customer gets the
    // invoice stamped PAID — once per flip, never on a re-run of an
    // already-paid invoice.
    if (
      desiredStatus === "paid" && invoice.status !== "paid" &&
      opts.notify !== false
    ) {
      await this.markPaid.run(userId, invoiceId);
    }

    return {
      invoiceId,
      amount,
      paidTotal,
      balance,
      overpaidCents,
      status: desiredStatus,
    };
  }
}

function latestReceivedAt(
  payments: { receivedAt: string }[],
): string | undefined {
  if (payments.length === 0) return undefined;
  return payments.map((p) => p.receivedAt).sort().at(-1);
}
