/**
 * REQ-625 — the ONE customer form's rules, shared by every entry point that
 * creates a customer (Clients page, new invoice, the assistant's customer
 * step) and by the edit form (PUT /customers/:id). Pure: no DOM, no i18n.
 */
import { formatPhoneInput } from "../quote-flow/format-helpers.ts";
import { splitAddress } from "../customer-address/mod.ts";
import { phoneKey } from "../quote-flow/customer-dedupe.ts";

export interface CustomerFormValues {
  name: string;
  businessName: string;
  phone: string;
  email: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  notes: string;
  /** REQ-1220: the second phone / email — present only once revealed (or
   *  stored); a form without them saves exactly as before */
  phone2?: string;
  email2?: string;
}

export type CustomerFormField = Exclude<
  keyof CustomerFormValues,
  "phone2" | "email2"
>;

/** REQ-1220: the optional second contact, on its own list so the forms
 *  that never show it (the assistant's) are untouched. */
export type SecondContactField = "phone2" | "email2";
export const SECOND_CONTACT_FIELDS: SecondContactField[] = ["phone2", "email2"];

/** The QuickBooks customer shape (name, company, phone, email, street, city,
 *  state, zip) plus notes — in the order the form shows them. */
export const CUSTOMER_FORM_FIELDS: CustomerFormField[] = [
  "name",
  "businessName",
  "phone",
  "email",
  "street",
  "city",
  "state",
  "zip",
  "notes",
];

export function emptyCustomerForm(): CustomerFormValues {
  return {
    name: "",
    businessName: "",
    phone: "",
    email: "",
    street: "",
    city: "",
    state: "",
    zip: "",
    notes: "",
  };
}

/** What a stored customer can carry (the backend's Customer, any subset). */
export interface CustomerLike {
  name?: string;
  businessName?: string;
  phoneNumber?: string;
  email?: string;
  address?: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  notes?: string;
  /** REQ-1220 */
  phoneNumber2?: string;
  email2?: string;
  /** REQ-1267: the rest of what POST /customers accepts */
  language?: string;
  isBusiness?: boolean;
  vip?: boolean;
  segment?: string;
}

const s = (v: unknown): string => (typeof v === "string" ? v : "");

/** Prefill the edit form. Stored parts win; a customer saved before the
 *  parts existed has its one-line address split (unreadable text → street). */
export function customerFormFrom(
  c: CustomerLike | null | undefined,
): CustomerFormValues {
  if (!c) return emptyCustomerForm();
  const hasParts = [c.street, c.city, c.state, c.zip].some((p) => s(p).trim());
  const parts = hasParts
    ? { street: s(c.street), city: s(c.city), state: s(c.state), zip: s(c.zip) }
    : splitAddress(c.address);
  return {
    name: s(c.name),
    businessName: s(c.businessName),
    phone: s(c.phoneNumber),
    email: s(c.email),
    street: s(parts.street),
    city: s(parts.city),
    state: s(parts.state),
    zip: s(parts.zip),
    notes: s(c.notes),
    // REQ-1220: only a stored second value puts the field in the form
    ...(s(c.phoneNumber2).trim() ? { phone2: s(c.phoneNumber2) } : {}),
    ...(s(c.email2).trim() ? { email2: s(c.email2) } : {}),
  };
}

/** REQ-1220: "same" — a second phone / email equal to its own primary */
export type CustomerFormErrors = Partial<
  Record<
    "name" | "phone" | "email" | "phone2" | "email2",
    "required" | "invalid" | "same"
  >
>;

/** Lenient: any format (spaces, dots, dashes, parens, +country, ext) with at
 *  least 7 digits — a local number is the shortest a contractor would save. */
export function isPhoneLike(raw: string): boolean {
  return raw.replace(/\D/g, "").length >= 7;
}

/** Lenient: something@something.tld, no spaces. */
export function isEmailLike(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());
}

