import type { ExecutionContext } from "#danet/core";
import { personLanguage } from "@users/domain/business/account-admins/mod.ts"; // REQ-631
import { type Session, SessionStore } from "@users/domain/data/session-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import type { User } from "@users/dto/user.ts";
import { AccountAdminStore } from "@users/domain/data/account-admin-store/mod.ts";
import { sessionRefusal } from "@users/domain/business/ops-access/mod.ts"; // REQ-806
import { IDLE_TOUCH_EVERY_MS, idleExpired, idleMinutesOf } from "#idle-logout/mod.ts"; // REQ-1226

export class UnauthorizedError extends Error {
  /** HTTP status. Danet's exception layer serializes `error.status || 500`,
   *  so carrying the real status here maps every UnauthorizedError anywhere
   *  on the API surface to a proper 401 (P-35). */
  readonly status: number = 401;
  constructor() {
    super("unauthorized");
    this.name = "UnauthorizedError";
  }
}

/**
 * REQ-1226: the session sat idle past the person's sign-out-after-inactivity limit. Still a 401
 * (every caller that treats "no session" keeps working); the name tells the page why, so the
 * person lands on the login page's "signed out after inactivity" notice.
 */
export class IdleTimeoutError extends UnauthorizedError {
  constructor() {
    super();
    this.name = "IdleTimeoutError";
    this.message = "idle_timeout";
  }
}

/** REQ-146: an admin acting for an account asked for something only the
 *  owner may do (close, wipe, the plan, the admins). 403, `acting_as_admin`. */
export class ActingAsAdminError extends Error {
  readonly status: number = 403;
  readonly error = "acting_as_admin";
  constructor() {
    super("acting_as_admin");
    this.name = "ActingAsAdminError";
  }
}

/** REQ-806: an ops view (read-only) asked to write. 403, `read_only_session`. */
export class ReadOnlySessionError extends Error {
  readonly status: number = 403;
  readonly error = "read_only_session";
  constructor() {
    super("read_only_session");
    this.name = "ReadOnlySessionError";
  }
}

/**
 * Extract the session id from either:
 *   - the `x-session-id` header (preferred — used by the SDK and tests), OR
 *   - the `pm_session` cookie set by /auth/verify-otp (browser fallback).
 *
 * Returns null when neither is present.
 */
export function readSessionId(ctx: ExecutionContext): string | null {
  const header = ctx.req.header("x-session-id");
  if (header) return header;
  const cookieHeader = ctx.req.header("cookie");
  if (!cookieHeader) return null;
  // Split on ";" AND ",": over HTTP/2 a navigation sends each cookie as its own
  // `Cookie` header field, which Deno re-joins with ", "; a ";"-only split then
  // misses pm_session when another cookie (e.g. pm_lang) is present.
  const found = cookieHeader.split(/[;,]/).map((c) => c.trim()).find((c) =>
    c.startsWith("pm_session=")
  );
  if (!found) return null;
  return decodeURIComponent(found.slice("pm_session=".length));
}

/**
 * Resolve the calling user from the request, or throw UnauthorizedError.
 *
 * Use this inside controller methods on protected endpoints. (A future
 * AuthGuard wired into Danet's guard pipeline can replace per-handler calls,
 * but this helper keeps things explicit and framework-agnostic for v1.)
 */
export async function requireUser(
  ctx: ExecutionContext,
  sessions: SessionStore,
  users: UserStore,
): Promise<User> {
  return (await requireSession(ctx, sessions, users)).user;
}

/** REQ-624 — what a live session resolves to: the account, the session, and the person when acting */
export interface ResolvedSession {
  /** the account — what requireUser answers */
  user: User;
  session: Session;
  /** the person signed in when they act for another's account (REQ-146); null on their own */
  actor: User | null;
}

