/**
 * REQ-1222 — right after a new invoice is made, the page the owner lands on
 * (the invoices list, reloaded) offers "Print" for it: the print PDF with its
 * pay QR, inline in a new tab. The New invoice form leaves the invoice's id
 * and number in sessionStorage (rememberPrintOffer); this reads it once.
 */
import { useEffect, useState } from "preact/hooks";
import { type Lang, tFor } from "../lib/i18n.ts";
import PrintLink from "./PrintLink.tsx";

const KEY = "pm:invoice-print-offer";

/** the New invoice form: offer Print for this invoice after the reload */
export function rememberPrintOffer(
  invoice: { id: string; number?: string },
): void {
  try {
    globalThis.sessionStorage?.setItem(
      KEY,
      JSON.stringify({
        id: invoice.id,
        number: invoice.number ?? "",
        // only the page the form reloads into shows it (not a later visit)
        path: globalThis.location?.pathname ?? "",
      }),
    );
  } catch { /* storage unavailable — no offer, Print stays on the card */ }
}

export default function PrintOffer({ lang }: { lang: Lang }) {
  const [offer, setOffer] = useState<{ id: string; number: string } | null>(
    null,
  );
  useEffect(() => {
    try {
      const raw = globalThis.sessionStorage?.getItem(KEY);
      if (!raw) return;
      globalThis.sessionStorage.removeItem(KEY);
      const o = JSON.parse(raw) as {
        id?: unknown;
        number?: unknown;
        path?: unknown;
      };
      if (o.path && o.path !== globalThis.location?.pathname) return;
      if (typeof o.id === "string" && o.id) {
        setOffer({
          id: o.id,
          number: typeof o.number === "string" ? o.number : "",
        });
      }
    } catch { /* nothing to offer */ }
  }, []);
  if (!offer) return null;
  return (
    <div class="print-offer" role="status" data-cy="invoice-print-offer">
      <span class="print-offer__text">
        {tFor(lang, "payQr.printReady", {
          number: offer.number ||
            tFor(lang, "invoicesPage.send.invoiceFallback"),
        })}
      </span>
      <PrintLink
        invoiceId={offer.id}
        lang={lang}
        cy="invoice-print-offer-print"
        class="print-offer__print"
      />
      <button
        type="button"
        class="print-offer__close"
        data-cy="invoice-print-offer-close"
        onClick={() => setOffer(null)}
      >
        {tFor(lang, "payQr.dismiss")}
      </button>
    </div>
  );
}
