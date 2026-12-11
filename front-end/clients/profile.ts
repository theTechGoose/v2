/**
 * HTTP client for the /settings page.
 *
 * Backend reference: users/entrypoints/profile-composite-controller/mod.ts
 *   GET /profile                       → ProfileSnapshot (auth)
 */
import { api, type ApiOptions } from "../lib/api.ts";
import type { NumberingStarts } from "../../shared/documents/numbering.ts";
import type { NumberingView } from "../../shared/documents/numbering-settings.ts";

export type { NumberingStarts, NumberingView };

export interface BusinessIdentity {
  userId: string;
  /** Backend persists this as `businessName`. We expose both names from
   *  the same field so older callers reading `displayName` keep working. */
  businessName?: string;
  displayName?: string;
  legalName?: string;
  businessLicense?: string;
  logoFileId?: string;
  logoUrl?: string;
  tagline?: string;
  websiteUrl?: string;
  /** REQ-174: the default days a customer has to pay an invoice */
  invoiceNetDays?: number;
  /** REQ-788: the overhead cost per recurring visit, in cents */
  fieldOverheadCents?: number;
  /** REQ-788 AMENDMENT: flat cents per visit, or a percent of the visit's services */
  fieldOverheadMode?: "flat" | "percent";
  fieldOverheadPct?: number;
  /** REQ-926: the fee a chargeback adds to the reopened invoice (the modal's default), cents */
  chargebackFeeCents?: number;
  /** Language the contractor's customers receive outbound comms in
   *  (quotes/SMS/email/docs). Distinct from the contractor's UI language.
   *  Defaults to "en" when unset. Stays the DEFAULT (first enabled). */
  commsLanguage?: string;
  /** The set of languages the contractor can SEND paperwork in — drives the
   *  Settings checkboxes and the "Send in" buttons on the quote-review card.
   *  Unset → `sendLanguagesOf` (shared/quote-flow/comms-language.ts, REQ-348):
   *  the legacy `commsLanguage`, else the default from user.language. */
  commsLanguages?: string[];
  /** REQ-172: the business's IANA time zone (the 9 am schedule texts follow it) */
  timezone?: string;
  /** REQ-623: automatic payment reminders — unset → on, day 3/7/14/30
   *  (shared/quote-flow/reminder-settings.ts) */
  reminders?: { enabled: boolean; days: number[] };
  /** REQ-1224: Settings → "Tell workers about new assignments" — unset → both on
   *  (shared/field/worker-notices.ts) */
  workerNotices?: { text: boolean; email: boolean };
  /** Per-method enable flags + handles (Venmo @, Zelle email, etc.).
   *  Shape mirrors backend AcceptedPaymentMethods but kept permissive so
   *  consumers only need the .enabled flag for gating logic. */
  acceptedPaymentMethods?:
    & Partial<
      Record<
        | "check"
        | "venmo"
        | "zelle"
        | "cashapp"
        | "paypal"
        | "cash"
        | "ach"
        | "card"
        | "other",
        {
          enabled?: boolean;
          handle?: string;
          cashtag?: string;
          mailTo?: string;
          routingNumber?: string;
          accountNumberMasked?: string;
          instructions?: string;
        }
      >
    >
    & {
      /** REQ-630: the business's other payment links (name + https url), in display order */
      links?: Array<
        { id: string; name: string; url: string; enabled?: boolean }
      >;
    };
  createdAt: string;
  updatedAt: string;
}

