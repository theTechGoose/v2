/**
 * PaymentEditDialog — REQ-1215: "Ability to edit all information on payments
 * because if mistake is made there is no way to correct it." (a client's
 * issue sheet, 12/2/2026)
 *
 * Opened from a payment's Edit on /payments and on the customer page's
 * Payments tab. Pre-filled with the payment: the invoice it is applied to
 * (a picker over the same customer's invoices), how they paid, the amount,
 * the day it came in and the reference. Save → PUT /payments/:id (both
 * invoices recomputed, nobody messaged). "Delete payment" sits apart, below
 * a rule, with its own inline "Delete this payment? / Yes, delete / Keep it"
 * → DELETE /payments/:id.
 *
 * A processor's card payment (Stripe, Square) shows amount, method and
 * invoice locked with the reason, and has no Delete (a chargeback is the path
 * for those); a charged-back payment is not opened here at all.
 */
import { useRef, useState } from "preact/hooks";
import { paymentEditDirty } from "../../shared/documents/invoice-form.ts"; // REQ-1218
import Backdrop from "./Backdrop.tsx";
import { type PaymentMethod, paymentsClient } from "../clients/payments.ts";
import DuplicatePaymentDialog from "./DuplicatePaymentDialog.tsx"; // REQ-1283
import {
  duplicateFromError,
  type DuplicatePayment,
} from "../lib/duplicate-payment.ts"; // REQ-1283
import { type Lang, tFor } from "../lib/i18n.ts";
import { formatLongDate } from "../../shared/quote-flow/format-helpers.ts";
import { paymentEditRules } from "../../shared/documents/payment-edit.ts";
import {
  type EditablePayment,
  paymentEditInitial,
  validatePaymentEdit,
} from "../lib/payment-edit.ts";
import {
  overpaymentFromError,
  type PaymentReceivedResult,
} from "../lib/payment-received.ts";
import { ApiError } from "../lib/api.ts";

const METHODS: PaymentMethod[] = [
  "cash",
  "check",
  "zelle",
  "venmo",
  "cashapp",
  "paypal",
  "card",
  "ach",
  "other",
];

const METHOD_KEY: Record<PaymentMethod, string> = {
  cash: "paymentMethod.cash",
  check: "paymentMethod.check",
  ach: "paymentsPage.method.ach",
  card: "paymentsPage.method.card",
  venmo: "paymentMethod.venmo",
  zelle: "paymentMethod.zelle",
  cashapp: "paymentMethod.cashApp",
  paypal: "paymentMethod.paypal",
  other: "paymentMethod.other",
};

const LINE = "var(--border,#d8dcd5)";
const GREEN = "var(--brand-green,#519843)";
const INK = "var(--fg,#144852)";
const MUTED = "var(--fg-muted,#6b7560)";
const RED = "var(--pink-700,#d94e4e)";

export interface PaymentEditInvoice {
  id: string;
  label: string;
  /** INTEGER CENTS */
  amountCents?: number;
  /** received on it so far, INTEGER CENTS */
  paidCents?: number;
}

/** REQ-1215: the server's refusals, in the form's words */
const REFUSAL_KEY: Record<string, string> = {
  different_customer: "paymentEdit.err.differentCustomer",
  invoice_void: "paymentEdit.err.invoiceVoid",
  processor_locked: "paymentEdit.err.processorLocked",
  reversed: "paymentEdit.err.reversed",
};

function refusalText(lang: Lang, e: unknown, fallbackKey: string): string {
  if (e instanceof ApiError && e.body && typeof e.body === "object") {
    const reason = (e.body as { reason?: unknown }).reason;
    if (typeof reason === "string" && REFUSAL_KEY[reason]) {
      return tFor(lang, REFUSAL_KEY[reason]);
    }
  }
  return tFor(lang, fallbackKey);
}

