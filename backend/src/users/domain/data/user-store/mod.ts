import type { LeadOrigin } from "#lead-origin/mod.ts";
import type { FeatureKey } from "#features";
import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import { NotFoundError } from "@core/data/repository/mod.ts";
import type { Language, User } from "@users/dto/user.ts";

/** the fields a profile patch may change (REQ-113: everything else a PUT /me body carries is dropped) */
// REQ-929: idleLogoutMinutes — the person's own sign-out-after-inactivity minutes
// REQ-1225: searchMode — the person's own top-bar search (simple | full)
// REQ-1239: textSize — the person's own text size (normal | large | larger)
// REQ-1226: accountIdleLogoutMinutes — the owner's sign-out rule for everyone on the account
const PROFILE_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "email",
  "language",
  "idleLogoutMinutes",
  "searchMode",
  "textSize",
  "accountIdleLogoutMinutes",
]);

/**
 * Phone numbers that are ALWAYS super admins — hardcoded in source, so the
 * privilege survives a DB wipe and can't be revoked via the admin UI. Matched
 * on the last 10 digits, so country-code / formatting differences don't matter.
 * Applied as a read-time overlay in every UserStore read path, so the guard,
 * profile/whoami projection, and admin search all agree.
 */
const HARDCODED_SUPER_ADMIN_PHONES = ["8438557133"];
/** REQ-063 — always a super-admin, by address (Raphael, 2026-10-03: "hans@documonster.com
 *  should always be an admin"): the same read-time overlay as the phone, so no revoke, grant or
 *  profile write can take it, and a fresh KV needs no bootstrap for it */
const HARDCODED_SUPER_ADMIN_EMAILS = ["hans@documonster.com"];
function isHardcodedSuperAdmin(phone: string | undefined): boolean {
  const last10 = (phone ?? "").replace(/\D/g, "").slice(-10);
  return last10.length === 10 &&
    HARDCODED_SUPER_ADMIN_PHONES.some(
      (p) => p.replace(/\D/g, "").slice(-10) === last10,
    );
}
/** the overlay's rule, pure: the hardcoded phone, or (REQ-063) the hardcoded address — trimmed,
 *  case-insensitive, so however the person typed it at sign-up */
export function isAlwaysSuperAdmin(user: { phoneNumber?: string; email?: string }): boolean {
  if (isHardcodedSuperAdmin(user.phoneNumber)) return true;
  const email = (user.email ?? "").trim().toLowerCase();
  return email !== "" && HARDCODED_SUPER_ADMIN_EMAILS.includes(email);
}
function withHardcodedSuperAdmin(user: User): User {
  return isAlwaysSuperAdmin(user) ? { ...user, superAdmin: true } : user;
}

/**
 * UserStore — owns the canonical `User` record plus a phone-number reverse index.
 *
 * Storage:
 *   ["user", userId]                → User
 *   ["user_by_phone", phoneNumber]  → userId
 *
 * Stored atomically so the index never drifts.
 */
@Injectable()
export class UserStore {
  /**
   * REQ-050: an account born from an email login has no phone yet — its
   * `phoneNumber` is "" (never a made-up value: the user's phone is printed
   * on documents and texted by the alerts) and it gets no phone index.
   */
  async create(
    input: { phoneNumber?: string; email?: string; language?: Language; name?: string; origin?: LeadOrigin },
  ): Promise<User> {
    const kv = await getKv();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const phoneNumber = input.phoneNumber ?? "";
    const user: User = {
      id,
      phoneNumber,
      email: input.email,
      name: input.name,
      language: input.language,
      ...(input.origin ? { origin: input.origin } : {}), // REQ-211
      createdAt: now,
      updatedAt: now,
    };
    if (!phoneNumber) {
      await kv.set(["user", id], user);
      return user;
    }
    const result = await kv.atomic()
      .check({ key: ["user_by_phone", phoneNumber], versionstamp: null })
      .set(["user", id], user)
      .set(["user_by_phone", phoneNumber], id)
      .commit();
    if (!result.ok) {
      throw new Error(`user with phone ${phoneNumber} already exists`);
    }
    return user;
  }

  async get(id: string): Promise<User> {
    const kv = await getKv();
    const result = await kv.get<User>(["user", id]);
    if (!result.value) throw new NotFoundError("user", id);
    return withHardcodedSuperAdmin(result.value);
  }

  async findByPhone(phoneNumber: string): Promise<User | null> {
    const kv = await getKv();
    const idResult = await kv.get<string>(["user_by_phone", phoneNumber]);
    if (!idResult.value) return null;
    const userResult = await kv.get<User>(["user", idResult.value]);
    return userResult.value ? withHardcodedSuperAdmin(userResult.value) : null;
  }

