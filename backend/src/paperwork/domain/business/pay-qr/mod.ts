/**
 * REQ-1222 — the pay QR's one generator. The print PDF (REQ-629) draws it,
 * and GET /invoices/:id/pay-qr hands the same matrix to the owner's invoice
 * detail, which draws it as inline SVG — the invoice link never goes to an
 * outside QR service.
 */
import { qrcode } from "#qrcode";

/** The customer's pay page for an invoice — what the QR encodes. */
export function payUrlFor(appBase: string, invoiceId: string): string {
  return `${appBase}/i/${invoiceId}`;
}

/** The QR matrix for `url`: one string per row, "1" dark and "0" light. */
export function qrRows(url: string): string[] {
  const m = qrcode(url) as boolean[][];
  return m.map((row) => row.map((dark) => (dark ? "1" : "0")).join(""));
}
