import {
  IsArray,
  IsBoolean,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  ValidateNested,
  validateSync,
} from "#class-validator";
import { MAX_CENTS } from "#quote-flow/assistant-draft.ts";
import { INVOICE_NOTE_MAX } from "#documents/invoice-note.ts";
import { plainToInstance, Type } from "#class-transformer";
import type { InvoiceUrgency } from "@paperwork/domain/business/invoice-urgency/mod.ts";
import type {
  CustomerSnapshot,
  NumberedFields,
} from "@core/data/numbered-store/mod.ts";

/** Canonical invoice lifecycle. String-typed for backward compatibility with
 *  existing rows in KV, but new code should narrow to this union. */
export type InvoiceStatus =
  | "scheduled" // Auto-created by milestones; not yet fired to customer.
  | "draft" // Contractor is editing; not sent.
  | "sent" // Delivered to customer; awaiting view/payment.
  | "viewed" // Customer opened the public link.
  | "claimed" // Customer recorded "I paid by X"; awaiting contractor confirm.
  | "paid" // Contractor confirmed receipt.
  | "void"; // Cancelled.

/** Methods the customer can pick on the public invoice page. Each option
 *  surfaces only when the contractor has a handle configured. */
export type PaymentMethod =
  | "check"
  | "venmo"
  | "zelle"
  | "cashapp"
  | "paypal"
  | "cash"
  | "ach"
  | "card"
  | "other";

/** A customer's "I paid" claim recorded from the public invoice page.
 *  Stays on the invoice until the contractor confirms receipt (which
 *  records a real Payment row and clears the intent). */
export class PaymentIntentDto {
  @IsString()
  method!: PaymentMethod;
  /** Mirror of the invoice amount at claim-time, so post-edit changes don't
   *  rewrite history. INTEGER CENTS. */
  @IsNumber()
  amount!: number;
  /** Customer-supplied reference: check #, transaction ID, "leaving cash
   *  Friday", etc. Free text, sanitized on the public endpoint. */
  @IsOptional() @IsString()
  reference?: string;
  @IsString()
  claimedAt!: string;
  /** Name the customer typed when claiming (optional — defaults to the
   *  customer's name on the invoice). */
  @IsOptional() @IsString()
  claimedBy?: string;
  /** REQ-1228: a card charge's fee on top of `amount` (server-set by
   *  RecordCardPayment, never from the public claim). INTEGER CENTS. */
  @IsOptional() @IsNumber()
  surchargeCents?: number;
  @IsOptional() @IsNumber()
  surchargePercentTenths?: number;
}

/** One row in the past-due reminder cadence history. Recorded after each
 *  step fires so the cron knows not to re-send. */
export class ReminderHistoryEntryDto {
  /** Cadence step in days from the due date: -3, 0, 3, 7, 14, or 30 (REQ-704). */
  @IsNumber()
  day!: number;
  @IsString()
  sentAt!: string;
  /** Channels we managed to dispatch on (some may have failed). */
  @IsArray() @IsString({ each: true })
  channels!: string[];
}

export class CreateInvoiceDto {
  /** The accepted quote (the agreement) this invoice bills against. Optional
   *  — standalone invoices (one-off bills with no quote behind them) are
   *  created straight from the receivables dashboard and carry only a
   *  customer. When set, jobName / description / customer / line items /
   *  amount default from the quote so the invoice carries all the quote's
   *  information without re-entry (roadmap p.6). */
  @IsOptional() @IsString()
  quoteId?: string;

  /** Itemized bill lines, mirroring the quote's line items (integer-cents
   *  price per unit). Populated by the quote derivation or sent directly. */
  @IsOptional() @IsArray()
  lineItems?: Array<{
    description: string;
    /** REQ-1221: the line's own description — the service's (from the
     *  catalogue when picked), as the owner left it; `description` is the
     *  service's NAME (REQ-921). Optional: older lines have none. */
    details?: string;
    quantity: number;
    unit: string;
    price: number;
    /** REQ-173: a batch visit — the invoice groups these under the address */
    date?: string;
    service?: string;
    address?: string;
    /** REQ-810: a batch line names the field task it bills (or is the visit's overhead) — removing the line frees that task */
    taskId?: string;
    overhead?: boolean;
    /** REQ-926: a chargeback's fee line — the payment it came from */
    chargebackFor?: string;
    /** REQ-710 (cycle 5, M4): a STANDALONE invoice's line per language,
     *  written by TranslateInvoice — the `lang` slot is the typed text (the
     *  cache key, shared/documents/invoice-lang.ts). */
    descriptionByLang?: Record<string, string>;
  }>;

