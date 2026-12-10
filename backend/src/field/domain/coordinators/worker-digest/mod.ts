/**
 * REQ-1224 — a worker hears about the tasks a person assigns them: one text and one email per
 * burst of assignments, never one per task. The client's sheet (12/7/26): "When assigning a task to
 * a worker they are not receiving no tasks and no text."
 *
 * `assigned` adds a task to each named worker's pending digest in KV (key: account, worker — owned:
 * the record carries the `userId`); `flush`, called by the field sweep's minute tick (FieldNotices
 * .registerSweep), sends every digest that is due (business/worker-digest: 2 minutes of quiet, at
 * most 10 from the first) and deletes it first, so a second tick or isolate never sends it twice.
 * What goes is decided at send time: the business's switches (Settings → "Tell workers about new
 * assignments", both on by default), and only the tasks still the worker's, open and not past.
 * The text goes to the worker's cell, the email to the worker's email; a missing one is skipped. A
 * refusing or throwing sender is a log line — nothing here throws into a route or the sweep.
 */
import { Injectable } from "#danet/core";
import { getKv } from "@core/data/kv/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { SmsService } from "@users/domain/data/sms/mod.ts";
import { EmailService } from "@communication/domain/data/email-service/mod.ts";
import { normalizePhone } from "@users/domain/business/normalize-phone/mod.ts";
import { accountLabel } from "@users/domain/business/account-admins/mod.ts";
import { appUrl } from "@users/domain/business/app-url/mod.ts";
import { outboundSenderName } from "#quote-flow/outbound-identity.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import {
  FieldTaskStore,
  FieldWorkerStore,
  TaskTypeStore,
} from "@field/domain/data/field-stores/mod.ts";
import {
  collect,
  digestEmail,
  digestText,
  isDue,
  newcomers,
  type PendingDigest,
  stillAssigned,
} from "@field/domain/business/worker-digest/mod.ts";
import { lastDayOf } from "@field/domain/business/job-span/mod.ts";
import { todayIn } from "@field/domain/business/schedule/mod.ts";
import {
  workerLang,
  workerSignInUrl,
} from "@field/domain/business/worker-welcome/mod.ts";
import { workerNoticesOf } from "../../../../../../shared/field/worker-notices.ts";
import type { FieldTask } from "@field/dto/field.ts";

const PREFIX = "field_worker_digest";
const log = (line: string) => console.log(`[field/worker-digest] ${line}`);

/** the field's day (FIELD_TZ, New York by default — the worker screen's "today") at `now` */
const fieldDayAt = (now: Date) =>
  todayIn(Deno.env.get("FIELD_TZ")?.trim() || "America/New_York", now);

@Injectable()
export class WorkerDigest {
  /** the time an assignment is stamped with, and the flush's default now — a test hands in its own */
  clock: () => Date = () => new Date();

  constructor(
    private users: UserStore,
    private identities: BusinessIdentityStore,
    private customers: CustomerStore,
    private workers: FieldWorkerStore,
    private types: TaskTypeStore,
    private tasks: FieldTaskStore,
    private sms: SmsService,
    private email: EmailService,
  ) {}

  /**
   * A person assigned `task`: each of `workerIds` (default: everyone on it) gets it in their next
   * digest. Nothing is collected for a task in the past, a closed one, another account's worker,
   * or when the business has both switches off. Answers whether anyone's digest took it; never throws.
   */
  async assigned(
    userId: string,
    task: FieldTask,
    workerIds: string[] = newcomers(null, task),
  ): Promise<boolean> {
    try {
      if (!workerIds.length) return false;
      if (
        task.userId !== userId || task.deleted || task.status !== "assigned"
      ) {
        return false;
      }
      const now = this.clock();
      if (lastDayOf(task) < fieldDayAt(now)) return false; // the past is not news
      const sw = workerNoticesOf(
        await this.identities.get(userId).catch(() => null),
      );
      if (!sw.text && !sw.email) return false;
      let queued = false;
      for (const workerId of new Set(workerIds)) {
        const w = await this.workers.find(workerId);
        if (!w || w.userId !== userId) continue; // only the account's own workers
        if (await this.add(userId, workerId, task.id, now)) queued = true;
      }
      return queued;
    } catch (e) {
      log(`collect ${task.id} failed: ${(e as Error).message}`);
      return false;
    }
  }

