/**
 * REQ-1222 — "It takes a lot of of the steps to get to the invoice with the
 * QR code." The owner's invoice detail shows the pay QR itself, so opening the
 * invoice on a phone is enough for the customer to scan it. The matrix comes
 * from our own API (GET /invoices/:id/pay-qr — the print PDF's generator) and
 * is drawn here as inline SVG: the invoice link never goes to an outside QR
 * service. Only while the customer can still pay (payQrShown).
 */
import { useEffect, useState } from "preact/hooks";
import { type Lang, tFor } from "../lib/i18n.ts";
import {
  type PayQrFields,
  payQrShown,
  qrSvgPath,
} from "../../shared/documents/pay-qr.ts";

export default function PayQrPanel(
  { invoice, lang }: {
    invoice: PayQrFields & { id: string };
    lang: Lang;
  },
) {
  const shown = payQrShown(invoice);
  const [qr, setQr] = useState<{ url: string; rows: string[] } | null>(null);
  useEffect(() => {
    if (!shown) {
      setQr(null);
      return;
    }
    let alive = true;
    fetch(`/api/invoices/${encodeURIComponent(invoice.id)}/pay-qr`, {
      credentials: "include",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (alive && b && Array.isArray(b.rows)) setQr(b);
      })
      .catch(() => {/* no QR — Print still carries it */});
    return () => {
      alive = false;
    };
  }, [invoice.id, shown]);
  if (!shown || !qr) return null;
  const n = qr.rows.length;
  // a 2-cell quiet zone each side, as a scanner wants
  return (
    <div class="pay-qr" data-cy="invoice-pay-qr" data-url={qr.url}>
      <svg
        class="pay-qr__code"
        viewBox={`-2 -2 ${n + 4} ${n + 4}`}
        role="img"
        aria-label={tFor(lang, "payQr.scan")}
        shape-rendering="crispEdges"
      >
        <rect x="-2" y="-2" width={n + 4} height={n + 4} fill="#fff" />
        <path d={qrSvgPath(qr.rows)} fill="#000" />
      </svg>
      <div class="pay-qr__caption">{tFor(lang, "payQr.scan")}</div>
    </div>
  );
}
