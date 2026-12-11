import {
  Body,
  Context,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { AgentConversationStore } from "@agents/domain/data/agent-conversation-store/mod.ts";
import { AgentMessageStore } from "@agents/domain/data/agent-message-store/mod.ts";
import { StartConversation } from "@agents/domain/coordinators/start-conversation/mod.ts";
import { LoadConversation } from "@agents/domain/coordinators/load-conversation/mod.ts";
import { TransitionToTerms } from "@agents/domain/coordinators/transition-to-terms/mod.ts";
import { LockQuote } from "@agents/domain/coordinators/lock-quote/mod.ts";
import { ReopenQuote } from "@agents/domain/coordinators/reopen-quote/mod.ts";
import { AcceptQuote } from "@agents/domain/coordinators/accept-quote/mod.ts";
import { SendQuote } from "@agents/domain/coordinators/send-quote/mod.ts";
import { SendInvoice } from "@agents/domain/coordinators/send-invoice/mod.ts";
import { StartOnboardingConversation } from "@agents/domain/coordinators/start-onboarding-conversation/mod.ts";
import { BindConversationCustomer } from "@agents/domain/coordinators/bind-conversation-customer/mod.ts";
import { EnsureSampleQuote } from "@agents/domain/coordinators/ensure-sample-quote/mod.ts";
import { parseCreateAgentConversation } from "@agents/dto/conversation.ts";
import { shouldTransitionToTerms } from "@agents/domain/business/derive-phase/mod.ts";
import { parseAssistantDraft } from "#quote-flow/assistant-draft.ts";
import {
  derivePreview,
  deriveTitleFromFirstUserMessage,
} from "@agents/domain/business/conversation-title/mod.ts";
import { ListConversations } from "@agents/domain/coordinators/list-conversations/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireSession, requireUser, uiLangOf } from "@users/domain/coordinators/require-user/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { NotFoundError } from "@core/data/repository/mod.ts"; // REQ-1269
import { THREAD_NAME_MAX } from "#quote-flow/thread-title.ts"; // REQ-1269

/** REQ-1269: a refused name — Danet answers `error.status` */
class ConversationNameError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "ConversationNameError";
  }
}

/** REQ-1269: `{ name }` → the trimmed name ("" clears it); text of at most THREAD_NAME_MAX */
function parseConversationName(body: unknown): string {
  const name = (body as { name?: unknown } | null | undefined)?.name;
  if (typeof name !== "string") {
    throw new ConversationNameError("name must be text");
  }
  const trimmed = name.trim();
  if (trimmed.length > THREAD_NAME_MAX) {
    throw new ConversationNameError(
      `name must be at most ${THREAD_NAME_MAX} characters`,
    );
  }
  return trimmed;
}

@Controller("agents/conversations")
export class ConversationsController {
  constructor(
    private store: AgentConversationStore,
    private messages: AgentMessageStore,
    private startFlow: StartConversation,
    private loadFlow: LoadConversation,
    private transitionFlow: TransitionToTerms,
    private lockFlow: LockQuote,
    private reopenFlow: ReopenQuote,
    private acceptFlow: AcceptQuote,
    private sendQuoteFlow: SendQuote,
    private sendInvoiceFlow: SendInvoice,
    private onboardingFlow: StartOnboardingConversation,
    private bindCustomerFlow: BindConversationCustomer,
    private sampleQuoteFlow: EnsureSampleQuote,
    private users: UserStore,
    private sessions: SessionStore,
    private listFlow: ListConversations,
  ) {}

  @Get()
  async list(@Context() ctx: ExecutionContext, @Query("limit") limit?: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const cap = limit ? Math.min(200, Math.max(1, Number(limit) | 0)) : 50;
    // UX-14 titles + REQ-369: each row's status is the chat header's rule
    // over the quote row (see ListConversations).
    return ctx.json(await this.listFlow.run({ userId: user.id, limit: cap }));
  }

  @Post()
  async create(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const dto = parseCreateAgentConversation(body);
    return ctx.json(await this.startFlow.run({ userId: user.id, ...dto }));
  }

  /**
   * POST /agents/conversations/onboarding-start
   *
   * Used by the FE when a user lands on /assistant?onboard=1. Creates a
   * fresh conversation and seeds the first onboarding ask so the user
   * sees the question immediately — no "type to start" friction. Idempotent
   * is up to the caller (we always create a new conversation; the FE is
   * expected to redirect away on the first hit and never call again).
   */
  @Post("onboarding-start")
  async onboardingStart(
    @Context() ctx: ExecutionContext,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const b = (body ?? {}) as { handoff?: unknown; examplePrompt?: unknown };
    return ctx.json(
      await this.onboardingFlow.run({
        userId: user.id,
        handoff: b.handoff === true,
        examplePrompt: typeof b.examplePrompt === "string"
          ? b.examplePrompt
          : undefined,
      }),
    );
  }

