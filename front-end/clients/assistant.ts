/**
 * HTTP client for the /assistant page.
 *
 * Wraps the backend's `agents/*` routes. The chat module is still being built
 * server-side — for v1 the page falls back to a static seed when the backend
 * returns an empty list (or 404).
 */
import { api, ApiError, type ApiOptions } from "../lib/api.ts";
import { type ChatStreamEvent, readChatStream } from "../lib/chat-stream.ts"; // REQ-670
import { MUTATION_EVENT } from "../lib/ticker-pick.ts";
import type { AssistantDraft } from "../../shared/quote-flow/assistant-draft.ts";
import type { ThreadStatus } from "../../shared/quote-flow/chat-header.ts";
import type { ChatStepHint } from "../../shared/quote-flow/step-composer.ts"; // REQ-392

/** Minimal mirror of the backend Quote DTO — the frontend only needs the
 *  fields read from `getQuote`. Defined here (not in dashboard.ts) because
 *  dashboard.ts already grew large; centralize when a third caller appears. */
export interface QuoteLineItem {
  description: string;
  quantity?: number;
  unit?: string;
  price?: number;
}
export interface QuoteTerm {
  stepId: string;
  label: string;
  value: string;
}
export interface Quote {
  id: string;
  userId: string;
  customerId?: string;
  summary: string;
  /** Polished narrative produced from the user's raw job-details input. */
  description?: string;
  lineItems: QuoteLineItem[];
  estimatedTotal: number;
  status:
    | "draft"
    | "sent"
    | "viewed"
    | "accepted"
    | "lost"
    | "declined"
    | "expired";
  /** Wizard-captured agreement terms — the quote IS the agreement. */
  terms?: QuoteTerm[];
  sentAt?: string;
  acceptedAt?: string;
  acceptedName?: string;
  createdAt: string;
  updatedAt: string;
  [k: string]: unknown;
}

/** One of three scope-of-work options returned by generateJobOptions.
 *  The "Job Details" picker screen renders these as editable bullet
 *  lists; the picked option's surviving bullets become the quote's
 *  description, and its jobName/summary seed the quote. */
export interface JobOptionLang {
  jobName: string;
  summary: string;
  bullets: string[];
}

export interface JobOption {
  id: string;
  jobName: string;
  summary: string;
  bullets: string[];
  /** Per-language content of this option (the contractor's app language +
   *  every selected send language), generated up front so the picked option's
   *  description can be stored — and shown to the customer — in each language. */
  byLang?: Record<string, JobOptionLang>;
  /** REQ-446 (m13): the version's role — concise / standard / detailed. */
  style?: "concise" | "standard" | "detailed";
}

/** Mirrors backend AgentPhase. */
export type ConversationPhase = "quote" | "terms";

export interface Conversation {
  id: string;
  userId: string;
  customerId?: string;
  quoteId?: string;
  invoiceId?: string;
  currentPhase: ConversationPhase;
  title?: string;
  /** REQ-1269: the name the person gave the thread — it titles the row */
  name?: string;
  customerName?: string;
  /** Denormalized quote.jobName (UX-14) — titles the thread row. */
  jobName?: string;
  preview?: string;
  /** Set by accept-quote; cleared by load-conversation on next read. */
  hasUnreadEvent?: boolean;
  /** Denormalized quote.status — sent / accepted. Stale once the customer
   *  acts on the public page; the list chip reads `threadStatus`. */
  quoteStatus?: string;
  /** REQ-369: the thread's one status, as the chat header names it — the
   *  server applies `threadStatus` to the quote row on every list read. */
  threadStatus?: ThreadStatus;
  /** Denormalized invoice.status — sent / paid. */
  invoiceStatus?: string;
  /** ISO-8601 strings (backend returns `new Date().toISOString()`). */
  updatedAt: string;
  createdAt: string;
  [k: string]: unknown;
}

export type MessageKind =
  | "text"
  | "voice"
  | "image"
  | "action"
  | "action_card"
  | "wizard"
  | "phase_divider"
  | "continue_cta";

export interface Message {
  id: string;
  conversationId: string;
  role: "user" | "assistant" | "system";
  kind?: MessageKind;
  content: string;
  createdAt: number;
  [k: string]: unknown;
}

export interface CustomerLite {
  id: string;
  name: string;
  email?: string;
  phoneNumber?: string;
  /** REQ-715 (demo-loop cycle 5, c4-M34): the language the customer reads —
   *  the review card's "Preview in" / "Sends in" starts on it. */
  language?: "en" | "es";
  [k: string]: unknown;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: Message[];
  customer?: CustomerLite;
  /** Bound quote (the agreement) — populated once a quote is locked. */
  quote?: Quote;
  /** REQ-230 (demo M14): the assistant's in-flight flow, server-side. */
  draft?: AssistantDraft;
  /** REQ-700 (cycle 5, m20): the bound invoice's LIVE status (the invoice
   *  row's); null when no bill is bound. The list's rows carry the same. */
  invoiceStatus?: string | null;
  [k: string]: unknown;
}

