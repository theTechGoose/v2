/**
 * WorkOrderEditForm — REQ-1266 (part of REQ-1243, "need to be able to edit
 * any object in this application, payment, invoice, customer etc...").
 *
 * Every field a work order is created with — description, customer, quote,
 * invoice, service address, scheduled date, assignee, notes — plus the
 * completion date and the status, pre-filled. Save → PUT /work-orders/:id: a
 * new version on the same number (REQ-201); a blank clears a field. Used in
 * the list's row Edit modal (/work-orders) and inline on /wo/:id. The pickers
 * read the same customer / quote / invoice lists as the "New work order" form.
 */
import { useState } from "preact/hooks";
import {
  type WorkOrder,
  workOrdersClient,
  type WorkOrderStatus,
} from "../clients/work-orders.ts";
import { ApiError } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";
import { fmtMoneyExact } from "../lib/format.ts";
import {
  workOrderEditForm,
  workOrderEditPayload,
  workOrderEditPickCustomer,
  workOrderEditProblems,
  workOrderEditRefusalKey,
} from "../lib/work-order-edit.ts";

const STATUSES: WorkOrderStatus[] = [
  "open",
  "in_progress",
  "done",
  "cancelled",
];

export interface WorkOrderEditLists {
  customers: { id: string; name?: string; number?: string; address?: string }[];
  quotes: {
    id: string;
    number?: unknown;
    customerId?: string;
    jobName?: string;
    summary?: string;
  }[];
  invoices: {
    id: string;
    number?: unknown;
    customerId?: string;
    jobName?: string;
    amount?: number;
  }[];
}

function label(doc: { number?: unknown; id: string }, title?: string): string {
  const n = typeof doc.number === "string" && doc.number
    ? doc.number
    : `#${doc.id.slice(0, 8).toUpperCase()}`;
  return `${n}${title ? ` · ${title}` : ""}`;
}

function errText(err: unknown): string {
  if (err instanceof ApiError) {
    const key = workOrderEditRefusalKey(err.body);
    if (key) return t(key);
    const b = err.body as { detail?: unknown } | null;
    if (b && typeof b.detail === "string") return b.detail;
  }
  return t("workOrders.error");
}

