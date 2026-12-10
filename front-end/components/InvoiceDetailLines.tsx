/**
 * REQ-1221 — the owner's invoice detail lists what the invoice bills: each
 * service by name, its own description under it, its amount at the end. Long
 * text wraps inside the name's column and never runs under the amount.
 */
import { type Lang, tFor } from "../lib/i18n.ts";
import { fmtMoneyExact } from "../lib/format.ts";
import { lineDetailsOf } from "../../shared/documents/line-details.ts";

export interface DetailLine {
  description?: string;
  details?: string;
  quantity?: number;
  price?: number;
}

export default function InvoiceDetailLines(
  { lines, lang }: { lines: readonly DetailLine[] | undefined; lang: Lang },
) {
  const rows = (lines ?? []).filter((li) => (li.description ?? "").trim());
  if (!rows.length) return null;
  return (
    <div class="inv-lines" data-cy="invoice-detail-lines">
      <div class="inv-lines__label">
        {tFor(lang, "invoicesPage.detail.services")}
      </div>
      {rows.map((li, i) => {
        const q = li.quantity ?? 1;
        const details = lineDetailsOf(li);
        return (
          <div key={i} class="inv-lines__row" data-line>
            <div class="inv-lines__text">
              <div class="inv-lines__name" data-line-name>
                {li.description}
                {q !== 1 && <span class="inv-lines__qty">× {q}</span>}
              </div>
              {details && (
                <div class="inv-lines__details" data-line-details>
                  {details}
                </div>
              )}
            </div>
            <div class="inv-lines__amt">
              {fmtMoneyExact((li.price ?? 0) * q)}
            </div>
          </div>
        );
      })}
    </div>
  );
}