export interface ChatInput {
  conversationId?: string;
  /** Optional for media uploads (voice/image) — the backend reads the
   *  bytes via payload.fileId and supplies content itself. */
  content?: string;
  kind?: "text" | "voice" | "image";
  payload?: Record<string, unknown>;
  /** REQ-392 (demo-loop cycle 2, M7): the guided step a text was typed on —
   *  the compact "Tell the assistant…" box. The server re-prices on Pick a
   *  price, rewrites the versions on Job details, and answers a wizard
   *  question / the Ready-to-send review with the step in mind. */
  step?: ChatStepHint;
}

export interface ChatResult {
  conversationId: string;
  message?: Message;
  [k: string]: unknown;
}

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return fallback;
    throw err;
  }
}

export const assistantClient = {
  conversations: (limit = 50, opts: ApiOptions = {}) =>
    safe(
      () =>
        api.get<Conversation[]>("/agents/conversations", {
          ...opts,
          query: { limit },
        }),
      [],
    ),

  conversation: (id: string, opts: ApiOptions = {}) =>
    api.get<ConversationDetail>(`/agents/conversations/${id}`, opts),

  /** REQ-1269 — rename the thread (kept on the thread record); "" clears the name */
  rename: (id: string, name: string) =>
    api.put<Conversation>(`/agents/conversations/${encodeURIComponent(id)}`, {
      name,
    }),

  startConversation: (body: Record<string, unknown>, opts: ApiOptions = {}) =>
    api.post<Conversation>("/agents/conversations", body, opts),

  /** REQ-024: `docKind: "invoice"` runs the invoice wizard (completion date
   *  instead of start date + duration). Default: the quote wizard. */
  transitionToTerms: (
    id: string,
    opts: ApiOptions = {},
    docKind?: "quote" | "invoice",
  ) =>
    api.post<ConversationDetail>(
      `/agents/conversations/${id}/transition-to-terms${
        docKind ? `?docKind=${docKind}` : ""
      }`,
      undefined,
      opts,
    ),

  /** Flip the active quote to "sent" via the deterministic /lock-quote
   *  endpoint, bypassing the LLM. Returns the action_card + continue_cta
   *  to append to the chat. */
  lockQuote: (conversationId: string, quoteId: string, opts: ApiOptions = {}) =>
    api.post<{ conversation: Conversation; newMessages: Message[] }>(
      `/agents/conversations/${conversationId}/lock-quote`,
      { quoteId },
      opts,
    ),

  /** REQ-334 (demo-loop cycle 1, M25): the locked card's "Re-open" — the
   *  inverse of lockQuote. The server leaves the terms wizard, drops the
   *  locked card + CTA and clears lockedAt; the draft card is back. */
  reopenQuote: (conversationId: string, quoteId: string, opts: ApiOptions = {}) =>
    api.post<{
      conversation: Conversation;
      removedMessageIds: string[];
      newMessages: Message[];
    }>(
      `/agents/conversations/${conversationId}/reopen-quote`,
      { quoteId },
      opts,
    ),

  /** Dev-only: simulate the customer signing the quote — the single
   *  customer-facing acceptance event in the chain. Flips quote→
   *  accepted, emits the chat phase_divider + "Continue to invoice"
   *  CTA, and sets hasUnreadEvent so the threads sidebar bubbles +
   *  badges. */
  acceptQuote: (
    conversationId: string,
    quoteId: string,
    opts: ApiOptions = {},
  ) =>
    api.post<{ conversation: Conversation; newMessages: Message[] }>(
      `/agents/conversations/${conversationId}/accept-quote`,
      { quoteId },
      opts,
    ),

  /** Fire the wizard's "Ready to send" CTA: flips quote→sent and
   *  dispatches via the requested channel (email, sms, or both).
   *  Idempotent on state; dispatch fires once per `requestId` (REQ-399 —
   *  one id per Send click; a repeat within 10 s delivers nothing). */
  sendQuoteFlow: (
    conversationId: string,
    quoteId: string,
    channel: "email" | "sms" | "both" = "email",
    language?: "en" | "es",
    requestId?: string,
    opts: ApiOptions = {},
  ) =>
    api.post<{ conversation: Conversation; newMessages: Message[] }>(
      `/agents/conversations/${conversationId}/send-quote`,
      {
        quoteId,
        channel,
        ...(language ? { language } : {}),
        ...(requestId ? { requestId } : {}),
      },
      opts,
    ),

  /** Fire the post-acceptance "Continue to invoice" CTA:
   *  materializes an Invoice from the bound quote (or reuses an
   *  already-bound one), flips status→sent, and dispatches the
   *  customer email. Returns the action_card to append to the chat. */
  sendInvoice: (conversationId: string, opts: ApiOptions = {}) =>
    api.post<{ conversation: Conversation; newMessages: Message[] }>(
      `/agents/conversations/${conversationId}/send-invoice`,
      undefined,
      opts,
    ),

  chat: (input: ChatInput, opts: ApiOptions = {}) =>
    api.post<ChatResult>("/agents/chat", input, opts),

  /** REQ-670 (demo-loop cycle 5, p7 — "Assistant replies never stream"): the
   *  same turn as `chat`, streamed — `onEvent` gets the reply as it is written
   *  (else what the turn is doing) and the promise resolves with the whole
   *  turn. A server without the stream route (404/405) is asked the JSON way
   *  instead; any other refusal is the turn's error, never a second send. */
  chatStream: async (
    input: ChatInput,
    onEvent: (event: ChatStreamEvent) => void,
    opts: ApiOptions = {},
  ): Promise<ChatResult> => {
    let res: Response;
    try {
      res = await api.postStream("/agents/chat/stream", input, opts);
    } catch (err) {
      if (
        err instanceof ApiError && (err.status === 404 || err.status === 405)
      ) {
        return await api.post<ChatResult>("/agents/chat", input, opts);
      }
      throw err;
    }
    const streamed = (res.headers.get("content-type") ?? "").includes(
      "text/event-stream",
    );
    const turn = streamed && res.body
      ? await readChatStream<ChatResult>(res.body, onEvent)
      : await res.json() as ChatResult;
    // REQ-319: the turn went through — the live islands re-fetch now.
    if (typeof globalThis.window !== "undefined") {
      globalThis.dispatchEvent(
        new CustomEvent(MUTATION_EVENT, {
          detail: { method: "POST", path: "/agents/chat/stream" },
        }),
      );
    }
    return turn;
  },

  /** Read-only quote preview. Reuses /quotes/:id. */
  quote: (id: string, opts: ApiOptions = {}) =>
    api.get<Quote>(`/quotes/${id}`, opts),

  /** Email the quote to the bound customer. POST /quotes/:id/email. */
  sendQuote: (
    id: string,
    body: { to?: string; from?: string } = {},
    opts: ApiOptions = {},
  ) => api.post<{ ok: boolean }>(`/quotes/${id}/email`, body, opts),

  listCustomers: (opts: ApiOptions = {}) =>
    safe(
      () => api.get<CustomerLite[]>("/customers", opts),
      [] as CustomerLite[],
    ),

  /** Idempotent "see what your customer sees" sample quote. Returns the
   *  per-user quoteId so the onboarding-handoff CTA can link to a
   *  branded preview owned by the current user, not a hardcoded
   *  Dev Business quote. */
  ensureSampleQuote: (opts: ApiOptions = {}) =>
    api.post<{ quoteId: string; created: boolean }>(
      "/agents/conversations/sample-quote",
      {},
      opts,
    ),

  /** Re-point a conversation (and its bound quote, if any) at a
   *  different customer the contractor owns. Used by the quote-review
   *  surface's "swap customer" pencil. */
  bindCustomer: (
    conversationId: string,
    customerId: string,
    opts: ApiOptions = {},
  ) =>
    api.post<{ conversation: Conversation; customer: CustomerLite }>(
      `/agents/conversations/${conversationId}/bind-customer`,
      { customerId },
      opts,
    ),

  answerWizard: (
    body: {
      conversationId: string;
      stepId: string;
      optionId: string;
      customValue?: string;
      /** REQ-263: the customer step's job address → quote.serviceAddress. */
      serviceAddress?: string;
      customer?: {
        id?: string;
        create?: {
          name: string;
          email?: string;
          phoneNumber?: string;
          isBusiness?: boolean;
          businessName?: string;
          /** REQ-331: "create anyway" past the already-exists hint. */
          allowDuplicate?: boolean;
          /** REQ-625: the shared customer form's address parts + notes */
          street?: string;
          city?: string;
          state?: string;
          zip?: string;
          notes?: string;
        };
      };
      followUpValues?: Record<string, string | number>;
    },
    opts: ApiOptions = {},
  ) =>
    api.post<{
      conversation: Conversation;
      wizardState?: unknown;
      newMessages: Message[];
    }>("/agents/wizard/answer", body, opts),

  /** Step one wizard question backwards so it can be re-edited
   *  (roadmap p.2). Drops the trailing step + pick server-side and
   *  returns the now-active step id. */
  rewindWizard: (
    conversationId: string,
    opts: ApiOptions = {},
    /** Rewind TO this step (0-based) in one call; omitted = one step back. */
    toStepIdx?: number,
  ) =>
    api.post<{
      conversation: Conversation;
      wizardState?: unknown;
      activeStepId: string | null;
      removedMessageIds: string[];
      /** The popped pick for the re-asked step, so the UI can highlight
       *  the prior selection (roadmap p.8). */
      previousAnswer?: {
        stepId: string;
        optionId: string;
        customValue?: string;
      };
    }>(
      "/agents/wizard/back",
      {
        conversationId,
        ...(typeof toStepIdx === "number" ? { toStepIdx } : {}),
      },
      opts,
    ),

  /** One-shot LLM pass: turns the user's raw job description into a
   *  polished {summary, jobName, description} triple. Used by the
   *  empty-state "tell me the job details" step before the quote is
   *  created. `jobName` is the 3-words-or-less label used as the
   *  human-facing identifier across the platform. */
  polishJobDetails: (raw: string, priceCents?: number, opts: ApiOptions = {}) =>
    api.post<{ summary: string; jobName: string; description: string }>(
      "/agents/job-details/polish",
      { raw, ...(typeof priceCents === "number" ? { priceCents } : {}) },
      opts,
    ),

  /** LLM pass that turns the raw job description into three editable
   *  scope-of-work options for the "Job Details" picker screen. The user
   *  edits bullets and picks one option before the quote is built. */
  generateJobOptions: (
    raw: string,
    priceCents?: number,
    opts: ApiOptions = {},
  ) =>
    api.post<{
      options: JobOption[];
      /** REQ-026: true when the server could not use the model and the
       *  options are its heuristic scope bullets. */
      degraded?: boolean;
    }>(
      "/agents/job-details/options",
      { raw, ...(typeof priceCents === "number" ? { priceCents } : {}) },
      opts,
    ),

  /** Three suggested price tiers for the "I know the job, help me price it"
   *  flow (roadmap p.10). The 4th "custom" option is the manual entry.
   *  REQ-260 (M24): `raw` is the contractor's ORIGINAL message; `scope` the
   *  bullets they confirmed — priced together, never the bullets alone. */
  suggestPrices: (raw: string, scope?: string, opts: ApiOptions = {}) =>
    api.post<
      {
        options: Array<
          {
            tier: "competitive" | "market" | "premium";
            label: string;
            priceCents: number;
            rationale: string;
          }
        >;
        /** REQ-017 (NW-12): what the numbers include. REQ-332 (m30): derived
         *  from the job — "labor_materials_as_noted" when the customer
         *  supplies an item. */
        basis?: "labor_and_materials" | "labor_materials_as_noted";
      }
    >(
      "/agents/job-details/prices",
      { raw, ...(scope && scope.trim() ? { scope } : {}) },
      opts,
    ),

  /** Single-line cleanup: rewrites one rough bullet into a tidy scope
   *  line. Called when the user edits/adds a bullet and opts in to the
   *  "professionalize that?" prompt on the Job Details screen. REQ-332
   *  (m30): `context` is the job the bullet belongs to (original message +
   *  sibling bullets) so the rewrite never re-scopes a job-wide item; an
   *  "A + B" bullet comes back as two `lines`. */
  professionalizeBullet: (
    text: string,
    context?: { raw?: string; siblings?: string[] },
    opts: ApiOptions = {},
  ) =>
    api.post<{ text: string; lines?: string[] }>(
      "/agents/job-details/professionalize",
      { text, ...(context ? { context } : {}) },
      opts,
    ),

  /** Translate job-detail lines into `to`. Used to localize a quote's
   *  description for the preview / sent agreement when no pre-translation
   *  exists (returns the same count + order). */
  translate: (texts: string[], to: "en" | "es", opts: ApiOptions = {}) =>
    api.post<{ texts: string[] }>(
      "/agents/job-details/translate",
      { texts, to },
      opts,
    ),

  /** REQ-264 (M15): have the server fill a quote's missing translations
   *  (job-details description + line items) for `langs`; returns the quote. */
  translateQuote: (
    quoteId: string,
    langs: ("en" | "es")[],
    opts: ApiOptions = {},
  ) =>
    api.post<{
      description?: string;
      descriptionByLang?: Record<string, string>;
      /** REQ-710 (cycle 5, M4): the base language, possibly re-based. */
      lang?: string;
      lineItems?: {
        description: string;
        descriptionByLang?: Record<string, string>;
        quantity?: number;
        unit?: string;
        price?: number;
      }[];
    }>("/agents/job-details/translate-quote", { quoteId, langs }, opts),
};
