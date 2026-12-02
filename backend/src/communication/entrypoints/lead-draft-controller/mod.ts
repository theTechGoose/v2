import { Body, Context, Controller, Get, Post } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { LeadDrafts } from "@communication/domain/coordinators/lead-drafts/mod.ts";
import { RateLimiter } from "@core/data/rate-limit/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireSuperAdmin } from "@users/domain/coordinators/require-super-admin/mod.ts";
import { draftHasContent, leadDraftSaveOf } from "#lead-draft/mod.ts";

/** one tab's saves in an hour: a person typing makes a few dozen */
const SAVES_PER_DRAFT = 300;
/** new drafts in an hour, all visitors together: far above any real hour, a wall for a script */
const NEW_DRAFTS = 3000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * REQ-1188 — POST /lead-draft: what a person has put into a landing page's demo request so far
 * (Hans, 2026-11-28: "capture that information whether they hit send or not … capture on
 * keystroke"). Public and unauthenticated, like the form it mirrors; it answers at once and sends
 * nothing to the person. A save that says nothing, or carries no readable id, is `invalid` in the
 * 200 envelope the other public forms use. Rate-limited per draft and, for new drafts, overall.
 *
 * GET /lead-draft/report — super admin only: how far the drafts of the last 30 days got, and the
 * latest hundred (the admin page's "Demo form" card).
 */
@Controller("lead-draft")
export class LeadDraftController {
  constructor(
    private drafts: LeadDrafts,
    private rateLimiter: RateLimiter,
    private users: UserStore,
    private sessions: SessionStore,
  ) {}

  @Post()
  async save(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const save = leadDraftSaveOf(body);
    if (!save || !draftHasContent(save)) return ctx.json({ ok: false, reason: "invalid" });
    const mine = await this.rateLimiter.take("lead-draft", save.id, SAVES_PER_DRAFT, HOUR_MS);
    if (!mine.allowed) return ctx.json({ ok: false, reason: "too_many_attempts" });
    if (!(await this.drafts.byId(save.id))) {
      const all = await this.rateLimiter.take("lead-draft-new", "all", NEW_DRAFTS, HOUR_MS);
      if (!all.allowed) return ctx.json({ ok: false, reason: "too_many_attempts" });
    }
    await this.drafts.save(save);
    // the drafts left behind are mailed by a sweep this starts — never by this reply
    void this.drafts.sweep().catch((e) => console.warn(`[lead-drafts] sweep failed: ${(e as Error).message}`));
    return ctx.json({ ok: true });
  }

  @Get("report")
  async report(@Context() ctx: ExecutionContext) {
    await requireSuperAdmin(ctx, this.sessions, this.users);
    return await this.drafts.report();
  }
}