  /** ≤3-word job title for STANDALONE invoices (roadmap p.10) — quote-
   *  linked invoices resolve theirs from the quote instead. */
  @IsOptional() @IsString()
  jobName?: string;
  /** What the bill covers, one line per item — rendered on the public
   *  invoice when no quote supplies job details. */
  @IsOptional() @IsString()
  description?: string;
  /** REQ-1177: the invoice's own description, in the business's words —
   *  optional, on any invoice (standalone, drawn from a quote, a visit
   *  batch), shown to the customer as its own paragraph. Not `description`:
   *  that one is the quote's copy / the generated visit list on those. */
  @IsOptional() @IsString() @MaxLength(INVOICE_NOTE_MAX)
  note?: string;

  /** Defaults to +30 days at create when omitted (quote-derived invoices
   *  usually don't specify one). */
  @IsOptional() @IsString()
  dueDate?: string;

  @IsOptional() @IsString()
  customerId?: string;
  /** Invoice amount in INTEGER CENTS. Audit1 #3. REQ-550: at most the $1bn
   *  cap (assistant-draft's MAX_CENTS). */
  @IsOptional() @IsNumber() @Max(MAX_CENTS)
  amount?: number;
  /** Cumulative discount applied, INTEGER CENTS — shown as a line on the
   *  public invoice (roadmap p.12). `amount` is the net total due. */
  @IsOptional() @IsNumber()
  discountCents?: number;
  /** REQ-174: days to pay, from the day the invoice is sent (a batch invoice carries its subscription's). */
  @IsOptional() @IsNumber()
  netDays?: number;
  @IsOptional() @IsString()
  discountReason?: string;
  @IsOptional() @IsString()
  issuedDate?: string;
  @IsOptional() @IsString()
  status?: string;
  @IsOptional() @IsString()
  paidAt?: string;

  /** Scheduled-fire date for status=scheduled rows. The contractor nudge
   *  cron uses this to decide when to ping. ISO yyyy-mm-dd. */
  @IsOptional() @IsString()
  scheduledFor?: string;
  /** Milestone position for "Invoice X of Y" framing on the public page. */
  @IsOptional() @IsNumber()
  installmentIndex?: number;
  @IsOptional() @IsNumber()
  installmentTotal?: number;
  /** Per-invoice mute for the overdue-reminder cadence. */
  @IsOptional() @IsBoolean()
  remindersMuted?: boolean;
  /** Cadence history rows (Day 3 / 7 / 14 / 30). */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReminderHistoryEntryDto)
  reminderHistory?: ReminderHistoryEntryDto[];
  /** Customer's "I paid" claim awaiting contractor confirmation. Cleared
   *  on confirm (which writes a Payment row) or on "didn't get it." */
  @IsOptional() @ValidateNested() @Type(() => PaymentIntentDto)
  paymentIntent?: PaymentIntentDto;

  // ---- REQ-206: a standalone invoice is complete on its own ----
  /** Sum of the line items before discount and tax, INTEGER CENTS. */
  @IsOptional() @IsNumber()
  subtotalCents?: number;
  /** Tax rate in basis points (825 = 8.25%). */
  @IsOptional() @IsNumber()
  taxRateBp?: number;
  /** Tax charged, INTEGER CENTS. */
  @IsOptional() @IsNumber()
  taxCents?: number;
  /** Where the work was done, when it differs from the billing address. */
  @IsOptional() @IsString()
  serviceAddress?: string;
  @IsOptional() @IsString()
  serviceDateFrom?: string;
  @IsOptional() @IsString()
  serviceDateTo?: string;
  /** How to pay, in the contractor's words (defaults from Settings at creation). */
  @IsOptional() @IsString()
  paymentInstructions?: string;
  /** The billing details as typed on this invoice (overrides the customer snapshot). */
  @IsOptional() @IsObject()
  billTo?: CustomerSnapshot;
  /** When the invoice was first put in front of the customer. */
  @IsOptional() @IsString()
  sentAt?: string;
  /** REQ-627: the voided invoice this draft corrects ("Void & duplicate"). Server-set. */
  @IsOptional() @IsString()
  replaces?: string;
}

