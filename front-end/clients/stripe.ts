/** REQ-212 — the business's own Stripe connection: /me/stripe. The secret never comes back. */
import { api, type ApiOptions } from "../lib/api.ts";

export interface StripeMerchant {
  name: string;
  hasLogo: boolean;
  logoFileId?: string;
}
export type StripeStatus =
  | { connected: false; merchant: StripeMerchant }
  | {
    connected: true;
    mode: "test" | "live";
    fake: boolean;
    publishableKey: string;
    secretMasked: string;
    accountId: string;
    accountName: string;
    connectedAt: string;
    merchant: StripeMerchant;
  };

/** REQ-1228 — the card fee added to credit-card payments (0.1%–3% in tenths) */
export interface CardFeeView {
  enabled: boolean;
  percentTenths: number;
  percent: number;
}

export const stripeClient = {
  status: (opts: ApiOptions = {}) => api.get<StripeStatus>("/me/stripe", opts),
  connect: (publishableKey: string, secretKey: string, opts: ApiOptions = {}) =>
    api.put<StripeStatus>("/me/stripe", { publishableKey, secretKey }, opts),
  disconnect: (opts: ApiOptions = {}) =>
    api.delete<StripeStatus>("/me/stripe", opts),
  /** REQ-1228 */
  fee: (opts: ApiOptions = {}) => api.get<CardFeeView>("/me/stripe/fee", opts),
  setFee: (
    body: { enabled: boolean; percent?: number | string },
    opts: ApiOptions = {},
  ) => api.put<CardFeeView>("/me/stripe/fee", body, opts),
};