export default function WorkOrderEditForm(
  { wo, lists, onCancel, onSaved, inline = false }: {
    wo: WorkOrder;
    lists: WorkOrderEditLists;
    onCancel: () => void;
    onSaved: (next: WorkOrder) => void | Promise<void>;
    /** on /wo/:id the form sits in the panel (no title, no modal box) */
    inline?: boolean;
  },
) {
  const [form, setForm] = useState(() => workOrderEditForm(wo));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setError(null);
  };

  // a link the lists do not hold (e.g. still loading) stays offered as itself
  const withCurrent = <T extends { id: string }>(rows: T[], id: string) =>
    !id || rows.some((r) => r.id === id) ? rows : [{ id } as T, ...rows];
  const customers = withCurrent(lists.customers, form.customerId);
  const quotes = withCurrent(
    lists.quotes.filter((q) =>
      !form.customerId || q.customerId === form.customerId ||
      q.id === form.quoteId
    ),
    form.quoteId,
  );
  const invoices = withCurrent(
    lists.invoices.filter((i) =>
      !form.customerId || i.customerId === form.customerId ||
      i.id === form.invoiceId
    ),
    form.invoiceId,
  );

  async function save(e: Event) {
    e.preventDefault();
    if (busy) return;
    const problems = workOrderEditProblems(form);
    if (problems.description) {
      setError(t(problems.description));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await workOrdersClient.update(
        wo.id,
        workOrderEditPayload(form),
      );
      await onSaved(next);
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  }

  const customerName = (c: WorkOrderEditLists["customers"][number]) =>
    c.name
      ? (c.number ? `${c.number} · ${c.name}` : c.name)
      : wo.links?.customer?.id === c.id
      ? (wo.links?.customer?.name ?? c.id)
      : c.id;

  return (
    <form
      class={inline ? undefined : "modal"}
      data-cy="wo-edit-form"
      data-id={wo.id}
      noValidate
      onClick={(e) => e.stopPropagation()}
      onSubmit={save}
      style={inline
        ? "margin-top:16px;display:flex;flex-direction:column;gap:12px"
        : undefined}
    >
      {!inline && <h2>{t("workOrders.edit.title", { number: wo.number })}</h2>}
      <label class="field">
        {t("workOrders.modal.description")}
        <input
          type="text"
          data-cy="wo-edit-description"
          value={form.description}
          disabled={busy}
          onInput={(e) =>
            set({ description: (e.target as HTMLInputElement).value })}
        />
      </label>
      <div class="row">
        <label class="field">
          {t("workOrders.modal.customer")}
          <select
            data-cy="wo-edit-customer"
            value={form.customerId}
            disabled={busy}
            onInput={(e) =>
              setForm((f) =>
                workOrderEditPickCustomer(
                  f,
                  (e.target as HTMLSelectElement).value,
                  lists,
                )
              )}
          >
            <option value="">{t("workOrders.modal.customerNone")}</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>{customerName(c)}</option>
            ))}
          </select>
        </label>
        <label class="field">
          {t("workOrders.col.status")}
          <select
            data-cy="wo-edit-status"
            value={form.status}
            disabled={busy}
            onInput={(e) =>
              set({
                status: (e.target as HTMLSelectElement)
                  .value as WorkOrderStatus,
              })}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>{t(`workOrders.status.${s}`)}</option>
            ))}
          </select>
        </label>
      </div>
      <div class="row">
        <label class="field">
          {t("workOrders.modal.quote")}
          <select
            data-cy="wo-edit-quote"
            value={form.quoteId}
            disabled={busy}
            onInput={(e) =>
              set({ quoteId: (e.target as HTMLSelectElement).value })}
          >
            <option value="">{t("workOrders.modal.quoteNone")}</option>
            {quotes.map((q) => (
              <option key={q.id} value={q.id}>
                {q.id === wo.quoteId && !lists.quotes.some((x) => x.id === q.id)
                  ? (wo.links?.quote?.number ?? label(q))
                  : label(q, q.jobName?.trim() || q.summary)}
              </option>
            ))}
          </select>
        </label>
        <label class="field">
          {t("workOrders.modal.invoice")}
          <select
            data-cy="wo-edit-invoice"
            value={form.invoiceId}
            disabled={busy}
            onInput={(e) =>
              set({ invoiceId: (e.target as HTMLSelectElement).value })}
          >
            <option value="">{t("workOrders.modal.invoiceNone")}</option>
            {invoices.map((i) => (
              <option key={i.id} value={i.id}>
                {i.id === wo.invoiceId &&
                    !lists.invoices.some((x) => x.id === i.id)
                  ? (wo.links?.invoice?.number ?? label(i))
                  : label(
                    i,
                    i.jobName?.trim() ||
                      (typeof i.amount === "number"
                        ? fmtMoneyExact(i.amount)
                        : undefined),
                  )}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label class="field">
        {t("workOrders.modal.serviceAddress")}
        <input
          type="text"
          data-cy="wo-edit-address"
          value={form.serviceAddress}
          disabled={busy}
          onInput={(e) =>
            set({ serviceAddress: (e.target as HTMLInputElement).value })}
        />
      </label>
      <div class="row">
        <label class="field">
          {t("workOrders.modal.scheduledFor")}
          <input
            type="date"
            data-cy="wo-edit-scheduled"
            value={form.scheduledFor}
            disabled={busy}
            onInput={(e) =>
              set({ scheduledFor: (e.target as HTMLInputElement).value })}
          />
        </label>
        <label class="field">
          {t("workOrders.detail.completedOn")}
          <input
            type="date"
            data-cy="wo-edit-completed"
            value={form.completedOn}
            disabled={busy}
            onInput={(e) =>
              set({ completedOn: (e.target as HTMLInputElement).value })}
          />
        </label>
      </div>
      <label class="field">
        {t("workOrders.modal.assignee")}
        <input
          type="text"
          data-cy="wo-edit-assignee"
          value={form.assignee}
          disabled={busy}
          onInput={(e) =>
            set({ assignee: (e.target as HTMLInputElement).value })}
        />
      </label>
      <label class="field">
        {t("workOrders.modal.notes")}
        <textarea
          rows={3}
          data-cy="wo-edit-notes"
          value={form.notes}
          disabled={busy}
          onInput={(e) =>
            set({ notes: (e.target as HTMLTextAreaElement).value })}
        />
      </label>
      {error && (
        <p class="alert" role="alert" data-cy="wo-edit-error">{error}</p>
      )}
      <div
        class={inline ? undefined : "modal__foot"}
        style={inline
          ? "display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap"
          : undefined}
      >
        <button
          type="button"
          class="btn--cancel"
          data-cy="wo-edit-cancel"
          disabled={busy}
          onClick={onCancel}
        >
          {t("common.cancel")}
        </button>
        <button
          type="submit"
          class="btn--submit"
          data-cy="wo-edit-save"
          disabled={busy}
        >
          {busy ? t("workOrders.detail.saving") : t("workOrders.detail.save")}
        </button>
      </div>
    </form>
  );
}