/** REQ-627: who voided an invoice. */
export interface VoidedBy {
  userId?: string;
  name?: string;
}

export class UpdateInvoiceDto {
  @IsOptional() @IsString()
  quoteId?: string;
  @IsOptional() @IsArray()
  lineItems?: Array<{
    description: string;
    /** REQ-1221: the line's own description — the service's (from the
     *  catalogue when picked), as the owner left it; `description` is the
     *  service's NAME (REQ-921). Optional: older lines have none. */
    details?: string;
    quantity: number;
    unit: string;
    price: number;
    /** REQ-173: a batch visit — the invoice groups these under the address */
    date?: string;
    service?: string;
    address?: string;
    /** REQ-810: a batch line names the field task it bills (or is the visit's overhead) — removing the line frees that task */
    taskId?: string;
    overhead?: boolean;
    /** REQ-926: a chargeback's fee line — the payment it came from */
    chargebackFor?: string;
    /** REQ-710: see CreateInvoiceDto — set by TranslateInvoice. */
    descriptionByLang?: Record<string, string>;
  }>;
  @IsOptional() @IsString()
  jobName?: string;
  @IsOptional() @IsString()
  description?: string;
  /** REQ-1177: see CreateInvoiceDto. An empty string removes it (the
   *  controller turns it into `null`). */
  @IsOptional() @IsString() @MaxLength(INVOICE_NOTE_MAX)
  note?: string | null;
  @IsOptional() @IsString()
  customerId?: string;
  /** Invoice amount in INTEGER CENTS. Audit1 #3. REQ-550: at most the $1bn
   *  cap (assistant-draft's MAX_CENTS). */
  @IsOptional() @IsNumber() @Max(MAX_CENTS)
  amount?: number;
  @IsOptional() @IsNumber()
  discountCents?: number;
  /** REQ-174: days to pay, from the day the invoice is sent (a batch invoice carries its subscription's). */
  @IsOptional() @IsNumber()
  netDays?: number;
  @IsOptional() @IsString()
  discountReason?: string;
  @IsOptional() @IsString()
  issuedDate?: string;
  @IsOptional() @IsString()
  dueDate?: string;
  @IsOptional() @IsString()
  status?: string;
  @IsOptional() @IsString()
  paidAt?: string;

  @IsOptional() @IsString()
  scheduledFor?: string;
  @IsOptional() @IsNumber()
  installmentIndex?: number;
  @IsOptional() @IsNumber()
  installmentTotal?: number;
  @IsOptional() @IsBoolean()
  remindersMuted?: boolean;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReminderHistoryEntryDto)
  reminderHistory?: ReminderHistoryEntryDto[];
  // `null` is an explicit "clear the claim" signal (used by reject-claim);
  // `undefined` means "leave it untouched" (the store filters undefined out).
  @IsOptional() @ValidateNested() @Type(() => PaymentIntentDto)
  paymentIntent?: PaymentIntentDto | null;

  // ---- REQ-206 ----
  @IsOptional() @IsNumber()
  subtotalCents?: number;
  @IsOptional() @IsNumber()
  taxRateBp?: number;
  @IsOptional() @IsNumber()
  taxCents?: number;
  @IsOptional() @IsString()
  serviceAddress?: string;
  @IsOptional() @IsString()
  serviceDateFrom?: string;
  @IsOptional() @IsString()
  serviceDateTo?: string;
  @IsOptional() @IsString()
  paymentInstructions?: string;
  @IsOptional() @IsObject()
  billTo?: CustomerSnapshot;
  @IsOptional() @IsString()
  sentAt?: string;
  /** REQ-202: set by the balance coordinator when payments exceed the amount; never from a request. */
  @IsOptional() @IsNumber()
  overpaidCents?: number | null;
  /** REQ-202: sum of confirmed payments, maintained by the balance coordinator. */
  @IsOptional() @IsNumber()
  paidCents?: number | null;
  /** REQ-928: how it was paid — the distinct methods of its payments, oldest
   *  first ("venmo", "check", …), set with paidAt by the balance coordinator
   *  (null while unpaid); never from a request. Printed as Electronic / Other
   *  by shared/documents/paid-how.ts. */
  @IsOptional() @IsArray() @IsString({ each: true })
  paidMethods?: string[] | null;
  /** REQ-497 (demo-loop cycle 3, m23): a STANDALONE invoice's text per
   *  language, written by TranslateInvoice — `lang` is the language the
   *  contractor typed in, and its slot is the typed text verbatim (the cache
   *  key: shared/documents/invoice-lang.ts projects a map only while it
   *  matches). Quote-linked invoices read the quote's maps instead. */
  @IsOptional() @IsString()
  lang?: string;
  @IsOptional() @IsObject()
  jobNameByLang?: Record<string, string>;
  @IsOptional() @IsObject()
  descriptionByLang?: Record<string, string>;
  /** REQ-1177: the note per language, written by TranslateInvoice (the slot
   *  of the language it was typed in is the typed text); never from a
   *  request. `null` removes it with the note. */
  @IsOptional() @IsObject()
  noteByLang?: Record<string, string> | null;
  /** REQ-488: set by reject-claim, cleared (null) by the next claim; never from a request. */
  @IsOptional() @IsString()
  claimRejectedAt?: string | null;
  @IsOptional() @IsString()
  claimRejectedMethod?: string | null;
  /** REQ-1227: when the owner was last texted/emailed about a claim on it; set by the public
   *  claim route, never from a request. */
  @IsOptional() @IsString()
  claimAlertedAt?: string | null;
  /** REQ-556: where the paid receipt reached the customer — "email" | "text"
   *  | "none". Set by MarkInvoicePaid / ConfirmPayment; never from a request. */
  @IsOptional() @IsString()
  receiptSentVia?: string;
  /** REQ-556: how signing's confirmation reached the customer for the
   *  milestone it billed — ["email", "text"]; [] = nobody. Set by
   *  SendSignedConfirmation; never from a request. */
  @IsOptional() @IsArray() @IsString({ each: true })
  deliveredVia?: string[];
  // ---- REQ-627: set by POST /invoices/:id/void only; never from a PUT ----
  @IsOptional() @IsString()
  voidedAt?: string;
  @IsOptional() @IsObject()
  voidedBy?: VoidedBy;
  @IsOptional() @IsString()
  voidReason?: string;
  /** the corrected draft made by "Void & duplicate" */
  @IsOptional() @IsString()
  replacedBy?: string;
}