export default function PaymentEditDialog(
  { lang, payment, invoices, onClose, onDone }: {
    lang: Lang;
    payment: EditablePayment & { id: string };
    /** the same customer's invoices it may sit on (the current one included) */
    invoices: PaymentEditInvoice[];
    onClose: () => void;
    /** after a save or a delete; the page re-reads its lists */
    onDone: (kind: "saved" | "deleted") => void | Promise<void>;
  },
) {
  const rules = paymentEditRules(payment);
  const [form, setForm] = useState(() => paymentEditInitial(payment));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [overAsk, setOverAsk] = useState<string | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  // REQ-1283: the reference was changed to a number another payment has —
  // the pop-up names that payment; nothing was saved.
  const [duplicate, setDuplicate] = useState<DuplicatePayment | null>(null);
  const referenceField = useRef<HTMLInputElement>(null);
  // REQ-1218: a correction being typed is not closed by a click outside the
  // box; `kept` is the line that says it is still there after such a click.
  const opened = useRef(form);
  const dirty = paymentEditDirty(opened.current, form);
  const [kept, setKept] = useState(false);

  const current = invoices.find((i) => i.id === payment.invoiceId);
  const options = current ? invoices : [
    { id: payment.invoiceId, label: payment.invoiceId },
    ...invoices,
  ];
  const target = options.find((i) => i.id === form.invoiceId) ?? {};
  const set = (patch: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setOverAsk(null); // a new value is a new question
    setErr(null);
  };

  function showRefusal(v: Extract<PaymentReceivedResult, { ok: false }>) {
    const text = tFor(lang, v.errKey, v.vars);
    if (v.confirmOver) {
      setErr(null);
      setOverAsk(text);
    } else {
      setOverAsk(null);
      setErr(text);
    }
  }

  async function save(e: Event, confirmedOver = false) {
    e.preventDefault();
    if (busy) return;
    const v = validatePaymentEdit({
      original: payment,
      form,
      target: {
        amountCents: (target as PaymentEditInvoice).amountCents,
        paidCents: (target as PaymentEditInvoice).paidCents,
      },
      confirmedOver,
    });
    if (!v.ok) {
      showRefusal(v);
      return;
    }
    setErr(null);
    setOverAsk(null);
    setBusy(true);
    try {
      await paymentsClient.update(payment.id, v.patch);
      await onDone("saved");
    } catch (e) {
      const dup = duplicateFromError(e); // REQ-1283
      const over = overpaymentFromError(e);
      if (dup) setDuplicate(dup);
      else if (over && !over.ok) showRefusal(over);
      else setErr(refusalText(lang, e, "paymentEdit.errSave"));
      setBusy(false);
    }
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      await paymentsClient.remove(payment.id);
      await onDone("deleted");
    } catch (e) {
      setErr(refusalText(lang, e, "paymentEdit.errDelete"));
      setBusy(false);
    }
  }

  const fieldStyle =
    `width:100%;min-width:0;box-sizing:border-box;padding:8px 10px;border:1px solid ${LINE};border-radius:8px;font:inherit;font-size:13.5px;background:#fff;color:${INK}`;
  const lockedStyle = `${fieldStyle};background:#f3f4f1;color:${MUTED}`;
  const labelStyle =
    `display:flex;flex-direction:column;gap:4px;min-width:0;font-size:12px;font-weight:700;color:${MUTED}`;

  return (
    <Backdrop
      data-cy="pay-edit-modal"
      style="position:fixed;inset:0;z-index:70;background:rgba(20,72,82,0.35);display:flex;align-items:flex-start;justify-content:center;padding:20px 12px;overflow-y:auto"
      onClose={() => !busy && onClose()}
      dirty={dirty}
      onKept={() => setKept(true)}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="pay-edit-title"
        data-cy="pay-edit-form"
        noValidate
        onSubmit={(e) => save(e)}
        onClick={(e) => e.stopPropagation()}
        style="background:#fff;border-radius:16px;padding:20px 18px;width:min(540px,100%);box-sizing:border-box;margin:auto 0;box-shadow:0 20px 60px rgba(20,72,82,0.25);display:flex;flex-direction:column;gap:12px;text-align:left"
      >
        <div
          id="pay-edit-title"
          style={`font-size:18px;font-weight:800;color:${INK}`}
        >
          {tFor(lang, "paymentEdit.title")}
        </div>
        {rules.processor && (
          <div
            data-cy="pay-edit-locked"
            style={`font-size:12.5px;font-weight:600;line-height:1.45;color:${INK};background:var(--mint-200,#ecf6ec);border-radius:9px;padding:8px 10px`}
          >
            {tFor(lang, `paymentEdit.locked.${rules.processor}`)}
          </div>
        )}
        <label style={labelStyle}>
          {tFor(lang, "paymentEdit.invoiceLabel")}
          <select
            data-cy="pay-edit-invoice"
            value={form.invoiceId}
            disabled={rules.lockInvoice || busy}
            onChange={(e) =>
              set({ invoiceId: (e.currentTarget as HTMLSelectElement).value })}
            style={rules.lockInvoice ? lockedStyle : fieldStyle}
          >
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.label}</option>
            ))}
          </select>
        </label>
        <div style={labelStyle}>
          {tFor(lang, "paymentEdit.methodLabel")}
          <div
            style="display:flex;flex-wrap:wrap;gap:6px"
            data-cy="pay-edit-methods"
          >
            {METHODS.map((m) => {
              const active = m === form.method;
              return (
                <button
                  type="button"
                  key={m}
                  data-cy={`pay-edit-method-${m}`}
                  aria-pressed={active}
                  disabled={rules.lockMethod || busy}
                  onClick={() => set({ method: m })}
                  style={`appearance:none;cursor:${
                    rules.lockMethod ? "default" : "pointer"
                  };background:${active ? GREEN : "#fff"};color:${
                    active ? "#fff" : INK
                  };border:1px solid ${
                    active ? GREEN : LINE
                  };border-radius:999px;padding:6px 12px;font:inherit;font-size:12.5px;font-weight:700;opacity:${
                    rules.lockMethod && !active ? 0.5 : 1
                  }`}
                >
                  {tFor(lang, METHOD_KEY[m])}
                </button>
              );
            })}
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">
          <label style={labelStyle}>
            {tFor(lang, "invoicesPage.pay.amountLabel")}
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              data-cy="pay-edit-amount"
              value={form.dollars}
              disabled={rules.lockAmount || busy}
              onInput={(e) =>
                set({ dollars: (e.target as HTMLInputElement).value })}
              style={rules.lockAmount ? lockedStyle : fieldStyle}
            />
          </label>
          <label style={labelStyle}>
            {tFor(lang, "invoicesPage.pay.dateLabel")}
            <input
              type="date"
              data-cy="pay-edit-date"
              value={form.date}
              disabled={rules.lockAmount || busy}
              onInput={(e) =>
                set({ date: (e.target as HTMLInputElement).value })}
              style={rules.lockAmount ? lockedStyle : fieldStyle}
            />
            {form.date && (
              <span
                data-cy="pay-edit-date-text"
                style="font-size:12px;font-weight:600"
              >
                {formatLongDate(form.date, lang)}
              </span>
            )}
          </label>
        </div>
        <label style={labelStyle}>
          {tFor(lang, "invoicesPage.pay.referenceLabel")}
          <input
            type="text"
            data-cy="pay-edit-reference"
            ref={referenceField}
            value={form.reference}
            disabled={busy}
            onInput={(e) =>
              set({ reference: (e.target as HTMLInputElement).value })}
            style={fieldStyle}
          />
        </label>
        <div style={`font-size:12px;color:${MUTED}`}>
          {tFor(lang, "paymentEdit.quiet")}
        </div>
        {overAsk && (
          <div
            role="alert"
            data-cy="pay-edit-over"
            style={`display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;border-radius:9px;background:var(--amber-50,#fff7e6);border:1px solid var(--amber-300,#f0c36d);font-size:12.5px;font-weight:700;color:${INK}`}
          >
            <span style="flex:1 1 200px">{overAsk}</span>
            <button
              type="button"
              data-cy="pay-edit-over-confirm"
              disabled={busy}
              onClick={(e) => save(e, true)}
              style={`appearance:none;cursor:pointer;background:#fff;color:${INK};border:1px solid ${LINE};border-radius:9px;padding:6px 12px;font:inherit;font-size:12.5px;font-weight:800`}
            >
              {tFor(lang, "invoicesPage.pay.confirmOverBtn")}
            </button>
          </div>
        )}
        {err && (
          <div
            role="alert"
            data-cy="pay-edit-error"
            style={`font-size:12.5px;font-weight:700;color:${RED}`}
          >
            {err}
          </div>
        )}
        {kept && dirty && (
          <p
            role="status"
            data-cy="pay-edit-kept"
            style="margin:0;font-size:12.5px;font-weight:700;color:var(--brand-teal,#144852);background:rgba(20,72,82,0.07);border-radius:9px;padding:8px 10px"
          >
            {tFor(lang, "paymentsPage.kept")}
          </p>
        )}
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
          <button
            type="submit"
            data-cy="pay-edit-save"
            disabled={busy}
            style={`appearance:none;cursor:pointer;border:0;border-radius:9px;padding:9px 16px;background:${GREEN};color:#fff;font:inherit;font-size:13.5px;font-weight:800`}
          >
            {busy && !askDelete ? "…" : tFor(lang, "paymentEdit.save")}
          </button>
          <button
            type="button"
            data-cy="pay-edit-cancel"
            disabled={busy}
            onClick={onClose}
            style={`appearance:none;cursor:pointer;background:none;border:0;padding:9px 10px;font:inherit;font-size:13.5px;font-weight:700;color:${MUTED}`}
          >
            {tFor(lang, "paymentEdit.cancel")}
          </button>
        </div>
        {rules.canDelete && (
          <div
            style={`border-top:1px solid ${LINE};padding-top:12px;display:flex;flex-direction:column;gap:8px`}
          >
            {askDelete
              ? (
                <div
                  data-cy="pay-edit-delete-ask"
                  role="alert"
                  style={`display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:9px;border:1px solid ${RED};background:#fff5f5`}
                >
                  <div style={`font-size:13.5px;font-weight:800;color:${INK}`}>
                    {tFor(lang, "paymentEdit.deleteAsk")}
                  </div>
                  <div style={`font-size:12.5px;color:${MUTED}`}>
                    {tFor(lang, "paymentEdit.deleteExplain", {
                      invoice: current?.label ?? "",
                    })}
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:8px">
                    <button
                      type="button"
                      data-cy="pay-edit-delete-yes"
                      disabled={busy}
                      onClick={() => void remove()}
                      style={`appearance:none;cursor:pointer;background:#fff;color:${RED};border:1.5px solid ${RED};border-radius:9px;padding:7px 14px;font:inherit;font-size:13px;font-weight:800`}
                    >
                      {busy ? "…" : tFor(lang, "paymentEdit.deleteYes")}
                    </button>
                    <button
                      type="button"
                      data-cy="pay-edit-delete-keep"
                      disabled={busy}
                      onClick={() => setAskDelete(false)}
                      style={`appearance:none;cursor:pointer;background:none;border:0;padding:7px 10px;font:inherit;font-size:13px;font-weight:700;color:${MUTED}`}
                    >
                      {tFor(lang, "paymentEdit.deleteKeep")}
                    </button>
                  </div>
                </div>
              )
              : (
                <div>
                  <button
                    type="button"
                    data-cy="pay-edit-delete"
                    disabled={busy}
                    onClick={() => {
                      setErr(null);
                      setAskDelete(true);
                    }}
                    style={`appearance:none;cursor:pointer;background:none;border:0;padding:4px 0;font:inherit;font-size:13px;font-weight:700;color:${RED};text-decoration:underline;text-underline-offset:3px`}
                  >
                    {tFor(lang, "paymentEdit.delete")}
                  </button>
                </div>
              )}
          </div>
        )}
        {duplicate && (
          <DuplicatePaymentDialog
            lang={lang}
            existing={duplicate}
            onClose={() => {
              setDuplicate(null);
              referenceField.current?.focus();
              referenceField.current?.select();
            }}
          />
        )}
      </form>
    </Backdrop>
  );
}

/** REQ-1215: "Edited Dec 10" — the row's mark that a payment was corrected */
export function editedText(lang: Lang, editedAt: string): string {
  const d = new Date(editedAt);
  const date = Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(
    lang === "es" ? "es-US" : "en-US",
    { month: "short", day: "numeric" },
  );
  return tFor(lang, "paymentEdit.edited", { date });
}
