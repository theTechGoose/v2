import { Injectable } from "#danet/core";
import { t } from "@core/i18n/mod.ts";
import { appUrl } from "@users/domain/business/app-url/mod.ts";
import { AccountAdminStore } from "@users/domain/data/account-admin-store/mod.ts";
import {
  type Session,
  SessionStore,
} from "@users/domain/data/session-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { normalizePhone } from "@users/domain/business/normalize-phone/mod.ts";
import {
  accountLabel,
  actorName,
  inviteCheck,
  inviteName,
  personLanguage,
  realName,
} from "@users/domain/business/account-admins/mod.ts";
import type { AccountAdmin } from "@users/dto/account-admin.ts";
import type { User } from "@users/dto/user.ts";

/** a refused invite or switch: `status` + a stable `error` word for the client */
export class AccountAdminError extends Error {
  constructor(readonly error: string, readonly status: number) {
    super(error);
    this.name = "AccountAdminError";
  }
}

export interface AccountEntry {
  userId: string;
  label: string;
  role: "owner" | "admin";
}

/** REQ-624 — the person signed in while acting for an account: who the app names */
export interface ActorView {
  id: string;
  /** never the owner's name — hers, else this account's invite name, else her phone */
  name: string;
  /** she has no name anywhere: the app asks her once */
  needsName: boolean;
  /** her own number — the one she signs in with */
  phoneNumber: string;
  /** her own email (Settings edits hers while acting) */
  email?: string;
  /** REQ-631 — HER UI language (her own record's; the account's while she has none) */
  language?: "en" | "es";
  /** REQ-929 — HER sign-out-after-inactivity minutes (her own record's; never the owner's) */
  idleLogoutMinutes?: number;
  /** REQ-1225 — HER top-bar search mode (her own record's; never the owner's) */
  searchMode?: "full" | "simple";
  /** REQ-1239 — HER text size (her own record's; never the owner's) */
  textSize?: "normal" | "large" | "larger";
}

export interface AccountsView {
  actor: { id: string; name?: string; phoneNumber: string };
  currentUserId: string;
  accounts: AccountEntry[];
}

/**
 * REQ-146 — AccountAdmins: the owner invites and removes phone numbers; a
 * session reads the accounts it can act in and switches between them.
 */
@Injectable()
export class AccountAdmins {
  constructor(
    private admins: AccountAdminStore,
    private sessions: SessionStore,
    private users: UserStore,
    private identities: BusinessIdentityStore,
    private sms: SmsService,
  ) {}

  /** the owner invites a phone: the record, then the text (its failure is logged, never thrown).
   *  REQ-523 (demo m16): the answer says whether the text went out (`texted`) — the page
   *  never claims an invite was texted to a number that could not get it. */
  async invite(
    owner: User,
    input: { phoneNumber?: unknown; name?: unknown },
  ): Promise<
    AccountAdmin & { texted: boolean; signInUrl: string; shareText: string }
  > {
    let phone: string;
    try {
      phone = normalizePhone(
        typeof input.phoneNumber === "string" ? input.phoneNumber : "",
      );
    } catch {
      throw new AccountAdminError("bad_phone", 400);
    }
    // REQ-632: the editor's name is required — what the app greets her by
    const name = inviteName(input.name);
    if (name === null) throw new AccountAdminError("name_required", 400);
    const refused = inviteCheck(owner.phoneNumber, phone);
    if (refused) throw new AccountAdminError(refused, 400);
    if (await this.admins.find(phone, owner.id)) {
      throw new AccountAdminError("already_invited", 409);
    }
    const rec = await this.admins.create({
      userId: owner.id,
      phoneNumber: phone,
      name,
    });
    return { ...rec, ...(await this.textInvite(owner, phone)) };
  }

  /** the invite text to `phone`; its failure is logged, never thrown (REQ-523, REQ-601) */
  private async textInvite(
    owner: User,
    phone: string,
  ): Promise<{ texted: boolean; signInUrl: string; shareText: string }> {
    const lang = owner.language === "es" ? "es" : "en";
    const identity = await this.identities.get(owner.id);
    // "Raphael (Monster RG) added you…": the person, the business after them when there is one
    const who = realName(owner.name);
    const biz = identity?.businessName?.trim();
    const ownerText = who && biz ? `${who} (${biz})` : accountLabel(owner, biz);
    const url = appUrl();
    const body = t(lang, "sms.adminInvite", { owner: ownerText, url });
    const sent = await this.sms.send({ account: owner.id, to: phone, body });
    if (!sent.ok) {
      console.error(
        `[account-admins] invite text to ${phone} failed: ${sent.reason}`,
      );
    }
    // REQ-601 — the sign-in address and the very text, so the page can hand them over when the text failed
    return { texted: sent.ok, signInUrl: url, shareText: body };
  }