export interface BusinessAddress {
  userId: string;
  street?: string;
  unit?: string;
  city?: string;
  state?: string;
  postal?: string;
  country?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessInsurance {
  userId: string;
  provider?: string;
  policyNumber?: string;
  coverageCents?: number;
  expiresAt?: string;
  /** Pointer to the uploaded proof-of-insurance file (files module). */
  insuranceFileId?: string;
  insuranceUploadedAt?: string;
  createdAt: string;
  updatedAt: string;
}

/** Mirrors backend users/dto/contract-defaults.ts. REQ-622: no paymentTermsDays / depositPct /
 *  warrantyDays — the payment terms are identity.invoiceNetDays ("Days to pay an invoice"). */
export interface ContractDefaults {
  userId: string;
  defaultTerms?: string;
  paymentInstructions?: string;
  paymentTermsTemplateId?: string;
  warrantyMonths?: number;
  terminationNoticeDays?: number;
  disputeResolution?: "mediation" | "arbitration" | "court";
  governingState?: string;
  createdAt: string;
  updatedAt: string;
}

/** REQ-624 — the person signed in while acting for someone else's account (an invited editor) */
export interface ActorView {
  id: string;
  /** never the owner's: her own name, else the invite's for this account, else her phone */
  name: string;
  /** she has no name anywhere — the app asks her once (ActorNamePrompt) */
  needsName: boolean;
  /** her own number */
  phoneNumber: string;
  email?: string;
  /** REQ-631 — HER UI language (PUT /me { language } while acting writes her record, never the owner's) */
  language?: "en" | "es";
  /** REQ-929 — HER sign-out-after-inactivity minutes (PUT /me while acting writes hers) */
  idleLogoutMinutes?: number;
  /** REQ-1225 — HER top-bar search mode */
  searchMode?: "full" | "simple";
  /** REQ-1239 — HER text size */
  textSize?: "normal" | "large" | "larger";
}

export interface ProfileUser {
  id: string;
  phoneNumber: string;
  name?: string;
  email?: string;
  language?: "en" | "es";
  /** REQ-929 — sign out after this many idle minutes (0/unset = Never) */
  idleLogoutMinutes?: number;
  /** REQ-1225 — the top-bar search: "simple" (client names only) or "full" (unset = full) */
  searchMode?: "full" | "simple";
  /** REQ-1239 — the text size: "normal", "large" or "larger" (unset = normal) */
  textSize?: "normal" | "large" | "larger";
  /** REQ-1226 — the owner's rule for everyone on the account: sign out after this many idle
   *  minutes (0/unset = each person decides) */
  accountIdleLogoutMinutes?: number;
  /** Super-admin flag — drives the sidebar Admin tab. Server-enforced. */
  superAdmin?: boolean;
  /** ISO timestamp of the first time the user reached the end of the /welcome
   *  wizard or left it. A record, not a gate (REQ-091): the wizard returns
   *  until every question is answered. */
  onboardedAt?: string;
  /** Whether that first time was a skip vs. a real finish. */
  onboardingSkipped?: boolean;
  /** REQ-227: question → ISO time its wizard step's Skip was pressed */
  onboardingDeferred?: Partial<Record<string, string>>;
  /** REQ-624 — present while acting: the person signed in (PUT /me answers with it too) */
  actor?: ActorView;
  createdAt: number;
  updatedAt: number;
}

/** REQ-054 — the plan picked in onboarding or settings. Mirrors backend users/dto/plan.ts. */
export type PlanId = "free" | "monster" | "assist" | "test";
export interface UserPlan {
  userId: string;
  planId: PlanId;
  /** free — stored free; pending — a paid pick waiting on its pay page; active — the due settled;
   *  past_due — REQ-061: the latest month could not be collected, its pay page is payUrl */
  status: "free" | "pending" | "active" | "past_due";
  chosenAt: string;
  activatedAt?: string;
  customerId?: string;
  dueId?: string;
  /** the CRM's pay page: the first month's while pending, the past-due month's while past due */
  payUrl?: string;
  /** REQ-061 — the CRM's monthly billing behind an active plan */
  subscriptionId?: string;
  nextBillAt?: string;
  cardBrand?: string;
  cardLast4?: string;
  /** REQ-064 — the merchant account the pick named; absent = the CRM's default */
  merchant?: string;
  /** REQ-127 — a pending upgrade: what its due is for (the difference) and the plan it comes from;
   *  a downgrade: the plan it came from and when the cheaper billing starts */
  dueCents?: number;
  switchedFrom?: PlanId;
  firstBillAt?: string;
  /** REQ-129 — what the first month paid through (a month after activation), and what the next
   *  bill is for: the prorated days to the month's end on the first 1st, the full price after */
  paidThrough?: string;
  nextBillCents?: number;
  /** REQ-106 — on a pending pick with no page yet: the CRM has no account by that name (final), or
   *  the link builder has not answered (still being tried). Absent and no payUrl = being prepared. */
  payLinkError?: "merchant-unknown" | "payments-unavailable";
  updatedAt: string;
  /** REQ-1274 — only on the reply to a pick (POST /me/plan): this pick is the account's first
   *  plan and it is Monster Free — the page it lands on fires the ads' StartTrial */
  trialStarted?: boolean;
}

export interface ProfileSnapshot {
  user: ProfileUser;
  identity: BusinessIdentity | null;
  address: BusinessAddress | null;
  insurance: BusinessInsurance | null;
  tax: { tinMasked?: string; w9FileId?: string; w9UploadedAt?: string } | null;
  contractDefaults: ContractDefaults | null;
  references: unknown[];
  /** REQ-054 — null until a pick (read as free) */
  plan?: UserPlan | null;
  initials: string;
  /** REQ-624 — present while acting: the person signed in; `initials` are then hers */
  actor?: ActorView;
  /** REQ-198 — the account's own number ("DM-0001") */
  accountNumber?: string;
  /** Phone-area-code guess for the business state — present only when we
   *  have a guess AND no address state is set yet. Drives the /welcome
   *  wizard's tap-to-confirm state pre-selection. */
  suggestedState?: string;
}

export const profileClient = {
  get: (opts: ApiOptions = {}) => api.get<ProfileSnapshot>("/profile", opts),
  /** PATCH the authenticated user (name, email, language). */
  updateUser: (patch: Record<string, unknown>, opts: ApiOptions = {}) =>
    api.put<ProfileUser>("/me", patch, opts),
  /** PATCH the business identity (businessName, logoFileId, acceptedPaymentMethods, …). */
  updateIdentity: (patch: Record<string, unknown>, opts: ApiOptions = {}) =>
    api.put<BusinessIdentity>("/profile/identity", patch, opts),
  /** PUT the mailing address (street, city, state, postal, country). */
  updateAddress: (patch: Record<string, unknown>, opts: ApiOptions = {}) =>
    api.put<BusinessAddress>("/profile/address", patch, opts),
  /** PUT insurance details (provider, policyNumber, coverageCents, expiresAt, insuranceFileId). */
  updateInsurance: (patch: Record<string, unknown>, opts: ApiOptions = {}) =>
    api.put<BusinessInsurance>("/profile/insurance", patch, opts),
  /** PUT W-9 + TIN (w9FileId, tin). Server hashes/masks the TIN; never stores it raw. */
  updateTax: (
    patch: Record<string, unknown>,
    opts: ApiOptions = {},
  ) =>
    api.put<{ tinMasked?: string; w9FileId?: string; w9UploadedAt?: string }>(
      "/profile/tax",
      patch,
      opts,
    ),
  /** Irreversibly wipe the authenticated account and 100% of its data.
   *  Hits GET /me/wipe (scoped to the caller's session) and logs them out. */
  wipeAccount: (opts: ApiOptions = {}) =>
    api.get<{ ok: true; deleted: number }>("/me/wipe", opts),
  /** REQ-198/199 — the account number, the starting numbers, the next number
   *  of every kind and which kinds already issued (locked). */
  numbering: (opts: ApiOptions = {}) =>
    api.get<NumberingView>("/profile/numbering", opts),
  /** REQ-199 — set starting numbers (only the changed kinds). 409
   *  `numbering_locked` {kinds} when a kind already issued a number. */
  updateNumbering: (patch: NumberingStarts, opts: ApiOptions = {}) =>
    api.put<NumberingView>("/profile/numbering", patch, opts),
  /** REQ-199 — clear every record of the account (customers, quotes,
   *  invoices, change orders, work orders, payments) and restart numbering;
   *  keeps the account, its settings and this session. Owner only. */
  setupReset: (opts: ApiOptions = {}) =>
    api.post<{ ok: true }>("/me/setup-reset", undefined, opts),
  /** REQ-220 (+ AMENDMENT: no code) — "Transfer account": the account moves onto
   *  `phoneNumber` at once and this session ends. 409 `same_number` | `phone_taken`,
   *  400 `bad_phone`; 403 for an admin acting for the account. */
  transferAccount: (phoneNumber: string, opts: ApiOptions = {}) =>
    api.post<{ ok: true; phoneNumber: string }>(
      "/me/transfer",
      { phoneNumber },
      opts,
    ),
};

/** REQ-058 — the CRM customer this account is (null before the first sync). Mirrors the backend's CrmCustomer. */
export interface CrmCustomer {
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  externalRef?: string;
}

/** REQ-054 — the plan: pick one; REQ-133 — every read of a pending one asks the CRM of its due (nothing to refresh). */
export const planClient = {
  get: (opts: ApiOptions = {}) => api.get<UserPlan | null>("/me/plan", opts),
  choose: (planId: PlanId, opts: ApiOptions = {}) =>
    api.post<UserPlan>("/me/plan", { planId }, opts),
  /** REQ-058 — what the CRM holds for this account */
  crmCustomer: (opts: ApiOptions = {}) =>
    api.get<CrmCustomer | null>("/me/crm-customer", opts),
  /** REQ-057 — what the app's stand-in pay page presses: settles the due on the fake (404 on the real client) */
  fakePaid: (dueId: string, opts: ApiOptions = {}) =>
    api.post<UserPlan>("/me/plan/fake-paid", { dueId }, opts),
};
