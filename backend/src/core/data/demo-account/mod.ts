/**
 * REQ-1180 — which accounts are DEMO accounts.
 *
 * Hans's brief of 2026-11-28 for the shared sales demo ("Xavier's School for Gifted Youngsters"):
 * "Keep all records separate from real customer data. Mark the account clearly as DEMO. Disable
 * real emails, texts, payment collection, and external notifications. Preserve the ability to
 * demonstrate those workflows through previews or simulated activity."
 *
 * One record per demo account says so. Everything that would reach the outside world on an
 * account's behalf asks `isDemoAccount` first: the mail and text services (their `account`), the
 * business phone line, the card gateways, HR's webhooks, the CRM link. The record is written only
 * by the demo seeder (`SeedDemoAccount`); no request body can set it.
 *
 * In core, not in a feature module: the services that ask live in three different modules and none
 * of them may depend on the demo module.
 */
import { getKv } from "@core/data/kv/mod.ts";

/**
 * ["profile_demo", userId] → DemoMark. A `profile_*` family on purpose: resetting an account's
 * records (SetupReset keeps every `profile_*` key) leaves the mark — a demo account that is being
 * re-seeded must not start sending — and closing the account (WipeAccount removes every key that
 * carries the userId) takes it away with everything else.
 */
export const DEMO_MARK_PREFIX = "profile_demo";

/** the `reason` of a send that was answered as delivered because the account is a demo */
export const DEMO_NO_DISPATCH = "demo_account_no_dispatch";

export interface DemoMark {
  userId: string;
  /** the sign-in address the demo was made on */
  email: string;
  /** when the account became a demo */
  createdAt: string;
  /** when its records were last seeded (a reset seeds again) */
  seededAt: string;
  /** how many times it has been seeded */
  seeds: number;
}

export async function demoMarkOf(
  userId: string | null | undefined,
): Promise<DemoMark | null> {
  if (!userId) return null;
  const kv = await getKv();
  return (await kv.get<DemoMark>([DEMO_MARK_PREFIX, userId])).value ?? null;
}

/** true for a demo account; false for an ordinary account, an unknown one, and no account at all */
export async function isDemoAccount(
  userId: string | null | undefined,
): Promise<boolean> {
  return (await demoMarkOf(userId)) !== null;
}

export async function putDemoMark(mark: DemoMark): Promise<DemoMark> {
  const kv = await getKv();
  await kv.set([DEMO_MARK_PREFIX, mark.userId], mark);
  return mark;
}

/** a refusal the client can name: the demo account may not do this for real */
export class DemoAccountRefusal extends Error {
  readonly status = 409;
  readonly code = "demo_account";
  constructor(what: string) {
    super(`demo_account: ${what}`);
    this.name = "DemoAccountRefusal";
  }
}