  /** the task into the worker's pending record — an atomic read-modify-write, retried on a race */
  private async add(
    userId: string,
    workerId: string,
    taskId: string,
    at: Date,
  ): Promise<boolean> {
    const kv = await getKv();
    const key = [PREFIX, userId, workerId];
    for (let i = 0; i < 10; i++) {
      const cur = await kv.get<PendingDigest>(key);
      const next = collect(cur.value, { userId, workerId, taskId, at });
      const r = await kv.atomic().check(cur).set(key, next).commit();
      if (r.ok) return true;
    }
    log(`collect ${taskId} for ${workerId}: gave up after 10 races`);
    return false;
  }

  /** every account's due digests go out; each is deleted BEFORE it is sent (one send, ever) */
  async flush(
    now: Date = this.clock(),
  ): Promise<{ due: number; texted: number; emailed: number }> {
    const out = { due: 0, texted: 0, emailed: 0 };
    try {
      const kv = await getKv();
      for await (
        const e of kv.list<PendingDigest>({ prefix: [PREFIX] })
      ) {
        if (!e.value || !isDue(e.value, now)) continue;
        const claimed = await kv.atomic().check(e).delete(e.key).commit();
        if (!claimed.ok) continue; // an assignment landed meanwhile: it waits for its own quiet period
        out.due++;
        try {
          const r = await this.send(e.value, now);
          if (r.texted) out.texted++;
          if (r.emailed) out.emailed++;
        } catch (err) {
          log(
            `digest for ${e.value.workerId} failed: ${(err as Error).message}`,
          );
        }
      }
    } catch (err) {
      log(`flush failed: ${(err as Error).message}`);
    }
    return out;
  }

  private async send(
    p: PendingDigest,
    now: Date,
  ): Promise<{ texted: boolean; emailed: boolean }> {
    const none = { texted: false, emailed: false };
    const [user, identity, w] = await Promise.all([
      this.users.get(p.userId).catch(() => null),
      this.identities.get(p.userId).catch(() => null),
      this.workers.find(p.workerId),
    ]);
    if (!user || !w || w.userId !== p.userId) return none;
    const sw = workerNoticesOf(identity);
    if (!sw.text && !sw.email) {
      log(`account ${p.userId}: worker notices are off — nothing sent`);
      return none;
    }
    const today = fieldDayAt(now);
    const live = (await Promise.all(p.taskIds.map((id) => this.tasks.find(id))))
      .filter((t): t is FieldTask => stillAssigned(t, p, today));
    if (!live.length) {
      log(`worker ${w.name}: nothing left to tell — nothing sent`);
      return none;
    }
    const types = new Map(
      (await this.types.listByUser(p.userId)).map((x) => [x.id, x.name]),
    );
    const names = new Map<string, string>();
    for (const id of new Set(live.map((t) => t.customerId))) {
      const c = await this.customers.get(id).catch(() => null);
      if (c && c.userId === p.userId) names.set(id, c.name);
    }
    const items = live.map((t) => ({
      type: types.get(t.taskTypeId) ?? "—",
      customer: names.get(t.customerId) ?? "—",
      date: t.date,
    }));
    const lang = workerLang(w, user); // REQ-155: the worker's language, else the owner's
    const biz = identity?.businessName?.trim();
    const business = biz ||
      outboundSenderName({
        userName: user.name,
        businessName: identity?.legalName,
      }) ||
      accountLabel(user, undefined);
    const link = workerSignInUrl(appUrl(), lang);
    const r = { ...none };
    if (sw.text) {
      r.texted = await this.text(
        p.userId,
        w.phoneNumber,
        digestText(lang, { business, items, link }),
        w.name,
      );
    }
    if (sw.email && w.email) {
      const m = digestEmail(lang, { business, worker: w.name, items, link });
      r.emailed = await this.mail(p.userId, w.email, m.subject, m.html, w.name);
    }
    return r;
  }

  private async text(
    account: string,
    to: string,
    body: string,
    who: string,
  ): Promise<boolean> {
    let phone: string;
    try {
      phone = normalizePhone(to);
    } catch {
      log(`worker ${who}: no usable cell — text skipped`);
      return false;
    }
    try {
      const r = await this.sms.send({ account, to: phone, body });
      if (!r.ok) log(`worker ${who}: text to ${phone} not sent: ${r.reason}`);
      return r.ok;
    } catch (e) {
      log(`worker ${who}: text to ${phone} failed: ${(e as Error).message}`);
      return false;
    }
  }

  private async mail(
    account: string,
    to: string,
    subject: string,
    htmlBody: string,
    who: string,
  ): Promise<boolean> {
    try {
      const r = await this.email.send({ account, to, subject, htmlBody });
      if (!r.ok) log(`worker ${who}: email to ${to} not sent: ${r.reason}`);
      return r.ok;
    } catch (e) {
      log(`worker ${who}: email to ${to} failed: ${(e as Error).message}`);
      return false;
    }
  }
}
