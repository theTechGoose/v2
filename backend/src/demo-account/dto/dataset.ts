/**
 * The demo account's dataset, as plain data — what Hans's brief of 2026-11-28 asks for
 * ("DocuMonster Demo Account Build Prompt": Xavier's School for Gifted Youngsters), in the
 * product's own shapes. Nothing here touches a store: `SeedDemoAccount` writes it.
 *
 * Every date is a whole number of DAYS FROM THE DAY THE DEMO IS SEEDED (negative = that many days
 * ago, 0 = today, positive = ahead), so a reset refreshes them and the account always looks active.
 * Every amount is INTEGER CENTS. Records point at each other by `key`, never by id.
 */

/** days from the seed day: -14 = two weeks ago, 0 = today, 7 = a week ahead */
export type DayOffset = number;

export interface DemoBusiness {
  /** the account owner's display name (user.name) */
  ownerName: string;
  businessName: string;
  legalName: string;
  /** the brief's business description — the product has no field for it; it is printed in the handbook and the HR settings */
  description: string;
  /** with scheme */
  websiteUrl: string;
  /** the brief's placeholder, "00-0000000" — stored masked, never raw */
  taxId: string;
  street: string;
  city: string;
  /** 2-letter */
  state: string;
  postal: string;
  /** IANA */
  timezone: string;
  insuranceProvider: string;
  insurancePolicyNumber: string;
  insuranceCoverageCents: number;
  /** when the policy expires, days ahead */
  insuranceExpires: DayOffset;
  /** how a customer may pay — printed on every invoice */
  paymentInstructions: string;
  /** the check's mailing line */
  checkMailTo: string;
  /** a Zelle handle on the reserved .example domain */
  zelleHandle: string;
}

export interface DemoCustomer {
  key: string;
  /** the hero or villain name — the primary display name */
  name: string;
  /** the person behind it */
  contactName: string;
  /** the property or project location name ("Logan's Cabin") — the product has no field for it:
   *  it leads the notes and every service address of this customer */
  propertyName: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  /** unique, on the reserved .example domain */
  email: string;
  /** a short note; a few are in Spanish */
  notes: string;
  /** the language the customer reads (unset = the account's) */
  language?: "en" | "es";
  segment?: "property_mgmt" | "homeowner" | "small_biz" | "hoa";
  vip?: boolean;
  /** when the customer was added */
  added: DayOffset;
}

/** a service the crews do — the field module's task type (the crews' "skills") */
export interface DemoService {
  key: string;
  name: string;
  description: string;
}

export interface DemoWorker {
  key: string;
  name: string;
  role: "foreman" | "worker";
  crew: string;
  language: "en" | "es";
}

export interface DemoCrew {
  key: string;
  name: string;
  /** a hex colour */
  color: string;
  /** the team leader — one of the crew's workers */
  foreman: string;
  /** every worker in the crew, the foreman included */
  members: string[];
  /** the services it does */
  services: string[];
}

export interface DemoLine {
  description: string;
  /** Spanish text of the line, where the document is bilingual */
  descriptionEs?: string;
  quantity: number;
  unit: string;
  /** per unit */
  priceCents: number;
}

/** where a job stands — the brief's "scheduled, in-progress, completed, and awaiting-approval" */
export type DemoJobState =
  | "awaiting_approval"
  | "scheduled"
  | "in_progress"
  | "completed";

/** the product's stored quote statuses (shared/quote-flow/quote-status.ts): a decline is "lost" */
export type DemoQuoteStatus = "draft" | "sent" | "viewed" | "accepted" | "lost";

/** the terms wizard's payment answers the product can split into milestones */
export type DemoPaymentTerms =
  | "Due Now"
  | "50/50"
  | "30/30/40"
  | "Payment upon completion";

export interface DemoQuote {
  key: string;
  customer: string;
  /** three words or less */
  jobName: string;
  /** one line */
  summary: string;
  /** the scope of work, a short paragraph */
  description: string;
  /** the scope in Spanish, where the document is bilingual */
  descriptionEs?: string;
  jobNameEs?: string;
  lines: DemoLine[];
  status: DemoQuoteStatus;
  created: DayOffset;
  /** set unless a draft */
  sent?: DayOffset;
  /** set when accepted */
  accepted?: DayOffset;
  /** set when lost (declined) */
  declined?: DayOffset;
  declineReason?: string;
  declineNote?: string;
  /** the agreement's terms — set on everything that was sent */
  paymentTerms?: DemoPaymentTerms;
  /** the wizard's wording: "1 week", "2 weeks", "2–3 days", "6 weeks" … */
  duration?: string;
  /** "1 year", "2 years", "6 months", "No warranty" */
  warranty?: string;
  start?: DayOffset;
  completion?: DayOffset;
  /** the crew that does (or did) the job — set on every job */
  crew?: string;
  /** set on the brief's twelve jobs; an accepted quote is a job */
  job?: DemoJobState;
  /** a revised quote: the version it is at (2 = revised once). Default 1. */
  version?: number;
}

