/**
 * REQ-1222 — the pay QR within easy reach. The owner's invoice detail shows
 * the QR the print PDF carries (so opening the invoice on a phone is enough
 * for the customer to scan it), and "Print" opens that print PDF inline in a
 * new tab. Pure; shared by the front end and the backend.
 */

/** What the rule reads off an invoice. */
export interface PayQrFields {
  status?: string | null;
  amount?: number | null;
  paidCents?: number | null;
}

/**
 * The QR is shown while the customer can still pay this invoice: issued (not
 * a draft), not void, not paid, with something left to pay.
 */
export function payQrShown(inv: PayQrFields | null | undefined): boolean {
  const status = inv?.status;
  if (!status || status === "draft" || status === "void" || status === "paid") {
    return false;
  }
  const amount = typeof inv?.amount === "number" ? inv.amount : 0;
  const paid = typeof inv?.paidCents === "number" ? inv.paidCents : 0;
  return amount - paid > 0;
}

/**
 * The QR matrix (rows of "1" dark / "0" light, as GET /invoices/:id/pay-qr
 * answers it) as one SVG path in cell units — each dark run of a row one
 * rectangle, as the print PDF draws it.
 */
export function qrSvgPath(rows: readonly string[]): string {
  let d = "";
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    let c = 0;
    while (c < row.length) {
      if (row[c] !== "1") {
        c++;
        continue;
      }
      let e = c;
      while (e < row.length && row[e] === "1") e++;
      d += `M${c} ${r}h${e - c}v1h-${e - c}z`;
      c = e;
    }
  }
  return d;
}

/** The owner's inline print PDF of one invoice (opened in a new tab). */
export function printPdfPath(invoiceId: string): string {
  return `/api/invoices/${encodeURIComponent(invoiceId)}/print`;
}