export interface Invoice extends CreateInvoiceDto, NumberedFields {
  /** REQ-1177: see UpdateInvoiceDto — set by TranslateInvoice only. */
  noteByLang?: Record<string, string>;
  /** REQ-202: payments exceed the amount by this much (absent when they do not). */
  overpaidCents?: number;
  /** REQ-202: sum of confirmed payments. */
  paidCents?: number;
  /** REQ-928: the distinct methods of its payments, oldest first (paid only). */
  paidMethods?: string[];
  /** REQ-488 (demo m56): the contractor said "Didn't get it" to the last
   *  claim — when, and the method the customer had claimed. Shown on /i
   *  until the customer claims again (which clears both). */
  claimRejectedAt?: string;
  claimRejectedMethod?: string;
  /** REQ-1227: when the owner was last told (text + email) that the customer says they paid */
  claimAlertedAt?: string;
  /** REQ-627: when, by whom and why it was voided (status "void"). */
  voidedAt?: string;
  voidedBy?: VoidedBy;
  voidReason?: string;
  /** REQ-627: the corrected draft that replaced this voided invoice. */
  replacedBy?: string;
  id: string;
  /** Owner. Populated server-side from the auth context — never accept from request body. */
  userId: string;
  /** Optional on the request (quote-derived creates omit it) but ALWAYS
   *  present on stored rows — create() defaults it to +30 days. */
  dueDate: string;
  createdAt: string;
  updatedAt: string;
  /** Computed read-only field: never accepted from request bodies; projected on read. */
  urgency?: InvoiceUrgency;
  /** REQ-556: see UpdateInvoiceDto — the delivery results, server-written. */
  receiptSentVia?: string;
  deliveredVia?: string[];
  /** REQ-497: see UpdateInvoiceDto — set by TranslateInvoice only. */
  lang?: string;
  jobNameByLang?: Record<string, string>;
  descriptionByLang?: Record<string, string>;
}

export function parseCreateInvoice(input: unknown): CreateInvoiceDto {
  const dto = plainToInstance(CreateInvoiceDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid invoice: ${JSON.stringify(errors)}`);
  }
  return dto;
}

export function parseUpdateInvoice(input: unknown): UpdateInvoiceDto {
  const dto = plainToInstance(UpdateInvoiceDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid invoice patch: ${JSON.stringify(errors)}`);
  }
  return dto;
}