  /**
   * REQ-1252 — the owner edits a team member: the name and/or the phone, with the invite's checks
   * (name required and not the placeholder, a real number, not the owner's own, not already on
   * the team). The phone is the team member's identity: a new one is re-keyed in place, so from
   * the next request the old number's acting sessions die (requireSession finds no record for it)
   * and its next sign-in is its own account, while the new number signs in as this team member.
   * The new number is texted the invite, as an invite would be; a name fix texts nobody.
   */
  async update(
    owner: User,
    id: string,
    input: { phoneNumber?: unknown; name?: unknown },
  ): Promise<AccountAdmin & { texted?: boolean; signInUrl?: string; shareText?: string }> {
    const rec = await this.admins.getOwned(id, owner.id);
    let phone = rec.phoneNumber;
    if (input.phoneNumber !== undefined) {
      try {
        phone = normalizePhone(typeof input.phoneNumber === "string" ? input.phoneNumber : "");
      } catch {
        throw new AccountAdminError("bad_phone", 400);
      }
    }
    let name = rec.name;
    if (input.name !== undefined) {
      const n = inviteName(input.name);
      if (n === null) throw new AccountAdminError("name_required", 400);
      name = n;
    }
    const refused = inviteCheck(owner.phoneNumber, phone);
    if (refused) throw new AccountAdminError(refused, 400);
    const moved = phone !== rec.phoneNumber;
    if (moved && await this.admins.find(phone, owner.id)) {
      throw new AccountAdminError("already_invited", 409);
    }
    const next = await this.admins.update(rec, { phoneNumber: phone, name });
    if (!next) throw new AccountAdminError("already_invited", 409);
    if (!moved) return next;
    return { ...next, ...(await this.textInvite(owner, phone)) };
  }

  list(owner: User): Promise<AccountAdmin[]> {
    return this.admins.listByUser(owner.id);
  }

  /** the owner removes one: the record goes; every session acting on it 401s from the next request (requireUser) */
  async remove(owner: User, id: string): Promise<void> {
    const rec = await this.admins.getOwned(id, owner.id);
    await this.admins.delete(rec);
  }

  /** the person behind a session — the actor when acting, the user otherwise */
  private async actorOf(session: Session, effective: User): Promise<User> {
    return session.actorId ? await this.users.get(session.actorId) : effective;
  }

  /** the accounts a session's person can act in: their own first, then each they administer */
  async accountsFor(session: Session, effective: User): Promise<AccountsView> {
    const actor = await this.actorOf(session, effective);
    const memberships = await this.admins.listByPhone(actor.phoneNumber);
    const ownIdentity = await this.identities.get(actor.id);
    const accounts: AccountEntry[] = [{
      userId: actor.id,
      label: accountLabel(actor, ownIdentity?.businessName),
      role: "owner",
    }];
    for (const m of memberships) {
      const owner = await this.users.get(m.userId).catch(() => null);
      if (!owner || owner.deletedAt) continue;
      const identity = await this.identities.get(owner.id);
      accounts.push({
        userId: owner.id,
        label: accountLabel(owner, identity?.businessName),
        role: "admin",
      });
    }
    // REQ-624: the name for THIS account — her own, else the invite of the account she is in
    const acting = effective.id !== actor.id;
    const name = acting
      ? actorName(actor, memberships.find((m) => m.userId === effective.id)?.name).name
      : realName(actor.name) ?? memberships.find((m) => m.name)?.name;
    return {
      actor: {
        id: actor.id,
        phoneNumber: actor.phoneNumber,
        ...(name ? { name } : {}),
      },
      currentUserId: effective.id,
      accounts,
    };
  }

  /** REQ-624 — the acting person as the app names her in `accountId`; REQ-631 — and her language */
  async actorView(actor: User, accountId: string, account?: User): Promise<ActorView> {
    const invite = await this.admins.find(actor.phoneNumber, accountId);
    const { name, needsName } = actorName(actor, invite?.name);
    const language = personLanguage(account ?? {}, actor);
    return {
      id: actor.id,
      name,
      needsName,
      phoneNumber: actor.phoneNumber,
      ...(actor.email ? { email: actor.email } : {}),
      ...(language ? { language } : {}),
      ...(actor.idleLogoutMinutes !== undefined ? { idleLogoutMinutes: actor.idleLogoutMinutes } : {}),
      ...(actor.searchMode !== undefined ? { searchMode: actor.searchMode } : {}),
      ...(actor.textSize !== undefined ? { textSize: actor.textSize } : {}),
    };
  }

  /**
   * REQ-632 — a LEGACY invite, as one made before the name was required sits in the store: no
   * name, no text. Only the fakes-only dev seam calls it (so a story can reach the REQ-624 name
   * prompt, the fallback such an invite still gets); the real deploy has no route to it.
   */
  async plantLegacyInvite(owner: User, phoneNumber: unknown): Promise<AccountAdmin> {
    let phone: string;
    try {
      phone = normalizePhone(typeof phoneNumber === "string" ? phoneNumber : "");
    } catch {
      throw new AccountAdminError("bad_phone", 400);
    }
    const refused = inviteCheck(owner.phoneNumber, phone);
    if (refused) throw new AccountAdminError(refused, 400);
    if (await this.admins.find(phone, owner.id)) throw new AccountAdminError("already_invited", 409);
    return await this.admins.create({ userId: owner.id, phoneNumber: phone });
  }

  /** a new session in `userId` — the person's own account, or one they administer; the old session is dropped */
  async switchTo(
    session: Session,
    effective: User,
    userId: unknown,
  ): Promise<Session> {
    const actor = await this.actorOf(session, effective);
    const target = typeof userId === "string" ? userId : "";
    let next: Session;
    if (target === actor.id) {
      next = await this.sessions.create(actor.id);
    } else {
      const member = target
        ? await this.admins.find(actor.phoneNumber, target)
        : null;
      if (!member) throw new AccountAdminError("not_a_member", 403);
      next = await this.sessions.createActing(target, actor.id);
    }
    await this.sessions.delete(session.id);
    return next;
  }
}
