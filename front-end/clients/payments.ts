/**
 * HTTP client for the /payments page.
 *
 * Backend reference: paperwork/entrypoints/payment-controller/mod.ts
 *   GET /payments                      → Payment[]
 *   GET /payments?method=ach           → Payment[]
 *   GET /payments?invoiceId=<id>       → Payment[]
 *   GET /payments/:id                  → Payment
 *   POST /payments                     → Payment (REQ-018 contractor receipt)
 *   PUT /payments/:id                  → Payment (REQ-1215 correct it)
 *   DELETE /payments/:id               → { ok } (REQ-1215 remove a mistake)
 */
import { api, type ApiOptions } from "../lib/api.ts";

export type PaymentMethod =
  | "cash"
  | "check"
  | "ach"
  | "card"
  | "venmo"
  | "zelle"
  | "cashapp"
  | "paypal"
  | "other";

export interface Payment {
  id: string;
  userId: string;
  invoiceId: string;
  amount: number;
  method: PaymentMethod;
  receivedAt: string;
  reference?: string;
  createdAt: string;
  updatedAt: string;
  /** REQ-926: charged back — kept, counts toward nothing */
  reversedAt?: string;
  reversedReason?: string;
  reversedFeeCents?: number;
  /** REQ-1215: a processor's card payment — amount, method, invoice stay */
  processor?: "stripe" | "square";
  /** REQ-1228: the card fee the customer paid on top of `amount` (cents) —
   *  not invoice money; the card was charged amount + surchargeCents */
  surchargeCents?: number;
  surchargePercentTenths?: number;
  /** REQ-1215: when the owner last corrected it */
  editedAt?: string;
}

export const paymentsClient = {
  list: (opts: ApiOptions = {}) => api.get<Payment[]>("/payments", opts),
  /** REQ-018 (NW-27): the contractor records a payment they received. The
   *  backend re-runs the balance and flips the invoice to paid at zero. */
  create: (
    body: {
      invoiceId: string;
      amount: number;
      method: PaymentMethod;
      receivedAt: string;
      reference?: string;
      /** REQ-551: the contractor confirmed an amount above the balance. */
      override?: boolean;
    },
    opts: ApiOptions = {},
  ) => api.post<Payment>("/payments", body, opts),
  byMethod: (method: PaymentMethod, opts: ApiOptions = {}) =>
    api.get<Payment[]>("/payments", { ...opts, query: { method } }),
  byInvoice: (invoiceId: string, opts: ApiOptions = {}) =>
    api.get<Payment[]>("/payments", { ...opts, query: { invoiceId } }),
  /** REQ-926: charge back — the payment is kept, its invoice reopens, a fee
   *  > 0 joins it as a line. */
  chargeback: (
    id: string,
    body: { feeCents: number; reason?: string },
    opts: ApiOptions = {},
  ) => api.post<Payment>(`/payments/${id}/chargeback`, body, opts),
  /** REQ-1268: correct a chargeback's fee and reason — the payment stays
   *  charged back, the invoice's fee line follows, nobody is messaged. */
  editChargeback: (
    id: string,
    body: { feeCents: number; reason: string },
    opts: ApiOptions = {},
  ) => api.put<Payment>(`/payments/${id}/chargeback`, body, opts),
  /** REQ-926: undo a chargeback (the stamp and the fee line come off). */
  undoChargeback: (id: string, opts: ApiOptions = {}) =>
    api.post<Payment>(`/payments/${id}/chargeback/undo`, {}, opts),
  /** REQ-1215: correct a payment — amount, method, date, reference, and the
   *  invoice (one of the same customer's). Both invoices are recomputed. */
  update: (
    id: string,
    patch: {
      amount?: number;
      method?: PaymentMethod;
      receivedAt?: string;
      reference?: string;
      invoiceId?: string;
      override?: boolean;
    },
    opts: ApiOptions = {},
  ) => api.put<Payment>(`/payments/${id}`, patch, opts),
  /** REQ-1215: remove a payment recorded by mistake; its invoice reopens. */
  remove: (id: string, opts: ApiOptions = {}) =>
    api.delete<{ ok: boolean }>(`/payments/${id}`, opts),
};