export function validateCustomerForm(
  v: CustomerFormValues,
): CustomerFormErrors {
  const out: CustomerFormErrors = {};
  if (!v.name.trim()) out.name = "required";
  if (v.phone.trim() && !isPhoneLike(v.phone)) out.phone = "invalid";
  if (v.email.trim() && !isEmailLike(v.email)) out.email = "invalid";
  // REQ-1220: the second phone / email — the first's rule, and not the first again
  const phone2 = (v.phone2 ?? "").trim();
  const email2 = (v.email2 ?? "").trim();
  if (phone2 && !isPhoneLike(phone2)) out.phone2 = "invalid";
  else if (phone2 && phoneKey(phone2) === phoneKey(v.phone)) {
    out.phone2 = "same";
  }
  if (email2 && !isEmailLike(email2)) out.email2 = "invalid";
  else if (email2 && email2.toLowerCase() === v.email.trim().toLowerCase()) {
    out.email2 = "same";
  }
  return out;
}

/** REQ-1220 — the dictionary key for one field's error (the form shows it
 *  under that field). */
export function customerFormErrorKey(
  f: keyof CustomerFormErrors,
  e: NonNullable<CustomerFormErrors[keyof CustomerFormErrors]>,
): string {
  if (f === "name") return "customerForm.err.nameRequired";
  if (e === "same") {
    return f === "phone2"
      ? "customerForm.err.phone2Same"
      : "customerForm.err.email2Same";
  }
  return f === "phone" || f === "phone2"
    ? "customerForm.err.phoneInvalid"
    : "customerForm.err.emailInvalid";
}

/** REQ-1220 — the first contact error a form that owns its own submit (New
 *  invoice's new client) blocks on: phone, email, second phone, second email. */
export function customerFormContactErrorKey(
  errors: CustomerFormErrors,
): string | null {
  for (const f of ["phone", "email", "phone2", "email2"] as const) {
    const e = errors[f];
    if (e) return customerFormErrorKey(f, e);
  }
  return null;
}

/**
 * The as-you-type phone mask, made lenient: a plain US number still reads
 * "(512) 555-0101" as it is typed, but anything typed with a "+" (another
 * country), with letters (an extension) or longer than a US number is left
 * exactly as typed — the old mask cut every number to ten digits.
 */
