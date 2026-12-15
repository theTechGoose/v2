/**
 * DuplicatePaymentDialog — REQ-1283. Raphael (2026-12-15): "if a reference
 * number is entered twice for a payment it rejects and shows a pop up that
 * that payment already exists."
 *
 * The pop-up: "This payment already exists", the reference, and the payment
 * that already has it (amount, how it was paid, the day, its invoice and
 * customer; a charged-back one says so). One solid OK — there is no "record
 * anyway" — which closes it; Escape or a click outside does too. The form or
 * dialog underneath stays open with what was typed, to be corrected.
 *
 * Shown by the three places a reference is typed: PaymentReceivedForm,
 * PaymentEditDialog and MarkPaidDialog. Inline styles, and a portal to
 * <body>: those sit on /invoices (whose cards flip with a 3D transform),
 * /payments, the customer page (its own scrim at z-index 1050) and the
 * public /i/:id, which share no stylesheet — this one goes above them all.
 */
import { createPortal } from "preact/compat";
import { useEffect, useRef } from "preact/hooks";
import Backdrop from "./Backdrop.tsx";
import { type Lang, tFor } from "../lib/i18n.ts";
import {
  type DuplicatePayment,
  duplicateRows,
} from "../lib/duplicate-payment.ts";

const LINE = "var(--border,#d8dcd5)";
const GREEN = "var(--brand-green,#519843)";
const INK = "var(--fg,#144852)";
const MUTED = "var(--fg-muted,#6b7560)";

export default function DuplicatePaymentDialog(
  { lang, existing, onClose }: {
    lang: Lang;
    /** the payment that already carries the reference number */
    existing: DuplicatePayment;
    onClose: () => void;
  },
) {
  // a dialog opened by a refused save takes the keyboard itself
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ok.current?.focus();
  }, []);
  // "…reference number {reference} is already recorded:" with the number set apart
  const [before, after = ""] = tFor(lang, "duplicatePayment.body", {
    reference: "\u0000",
  }).split("\u0000");
  const dialog = (
    <Backdrop
      onClose={onClose}
      style="position:fixed;inset:0;z-index:2000;background:rgba(20,44,48,0.5);display:flex;align-items:flex-start;justify-content:center;padding:max(16px,14vh) 16px 16px;overflow-y:auto"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dup-payment-title"
        aria-describedby="dup-payment-body"
        data-cy="dup-payment-dialog"
        onClick={(e) => e.stopPropagation()}
        style="width:min(420px,100%);box-sizing:border-box;background:#fff;border-radius:16px;padding:20px;box-shadow:0 24px 60px -18px rgba(20,72,82,0.5);display:flex;flex-direction:column;gap:12px;text-align:left"
      >
        <h4
          id="dup-payment-title"
          data-cy="dup-payment-title"
          style={`margin:0;font-size:17px;font-weight:800;color:${INK}`}
        >
          {tFor(lang, "duplicatePayment.title")}
        </h4>
        <p
          id="dup-payment-body"
          style={`margin:0;font-size:13.5px;line-height:1.5;color:${INK};overflow-wrap:anywhere`}
        >
          {before}
          <strong data-cy="dup-payment-ref">{existing.reference}</strong>
          {after}
        </p>
        <dl
          data-cy="dup-payment-detail"
          style={`margin:0;padding:10px 12px;border:1px solid ${LINE};border-radius:10px;background:var(--surface-2,#f6f7f4);display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:14px;row-gap:6px;font-size:13.5px`}
        >
          {duplicateRows(lang, existing).flatMap((r) => [
            <dt
              key={`${r.key}-label`}
              style={`margin:0;font-weight:700;color:${MUTED}`}
            >
              {r.label}
            </dt>,
            <dd
              key={r.key}
              data-cy={`dup-payment-${r.key}`}
              style={`margin:0;font-weight:700;color:${INK};text-align:right;overflow-wrap:anywhere`}
            >
              {r.value}
            </dd>,
          ])}
        </dl>
        {existing.reversed && (
          <p
            data-cy="dup-payment-reversed"
            style={`margin:0;font-size:13px;font-weight:700;color:${INK}`}
          >
            {tFor(lang, "duplicatePayment.reversed")}
          </p>
        )}
        <p style={`margin:0;font-size:13px;line-height:1.5;color:${MUTED}`}>
          {tFor(lang, "duplicatePayment.note")}
        </p>
        <div style="display:flex;justify-content:flex-end">
          <button
            type="button"
            ref={ok}
            data-cy="dup-payment-ok"
            onClick={onClose}
            style={`appearance:none;cursor:pointer;background:${GREEN};color:#fff;border:0;border-radius:9px;padding:9px 22px;font:inherit;font-size:13.5px;font-weight:800`}
          >
            {tFor(lang, "duplicatePayment.ok")}
          </button>
        </div>
      </div>
    </Backdrop>
  );
  return typeof document === "undefined" || !document.body
    ? dialog
    : createPortal(dialog, document.body);
}