/**
 * The brief's invoice variety — what the invoice must READ as on screen — plus the product's own
 * "scheduled": signing an agreement makes EVERY milestone's invoice at once, the first sent and the
 * later ones scheduled (not yet in front of the customer). A scheduled invoice has no `issued` and
 * no payments, and does not count toward the brief's eighteen.
 */
export type DemoInvoiceKind =
  | "draft"
  | "unpaid"
  | "partially_paid"
  | "paid"
  | "overdue"
  | "scheduled";

export interface DemoPayment {
  amountCents: number;
  method:
    | "cash"
    | "check"
    | "ach"
    | "card"
    | "venmo"
    | "zelle"
    | "cashapp"
    | "paypal"
    | "other";
  received: DayOffset;
  /** always marked as demo data: "DEMO-…" */
  reference: string;
}

export interface DemoInvoice {
  key: string;
  customer: string;
  /** the accepted quote it bills; absent = the standalone invoice */
  quote?: string;
  /** what this bill is, in a few words ("Deposit", "Progress billing 2 of 3", "Final balance") */
  label: string;
  /** the invoice's amount BEFORE its change orders — an approved change order adds its delta */
  amountCents: number;
  /** "Invoice X of Y" of its quote */
  installmentIndex?: number;
  installmentTotal?: number;
  kind: DemoInvoiceKind;
  /** when it was issued and sent; absent on a draft */
  issued?: DayOffset;
  /** past (negative) = past due */
  due: DayOffset;
  payments: DemoPayment[];
  /** the standalone invoice's own lines and job name */
  lines?: DemoLine[];
  jobName?: string;
  description?: string;
}

export interface DemoChangeOrder {
  key: string;
  /** the invoice it adjusts (the product ties a change order to an invoice) */
  invoice: string;
  description: string;
  /** signed: + adds */
  deltaCents: number;
  status: "pending" | "approved";
  created: DayOffset;
  decided?: DayOffset;
  /** who approved it, as typed on the customer's page — a simulated signature, marked as demo */
  approvedName?: string;
}

export interface DemoWorkOrder {
  key: string;
  customer: string;
  quote?: string;
  invoice?: string;
  description: string;
  /** a crew's key — printed as "<crew name> — <foreman>" */
  crew: string;
  scheduled: DayOffset;
  completed?: DayOffset;
  /** the product's: open = upcoming, in_progress = active, done = completed */
  status: "open" | "in_progress" | "done";
  notes: string;
}

/** one piece of scheduled field work on one day (the field module's one-off task) */
export interface DemoVisit {
  key: string;
  customer: string;
  service: string;
  crew: string;
  day: DayOffset;
  /** a multi-day job's last day */
  endDay?: DayOffset;
  priceCents: number;
  status: "assigned" | "complete";
  /** the office's note */
  note?: string;
}

export interface DemoHrDocument {
  key: string;
  /** admin-facing title */
  name: string;
  /** what the hire sees */
  label: string;
  category: string;
  /** ack = read and acknowledge; sign = signed */
  kind: "ack" | "sign";
  /** the document itself: short, readable HTML (h2 / p / ul / li / strong only) */
  html: string;
}

export interface DemoDepartment {
  key: string;
  name: string;
  division: "inbound" | "outbound";
  /** the packet a hire of this department signs, in order */
  documents: string[];
}

export interface DemoHire {
  key: string;
  firstName: string;
  lastName: string;
  /** on the reserved .example domain */
  email: string;
  department: string;
  start: DayOffset;
  /** the product's hire statuses */
  status: "invited" | "opened" | "signing" | "signed" | "active";
  /** when the packet was sent */
  invited: DayOffset;
  /** when the hire first opened it */
  opened?: DayOffset;
  /** the documents of the packet already acknowledged or signed, each with its day */
  done: { document: string; day: DayOffset }[];
  /** one line for the walkthrough: who this is */
  note: string;
}

export interface DemoDataset {
  business: DemoBusiness;
  customers: DemoCustomer[];
  services: DemoService[];
  workers: DemoWorker[];
  crews: DemoCrew[];
  quotes: DemoQuote[];
  invoices: DemoInvoice[];
  changeOrders: DemoChangeOrder[];
  workOrders: DemoWorkOrder[];
  visits: DemoVisit[];
  hrDocuments: DemoHrDocument[];
  departments: DemoDepartment[];
  hires: DemoHire[];
}