  @Get(":id")
  async getOne(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(
      await this.loadFlow.run({ userId: user.id, conversationId: id }),
    );
  }

  /**
   * REQ-1269 — PUT /agents/conversations/:id { name }: rename the thread. The name is kept on the
   * thread record (the user's own); "" clears it. Another account's thread is a 404, like a
   * missing one.
   */
  @Put(":id")
  async rename(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const conv = await this.store.tryGet(id);
    if (!conv || conv.userId !== user.id) {
      throw new NotFoundError("agent_conversation", id);
    }
    return ctx.json(await this.store.rename(id, parseConversationName(body)));
  }

  @Get(":id/phase")
  async phase(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const { conversation } = await this.loadFlow.run({
      userId: user.id,
      conversationId: id,
    });
    const canAdvance = shouldTransitionToTerms(conversation);
    const nextPhaseHint = conversation.currentPhase === "quote"
      ? "terms"
      : undefined;
    return ctx.json({
      currentPhase: conversation.currentPhase,
      quoteId: conversation.quoteId,
      canAdvance,
      nextPhaseHint,
    });
  }

  @Post(":id/transition-to-terms")
  async transition(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Query("docKind") docKindQ?: string,
  ) {
    const signedIn = await requireSession(ctx, this.sessions, this.users);
    const user = signedIn.user;
    // UX-12: the phase divider is STORED — it must be written in the
    // contractor's own language, never frozen English into a Spanish chat.
    // REQ-631: the person driving the chat — an editor's own, not the owner's.
    const lang = uiLangOf(signedIn);
    // REQ-024: ?docKind=invoice runs the invoice wizard. A query param, not a
    // body: this POST is sent body-less by the app and the e2e alike.
    const docKind = docKindQ === "invoice" ? "invoice" : docKindQ === "quote" ? "quote" : undefined;
    return ctx.json(
      await this.transitionFlow.run({
        userId: user.id,
        conversationId: id,
        lang,
        ...(docKind ? { docKind } : {}),
      }),
    );
  }

