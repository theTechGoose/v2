import { ForbiddenError, NotFoundError } from "@core/data/repository/mod.ts"; // REQ-926
import { ChargebackPayment } from "@paperwork/domain/coordinators/chargeback-payment/mod.ts"; // REQ-926
import { parseFeeCents } from "@paperwork/domain/business/chargeback/mod.ts"; // REQ-926
import {
  Body,
  Context,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import {
  parseCreatePayment,
  parseUpdatePayment,
} from "@paperwork/dto/payment.ts";
import type { Payment, PaymentMethod } from "@paperwork/dto/payment.ts";
import { SquareCheckoutStore } from "@paperwork/domain/data/square-checkout-store/mod.ts"; // REQ-1215
import {
  type PaymentProcessor,
  paymentProcessor,
  refusePaymentChange,
  refusePaymentDelete,
} from "#documents/payment-edit.ts"; // REQ-1215
import { ComputeInvoiceBalance } from "@paperwork/domain/coordinators/compute-invoice-balance/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { overpaymentCheck } from "#documents/overpayment.ts"; // REQ-551
import {
  duplicateReferenceBody,
  referenceKey,
} from "#documents/payment-reference.ts"; // REQ-1283
import { recordOnce } from "@paperwork/domain/coordinators/duplicate-reference/mod.ts"; // REQ-1283
import {
  exportDateOf,
  exportRangeSuffix,
  filterByDateRange,
  parseExportRange,
  paymentExportCsv,
} from "#documents/exports.ts"; // REQ-795
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { EventBus } from "@core/business/events/mod.ts";
import { paymentRecordedEvent } from "@paperwork/domain/business/owner-activity/mod.ts"; // REQ-566

/** REQ-551: the over-the-balance acknowledgement is a request flag, never a
 *  stored field (same shape as REQ-233's over-billing `override`). */
function takeOverride(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as { override?: unknown };
  const override = b.override === true;
  delete b.override;
  return override;
}

/** REQ-551 (demo-loop cycle 4, B2): a payment above what the invoice still
 *  owes is a 409 `overpayment` unless the request says `override: true`
 *  (REQ-202 then flags it on the invoice); above 10x the invoice it is a
 *  422 `overpayment_limit` either way. `excludePaymentId` leaves out the
 *  payment being edited. Null when the payment may be recorded. A free
 *  function: Danet routes every controller method, so no undecorated ones. */
async function refuseOverpayment(
  payments: PaymentStore,
  invoice: { id: string; amount?: number },
  userId: string,
  paymentCents: number,
  override: boolean,
  excludePaymentId?: string,
): Promise<{ status: 409 | 422; body: Record<string, unknown> } | null> {
  const paidCents = (await payments.listByInvoice(invoice.id, userId))
    .filter((p) => p.id !== excludePaymentId)
    .reduce((sum, p) => sum + (p.amount ?? 0), 0);
  const check = overpaymentCheck({
    paymentCents,
    amountCents: invoice.amount,
    paidCents,
  });
  if (check.kind === "refuse") {
    return {
      status: 422,
      body: {
        ok: false,
        error: "overpayment_limit",
        reason: "overpayment_limit",
        amountCents: invoice.amount ?? 0,
        balanceCents: check.balanceCents,
        limitCents: check.limitCents,
        message: "Payment is more than 10 times the invoice.",
      },
    };
  }
  if (check.kind === "over" && !override) {
    return {
      status: 409,
      body: {
        ok: false,
        error: "overpayment",
        reason: "overpayment",
        balanceCents: check.balanceCents,
        overCents: check.overCents,
        message:
          "Payment is more than the balance owed; resend with override: true to record it.",
      },
    };
  }
  return null;
}

/** REQ-1215: the processor that moved this payment — its stamp, a Stripe
 *  intent id, or (older Square payments) a paid Square checkout on its
 *  invoice whose payment id is its reference. A module function: Danet
 *  routes every method of a controller class. */
async function processorOf(
  squareCheckouts: SquareCheckoutStore,
  p: Payment,
  userId: string,
): Promise<PaymentProcessor | null> {
  const known = paymentProcessor(p);
  if (known) return known;
  if (p.method !== "card" || !p.reference) return null;
  const checkouts = await squareCheckouts.listByInvoice(p.invoiceId)
    .catch(() => []);
  return checkouts.some((c) =>
      c.userId === userId && c.paymentId === p.reference
    )
    ? "square"
    : null;
}

/** REQ-926: the JSON body when one was sent, {} when none. */
async function optionalJsonBody(ctx: ExecutionContext): Promise<unknown> {
  const raw = await ctx.req.text().catch(() => "");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** REQ-926: another owner's / a missing payment → 404 (a module function:
 *  Danet routes every method of a controller class). */
async function ownedOr404<T>(
  ctx: ExecutionContext,
  run: () => Promise<T>,
): Promise<T | Response> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof NotFoundError || e instanceof ForbiddenError) {
      return ctx.json({ ok: false, reason: "not_found" }, 404);
    }
    throw e;
  }
}

