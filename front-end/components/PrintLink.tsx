/**
 * REQ-1222 — "Print": the invoice's print PDF (with its pay QR) opened inline
 * in a new tab, so the browser's print button is one click away. An outlined
 * secondary action — the row keeps its one solid primary. Never flips the
 * card it sits on.
 */
import { type Lang, tFor } from "../lib/i18n.ts";
import { printPdfPath } from "../../shared/documents/pay-qr.ts";

export default function PrintLink(
  { invoiceId, lang, cy, class: cls, style }: {
    invoiceId: string;
    lang: Lang;
    cy: string;
    class?: string;
    style?: string;
  },
) {
  return (
    <a
      data-cy={cy}
      href={printPdfPath(invoiceId)}
      target="_blank"
      rel="noopener"
      class={cls}
      style={style}
      onClick={(e) => e.stopPropagation()}
    >
      {tFor(lang, "payQr.print")}
    </a>
  );
}
