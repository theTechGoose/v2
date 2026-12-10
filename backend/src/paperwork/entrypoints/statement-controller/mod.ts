/**
 * REQ-1214 — "Access to print account statements for their clients."
 *
 *   GET /customers/:id/statement?from=YYYY-MM-DD&to=YYYY-MM-DD
 *     → the statement for the period (rows, totals, aging), JSON
 *   GET /customers/:id/statement/pdf?from=…&to=…
 *     → the same statement, a print-ready PDF shown inline
 *       (`statement-<customer number>-<to>.pdf`)
 *
 * No `from` is all time; no `to` is today. A day that is not a calendar day,
 * or `from` after `to`, is 400. The owner's customers only: any other id is
 * 404. The arithmetic is `buildAccountStatement` (pure).
 */
import { Context, Controller, Get, Param, Query } from "#danet/core";
import type { ExecutionContext } from "#danet/core";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { isIsoDay } from "@paperwork/domain/business/account-statement/mod.ts";
import {
  BuildAccountStatement,
  type CustomerStatement,
  RenderStatementPdf,
  StatementCustomerNotFound,
} from "@paperwork/domain/coordinators/account-statement/mod.ts";

/** The period from the query, or the reason it is refused. */
export function parseStatementPeriod(
  from: string | undefined,
  to: string | undefined,
  today: string,
):
  | { from?: string; to: string }
  | "invalid_from"
  | "invalid_to"
  | "from_after_to" {
  const f = from?.trim() || undefined;
  const tt = to?.trim() || today;
  if (f !== undefined && !isIsoDay(f)) return "invalid_from";
  if (!isIsoDay(tt)) return "invalid_to";
  if (f && f > tt) return "from_after_to";
  return f ? { from: f, to: tt } : { to: tt };
}

/** Danet routes every method of a controller: the shared read lives out here. */
async function statementFor(
  deps: {
    build: BuildAccountStatement;
    users: UserStore;
    sessions: SessionStore;
  },
  ctx: ExecutionContext,
  id: string,
  from?: string,
  to?: string,
): Promise<{ userId: string; s: CustomerStatement } | Response> {
  const user = await requireUser(ctx, deps.sessions, deps.users);
  const period = parseStatementPeriod(
    from,
    to,
    new Date().toISOString().slice(0, 10),
  );
  if (typeof period === "string") {
    return ctx.json({ ok: false, reason: period }, 400);
  }
  try {
    return { userId: user.id, s: await deps.build.run(user.id, id, period) };
  } catch (e) {
    if (e instanceof StatementCustomerNotFound) {
      return ctx.json({ ok: false, reason: "not_found" }, 404);
    }
    throw e;
  }
}

@Controller("customers")
export class StatementController {
  constructor(
    private build: BuildAccountStatement,
    private render: RenderStatementPdf,
    private users: UserStore,
    private sessions: SessionStore,
  ) {}

  @Get(":id/statement")
  async json(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const r = await statementFor(
      { build: this.build, users: this.users, sessions: this.sessions },
      ctx,
      id,
      from,
      to,
    );
    return r instanceof Response ? r : r.s;
  }

  @Get(":id/statement/pdf")
  async pdf(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Query("from") from?: string,
    @Query("to") to?: string,
  ) {
    const r = await statementFor(
      { build: this.build, users: this.users, sessions: this.sessions },
      ctx,
      id,
      from,
      to,
    );
    if (r instanceof Response) return r;
    const bytes = await this.render.run(r.userId, r.s);
    const num = (r.s.customer.number || r.s.customer.id).replace(
      /[^A-Za-z0-9._-]/g,
      "_",
    );
    return new Response(bytes as BodyInit, {
      headers: {
        "content-type": "application/pdf",
        "content-length": String(bytes.length),
        "content-disposition":
          `inline; filename="statement-${num}-${r.s.to}.pdf"`,
        "cache-control": "no-store",
      },
    });
  }
}