export function formatPhoneLenient(raw: string): string {
  const v = raw ?? "";
  if (!v.trim()) return "";
  if (v.trim().startsWith("+")) return v;
  if (/[A-Za-z#]/.test(v)) return v;
  const d = v.replace(/\D/g, "");
  if (d.length > 11 || (d.length === 11 && !d.startsWith("1"))) return v;
  return formatPhoneInput(v);
}

const API_KEY: Record<CustomerFormField, string> = {
  name: "name",
  businessName: "businessName",
  phone: "phoneNumber",
  email: "email",
  street: "street",
  city: "city",
  state: "state",
  zip: "zip",
  notes: "notes",
};

export interface CustomerPayload {
  name: string;
  businessName?: string;
  phoneNumber?: string;
  email?: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  notes?: string;
  /** REQ-715: the customer's language; left out when not set */
  language?: "en" | "es";
  /** REQ-1220: the second phone / email */
  phoneNumber2?: string;
  email2?: string;
  /** REQ-1267: a business customer, a VIP, the customer's type */
  isBusiness?: boolean;
  vip?: boolean;
  segment?: CustomerSegment;
}

/**
 * REQ-1267 — what POST /customers accepts besides the form's text fields and
 * the language: whether the customer is a business, a VIP, and their type
 * (the backend's ClientSegment). The edit form carries them, so nothing a
 * customer can be created with is fixed afterwards.
 */
export const CUSTOMER_SEGMENTS = [
  "property_mgmt",
  "homeowner",
  "small_biz",
  "hoa",
] as const;
export type CustomerSegment = typeof CUSTOMER_SEGMENTS[number];

export interface CustomerExtras {
  isBusiness: boolean;
  vip: boolean;
  /** "" is "Not set" */
  segment: "" | CustomerSegment;
}

export function emptyCustomerExtras(): CustomerExtras {
  return { isBusiness: false, vip: false, segment: "" };
}

/** REQ-1267: the edit form starts from the stored values */
export function customerExtrasFrom(
  c: CustomerLike | null | undefined,
): CustomerExtras {
  const seg = c?.segment;
  return {
    isBusiness: c?.isBusiness === true,
    vip: c?.vip === true,
    segment: (CUSTOMER_SEGMENTS as readonly string[]).includes(seg ?? "")
      ? seg as CustomerSegment
      : "",
  };
}

/**
 * REQ-1220 — the form's values as they are saved: a second phone / email
 * with no first moves up to first (every send goes to the first), so a
 * customer is never left with only a "Phone 2".
 */
function promoteSecond(v: CustomerFormValues): CustomerFormValues {
  const out = { ...v };
  if (!out.phone.trim() && (out.phone2 ?? "").trim()) {
    out.phone = out.phone2!;
    out.phone2 = "";
  }
  if (!out.email.trim() && (out.email2 ?? "").trim()) {
    out.email = out.email2!;
    out.email2 = "";
  }
  return out;
}

const SECOND_API_KEY: Record<SecondContactField, "phoneNumber2" | "email2"> = {
  phone2: "phoneNumber2",
  email2: "email2",
};

/** POST /customers: every filled field, trimmed; empty ones left out.
 *  REQ-715: a picked language ("en" | "es") rides along; "Not set" is left out. */
export function customerCreatePayload(
  form: CustomerFormValues,
  language?: string,
  extras?: CustomerExtras, // REQ-1267: only what is set
): CustomerPayload {
  const v = promoteSecond(form); // REQ-1220
  const out: Record<string, string> = {};
  for (const f of CUSTOMER_FORM_FIELDS) {
    const val = v[f].trim();
    if (val) out[API_KEY[f]] = val;
  }
  for (const f of SECOND_CONTACT_FIELDS) {
    const val = (v[f] ?? "").trim();
    if (val) out[SECOND_API_KEY[f]] = val;
  }
  out.name = v.name.trim();
  if (language === "en" || language === "es") out.language = language;
  const flags = out as Record<string, string | boolean>;
  if (extras?.isBusiness) flags.isBusiness = true;
  if (extras?.vip) flags.vip = true;
  if (extras?.segment) flags.segment = extras.segment;
  return out as unknown as CustomerPayload;
}

/** PUT /customers/:id: every field — an emptied one clears it; the address
 *  parts always travel together so the server recomposes `address`.
 *  REQ-1220: the second phone / email go only when the form carries them
 *  (revealed or stored); "" clears. */
export function customerUpdatePayload(
  form: CustomerFormValues,
): CustomerPayload & Required<Pick<CustomerPayload, TextApiKey>> {
  const v = promoteSecond(form);
  const out: Record<string, string> = {};
  for (const f of CUSTOMER_FORM_FIELDS) out[API_KEY[f]] = v[f].trim();
  for (const f of SECOND_CONTACT_FIELDS) {
    if (v[f] !== undefined) out[SECOND_API_KEY[f]] = (v[f] ?? "").trim();
  }
  return out as unknown as
    & CustomerPayload
    & Required<Pick<CustomerPayload, TextApiKey>>;
}

/** the form's text fields as the API names them (every edit sends each one) */
type TextApiKey =
  | "name"
  | "businessName"
  | "phoneNumber"
  | "email"
  | "street"
  | "city"
  | "state"
  | "zip"
  | "notes";

/** REQ-1267: the PUT body — every field, the language and the type "" when cleared */
export type CustomerEditPayload =
  & Omit<CustomerPayload, "language" | "segment">
  & Required<Pick<CustomerPayload, TextApiKey>>
  & {
    language: "" | "en" | "es";
    isBusiness: boolean;
    vip: boolean;
    segment: "" | CustomerSegment;
  };

/**
 * REQ-1267 — the edit form's Save: every field the customer can be created
 * with, in one PUT /customers/:id body. The text fields as
 * `customerUpdatePayload` sends them; the language always ("" — "Not set" —
 * clears it); business and VIP as true / false; the type ("" clears it).
 */
export function customerEditPayload(
  form: CustomerFormValues,
  language: string,
  extras: CustomerExtras,
): CustomerEditPayload {
  return {
    ...customerUpdatePayload(form),
    language: language === "en" || language === "es" ? language : "",
    isBusiness: extras.isBusiness,
    vip: extras.vip,
    segment: extras.segment,
  };
}
