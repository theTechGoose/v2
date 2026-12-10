import { Context, Controller, type ExecutionContext, Get, Param } from "#danet/core";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { InvoiceOpensStore } from "@paperwork/domain/data/invoice-opens-store/mod.ts";
import { OutboxStore } from "@communication/domain/data/outbox-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { ForbiddenError, NotFoundError } from "@core/data/repository/mod.ts";
import { buildInvoiceActivity } from "#documents/invoice-activity.ts";

/**
 * REQ-1230 — GET /invoices/:id/activity: what happened on one of the account's invoices, oldest
 * first — each email and text about it (sent, or not and why), when the customer opened its
 * link and how often, an open "says they paid", each payment. The owner's own invoices only
 * (another account's, or a missing one → 404).
 */
@Controller("invoices")
export class InvoiceActivityController {
  constructor(
    private invoices: InvoiceStore,
    private payments: PaymentStore,
    private opens: InvoiceOpensStore,
    private outbox: OutboxStore,
    private users: UserStore,
    private sessions: SessionStore,
  ) {}

  @Get(":id/activity")
  async activity(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    let invoice;
    try {
      invoice = await this.invoices.getOwned(id, user.id);
    } catch (e) {
      if (e instanceof NotFoundError || e instanceof ForbiddenError) {
        return ctx.json({ ok: false, reason: "not_found" }, 404);
      }
      throw e;
    }
    const [sent, opens, payments] = await Promise.all([
      // the account's latest 1000 messages (the outbox's own cap) — this invoice's among them
      this.outbox.listByUser(user.id, { limit: 1000 }).catch(() => []),
      this.opens.get(id).catch(() => null),
      this.payments.listByInvoice(id, user.id).catch(() => []),
    ]);
    const events = buildInvoiceActivity({
      invoice,
      outbox: sent.filter((m) => m.docId === id),
      // a record that is somehow not this account's is not shown
      opens: opens && opens.userId === user.id ? opens : null,
      payments,
    });
    return { invoiceId: id, events };
  }
}
