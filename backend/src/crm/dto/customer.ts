import type { BalanceSubParts } from "#quote-flow/balance-sub.ts";
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  validateSync,
} from "#class-validator";
import { plainToInstance } from "#class-transformer";
import type { NumberedFields } from "@core/data/numbered-store/mod.ts";
import {
  customerContactError, // REQ-278
  secondContactClash, // REQ-1220
} from "#quote-flow/customer-contact.ts";

/**
 * REQ-715 (demo-loop cycle 5, m31 + c2-M29 + c3-m43 + c4-M34): the language
 * the customer reads. Every customer-facing send resolves to it when no
 * language is picked for that send (shared/quote-flow/comms-language.ts).
 * On edit, "" clears it.
 */
export type CustomerLanguage = "en" | "es";
export const CUSTOMER_LANGUAGES: CustomerLanguage[] = ["en", "es"];

export type ClientSegment = "property_mgmt" | "homeowner" | "small_biz" | "hoa";
export const CLIENT_SEGMENTS: ClientSegment[] = [
  "property_mgmt",
  "homeowner",
  "small_biz",
  "hoa",
];

export class CreateCustomerDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  /** REQ-1220: a second email — shown and searched; every send still goes
   *  to `email`, the primary. Checked like the first; never equal to it. */
  @IsOptional()
  @IsString()
  email2?: string;

  /** REQ-1220: a second phone — shown and searched; every text still goes
   *  to `phoneNumber`, the primary. Checked like the first; never equal to it. */
  @IsOptional()
  @IsString()
  phoneNumber2?: string;

  @IsOptional()
  @IsString()
  address?: string;

  /** REQ-625: the address in parts; the store composes `address` from them. */
  @IsOptional()
  @IsString()
  street?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsString()
  zip?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsIn(CLIENT_SEGMENTS)
  segment?: ClientSegment;

  @IsOptional()
  @IsBoolean()
  vip?: boolean;

  @IsOptional()
  @IsBoolean()
  isBusiness?: boolean;

  @IsOptional()
  @IsString()
  businessName?: string;

  /** REQ-715: the language they read; "" (the form's "Not set") is dropped. */
  @IsOptional()
  @IsIn([...CUSTOMER_LANGUAGES, ""])
  language?: CustomerLanguage;
}

export class UpdateCustomerDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phoneNumber?: string;

  /** REQ-1220: a second email — shown and searched; every send still goes
   *  to `email`, the primary. Checked like the first; never equal to it. */
  @IsOptional()
  @IsString()
  email2?: string;

  /** REQ-1220: a second phone — shown and searched; every text still goes
   *  to `phoneNumber`, the primary. Checked like the first; never equal to it. */
  @IsOptional()
  @IsString()
  phoneNumber2?: string;

  @IsOptional()
  @IsString()
  address?: string;

  /** REQ-625: the address in parts; the store composes `address` from them. */
  @IsOptional()
  @IsString()
  street?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  state?: string;

  @IsOptional()
  @IsString()
  zip?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  /** REQ-1267: change the customer's type; "" clears it (the edit form's "Not set"). */
  @IsOptional()
  @IsIn([...CLIENT_SEGMENTS, ""])
  segment?: ClientSegment | "";

  @IsOptional()
  @IsBoolean()
  vip?: boolean;

  @IsOptional()
  @IsBoolean()
  isBusiness?: boolean;

  @IsOptional()
  @IsString()
  businessName?: string;

  /** REQ-715: change the language they read; "" clears it. */
  @IsOptional()
  @IsIn([...CUSTOMER_LANGUAGES, ""])
  language?: CustomerLanguage | "";
}