  /**
   * REQ-050 (email login): the account that carries `email` — compared in the
   * normalized form (trimmed, lowercased; see shared/quote-flow/normalize-
   * email.ts), so the case a person typed never matters. Scans the ["user", *]
   * prefix like `searchByPhone` does — there is no email index, and the
   * single-tenant KV is small. A closed account is returned as-is (its
   * `deletedAt` set) so the caller can say "closed" rather than create a
   * second account on the address.
   */
  async findByEmail(email: string): Promise<User | null> {
    const kv = await getKv();
    const needle = email.trim().toLowerCase();
    if (!needle) return null;
    for await (const entry of kv.list<User>({ prefix: ["user"] })) {
      const user = entry.value;
      if (!user || typeof user !== "object" || typeof user.email !== "string") continue;
      if (user.email.trim().toLowerCase() === needle) return withHardcodedSuperAdmin(user);
    }
    return null;
  }

  /**
   * Search users by phone number (partial, digits-only match). Backs the
   * admin user-lookup table. An empty query lists users (capped at `limit`).
   * REQ-507 (demo m25): a non-empty query with no digits ("abc!!") matches no
   * phone — it used to strip to "" and list everyone.
   *
   * Scans the ["user", *] prefix — the reverse index ["user_by_phone", *] is
   * a different first segment, so it's never included. Single-tenant/dev KV
   * is small, mirroring WipeAccount's whole-keyspace sweep.
   */
  async searchByPhone(query: string, limit = 25): Promise<User[]> {
    const kv = await getKv();
    const needle = query.replace(/\D/g, "");
    if (needle === "" && query.trim() !== "") return [];
    const out: User[] = [];
    for await (const entry of kv.list<User>({ prefix: ["user"] })) {
      const user = entry.value;
      if (
        !user || typeof user !== "object" ||
        typeof user.phoneNumber !== "string"
      ) {
        continue;
      }
      const digits = user.phoneNumber.replace(/\D/g, "");
      if (needle === "" || digits.includes(needle)) {
        out.push(withHardcodedSuperAdmin(user));
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  /**
   * Flip the super-admin flag on a user. The ONLY write path for `superAdmin`
   * — kept separate from `update` so the flag can never ride in on a general
   * profile patch (UpdateUserDto doesn't carry it either).
   */
  async setSuperAdmin(id: string, value: boolean): Promise<User> {
    const existing = await this.get(id);
    const updated: User = {
      ...existing,
      superAdmin: value,
      updatedAt: new Date().toISOString(),
    };
    const kv = await getKv();
    await kv.set(["user", id], updated);
    return updated;
  }

  /** REQ-177: flip one feature flag — the only write path for `features` (super-admin route). */
  async setFeature(id: string, key: FeatureKey, on: boolean): Promise<User> {
    const existing = await this.get(id);
    const updated: User = {
      ...existing,
      features: { ...(existing.features ?? {}), [key]: on },
      updatedAt: new Date().toISOString(),
    };
    const kv = await getKv();
    await kv.set(["user", id], updated);
    return updated;
  }

  /**
   * The three fields a profile patch may change — and only those (REQ-113, kept by REQ-120):
   * parseUpdateUser passes every field a PUT /me body carries, so the admin flag and the
   * onboarding stamp — each with its own write path — and anything else are dropped here, never
   * written.
   */
  async update(
    id: string,
    patch: Partial<
      Pick<User, "name" | "email" | "language" | "idleLogoutMinutes" | "searchMode" | "textSize" | "accountIdleLogoutMinutes">
    >,
  ): Promise<User> {
    const existing = await this.get(id);
    const definedPatch = Object.fromEntries(
      Object.entries(patch).filter(([k, v]) => PROFILE_FIELDS.has(k) && v !== undefined),
    );
    const updated: User = {
      ...existing,
      ...definedPatch,
      id: existing.id,
      phoneNumber: existing.phoneNumber,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    };
    const kv = await getKv();
    await kv.set(["user", id], updated);
    return updated;
  }

  /**
   * Stamp first-sign-in onboarding completion. Idempotent: the FIRST call
   * sets `onboardedAt` to now + records `onboardingSkipped`; every later call
   * is a no-op that returns the existing record unchanged (the first
   * timestamp — and whether it was a skip — is preserved forever).
   *
   * Kept off `update` so `onboardedAt`/`onboardingSkipped` can never ride in
   * on a general PUT /me profile patch (UpdateUserDto doesn't carry them).
   */
  async markOnboarded(id: string, skipped: boolean): Promise<User> {
    const existing = await this.get(id);
    if (existing.onboardedAt) return existing;
    const updated: User = {
      ...existing,
      onboardedAt: new Date().toISOString(),
      onboardingSkipped: skipped,
      updatedAt: new Date().toISOString(),
    };
    const kv = await getKv();
    await kv.set(["user", id], updated);
    return updated;
  }

  /**
   * REQ-1274: claim the account's registration for the ads — the stamp is written only if the
   * record has none, atomically (two dashboard tabs opening at once count one registration).
   * Answers the stamped record to the ONE caller that claimed it, null to everyone after.
   * Kept off `update` so a PUT /me body can never carry the stamp.
   */
  async claimRegistration(id: string): Promise<User | null> {
    const kv = await getKv();
    for (let attempt = 0; attempt < 3; attempt++) {
      const entry = await kv.get<User>(["user", id]);
      if (!entry.value || entry.value.registrationReportedAt) return null;
      const now = new Date().toISOString();
      const claimed: User = { ...entry.value, registrationReportedAt: now, updatedAt: now };
      const res = await kv.atomic().check(entry).set(["user", id], claimed).commit();
      if (res.ok) return claimed;
      // the record moved under us (another tab's claim, or an unrelated save): read it again
    }
    return null;
  }

  /**
   * REQ-227: stamp one onboarding question deferred (the wizard step's Skip) with now-ISO; the
   * others are kept. REQ-504: or several at once ("Skip setup for now"). Kept off `update` so a PUT /me body can never carry a deferral.
   */
  async deferOnboarding(id: string, question: string | readonly string[]): Promise<User> {
    const existing = await this.get(id);
    const now = new Date().toISOString();
    // REQ-504: "Skip setup for now" defers every open question in one write
    const stamps = Object.fromEntries((typeof question === "string" ? [question] : question).map((q) => [q, now]));
    const updated: User = {
      ...existing,
      onboardingDeferred: { ...(existing.onboardingDeferred ?? {}), ...stamps },
      updatedAt: now,
    };
    const kv = await getKv();
    await kv.set(["user", id], updated);
    return withHardcodedSuperAdmin(updated);
  }

  /** REQ-039 (NW-52): closing an account flags it — the record AND the
   *  phone index stay, so a later sign-in on the number can offer to
   *  recover it. `GET /me/wipe` is the only hard delete. */
  async delete(id: string): Promise<void> {
    const user = await this.get(id);
    const now = new Date().toISOString();
    const kv = await getKv();
    await kv.set(["user", id], { ...user, deletedAt: now, updatedAt: now });
  }

  /** REQ-039: "recover the old one" — the flag comes off, nothing else moves. */
  async restore(id: string): Promise<User> {
    const user = await this.get(id);
    const { deletedAt: _gone, ...rest } = user;
    const restored = { ...rest, updatedAt: new Date().toISOString() } as User;
    const kv = await getKv();
    await kv.set(["user", id], restored);
    return withHardcodedSuperAdmin(restored);
  }

  /**
   * REQ-220 ("Transfer account"): the account moves to `phoneNumber` — the record and the phone
   * index in one atomic write, so the new number signs in to this same account and the old one is
   * free. Null when the number already has an account (or the record changed underneath): nothing
   * is written. The ONLY write path for a live account's phone — `update` never touches it.
   */
  async changePhone(id: string, phoneNumber: string): Promise<User | null> {
    const kv = await getKv();
    const current = await kv.get<User>(["user", id]);
    if (!current.value) throw new NotFoundError("user", id);
    const old = current.value.phoneNumber;
    const updated: User = { ...current.value, phoneNumber, updatedAt: new Date().toISOString() };
    let atomic = kv.atomic()
      .check(current)
      .check({ key: ["user_by_phone", phoneNumber], versionstamp: null })
      .set(["user", id], updated)
      .set(["user_by_phone", phoneNumber], id);
    if (old) {
      const idx = await kv.get<string>(["user_by_phone", old]);
      if (idx.value === id) atomic = atomic.check(idx).delete(["user_by_phone", old]);
    }
    const res = await atomic.commit();
    return res.ok ? withHardcodedSuperAdmin(updated) : null;
  }

  /** REQ-039: "create a new account" — the closed account keeps its data
   *  under an archived phone ("<phone>#archived-<ts>") and the number is
   *  freed for a fresh account. */
  async archivePhone(id: string): Promise<User> {
    const user = await this.get(id);
    const archived = `${user.phoneNumber}#archived-${Date.now()}`;
    const updated = {
      ...user,
      phoneNumber: archived,
      updatedAt: new Date().toISOString(),
    } as User;
    const kv = await getKv();
    const idx = await kv.get<string>(["user_by_phone", user.phoneNumber]);
    let atomic = kv.atomic()
      .set(["user", id], updated)
      .set(["user_by_phone", archived], id);
    if (idx.value === id) atomic = atomic.delete(["user_by_phone", user.phoneNumber]);
    await atomic.commit();
    return updated;
  }
}
