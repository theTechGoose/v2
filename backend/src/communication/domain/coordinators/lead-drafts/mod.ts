/**
 * REQ-1188 — the lead drafts (shared/lead-draft): saved as the page sends them, marked when the
 * form is sent, and swept — a draft that leaves a cell or an address, was never sent and has sat
 * untouched for ten minutes is mailed to the team, once (the record is marked before the mail, so
 * a parallel sweep never doubles it; a mail that could not go out takes the mark off again and is
 * tried on the next sweep, five times at most).
 *
 * The sweep runs after every save and every minute while the isolate lives, on a timer — never
 * Deno.cron (REQ-074: a revision that calls it never routes on Deno Deploy). And the report the
 * admin page reads: how many drafts got how far, and the latest ones.
 *
 * Decision: a left draft is mailed to the team and is NOT put on the CRM's calling list by itself.
 * The person sent nothing, so nothing on the page was agreed to; the team reads the mail and
 * decides. A sent request is a CRM lead as before (DemoRequestController).
 */
import { Injectable } from "#danet/core";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { LeadDraftStore, type StoredDraft } from "@communication/domain/data/lead-draft-store/mod.ts";
import { leadDraftTeamEmail } from "@communication/domain/business/lead-draft/mod.ts";
import { teamInbox } from "@communication/domain/business/team-inbox/mod.ts";
import { DRAFT_ID_RE, type DraftFunnel, draftFunnel, draftReach, draftStop, isLeftDraft, type LeadDraftSave } from "#lead-draft/mod.ts";
import { leadOriginLabel } from "#lead-origin/mod.ts";

export type Timer = (handler: () => void, ms: number) => number;
export type Unref = (id: number) => void;
const EVERY_MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const log = (line: string) => console.warn(`[lead-drafts] ${line}`);

/** one draft as the admin page lists it */
export interface DraftRow {
  id: string;
  page: string;
  lang: string;
  /** where it stopped, in the team's English (the mail's words) */
  stop: string;
  /** the furthest step reached, 1 to 4 — the admin page words the stop in its own language from it */
  furthest: number;
  name: string;
  business: string;
  phone: string;
  email: string;
  role: string;
  trade: string;
  timing: string;
  firstAt: string;
  lastAt: string;
  /** sent, told (the team was mailed), open (still inside the ten minutes or nothing to reach them on) */
  state: "sent" | "told" | "open";
}

export interface DraftReport {
  days: number;
  funnel: DraftFunnel;
  drafts: DraftRow[];
}

@Injectable()
export class LeadDrafts {
  private sweeping: Promise<number> | null = null;

  constructor(private store: LeadDraftStore, private email: EmailService) {}

  byId(id: string): Promise<StoredDraft | null> {
    return this.store.byId(id);
  }

  async save(save: LeadDraftSave, nowMs: number = Date.now()): Promise<{ draft: StoredDraft; fresh: boolean }> {
    return await this.store.save(save, nowMs);
  }

  /** the request the page sent named its draft: it is marked sent. Anything unreadable is ignored. */
  async sent(id: unknown, nowMs: number = Date.now()): Promise<boolean> {
    if (typeof id !== "string" || !DRAFT_ID_RE.test(id)) return false;
    try {
      return await this.store.markSent(id, nowMs);
    } catch (e) {
      log(`could not mark ${id} sent: ${(e as Error).message}`);
      return false;
    }
  }

  /** the drafts left behind are mailed to the team; how many mails went. Joins a sweep in flight. */
  sweep(nowMs: number = Date.now()): Promise<number> {
    if (this.sweeping) return this.sweeping;
    this.sweeping = this.pass(nowMs).finally(() => {
      this.sweeping = null;
    });
    return this.sweeping;
  }

  private async pass(nowMs: number): Promise<number> {
    let mailed = 0;
    for (const d of await this.store.list()) {
      if (!isLeftDraft(d, nowMs)) continue;
      if (!(await this.store.claimAlert(d.id, nowMs))) continue;
      const mail = leadDraftTeamEmail(d);
      let ok = false;
      try {
        ok = (await this.email.send({
          account: null, // REQ-1180: the house's own alert — no account behind it
          to: teamInbox(),
          subject: mail.subject,
          htmlBody: mail.htmlBody,
        })).ok;
      } catch (e) {
        log(`the mail about ${d.id} threw: ${(e as Error).message}`);
      }
      if (ok) mailed++;
      else await this.store.releaseAlert(d.id);
    }
    return mailed;
  }

  /** the app closing waits for the sweep in flight (Danet calls this by name on every injectable) */
  async onAppClose(): Promise<void> {
    await this.sweeping?.catch(() => {});
  }

  /** never throws (REQ-073's rule): a timer that cannot be set is logged, saves still sweep */
  registerSweep(timer: Timer = (fn, ms) => setInterval(fn, ms) as unknown as number, unref: Unref = (id) => Deno.unrefTimer(id)): boolean {
    try {
      const id = timer(() => {
        this.sweep().catch((e) => log(`sweep failed: ${(e as Error).message}`));
      }, EVERY_MINUTE_MS);
      unref(id);
      return true;
    } catch (e) {
      log(`no minute sweep: ${(e as Error).message}; every save sweeps`);
      return false;
    }
  }

  /** the last `days` days: how far the drafts got, and the latest hundred */
  async report(days = 30, nowMs: number = Date.now()): Promise<DraftReport> {
    const since = nowMs - days * DAY_MS;
    const drafts = (await this.store.list()).filter((d) => Date.parse(d.lastAt) >= since);
    return {
      days,
      funnel: draftFunnel(drafts),
      drafts: drafts.slice(0, 100).map((d): DraftRow => ({
        id: d.id,
        page: leadOriginLabel(d.origin),
        lang: d.lang,
        stop: d.sentAt ? "sent" : draftStop(d),
        furthest: d.furthest,
        name: d.name,
        business: d.business,
        phone: draftReach(d).phone ?? d.phone,
        email: d.email,
        role: d.role,
        trade: d.trade,
        timing: d.timing,
        firstAt: d.firstAt,
        lastAt: d.lastAt,
        state: d.sentAt ? "sent" : d.alertedAt ? "told" : "open",
      })),
    };
  }
}