  @Post(":id/lock-quote")
  async lockQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const quoteId = (body as { quoteId?: unknown } | null | undefined)?.quoteId;
    if (typeof quoteId !== "string" || !quoteId) {
      throw new Error("quoteId is required");
    }
    return ctx.json(
      await this.lockFlow.run({ userId: user.id, conversationId: id, quoteId }),
    );
  }

  /** REQ-334 (demo-loop cycle 1, M25): the locked card's "Re-open" — the
   *  inverse of lock-quote. Leaves the terms wizard, drops the locked card +
   *  its CTA, clears lockedAt; the draft card is back. Refused for a sent
   *  quote (the client routes those to the revision path). */
  @Post(":id/reopen-quote")
  async reopenQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const quoteId = (body as { quoteId?: unknown } | null | undefined)?.quoteId;
    if (typeof quoteId !== "string" || !quoteId) {
      throw new Error("quoteId is required");
    }
    return ctx.json(
      await this.reopenFlow.run({ userId: user.id, conversationId: id, quoteId }),
    );
  }

  @Post(":id/accept-quote")
  async acceptQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const quoteId = (body as { quoteId?: unknown } | null | undefined)?.quoteId;
    if (typeof quoteId !== "string" || !quoteId) {
      throw new Error("quoteId is required");
    }
    return ctx.json(
      await this.acceptFlow.run({
        userId: user.id,
        conversationId: id,
        quoteId,
      }),
    );
  }

  @Post(":id/send-quote")
  async sendQuote(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const b = (body ?? {}) as {
      quoteId?: unknown;
      channel?: unknown;
      language?: unknown;
      requestId?: unknown;
    };
    const quoteId = b.quoteId;
    if (typeof quoteId !== "string" || !quoteId) {
      throw new Error("quoteId is required");
    }
    const channel =
      b.channel === "sms" || b.channel === "both" || b.channel === "email"
        ? b.channel
        : "email";
    const language = b.language === "es" || b.language === "en"
      ? b.language
      : undefined;
    return ctx.json(
      await this.sendQuoteFlow.run({
        userId: user.id,
        conversationId: id,
        quoteId,
        channel,
        language,
        // REQ-399 (demo M16): one Send's id — a repeat is dropped.
        requestId: typeof b.requestId === "string" && b.requestId.length <= 100
          ? b.requestId
          : undefined,
      }),
    );
  }

  @Post(":id/send-invoice")
  async sendInvoice(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return ctx.json(
      await this.sendInvoiceFlow.run({ userId: user.id, conversationId: id }),
    );
  }

  /**
   * POST /agents/onboarding/sample-quote
   *
   * Per-user idempotent "see what your customer sees" quote. Returns
   * { quoteId } so the FE can navigate to /q/<quoteId>. Surfaced by the
   * synthetic post-handoff CTA in AsstChat.
   */
  @Post("/sample-quote")
  async sampleQuote(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    // P-15: the sample's customer-facing copy renders in the contractor's
    // own language — an ES account never gets a hardcoded-EN sample.
    return ctx.json(
      await this.sampleQuoteFlow.run({
        userId: user.id,
        language: user.language === "es" ? "es" : "en",
      }),
    );
  }

  /**
   * POST /agents/conversations/:id/draft   { note?, quoteId?, draft? }
   *
   * Records in-flight assistant work on a conversation the MOMENT it starts
   * (P-22: "mid-flow work silently lost"). The details-first flow used to
   * keep the contractor's typed job details in component state and only mint
   * a conversation once the quote existed, so the URL stayed at /assistant
   * and navigating away threw the work on the floor.
   *
   *   note    — append the contractor's raw job details as a user message so
   *             a reload of /assistant/:id shows what they already typed.
   *   quoteId — bind the quote to this (already-minted) conversation instead
   *             of starting a second one.
   *   draft   — REQ-230 (demo M14): the assistant's in-flight flow (job
   *             options, the pick, the price, the open panel) — replaces the
   *             stored one; `null` clears it; anything not a draft object is
   *             ignored. GET /:id hands it back so ANY window's reload (the
   *             contractor's own, the demo stage) rebuilds the flow.
   */
  @Post(":id/draft")
  async draft(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const conv = await this.store.get(id);
    if (conv.userId !== user.id) throw new Error("forbidden");
    const b = (body ?? {}) as {
      note?: unknown;
      quoteId?: unknown;
      draft?: unknown;
    };
    let current = conv;
    if (typeof b.note === "string" && b.note.trim().length > 0) {
      const note = b.note.trim();
      const prior = await this.messages.listByConversation(id);
      await this.messages.append({
        conversationId: id,
        role: "user",
        kind: "text",
        content: note,
      });
      // REQ-580 (demo-loop cycle 4, p4-p7b): the note is the details-first
      // thread's first message — it names the thread and is its preview, as
      // a first chat message does, so the list never reads "New
      // conversation —" while the contractor picks options. A thread that
      // already has a title (a quote's jobName, REQ-447) or a user message
      // keeps its title.
      const first = !conv.title && !prior.some((m) => m.role === "user");
      current = await this.store.update(id, {
        preview: derivePreview(note),
        ...(first
          ? {
            title: deriveTitleFromFirstUserMessage(
              note,
              user.language === "es" ? "es" : "en",
            ),
          }
          : {}),
      });
    }
    if (b.draft === null) {
      await this.store.deleteDraft(id);
    } else if (b.draft !== undefined) {
      const draft = parseAssistantDraft(b.draft);
      if (draft) await this.store.putDraft(id, draft);
    }
    if (typeof b.quoteId === "string" && b.quoteId.length > 0) {
      // REQ-447 (cycle 3, m14): the bound quote's jobName titles the thread.
      return ctx.json(
        await this.startFlow.bindQuote({
          userId: user.id,
          conversationId: id,
          quoteId: b.quoteId,
        }),
      );
    }
    return ctx.json(current);
  }

  @Post(":id/bind-customer")
  async bindCustomer(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const customerId = (body as { customerId?: unknown } | null | undefined)
      ?.customerId;
    if (typeof customerId !== "string" || !customerId) {
      throw new Error("customerId is required");
    }
    return ctx.json(
      await this.bindCustomerFlow.run({
        userId: user.id,
        conversationId: id,
        customerId,
      }),
    );
  }

  @Delete(":id")
  async deleteOne(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const conv = await this.store.tryGet(id);
    if (conv && conv.userId !== user.id) throw new Error("forbidden");
    await this.store.delete(id);
    return ctx.json({ ok: true });
  }
}