export interface Customer
  extends CreateCustomerDto, Pick<NumberedFields, "number" | "seq"> {
  /** REQ-039 (NW-52): flagged, never erased — lists exclude it. */
  deletedAt?: string;
  id: string;
  /** Owner. Populated server-side from the auth context — never accept from request body. */
  userId: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * REQ-367 (demo-loop cycle 1, m10): the card's jobs line as a kind — the client
 * words it (`clientsDisplay.jobsSub.<kind>`) in the language live on screen.
 */
export type CustomerJobsSub = "overdue" | "active" | "scheduled" | "none";
/** REQ-271: "new" — nothing on the books yet (no quote, no paid invoice); was mislabelled "regular". */
export type CustomerStatus = "active" | "lead" | "owes" | "regular" | "cold" | "new";
export type CustomerLastTone = "hot" | "warm" | "cold";

/** REQ-323 — the lifecycle states `quoteState` / `invoiceState` (shared/documents/versions.ts) name. */
export type CustomerDocState =
  | "draft"
  | "scheduled"
  | "sent"
  | "accepted"
  | "declined"
  | "revised"
  | "claimed"
  | "paid"
  | "void"
  | "approved"
  | "pending";

/**
 * REQ-323 (demo-loop cycle 1, m20): one of the customer's documents, as the
 * card back lists it — its number ("Q-001" / "INV-5000"), state, amount and the
 * page that opens it (`/quotes?open=<id>` for a quote, `/i/<id>` for an invoice,
 * REQ-565: `/co/<id>` for a change order).
 */
export interface CustomerDocument {
  /** REQ-565 (demo m33): change orders are the customer's documents too */
  kind: "quote" | "invoice" | "change_order";
  id: string;
  number: string;
  state: CustomerDocState;
  /** a quote: the agreed total (the quote plus its approved change orders);
   *  a change order: its signed delta; an invoice: its amount */
  amountCents: number;
  /** REQ-565: a quote's approved change orders, summed — only when non-zero */
  changeOrdersCents?: number;
  url: string;
  updatedAt: string;
}

/**
 * Enriched customer row for the /clients page. Extends `Customer` with derived
 * rollups computed by `BuildCustomerCards`. Never persisted — pure projection.
 */
export interface CustomerCard extends Customer {
  /** REQ-367: the last activity's timestamp — the client words "how long ago" in the live language */
  lastWhen: string | null;
  lastTone: CustomerLastTone;
  balanceCents: number;
  /** REQ-924: the part of the balance past due (the sidebar's "$X overdue") */
  overdueCents: number;
  /** The balance sub-line in English — the neutral base (REQ-204/350). */
  balanceSub: string;
  /** REQ-350 + REQ-367: the same line as data; the client words it in the
   *  live language (shared/quote-flow/balance-sub.ts balanceSubLabel). */
  balanceSubParts?: BalanceSubParts;
  activeJobs: number;
  jobsSub: CustomerJobsSub;
  status: CustomerStatus;
  temp: number;
  daysSinceContact: number;
  revenue12moCents: number;
  /** REQ-323 — every quote and invoice of the customer, newest first. */
  documents: CustomerDocument[];
}

/**
 * A refused customer body. Danet answers `error.status || 500`, so this is a
 * 400; REQ-278 (demo M16): a malformed contact's message is the dictionary
 * key (`customer.invalidPhone` / `customer.invalidEmail`) the client shows.
 */
export class CustomerInputError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "CustomerInputError";
  }
}

/** REQ-278: a contact is checked when the customer is SAVED, not at send. */
function assertContact(
  dto: {
    email?: string;
    phoneNumber?: string;
    email2?: string;
    phoneNumber2?: string;
  },
): void {
  const key = customerContactError(dto);
  if (key) throw new CustomerInputError(key);
}

/**
 * REQ-1220 — the customer as it WILL be stored (an update merged over the
 * stored record) must not carry a second phone / email equal to its own
 * primary: `{phoneNumber2}` alone is checked against the stored phone.
 */
export function assertSecondContact(
  merged: {
    email?: string;
    phoneNumber?: string;
    email2?: string;
    phoneNumber2?: string;
  },
): void {
  const key = secondContactClash(merged);
  if (key) throw new CustomerInputError(key);
}

/** REQ-1220: the second values are stored trimmed; `dropBlank` (a create)
 *  leaves a blank one out, an update keeps "" (the store clears it). */
function trimSecond(
  dto: { email2?: string; phoneNumber2?: string },
  dropBlank: boolean,
): void {
  for (const k of ["email2", "phoneNumber2"] as const) {
    if (typeof dto[k] !== "string") continue;
    dto[k] = dto[k]!.trim();
    if (dropBlank && !dto[k]) delete dto[k];
  }
}

export function parseCreateCustomer(input: unknown): CreateCustomerDto {
  const dto = plainToInstance(CreateCustomerDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new CustomerInputError(`invalid customer: ${JSON.stringify(errors)}`);
  }
  assertContact(dto);
  trimSecond(dto, true);
  // REQ-715: "Not set" is no language at all, never a stored ""
  if ((dto.language as string | undefined) === "") delete dto.language;
  return dto;
}

export function parseUpdateCustomer(input: unknown): UpdateCustomerDto {
  const dto = plainToInstance(UpdateCustomerDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new CustomerInputError(
      `invalid customer patch: ${JSON.stringify(errors)}`,
    );
  }
  assertContact(dto);
  trimSecond(dto, false);
  return dto;
}
