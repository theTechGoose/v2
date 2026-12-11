/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here …
 * everything we possibly can. the biggest thing is register complete that happens when the user
 * lands on the dashboard."
 *
 * The account's own conversions, sent by the server through Meta's Conversions API with the SAME
 * name and id the browser's pixel fires them with (shared/meta-pixel), so Meta counts one:
 *
 *  - CompleteRegistration — the claimed first dashboard landing (`registered`), with the browser
 *    context the dashboard's server-side render forwarded;
 *  - StartTrial — the account's first plan is Monster Free; InitiateCheckout — a paid pick that
 *    is now pending on a new pay page (`picked`);
 *  - Purchase + Subscribe — a pending plan turned active (`activated`), from the read that found
 *    its due settled (ChoosePlan) or the settle watch (CrmLeadCapture). No browser on those paths:
 *    the page is Settings, where the receipt brings the person back. AddPaymentInfo stays the
 *    browser's alone.
 *
 * Who the person is comes off the account (phone, email, name — hashed by the builder). Never for
 * the demo account (REQ-1180). It never throws and never fails the action it reports: the adapter
 * returns at once off the real deploy or without a token, and any error is logged and dropped.
 */
import { Injectable } from "#danet/core";
import { isDemoAccount } from "@core/data/demo-account/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { MetaCapi } from "@communication/domain/data/meta-capi/mod.ts";
import type { BrowserContext } from "@communication/domain/business/meta-capi/mod.ts";
import {
  type PixelEvent,
  registrationEvent,
  subscribeMarker,
} from "#meta-pixel/pixel.ts";
import {
  checkoutEvent,
  isTrialStart,
  receiptEvents,
  trialEventFrom,
  trialMarker,
} from "#meta-pixel/standard-events.ts";
import { absoluteUrl } from "#quote-flow/site-meta.ts";
import { isPlaceholderName } from "#quote-flow/outbound-identity.ts";
import type { UserPlan } from "@users/dto/plan.ts";
import type { PickBack } from "@users/domain/business/plan/mod.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

@Injectable()
export class AccountConversions {
  constructor(private users: UserStore, private capi: MetaCapi) {}

  /** CompleteRegistration — call only once the claim succeeded */
  async registered(userId: string, browser?: BrowserContext): Promise<void> {
    await this.report(
      userId,
      [registrationEvent(userId)],
      browser ?? { sourceUrl: absoluteUrl("/dashboard") },
    );
  }

  /**
   * StartTrial or InitiateCheckout for a pick, given the plan as stored before it (`prior`) and
   * what the pick returned (`plan`). A paid pick now pending is a checkout — unless the pick
   * answered the very pending record it found (the same page, no new checkout). A first pick
   * (nothing stored before) that stored free is the trial. `page`: where the pick was made.
   */
  async picked(
    userId: string,
    prior: UserPlan | null,
    plan: UserPlan | null,
    page: PickBack = "/settings",
    nowMs = Date.now(),
  ): Promise<void> {
    if (!plan) return;
    const events: PixelEvent[] = [];
    if (plan.status === "pending") {
      const unchanged = prior?.status === "pending" &&
        prior.planId === plan.planId &&
        prior.updatedAt === plan.updatedAt;
      const checkout = unchanged
        ? null
        : checkoutEvent(plan.planId, userId, nowMs);
      if (checkout) events.push(checkout);
    } else if (isTrialStart(prior, plan)) {
      const trial = trialEventFrom(trialMarker(userId));
      if (trial) events.push(trial);
    }
    if (events.length) {
      await this.report(userId, events, { sourceUrl: absoluteUrl(page) });
    }
  }

  /** Purchase + Subscribe — a pending plan just turned active (call once per activation) */
  async activated(plan: UserPlan): Promise<void> {
    let events: PixelEvent[] = [];
    try {
      events = receiptEvents(subscribeMarker(plan)).filter((e) =>
        e.name === "Purchase" || e.name === "Subscribe"
      );
    } catch (e) {
      console.warn(
        `[account-conversions] ${plan.userId}: no receipt events: ${
          message(e)
        }`,
      );
    }
    if (events.length) {
      await this.report(plan.userId, events, {
        sourceUrl: absoluteUrl("/settings"),
      });
    }
  }

  /** never throws: one event's failure is logged and the rest still go */
  private async report(
    userId: string,
    events: PixelEvent[],
    where: BrowserContext,
  ): Promise<void> {
    try {
      if (!userId || await isDemoAccount(userId)) return; // REQ-1180
      const user = await this.users.get(userId);
      for (const event of events) {
        try {
          await this.capi.track(event, {
            ...where,
            phone: user.phoneNumber || undefined,
            email: user.email || undefined,
            // the seeded placeholder ("New user") is not a name: never hashed as one
            name: isPlaceholderName(user.name)
              ? undefined
              : user.name || undefined,
          });
        } catch (e) {
          console.warn(
            `[account-conversions] ${userId}: ${event.name} not reported: ${
              message(e)
            }`,
          );
        }
      }
    } catch (e) {
      console.warn(
        `[account-conversions] ${userId}: not reported: ${message(e)}`,
      );
    }
  }
}