@Controller("payments")
export class PaymentController {
  constructor(
    private store: PaymentStore,
    private invoices: InvoiceStore,
    private balances: ComputeInvoiceBalance,
    private users: UserStore,
    private sessions: SessionStore,
    private customers: CustomerStore,
    private bus: EventBus,
    private chargeback: ChargebackPayment, // REQ-926
    private squareCheckouts: SquareCheckoutStore, // REQ-1215
  ) {}

  @Post()
  async create(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const override = takeOverride(body); // REQ-551
    const dto = parseCreatePayment(body);
    // REQ-1228: a card fee is RecordCardPayment's alone — never from a body
    for (const k of ["surchargeCents", "surchargePercentTenths"]) {
      delete (dto as unknown as Record<string, unknown>)[k];
    }
    const invoice = await this.invoices.getOwned(dto.invoiceId, user.id);
    // REQ-1283: a reference number already on a payment is refused — "that
    // payment already exists" — before the overpayment question is asked.
    // The check and the write run under the number's lock.
    const out = await recordOnce(
      {
        payments: this.store,
        invoices: this.invoices,
        customers: this.customers,
      },
      user.id,
      {
        reference: dto.reference,
        method: dto.method,
        customerId: invoice.customerId,
      },
      async () => {
        const refused = await refuseOverpayment(
          this.store,
          invoice,
          user.id,
          dto.amount,
          override,
        );
        return refused
          ? { refused }
          : { created: await this.store.create(user.id, dto) };
      },
    );
    if (out.duplicate) {
      return ctx.json(duplicateReferenceBody(out.duplicate), 409);
    }
    if (out.value.refused) {
      return ctx.json(out.value.refused.body, out.value.refused.status);
    }
    const created = out.value.created;
    await this.balances.run(dto.invoiceId, user.id);
    // REQ-566 (cycle 4, m11): money the owner recorded is activity — the
    // dashboard's "What we handled today" feed says so.
    const customerName = invoice.customerId
      ? await this.customers.getOwned(invoice.customerId, user.id)
        .then((c) => c.name || undefined, () => undefined)
      : undefined;
    await this.bus.emit(paymentRecordedEvent(user.id, created, customerName));
    return created;
  }

  @Get()
  async list(
    @Context() ctx: ExecutionContext,
    @Query("method") method?: string,
    @Query("invoiceId") invoiceId?: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    if (invoiceId) return await this.store.listByInvoice(invoiceId, user.id);
    if (method) {
      return await this.store.listByUserAndMethod(
        user.id,
        method as PaymentMethod,
      );
    }
    // REQ-926: the whole list carries charged-back payments, stamped (the
    // /payments page's Charged back track); the per-invoice read does not.
    return await this.store.listByUserAll(user.id);
  }

