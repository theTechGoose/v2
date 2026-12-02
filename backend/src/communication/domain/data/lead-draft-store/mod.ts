/**
 * REQ-1188 — the lead drafts in KV: ["lead_draft", id] → LeadDraft (shared/lead-draft): what a
 * person has put into a landing page's demo request so far, sent or not. A save merges into the
 * record under a compare-and-swap, so two saves racing from one tab (the debounce and the one sent
 * as the tab hides) leave the later one's words and one count. A record expires 60 days after its
 * last save: it is a prospect's typing, not an account's data, and is kept no longer than it is of
 * use. Nobody owns it — the visitor has no account — so it carries no userId (REQ-072's lead
 * outbox is the precedent).
 */
import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import { type LeadDraft, type LeadDraftSave, mergeLeadDraft } from "#lead-draft/mod.ts";

const PREFIX = "lead_draft";
export const DRAFT_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
const CAS_ATTEMPTS = 6;
/** how often the team is tried again about one draft when the mail could not go out */
export const ALERT_TRIES_MAX = 5;

/** the record as stored: the draft, and how many times telling the team was tried */
export type StoredDraft = LeadDraft & { alertTries?: number };

@Injectable()
export class LeadDraftStore {
  /** the KV the records live in — the process's; a test hands it a KV of its own */
  protected kv(): Promise<Deno.Kv> {
    return getKv();
  }

  async byId(id: string): Promise<StoredDraft | null> {
    return (await (await this.kv()).get<StoredDraft>([PREFIX, id])).value;
  }

  /** the draft after this save; `fresh` when the id was not known */
  async save(save: LeadDraftSave, nowMs: number): Promise<{ draft: StoredDraft; fresh: boolean }> {
    const kv = await this.kv();
    const key = [PREFIX, save.id];
    for (let attempt = 0;; attempt++) {
      const had = await kv.get<StoredDraft>(key);
      const draft: StoredDraft = {
        ...mergeLeadDraft(had.value, save, new Date(nowMs).toISOString()),
        ...(had.value?.alertTries ? { alertTries: had.value.alertTries } : {}),
      };
      const res = await kv.atomic().check(had).set(key, draft, { expireIn: DRAFT_KEEP_MS }).commit();
      if (res.ok) return { draft, fresh: had.value === null };
      if (attempt >= CAS_ATTEMPTS) throw new Error(`lead draft ${save.id}: the record kept moving`);
    }
  }

  /** the form was sent: the draft says so (a draft the page never saved is not made) */
  async markSent(id: string, nowMs: number): Promise<boolean> {
    return await this.patch(id, (d) => (d.sentAt ? null : { ...d, sentAt: new Date(nowMs).toISOString() }));
  }

  /**
   * The team is about to be told: the draft is marked first, so a second sweep never tells them
   * twice. False when another sweep took it, the form was sent meanwhile, or it was tried enough.
   */
  async claimAlert(id: string, nowMs: number): Promise<boolean> {
    return await this.patch(id, (d) =>
      d.sentAt || d.alertedAt || (d.alertTries ?? 0) >= ALERT_TRIES_MAX
        ? null
        : { ...d, alertedAt: new Date(nowMs).toISOString(), alertTries: (d.alertTries ?? 0) + 1 });
  }

  /** the mail could not go out: the mark comes off, the next sweep tries again */
  async releaseAlert(id: string): Promise<boolean> {
    return await this.patch(id, (d) => {
      if (!d.alertedAt) return null;
      const { alertedAt: _gone, ...rest } = d;
      return rest;
    });
  }

  /** every draft, the latest save first */
  async list(limit = 5000): Promise<StoredDraft[]> {
    const kv = await this.kv();
    const out: StoredDraft[] = [];
    for await (const entry of kv.list<StoredDraft>({ prefix: [PREFIX] }, { limit })) out.push(entry.value);
    return out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  }

  /** a change made only when the record is as it was read; null from `change` leaves it alone */
  private async patch(id: string, change: (d: StoredDraft) => StoredDraft | null): Promise<boolean> {
    const kv = await this.kv();
    const key = [PREFIX, id];
    for (let attempt = 0; attempt <= CAS_ATTEMPTS; attempt++) {
      const had = await kv.get<StoredDraft>(key);
      if (!had.value) return false;
      const next = change(had.value);
      if (!next) return false;
      const left = DRAFT_KEEP_MS - (Date.now() - Date.parse(had.value.lastAt));
      const res = await kv.atomic().check(had).set(key, next, { expireIn: Math.max(left, 60_000) }).commit();
      if (res.ok) return true;
    }
    return false;
  }
}
