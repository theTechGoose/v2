import { IsOptional, IsString, validateSync } from "#class-validator";
import { plainToInstance } from "#class-transformer";
import type { ChatI18nRef } from "#quote-flow/chat-i18n.ts"; // REQ-589

/**
 * Two-phase agent flow:
 *   - 'quote' — free-form chat where Bossie figures out job details and pricing,
 *     emits an action_card when a quote is drafted, then offers to advance.
 *   - 'terms' — structured wizard where the user picks options to assemble
 *     the agreement terms (see terms-wizard-spec) that land on the quote.
 *
 * "Send" is NOT a third conversational phase — once both phases are done,
 * sending the document to the customer is a single action that uses the
 * existing /quotes/:id/email endpoint.
 */
export type AgentPhase = "quote" | "terms";

export interface AgentConversation {
  id: string;
  userId: string; // owner — scopes all reads/writes
  customerId?: string; // bound once the agent identifies the customer
  quoteId?: string; // bound once a quote is locked (phase 1 → 2 trigger)
  invoiceId?: string; // bound once the post-acceptance invoice is created/sent
  /** REQ-024: which document the terms wizard is collecting for — drives
   *  the wizard spec ("terms-v1" vs "invoice-v1") and presets the review. */
  docKind?: "quote" | "invoice";
  currentPhase: AgentPhase;
  title?: string; // first user message, truncated
  /** REQ-1269: the name the person gave the thread (PUT /agents/conversations/:id) — it titles the
   *  thread wherever it is listed, over the job / customer / first-message title. Never "". */
  name?: string;
  preview?: string; // last meaningful message snippet
  /** REQ-589 (cycle 4, M15): the key `preview` was rendered from, so the
   *  thread list re-renders it in the reader's language. Dropped by the
   *  store whenever a later write sets `preview` without one. */
  previewI18n?: ChatI18nRef;
  /** Threads-sidebar badge. Set by accept-quote; cleared by load-conversation on next read. */
  hasUnreadEvent?: boolean;
  /** Denormalized quote.status, written by Lock / Send / AcceptQuote only —
   *  the customer's public accept never touches it. REQ-369: never a status
   *  to show; the thread list's chip is ListConversations' `threadStatus`. */
  quoteStatus?: string;
  /** Denormalized invoice.status (sent/paid) for the sidebar chip. */
  invoiceStatus?: string;
  /** REQ-258 (demo M22): terms already stated in the chat, wizard step id →
   *  option id (e.g. `{ payment_terms: "50_50" }`). The terms wizard shows
   *  that option pre-selected. */
  termsPrefill?: Record<string, string>;
  /** REQ-715 (demo-loop cycle 5, c4-M34): the customer's language the user
   *  stated before the customer was known ("Ella habla español") — the
   *  customer step puts it on the customer it binds. */
  customerLanguage?: "en" | "es";
  createdAt: string;
  updatedAt: string;
}

export class CreateAgentConversationDto {
  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  quoteId?: string;
}

export function parseCreateAgentConversation(
  input: unknown,
): CreateAgentConversationDto {
  const dto = plainToInstance(CreateAgentConversationDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new Error(`invalid agent conversation: ${JSON.stringify(errors)}`);
  }
  return dto;
}
