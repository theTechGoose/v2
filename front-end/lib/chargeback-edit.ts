/**
 * REQ-1268 (part of REQ-1243, "need to be able to edit any object in this
 * application") — a chargeback's Edit form, its pure half: the form from the
 * recorded fee and reason, the PUT /payments/:id/chargeback body (the fee
 * checked with the chargeback modal's own rule; a blank reason clears it),
 * and the note a processor's payment shows on the form.
 */
import { parseChargebackFee } from "./payment-card.ts";
import { paymentProcessor } from "../../shared/documents/payment-edit.ts";

export interface ChargebackEditForm {
  /** dollars, as typed */
  fee: string;
  reason: string;
}

export function chargebackEditInitial(
  p: {
    reversedAt?: string;
    reversedFeeCents?: number;
    reversedReason?: string;
  },
): ChargebackEditForm {
  return {
    fee: ((p.reversedFeeCents ?? 0) / 100).toFixed(2),
    reason: p.reversedReason ?? "",
  };
}

export type ChargebackEditResult =
  | { ok: true; patch: { feeCents: number; reason: string } }
  | { ok: false; errKey: string };

export function chargebackEditPatch(
  f: ChargebackEditForm,
): ChargebackEditResult {
  const feeCents = parseChargebackFee(f.fee);
  if (feeCents === null) {
    return { ok: false, errKey: "paymentsPage.chargeback.feeInvalid" };
  }
  return { ok: true, patch: { feeCents, reason: f.reason.trim() } };
}

/** REQ-1215's lock, said on the chargeback form: a processor's card payment
 *  keeps its amount, method and invoice — only the fee and reason change. */
export function chargebackLockNote(
  p: { processor?: string; method?: string; reference?: string },
): string | null {
  const processor = paymentProcessor(p);
  return processor ? `paymentEdit.chargeback.processor.${processor}` : null;
}