  /**
   * REQ-795 (Reports): every recorded payment as CSV — received day, invoice,
   * customer, method, amount, reference — optionally only those received in
   * `?from`…`?to` (inclusive ISO days). Declared before `:id`.
   */
  @Get("export.csv")
  async exportCsv(
    @Context() ctx: ExecutionContext,
    @Query("from") fromQ?: string,
    @Query("to") toQ?: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const range = parseExportRange(fromQ, toQ);
    if ("field" in range) {
      return ctx.json(
        { ok: false, reason: "invalid", field: range.field },
        400,
      );
    }
    const [payments, invoices, customers] = await Promise.all([
      this.store.listByUser(user.id),
      this.invoices.listByUser(user.id),
      this.customers.listByUser(user.id),
    ]);
    const invoiceById = new Map(invoices.map((i) => [i.id, i]));
    const customerById = new Map(customers.map((c) => [c.id, c]));
    const rows = filterByDateRange(
      payments,
      (p) => exportDateOf("payments", p),
      range.from,
      range.to,
    ).sort((a, b) => (a.receivedAt ?? "").localeCompare(b.receivedAt ?? ""));
    const csv = paymentExportCsv(rows, {
      invoiceOf: (p) => invoiceById.get(p.invoiceId),
      customerOf: (id) => customerById.get(id),
    });
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="payments${
          exportRangeSuffix(range)
        }.csv"`,
      },
    });
  }

  /**
   * REQ-926: POST /payments/:id/chargeback { feeCents?, reason? } — the
   * payment is kept and stamped, the same invoice reopens, a fee > 0 joins
   * it as its own line. 409 `already_reversed`; not the owner's → 404.
   */
  @Post(":id/chargeback")
  async chargebackPayment(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    // a bare POST is {} — never a 500 through @Body (REQ-627 AMENDMENT's rule)
    const body = await optionalJsonBody(ctx);
    const b = (body && typeof body === "object" ? body : {}) as {
      feeCents?: unknown;
      reason?: unknown;
    };
    const feeCents = parseFeeCents(b.feeCents);
    if (feeCents === null) {
      return ctx.json({ ok: false, reason: "invalid_fee" }, 400);
    }
    const reason = typeof b.reason === "string" && b.reason.trim()
      ? b.reason.trim().slice(0, 300)
      : undefined;
    const r = await ownedOr404(
      ctx,
      () => this.chargeback.charge(id, user.id, { feeCents, reason }),
    );
    if (r instanceof Response) return r;
    if (!r.ok) return ctx.json({ ok: false, reason: r.reason }, 409);
    return ctx.json(r.payment);
  }

  /**
   * REQ-1268: PUT /payments/:id/chargeback { feeCents?, reason? } — correct a
   * chargeback's fee and reason. The payment stays charged back; the
   * invoice's fee line follows (as if charged back with the new fee); nobody
   * is messaged. A blank reason clears it; an omitted field is kept.
   * 400 `invalid_fee`; 409 `not_reversed`; not the owner's → 404.
   */
  @Put(":id/chargeback")
  async editChargeback(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const body = await optionalJsonBody(ctx);
    const b = (body && typeof body === "object" ? body : {}) as {
      feeCents?: unknown;
      reason?: unknown;
    };
    const feeCents = b.feeCents === undefined
      ? undefined
      : parseFeeCents(b.feeCents);
    if (feeCents === null || (b.feeCents !== undefined && b.feeCents === "")) {
      return ctx.json({ ok: false, reason: "invalid_fee" }, 400);
    }
    const reason = typeof b.reason === "string"
      ? b.reason.trim().slice(0, 300)
      : undefined;
    const r = await ownedOr404(
      ctx,
      () => this.chargeback.edit(id, user.id, { feeCents, reason }),
    );
    if (r instanceof Response) return r;
    if (!r.ok) return ctx.json({ ok: false, reason: r.reason }, 409);
    return ctx.json(r.payment);
  }

  /** REQ-926: undo — the stamp and the fee line come off, the balance is
   *  recomputed. 409 `not_reversed`. */
  @Post(":id/chargeback/undo")
  async undoChargeback(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const r = await ownedOr404(ctx, () => this.chargeback.undo(id, user.id));
    if (r instanceof Response) return r;
    if (!r.ok) return ctx.json({ ok: false, reason: r.reason }, 409);
    return ctx.json(r.payment);
  }

  @Get(":id")
  async get(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return await this.store.getOwned(id, user.id);
  }

  /**
   * REQ-1215: correct a payment — amount, method, date, reference, and the
   * invoice (another of the same customer's, not void). The overpayment guard
   * runs against the invoice it will sit on; both invoices are recomputed;
   * nobody is messaged. A processor's card payment keeps amount, method and
   * invoice (409 `processor_locked`); a charged-back one waits for its undo
   * (409 `reversed`). Another account's payment or invoice → 404.
   */
  @Put(":id")
  async update(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const override = takeOverride(body); // REQ-551
    const parsed = parseUpdatePayment(body);
    // REQ-1215: only the editable fields — never an id, owner, stamp or
    // chargeback (REQ-926: that has its own route)
    const change = {
      ...(typeof parsed.amount === "number"
        ? { amount: Math.round(parsed.amount) }
        : {}),
      ...(parsed.method ? { method: parsed.method } : {}),
      ...(parsed.receivedAt ? { receivedAt: parsed.receivedAt } : {}),
      ...(typeof parsed.reference === "string"
        ? { reference: parsed.reference.trim().slice(0, 200) }
        : {}),
      ...(parsed.invoiceId ? { invoiceId: parsed.invoiceId } : {}),
    };
    if (typeof change.amount === "number" && !(change.amount > 0)) {
      return ctx.json({ ok: false, reason: "invalid_amount" }, 400);
    }
    if (
      change.receivedAt && Number.isNaN(new Date(change.receivedAt).getTime())
    ) {
      return ctx.json({ ok: false, reason: "invalid_date" }, 400);
    }
    const loaded = await ownedOr404(ctx, async () => {
      const existing = await this.store.getOwned(id, user.id);
      const source = await this.invoices.getOwned(existing.invoiceId, user.id);
      const target = change.invoiceId && change.invoiceId !== source.id
        ? await this.invoices.getOwned(change.invoiceId, user.id)
        : source;
      return { existing, source, target };
    });
    if (loaded instanceof Response) return loaded;
    const { existing, source, target } = loaded;
    const processor = await processorOf(
      this.squareCheckouts,
      existing,
      user.id,
    );
    const refusal = refusePaymentChange(existing, change, processor);
    if (refusal) {
      return ctx.json(
        { ok: false, reason: refusal, ...(processor ? { processor } : {}) },
        409,
      );
    }
    const moving = target.id !== source.id;
    if (moving) {
      if (!source.customerId || source.customerId !== target.customerId) {
        return ctx.json({ ok: false, reason: "different_customer" }, 409);
      }
      if (target.status === "void") {
        return ctx.json({ ok: false, reason: "invoice_void" }, 409);
      }
    }
    const amount = change.amount ?? existing.amount;
    const changed = (Object.keys(change) as (keyof typeof change)[]).some(
      (k) => change[k] !== existing[k],
    );
    // REQ-1283: a reference CHANGED to a number another payment already has
    // is refused. The payment's own number (however it is spelled) is not a
    // change, so a payment that shared a number before the rule existed can
    // still have its other fields corrected.
    const newNumber = typeof change.reference === "string" &&
      referenceKey(change.reference) !== referenceKey(existing.reference);
    const out = await recordOnce(
      {
        payments: this.store,
        invoices: this.invoices,
        customers: this.customers,
      },
      user.id,
      {
        reference: newNumber ? change.reference : undefined,
        method: change.method ?? existing.method,
        customerId: target.customerId,
        paymentId: id,
      },
      async () => {
        if (moving || amount !== existing.amount) {
          const refused = await refuseOverpayment(
            this.store,
            target,
            user.id,
            amount,
            override,
            id,
          );
          if (refused) return { refused };
        }
        return {
          updated: await this.store.update(id, user.id, {
            ...change,
            ...(changed ? { editedAt: new Date().toISOString() } : {}),
            // a legacy processor payment keeps its lock once its reference changes
            ...(processor && !existing.processor ? { processor } : {}),
          }),
        };
      },
    );
    if (out.duplicate) {
      return ctx.json(duplicateReferenceBody(out.duplicate), 409);
    }
    if (out.value.refused) {
      return ctx.json(out.value.refused.body, out.value.refused.status);
    }
    const updated = out.value.updated;
    await this.balances.run(source.id, user.id, { notify: false });
    if (moving) await this.balances.run(target.id, user.id, { notify: false });
    return updated;
  }

  /** REQ-1215: remove a payment recorded by mistake; its invoice is
   *  recomputed (reopened) and nobody is messaged. A processor's payment and
   *  a charged-back one are 409; another account's → 404. */
  @Delete(":id")
  async delete(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const existing = await ownedOr404(
      ctx,
      () => this.store.getOwned(id, user.id),
    );
    if (existing instanceof Response) return existing;
    const processor = await processorOf(
      this.squareCheckouts,
      existing,
      user.id,
    );
    const refusal = refusePaymentDelete(existing, processor);
    if (refusal) {
      return ctx.json(
        { ok: false, reason: refusal, ...(processor ? { processor } : {}) },
        409,
      );
    }
    await this.store.delete(id, user.id);
    await this.balances.run(existing.invoiceId, user.id, { notify: false });
    return { ok: true };
  }
}
