import { useState } from "preact/hooks";
import MarkPaidDialog from "../components/MarkPaidDialog.tsx"; // REQ-930
import { confirmPaymentInit } from "../lib/mark-paid.ts"; // REQ-930
import {
  duplicateFromResponse,
  type DuplicatePayment,
} from "../lib/duplicate-payment.ts"; // REQ-1283
import type { Lang } from "../lib/i18n.ts";
import {
  confirmPaymentPath,
  type OwnerClaimNote,
  rejectClaimPath,
  reviewClaimHref,
} from "../../shared/documents/owner-claim-note.ts";

interface Props {
  invoiceId: string;
  /** The note's copy, already in the page's language (ownerClaimNote()). */
  copy: OwnerClaimNote;
  /** REQ-930: the page's language, for the Mark as paid modal */
  lang: Lang;
  /** REQ-930: the customer's claimed reference — the modal's prefill */
  reference?: string;
}

const INK = "#1c2c30";
const TEAL = "#144852";

/**
 * OwnerClaimReview — REQ-557 (demo M25): the business's own view of a
 * claimed invoice on /i/:id. "{customer} says they paid by Zelle · ref …",
 * then Confirm received (confirm-payment) / Didn't get it (reject-claim) —
 * the actions /invoices and /payments offer — and the invoice on /invoices.
 * Either action reloads the page, which then shows the paid / reopened state.
 * REQ-930: Confirm received opens the Mark as paid modal (reference number)
 * first; only its Mark as paid posts confirm-payment.
 */
export default function OwnerClaimReview(
  { invoiceId, copy, lang, reference }: Props,
) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  // REQ-1283: Mark as paid was refused — the number is already on this payment
  const [duplicate, setDuplicate] = useState<DuplicatePayment | null>(null);

  async function act(url: string, init?: RequestInit) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setDuplicate(null);
    try {
      const r = await fetch(
        url,
        init ?? { method: "POST", credentials: "include" },
      );
      // REQ-1283: a refusal for a number already recorded is the pop-up
      const dup = await duplicateFromResponse(r);
      if (!r.ok) {
        if (dup) setDuplicate(dup);
        else setFailed(true);
        return;
      }
      globalThis.location.reload();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      data-cy="owner-claim-note"
      role="status"
      style="margin-top:24px;background:rgba(255,170,40,0.06);border:1px solid rgba(255,170,40,0.30);border-radius:14px;padding:18px 22px"
    >
      <div style="font-size:11px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#a06800">
        {copy.heading}
      </div>
      <p
        style={`margin:8px 0 0;color:${INK};font-size:14.5px;line-height:1.55`}
      >
        <strong>{copy.body}</strong>
        <br />
        {copy.hint}
      </p>
      <div style="margin-top:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <button
          type="button"
          data-cy="owner-claim-confirm"
          disabled={busy}
          onClick={() => {
            setFailed(false);
            setMarkPaidOpen(true);
          }}
          style={`background:${TEAL};color:#fff;border:0;border-radius:999px;padding:10px 18px;font-size:14px;font-weight:700;cursor:pointer`}
        >
          {copy.confirm}
        </button>
        <button
          type="button"
          data-cy="owner-claim-reject"
          disabled={busy}
          onClick={() => act(rejectClaimPath(invoiceId))}
          style={`background:#fff;color:${INK};border:1px solid rgba(28,44,48,0.25);border-radius:999px;padding:9px 16px;font-size:14px;font-weight:700;cursor:pointer`}
        >
          {copy.reject}
        </button>
        <a
          href={reviewClaimHref(invoiceId)}
          data-cy="owner-claim-open"
          style={`color:${TEAL};font-size:14px;font-weight:700;text-decoration:underline`}
        >
          {copy.open}
        </a>
      </div>
      {failed
        ? (
          <p
            data-cy="owner-claim-failed"
            role="alert"
            style="margin:10px 0 0;color:#b03030;font-size:13px"
          >
            {copy.failed}
          </p>
        )
        : null}
      {markPaidOpen && (
        <MarkPaidDialog
          lang={lang}
          initialReference={reference}
          busy={busy}
          failed={failed}
          duplicate={duplicate}
          onDuplicateClose={() => setDuplicate(null)}
          onCancel={() => setMarkPaidOpen(false)}
          onConfirm={(ref) =>
            act(confirmPaymentPath(invoiceId), confirmPaymentInit(ref))}
        />
      )}
    </section>
  );
}
