import { define } from "../../utils.ts";
import { loadUser } from "../../lib/auth.ts";
import { dashboardGateQuestions } from "../../lib/onboarding-gate.ts";
import { claimRegistration } from "../../lib/pixel-registration.ts";
import { remoteIp } from "../api/[...path].ts";

/** The dashboard's gate.
 *
 *  - No session → redirect to "/".
 *  - REQ-091: an onboarding question still open → redirect to /welcome, which
 *    resumes at the first open one. Onboarding happens until every question
 *    is answered; Skip only puts a question off, so the dashboard — the app's
 *    front door after a code — brings the wizard back. A profile that cannot
 *    be read lets the person through: two pages that cannot load would loop.
 *  - REQ-227: a question put off by its step's Skip (a "deferred" stamp) does
 *    not keep the dashboard shut — the setup checklist asks for it, and the
 *    next code brings the wizard back. Staff (super admins) are never sent
 *    through the customer wizard.
 *  - Otherwise → populate ctx.state.user and continue.
 *
 *  The other app pages (the assistant, quotes, settings …) stay reachable: the
 *  wizard's own side trips (the pay page, the sample quote) land there.
 *  REQ-504: "Skip setup for now" defers every open question, so it lands here.
 *
 *  REQ-1274 — Raphael, 2026-12-11: "the biggest thing is register complete that happens when the
 *  user lands on the dashboard." A landing that gets through the gate asks whether it is the
 *  account's registration (once per account, the backend's stamp); when it is, the app shell
 *  loads the Meta Pixel for THIS load alone and fires CompleteRegistration. Every other dashboard
 *  load carries no pixel, as before (REQ-080). The assistant asks the same question
 *  (routes/assistant/_middleware.ts): the wizard hands a finished setup there, so the account is
 *  counted on whichever of the two it reaches first.
 */
export const handler = define.middleware(async (ctx) => {
  const user = await loadUser(ctx.req);
  if (!user) {
    return new Response(null, { status: 302, headers: { Location: "/" } });
  }
  const open = await dashboardGateQuestions(ctx.req);
  if (open && open.length > 0) {
    return new Response(null, { status: 302, headers: { Location: "/welcome" } });
  }
  ctx.state.user = user;
  const registered = await claimRegistration(ctx.req, user, remoteIp(ctx.info));
  if (registered) ctx.state.pixelEvents = [registered];
  return await ctx.next();
});
