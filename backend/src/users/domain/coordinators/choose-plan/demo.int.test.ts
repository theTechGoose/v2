// REQ-1180 — "Disable real emails, texts, payment collection, and external notifications. Preserve
// the ability to demonstrate those workflows through previews or simulated activity." (Hans's
// brief, 2026-11-28). The demo account never reaches the CRM: no customer is made for it, no
// sign-up notice mailed to the team, no pay page minted, no billing started — and a plan picked
// inside it is simply on, so the plan screens can still be shown.
import { assertEquals } from "#std/assert";
import { resetKv } from "@core/data/kv/mod.ts";
import { putDemoMark } from "@core/data/demo-account/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { PlanStore } from "@users/domain/data/plan-store/mod.ts";
import {
  fakePaymentsWorld,
  PaymentsLink,
} from "@users/domain/data/payments-link/mod.ts";
import { CrmCustomerSync } from "@users/domain/coordinators/crm-customer-sync/mod.ts";
import { CrmCaptureOutbox } from "@users/domain/data/crm-capture-outbox/mod.ts";
import { CrmLeadCapture } from "@users/domain/coordinators/crm-lead-capture/mod.ts";
import { PayLinkMint } from "@users/domain/coordinators/pay-link-mint/mod.ts";
import { SettleWatch } from "@users/domain/coordinators/settle-watch/mod.ts";
import { SignupNotice } from "@users/domain/coordinators/signup-notice/mod.ts";
import type { SendEmailInput } from "@communication/domain/data/email-service/mod.ts";
import { ChoosePlan } from "./mod.ts";

let previous: CrmLeadCapture | null = null;

async function fresh() {
  await previous?.idle();
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("PPWK_PAYMENTS_URL");
  Deno.env.delete("PPWK_PAYMENTS_TOKEN");
  await resetKv();
  fakePaymentsWorld().reset();
  const users = new UserStore();
  const plans = new PlanStore();
  const link = new PaymentsLink();
  const crm = new CrmCustomerSync(
    users,
    new BusinessIdentityStore(),
    link,
    plans,
  );
  const mails: SendEmailInput[] = [];
  const notice = new SignupNotice(users);
  notice.email = {
    send: (
      input: SendEmailInput,
    ) => (mails.push(input), Promise.resolve({ ok: true, messageId: "m" })),
  };
  notice.env = {
    get: (k: string) => (k === "DENO_DEPLOYMENT_ID" ? "prod" : undefined),
  }; // the real deploy's side: the notice WOULD be mailed
  const outbox = new CrmCaptureOutbox();
  const leads = new CrmLeadCapture(
    outbox,
    crm,
    notice,
    new PayLinkMint(plans, link, crm),
    new SettleWatch(plans, link),
  );
  const flow = new ChoosePlan(users, plans, link, crm, leads);
  previous = leads;
  const demo = await users.create({
    email: "hello@documonster.com",
    name: "Professor X",
  });
  await putDemoMark({
    userId: demo.id,
    email: "hello@documonster.com",
    createdAt: "x",
    seededAt: "x",
    seeds: 1,
  });
  const ordinary = await users.create({
    email: "tom@example.test",
    name: "Tom",
  });
  return {
    users,
    plans,
    link,
    crm,
    leads,
    flow,
    outbox,
    mails,
    demo,
    ordinary,
  };
}

Deno.test({
  name:
    "REQ-1180 the demo account is never queued for the CRM: no customer sync, no sign-up notice, no pay page, no settle watch",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const { leads, outbox, crm, mails, demo, ordinary } = await fresh();
    await leads.enqueueSync(demo.id);
    await leads.enqueueSignupNotice(demo.id);
    await leads.enqueuePayLink(demo.id, "/settings");
    await leads.idle();
    assertEquals(
      await outbox.list(),
      [],
      "nothing about the demo account waits on the outbox",
    );
    assertEquals(
      await crm.read(demo.id),
      null,
      "the CRM holds no customer for it",
    );
    assertEquals(mails, [], "the team was mailed no sign-up notice");

    // the same calls for an ordinary account do what they always did
    await leads.enqueueSync(ordinary.id);
    await leads.enqueueSignupNotice(ordinary.id);
    await leads.idle();
    assertEquals(
      (await crm.read(ordinary.id)) !== null,
      true,
      "an ordinary account is still a CRM customer",
    );
    assertEquals(mails.length, 1);
  },
});

Deno.test({
  name:
    "REQ-1180 a paid plan picked inside the demo account is on at once — no CRM customer, no due, no pay page, no billing",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const { flow, leads, outbox, crm, demo } = await fresh();
    const picked = await flow.choose(demo.id, "assist");
    await leads.idle();
    assertEquals(picked.planId, "assist");
    assertEquals(picked.status, "active");
    assertEquals([
      picked.customerId,
      picked.dueId,
      picked.payUrl,
      picked.subscriptionId,
    ], [undefined, undefined, undefined, undefined]);
    assertEquals((await flow.current(demo.id))?.status, "active");
    assertEquals(await outbox.list(), []);
    assertEquals(await crm.read(demo.id), null);
    assertEquals(fakePaymentsWorld().links.length, 0, "no pay page was minted");

    const free = await flow.choose(demo.id, "free");
    await leads.idle();
    assertEquals(free.status, "free");
    assertEquals(await outbox.list(), []);
  },
});

Deno.test({
  name:
    "REQ-1180 the CRM link itself refuses a demo account, should anything ever ask it",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const { crm, demo } = await fresh();
    let refused = "";
    try {
      await crm.ensure(demo.id);
    } catch (e) {
      refused = (e as Error).message;
    }
    assertEquals(refused.startsWith("demo_account"), true, refused);
    assertEquals(await crm.read(demo.id), null);
  },
});
