/**
 * REQ-929 — sign out after inactivity. One rule for the backend's PUT /me validation, the
 * Settings picker and the app shell's timer.
 */

/** minutes; 0 is Never (and the default — an unset record is Never) */
export const IDLE_LOGOUT_CHOICES = [0, 15, 30, 60, 120, 240] as const;
export type IdleLogoutMinutes = typeof IDLE_LOGOUT_CHOICES[number];

/** the banner shows for the last minute */
export const IDLE_WARN_MS = 60_000;

/** localStorage key every tab of this browser stamps on activity, so one busy tab keeps all alive */
export const IDLE_LAST_KEY = "pm:idle-last";

export function isIdleLogoutMinutes(v: unknown): v is IdleLogoutMinutes {
  return typeof v === "number" &&
    (IDLE_LOGOUT_CHOICES as readonly number[]).includes(v);
}

/** what the rules below read off a /me view (the account's record, plus the person when acting) */
export interface IdleSubject {
  idleLogoutMinutes?: unknown;
  /** REQ-1226 — the owner's rule for everyone on the account (on the account's record) */
  accountIdleLogoutMinutes?: unknown;
  actor?: { idleLogoutMinutes?: unknown } | null;
}

/** the person's OWN choice: the actor's while acting (never the owner's); unset/bad → 0 */
export function ownIdleMinutes(u?: IdleSubject | null): number {
  if (!u) return 0;
  const v = u.actor ? u.actor.idleLogoutMinutes : u.idleLogoutMinutes;
  return isIdleLogoutMinutes(v) ? v : 0;
}

/** REQ-1226 — the owner's rule for the whole account, whoever is signed in; unset/bad → 0 */
export function accountIdleMinutes(u?: IdleSubject | null): number {
  const v = u?.accountIdleLogoutMinutes;
  return isIdleLogoutMinutes(v) ? v : 0;
}

/**
 * The minutes that APPLY to the signed-in person: the shorter of their own choice and the
 * account's rule (REQ-1226) — a person may be stricter for themselves, never looser. 0 (Never)
 * only when both are Never.
 */
export function idleMinutesOf(u?: IdleSubject | null): number {
  const own = ownIdleMinutes(u);
  const account = accountIdleMinutes(u);
  return own > 0 && account > 0 ? Math.min(own, account) : own || account;
}

/** REQ-1226 — the server rewrites a live session's last-seen stamp at most this often */
export const IDLE_TOUCH_EVERY_MS = 60_000;

/**
 * REQ-1226 — the server's rule: has this session sat idle for the person's limit? A session
 * with no stamp yet (made before the rule, or the limit was just chosen) is not expired — its
 * clock starts at the request that asks.
 */
export function idleExpired(
  o: { minutes: number; lastSeenAt?: number | null; now: number },
): boolean {
  if (!(o.minutes > 0) || o.lastSeenAt == null) return false;
  return o.now - o.lastSeenAt >= o.minutes * 60_000;
}

export type IdlePhase = "off" | "active" | "warn" | "expired";

export function idlePhase(
  o: { minutes: number; lastActivity: number; now: number },
): { phase: IdlePhase; remainingMs: number } {
  if (!(o.minutes > 0)) return { phase: "off", remainingMs: Infinity };
  const remainingMs = Math.max(0, o.lastActivity + o.minutes * 60_000 - o.now);
  if (remainingMs <= 0) return { phase: "expired", remainingMs: 0 };
  if (remainingMs <= IDLE_WARN_MS) return { phase: "warn", remainingMs };
  return { phase: "active", remainingMs };
}

/** "0:59" — whole seconds rounded up, so the banner never reads 0:00 while still signed in */
export function fmtCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function parseLastActivity(
  raw: string | null | undefined,
): number | null {
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && raw.trim() !== "" ? n : null;
}

/** window event Settings fires after a save, so the shell's timer follows without a reload */
export const IDLE_MINUTES_EVENT = "pm:idle-minutes";
