import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import { ownSession } from "@users/domain/business/transfer-account/mod.ts";

export interface Session {
  id: string;
  /** The EFFECTIVE user this session acts as — what requireUser() resolves.
   *  During impersonation this is the impersonated (target) user. */
  userId: string;
  createdAt: string;
  /** Set only on impersonation sessions: the REAL super-admin user id behind
   *  the impersonation. Kept on the session so the act is server-side,
   *  reversible, and auditable. */
  impersonatorId?: string;
  /** The super-admin's own session to hand back to on stop-impersonating. */
  returnSessionId?: string;
  /** REQ-146: set when the session acts FOR an account as one of its admins —
   *  the admin's OWN user id. `userId` is then the owner's. requireUser
   *  re-checks the admin record on every request, so a removal cuts it. */
  actorId?: string;
  /** REQ-806: an approved ops view — reads only; requireSession refuses every write */
  readOnly?: boolean;
  /** REQ-806: the session is dead after this (an ops view: 30 minutes) */
  expiresAt?: string;
  /** REQ-1226: when a request last used it — written only while the person has a
   *  sign-out-after-inactivity limit, at most once a minute */
  lastSeenAt?: string;
}

/** REQ-1226: how long "this session idled out" is remembered, so the next page can say why */
const IDLED_OUT_TTL_MS = 60 * 60 * 1_000;

const TTL_MS = 30 * 24 * 60 * 60 * 1_000; // 30 days

/**
 * SessionStore — opaque session tokens with a 30-day TTL.
 *
 * Storage:
 *   ["session", sessionId] → Session   (expires after TTL_MS)
 *
 * Sessions are write-once / read-many / delete-on-logout. There's no update.
 */
@Injectable()
export class SessionStore {
  async create(userId: string): Promise<Session> {
    const kv = await getKv();
    const id = crypto.randomUUID();
    const session: Session = {
      id,
      userId,
      createdAt: new Date().toISOString(),
    };
    await kv.set(["session", id], session, { expireIn: TTL_MS });
    return session;
  }

  /**
   * Mint an impersonation session: acts as `targetUserId` while recording the
   * real super-admin (`impersonatorId`) and the session to return to
   * (`returnSessionId`). The super-admin's original session is left intact so
   * stop-impersonating can hand it straight back.
   */
  async createImpersonation(
    input: {
      targetUserId: string;
      impersonatorId: string;
      returnSessionId: string;
    },
  ): Promise<Session> {
    const kv = await getKv();
    const id = crypto.randomUUID();
    const session: Session = {
      id,
      userId: input.targetUserId,
      createdAt: new Date().toISOString(),
      impersonatorId: input.impersonatorId,
      returnSessionId: input.returnSessionId,
    };
    await kv.set(["session", id], session, { expireIn: TTL_MS });
    return session;
  }

  /**
   * REQ-806: an approved ops view of `targetUserId` — read-only, gone after `ttlMs`, and carrying
   * the approving super admin as `impersonatorId` so the act is auditable. No return session: it
   * is nobody's sign-in.
   */
  async createOpsView(
    input: { targetUserId: string; impersonatorId: string; ttlMs: number },
  ): Promise<Session> {
    const kv = await getKv();
    const id = crypto.randomUUID();
    const now = Date.now();
    const session: Session = {
      id,
      userId: input.targetUserId,
      createdAt: new Date(now).toISOString(),
      impersonatorId: input.impersonatorId,
      readOnly: true,
      expiresAt: new Date(now + input.ttlMs).toISOString(),
    };
    await kv.set(["session", id], session, { expireIn: input.ttlMs });
    return session;
  }

  /** REQ-146: a session IN `userId`'s account for `actorId`, one of its admins. */
  async createActing(userId: string, actorId: string): Promise<Session> {
    const kv = await getKv();
    const id = crypto.randomUUID();
    const session: Session = { id, userId, actorId, createdAt: new Date().toISOString() };
    await kv.set(["session", id], session, { expireIn: TTL_MS });
    return session;
  }

  async get(sessionId: string): Promise<Session | null> {
    const kv = await getKv();
    const result = await kv.get<Session>(["session", sessionId]);
    return result.value ?? null;
  }

  /**
   * REQ-220: drop every session that is `userId` signed in as themselves — an admin's acting
   * session and an impersonation stay (ownSession). There is no per-user index; the scan is the
   * same whole-prefix sweep WipeAccount does. Returns how many went.
   */
  async deleteOwn(userId: string): Promise<number> {
    const kv = await getKv();
    let gone = 0;
    for await (const entry of kv.list<Session>({ prefix: ["session"] })) {
      if (entry.value && ownSession(entry.value, userId)) {
        await kv.delete(entry.key);
        gone++;
      }
    }
    return gone;
  }

  async delete(sessionId: string): Promise<void> {
    const kv = await getKv();
    await kv.delete(["session", sessionId]);
  }

  /**
   * REQ-1226: stamp the session as used at `now`. Atomic on the record's version: a sign-out
   * (or an expiry) racing this request wins, and a deleted session is never written back.
   * Keeps the record's remaining life. Resolves false when there was nothing to stamp.
   */
  async touch(sessionId: string, now: number): Promise<boolean> {
    const kv = await getKv();
    const entry = await kv.get<Session>(["session", sessionId]);
    if (!entry.value) return false;
    const born = Date.parse(entry.value.createdAt);
    const end = entry.value.expiresAt ? Date.parse(entry.value.expiresAt) : born + TTL_MS;
    const left = Math.max(1_000, (Number.isFinite(end) ? end : now + TTL_MS) - now);
    const res = await kv.atomic()
      .check(entry)
      .set(["session", sessionId], { ...entry.value, lastSeenAt: new Date(now).toISOString() }, { expireIn: left })
      .commit();
    return res.ok;
  }

  /** REQ-1226: the session sat idle past the person's limit — it is gone, and remembered as such */
  async expireIdle(sessionId: string): Promise<void> {
    const kv = await getKv();
    await kv.atomic()
      .delete(["session", sessionId])
      .set(["session_idled", sessionId], { at: new Date().toISOString() }, { expireIn: IDLED_OUT_TTL_MS })
      .commit();
  }

  /** REQ-1226: was this (now dead) session signed out for inactivity in the last hour? */
  async idledOut(sessionId: string): Promise<boolean> {
    const kv = await getKv();
    return (await kv.get(["session_idled", sessionId])).value !== null;
  }

  /**
   * REQ-823 (demo-loop cycle dm1, M2): `fn` runs once when the session's record is gone — a
   * logout, an account closed or wiped, its TTL — at once if it already is. A KV watch, so it is
   * live across isolates. Resolves (once the watch is live) to `stop`, which ends the watch.
   */
  async whenGone(sessionId: string, fn: () => void): Promise<() => void> {
    const kv = await getKv();
    const reader = kv.watch([["session", sessionId]]).getReader();
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      reader.cancel().catch(() => {});
    };
    (async () => {
      try {
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done || stopped) return;
          if (value[0]?.versionstamp === null) {
            stop();
            fn();
            return;
          }
        }
      } catch {
        // the watch ended under it (stopped, or the KV closed)
      }
    })();
    return stop;
  }
}