/**
 * REQ-631 — the signed-in person's UI language ("en" unless "es"): the actor's own while acting,
 * else the account's. For what the app says TO the person (assistant replies, the notification
 * feed, insight cards) — never for what the business sends its customers.
 */
export function uiLangOf(r: Pick<ResolvedSession, "user" | "actor">): "en" | "es" {
  return personLanguage(r.user, r.actor) === "es" ? "es" : "en";
}

/** requireUser, keeping the session and the acting person (REQ-624: who to name) */
export async function requireSession(
  ctx: ExecutionContext,
  sessions: SessionStore,
  users: UserStore,
): Promise<ResolvedSession> {
  const sessionId = readSessionId(ctx);
  if (!sessionId) throw new UnauthorizedError();
  const session = await sessions.get(sessionId);
  if (!session) {
    // REQ-1226: a session that idled out keeps saying so (for an hour), whatever asks
    if (await sessions.idledOut(sessionId)) throw new IdleTimeoutError();
    throw new UnauthorizedError();
  }
  // REQ-806: an ops view dies at its expiry and never writes
  const refused = sessionRefusal(session, ctx.req.method);
  if (refused === "expired") throw new UnauthorizedError();
  if (refused === "read_only") throw new ReadOnlySessionError();
  let user: User;
  try {
    user = await users.get(session.userId);
  } catch {
    throw new UnauthorizedError();
  }
  // REQ-039 (NW-52): a closed (soft-deleted) account has no live sessions.
  if (user.deletedAt) throw new UnauthorizedError();
  // REQ-146: a session acting for an account lives only while its admin
  // record does — the owner's removal takes effect on the next request.
  let actor: User | null = null;
  if (session.actorId) {
    try {
      actor = await users.get(session.actorId);
    } catch {
      throw new UnauthorizedError();
    }
    if (actor.deletedAt) throw new UnauthorizedError();
    const member = await new AccountAdminStore().find(actor.phoneNumber, user.id);
    if (!member) throw new UnauthorizedError();
  }
  await enforceIdle(sessions, session, user, actor);
  return { user, session, actor };
}

/**
 * REQ-1226 — sign out after inactivity, enforced where every request passes. The limit is the
 * signed-in PERSON's (their own choice, or the account's rule — the shorter). A session idle
 * for it is deleted and the request refused; a live one has its stamp moved, at most once a
 * minute. Costs nothing for a person with no limit. A super admin's impersonation and an ops
 * view are not the person: they keep their own lifetimes.
 */
async function enforceIdle(
  sessions: SessionStore,
  session: Session,
  user: User,
  actor: User | null,
): Promise<void> {
  if (session.impersonatorId || session.readOnly) return;
  const minutes = idleMinutesOf({
    idleLogoutMinutes: user.idleLogoutMinutes,
    accountIdleLogoutMinutes: user.accountIdleLogoutMinutes,
    actor,
  });
  if (!(minutes > 0)) return;
  const now = Date.now();
  const seen = session.lastSeenAt ? Date.parse(session.lastSeenAt) : null;
  const lastSeenAt = seen !== null && Number.isFinite(seen) ? seen : null;
  if (idleExpired({ minutes, lastSeenAt, now })) {
    await sessions.expireIdle(session.id);
    throw new IdleTimeoutError();
  }
  if (lastSeenAt === null || now - lastSeenAt >= IDLE_TOUCH_EVERY_MS) {
    await sessions.touch(session.id, now);
  }
}

/**
 * REQ-146: the owner alone — a session acting for the account as one of its
 * admins is refused with 403 `acting_as_admin`. Resolves the user like
 * requireUser (401 first) so a guarded route never leaks past a dead session.
 */
export async function requireOwner(
  ctx: ExecutionContext,
  sessions: SessionStore,
  users: UserStore,
): Promise<User> {
  const user = await requireUser(ctx, sessions, users);
  const session = await sessions.get(readSessionId(ctx)!);
  if (session?.actorId) throw new ActingAsAdminError();
  return user;
}
