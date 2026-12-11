/**
 * ChargebackEditDialog — REQ-1268 (part of REQ-1243, "need to be able to edit
 * any object in this application, payment, invoice, customer etc...").
 *
 * Opened from a charged-back payment's Edit on /payments. Pre-filled with the
 * chargeback's fee and reason. Save → PUT /payments/:id/chargeback: the
 * payment stays charged back, the invoice's fee line follows (the old fee
 * out, the new one in), nobody is messaged. Shaped like PaymentEditDialog
 * (REQ-1215): one solid Save, a ghost Cancel. A processor's (Stripe, Square)
 * payment says what stays locked on it and why.
 */
import { useRef, useState } from "preact/hooks";
import Backdrop from "./Backdrop.tsx";
import { paymentsClient } from "../clients/payments.ts";
import { type Lang, tFor } from "../lib/i18n.ts";
import {
  chargebackEditInitial,
  chargebackEditPatch,
  chargebackLockNote,
} from "../lib/chargeback-edit.ts";

const LINE = "var(--border,#d8dcd5)";
const GREEN = "var(--brand-green,#519843)";
const INK = "var(--fg,#144852)";
const MUTED = "var(--fg-muted,#6b7560)";
const RED = "var(--pink-700,#d94e4e)";

export default function ChargebackEditDialog(
  { lang, payment, invoiceRef, onClose, onDone }: {
    lang: Lang;
    payment: {
      id: string;
      reversedAt?: string;
      reversedFeeCents?: number;
      reversedReason?: string;
      processor?: string;
      method?: string;
      reference?: string;
    };
    /** the invoice's number / label, said in the explanation */
    invoiceRef: string;
    onClose: () => void;
    /** after a save; the page re-reads its lists */
    onDone: () => void | Promise<void>;
  },
) {
  const [form, setForm] = useState(() => chargebackEditInitial(payment));
  const opened = useRef(form);
  const dirty = form.fee !== opened.current.fee ||
    form.reason !== opened.current.reason;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const lockKey = chargebackLockNote(payment);

  async function save(e: Event) {
    e.preventDefault();
    if (busy) return;
    const v = chargebackEditPatch(form);
    if (!v.ok) {
      setErr(tFor(lang, v.errKey));
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      await paymentsClient.editChargeback(payment.id, v.patch);
      await onDone();
    } catch {
      setErr(tFor(lang, "paymentEdit.chargeback.failed"));
      setBusy(false);
    }
  }

  const fieldStyle =
    `width:100%;min-width:0;box-sizing:border-box;padding:8px 10px;border:1px solid ${LINE};border-radius:8px;font:inherit;font-size:13.5px;background:#fff;color:${INK}`;
  const labelStyle =
    `display:flex;flex-direction:column;gap:4px;min-width:0;font-size:12px;font-weight:700;color:${MUTED}`;

  return (
    <Backdrop
      data-cy="cb-edit-modal"
      style="position:fixed;inset:0;z-index:70;background:rgba(20,72,82,0.35);display:flex;align-items:flex-start;justify-content:center;padding:20px 12px;overflow-y:auto"
      onClose={() => !busy && onClose()}
      dirty={dirty}
      onKept={() => setKept(true)}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="cb-edit-title"
        data-cy="cb-edit-form"
        noValidate
        onSubmit={(e) => save(e)}
        onClick={(e) => e.stopPropagation()}
        style="background:#fff;border-radius:16px;padding:20px 18px;width:min(480px,100%);box-sizing:border-box;margin:auto 0;box-shadow:0 20px 60px rgba(20,72,82,0.25);display:flex;flex-direction:column;gap:12px;text-align:left"
      >
        <div
          id="cb-edit-title"
          style={`font-size:18px;font-weight:800;color:${INK}`}
        >
          {tFor(lang, "paymentEdit.chargeback.title")}
        </div>
        <div style={`font-size:12.5px;line-height:1.45;color:${MUTED}`}>
          {tFor(lang, "paymentEdit.chargeback.explain", {
            invoice: invoiceRef,
          })}
        </div>
        {lockKey && (
          <div
            data-cy="cb-edit-locked"
            style={`font-size:12.5px;font-weight:600;line-height:1.45;color:${INK};background:var(--mint-200,#ecf6ec);border-radius:9px;padding:8px 10px`}
          >
            {tFor(lang, lockKey)}
          </div>
        )}
        <label style={labelStyle}>
          {tFor(lang, "paymentsPage.chargeback.feeLabel")}
          <input
            type="text"
            inputMode="decimal"
            data-cy="cb-edit-fee"
            placeholder="0.00"
            value={form.fee}
            disabled={busy}
            onInput={(e) => {
              const fee = (e.currentTarget as HTMLInputElement).value;
              setForm((f) => ({ ...f, fee }));
              setErr(null);
            }}
            style={fieldStyle}
          />
        </label>
        <label style={labelStyle}>
          {tFor(lang, "paymentsPage.chargeback.reasonLabel")}
          <input
            type="text"
            data-cy="cb-edit-reason"
            placeholder={tFor(
              lang,
              "paymentsPage.chargeback.reasonPlaceholder",
            )}
            value={form.reason}
            disabled={busy}
            onInput={(e) => {
              const reason = (e.currentTarget as HTMLInputElement).value;
              setForm((f) => ({ ...f, reason }));
            }}
            style={fieldStyle}
          />
        </label>
        {err && (
          <div
            role="alert"
            data-cy="cb-edit-error"
            style={`font-size:12.5px;font-weight:700;color:${RED}`}
          >
            {err}
          </div>
        )}
        {kept && dirty && (
          <p
            role="status"
            data-cy="cb-edit-kept"
            style="margin:0;font-size:12.5px;font-weight:700;color:var(--brand-teal,#144852);background:rgba(20,72,82,0.07);border-radius:9px;padding:8px 10px"
          >
            {tFor(lang, "paymentsPage.kept")}
          </p>
        )}
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
          <button
            type="submit"
            data-cy="cb-edit-save"
            disabled={busy}
            style={`appearance:none;cursor:pointer;border:0;border-radius:9px;padding:9px 16px;background:${GREEN};color:#fff;font:inherit;font-size:13.5px;font-weight:800`}
          >
            {busy ? "…" : tFor(lang, "paymentEdit.save")}
          </button>
          <button
            type="button"
            data-cy="cb-edit-cancel"
            disabled={busy}
            onClick={onClose}
            style={`appearance:none;cursor:pointer;background:none;border:0;padding:9px 10px;font:inherit;font-size:13.5px;font-weight:700;color:${MUTED}`}
          >
            {tFor(lang, "paymentEdit.cancel")}
          </button>
        </div>
      </form>
    </Backdrop>
  );
}
