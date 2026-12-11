/** REQ-899 — the inbox reads. REQ-1269: each row names its customer; a stranger's thread is named. */
import { Injectable } from "#danet/core";
import { NotFoundError } from "@core/data/repository/mod.ts";
import type {
  Thread,
  ThreadDetail,
  ThreadListItem,
} from "@communications/dto/mod.ts";
import { safePhone } from "@communications/dto/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts"; // REQ-1269
import { phoneKey } from "#quote-flow/customer-dedupe.ts"; // REQ-1269

/** REQ-1269: naming a customer's thread here is refused — the customer's own Edit names it */
export class CustomerThreadError extends Error {
  readonly status: number = 409;
  readonly code = "customer_thread";
  constructor() {
    super("this number is a customer's: edit the customer to change the name");
    this.name = "CustomerThreadError";
  }
}

/** REQ-1269: the account's customers by phone (first and second), the last 10 digits as the key */
async function customersByPhone(
  userId: string | undefined,
): Promise<Map<string, { id: string; name: string }>> {
  const out = new Map<string, { id: string; name: string }>();
  if (!userId) return out;
  const all = await new CustomerStore().listByUser(userId).catch(() => []);
  for (const c of all) {
    for (const p of [c.phoneNumber, c.phoneNumber2]) {
      const k = phoneKey(p);
      if (k.length >= 7 && !out.has(k)) out.set(k, { id: c.id, name: c.name });
    }
  }
  return out;
}
import { CommsConfigSource } from "@communications/domain/data/config/mod.ts";
import {
  envLine,
  type ResolvedLine,
} from "@communications/domain/business/line-resolution/mod.ts";
import { ThreadStore } from "@communications/domain/data/thread-store/mod.ts";
import { TextMessageStore } from "@communications/domain/data/text-message-store/mod.ts";
import { CallStore } from "@communications/domain/data/call-store/mod.ts";

@Injectable()
export class Threads {
  constructor(
    private threads: ThreadStore,
    private texts: TextMessageStore,
    private calls: CallStore,
    private cfgSource: CommsConfigSource,
  ) {}

  private line(on?: ResolvedLine): string {
    return (on ?? envLine(this.cfgSource.get())).number || "dev";
  }

  /** `on`: the line whose inbox this is; the env line when absent. REQ-1269: a row whose number
   *  is one of the line owner's customers' carries that customer's id and name. */
  async list(on?: ResolvedLine): Promise<ThreadListItem[]> {
    const [rows, byPhone] = await Promise.all([
      this.threads.list(this.line(on)),
      customersByPhone(on?.userId),
    ]);
    return rows.map((t) => {
      const c = byPhone.get(phoneKey(t.peer));
      return c ? { ...t, customerId: c.id, customerName: c.name } : t;
    });
  }

  /** REQ-1269: name a thread of THIS line ("" clears); another line's thread is a 404, a
   *  customer's thread a 409 (the customer's Edit names it). Nothing reaches the phone company. */
  async rename(id: string, name: string, on?: ResolvedLine): Promise<Thread> {
    const t = await this.threads.get(id);
    if (t.line !== this.line(on)) throw new NotFoundError("comms_thread", id);
    if ((await customersByPhone(on?.userId)).has(phoneKey(t.peer))) {
      throw new CustomerThreadError();
    }
    return await this.threads.rename(id, name);
  }

  /** the thread with that peer: its texts and calls, and it is read now */
  async get(peerInput: string, on?: ResolvedLine): Promise<ThreadDetail> {
    const peer = safePhone(peerInput);
    const found = await this.threads.findByPeer(this.line(on), peer);
    if (!found) throw new NotFoundError("comms_thread", peer);
    const [texts, calls] = await Promise.all([
      this.texts.listByThread(found.id),
      this.calls.listByPeer(peer),
    ]);
    const thread = found.unreadCount
      ? await this.threads.markRead(found.id)
      : found;
    return { thread, texts, calls };
  }
}
