import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  validateSync,
} from "#class-validator";
import { plainToInstance } from "#class-transformer";

// Includes the peer-to-peer wallets so a confirmed payment preserves HOW the
// customer actually paid (Zelle/Venmo/Cash App/PayPal) instead of collapsing
// to "other" — the /payments dashboard, receipts, and CSV all read this.
export const PAYMENT_METHODS = [
  "cash",
  "check",
  "ach",
  "card",
  "venmo",
  "zelle",
  "cashapp",
  "paypal",
  "other",
] as const;
export type PaymentMethod = typeof PAYMENT_METHODS[number];

export class CreatePaymentDto {
  @IsString()
  invoiceId!: string;

  /** Payment amount in INTEGER CENTS. Audit1 #3. */
  @IsNumber()
  amount!: number;

  @IsString()
  @IsIn(PAYMENT_METHODS as unknown as string[])
  method!: PaymentMethod;

  @IsString()
  receivedAt!: string;

  @IsOptional() @IsString()
  reference?: string;
}

export class UpdatePaymentDto {
  /** REQ-1215: move the payment to another invoice of the same customer. */
  @IsOptional() @IsString()
  invoiceId?: string;
  /** INTEGER CENTS. */
  @IsOptional() @IsNumber()
  amount?: number;
  @IsOptional() @IsString() @IsIn(PAYMENT_METHODS as unknown as string[])
  method?: PaymentMethod;
  @IsOptional() @IsString()
  receivedAt?: string;
  @IsOptional() @IsString()
  reference?: string;
}

export interface Payment extends CreatePaymentDto {
  id: string;
  /** REQ-926: charged back — the payment is kept, counts toward nothing.
   *  Set by POST /payments/:id/chargeback only; never from a PUT. */
  reversedAt?: string;
  reversedReason?: string;
  /** the fee added to the invoice with it, INTEGER CENTS */
  reversedFeeCents?: number;
  /** REQ-1215: the processor that moved this card payment (stamped by
   *  RecordCardPayment) — its amount, method and invoice cannot be edited. */
  processor?: "stripe" | "square";
  /** REQ-1228: the card fee the customer paid ON TOP of `amount` (a credit
   *  card on the business's own Stripe), INTEGER CENTS. Never invoice money:
   *  `amount` alone counts toward the invoice, statements and Collected; the
   *  card was charged `amount + surchargeCents`. Set by RecordCardPayment only. */
  surchargeCents?: number;
  /** REQ-1228: the percent it was charged at, in tenths (30 = 3%). */
  surchargePercentTenths?: number;
  /** REQ-1215: when the owner last corrected it (PUT /payments/:id). */
  editedAt?: string;
  /** Owner. Populated server-side from the auth context — never accept from request body. */
  userId: string;
  createdAt: string;
  updatedAt: string;
}

export function parseCreatePayment(input: unknown): CreatePaymentDto {
  const dto = plainToInstance(CreatePaymentDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid payment: ${JSON.stringify(errors)}`);
  }
  return dto;
}

export function parseUpdatePayment(input: unknown): UpdatePaymentDto {
  const dto = plainToInstance(UpdatePaymentDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid payment patch: ${JSON.stringify(errors)}`);
  }
  return dto;
}
