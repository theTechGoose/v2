import { define } from "../../utils.ts";
import { loadUser } from "../../lib/auth.ts";
import { dashboardGateQuestions } from "../../lib/onboarding-gate.ts";
import { claimRegistration } from "../../lib/pixel-registration.ts";
import { remoteIp } from "../api/[...path].ts";

/**
 * The assistant's gate: a session, nothing else (REQ-091 — the wizard's own side trips land here).
 *
 * REQ-1274 — Raphael, 2026-12-11: "the biggest thing is register complete that happens when the
 * user lands on the dashboard." The wizard hands a person who finished or skipped setup to THIS
 * page, not to the dashboard (REQ-797), so the landing that ends a registration is usually here.
 * It is counted on whichever of the two the account reaches first with setup behind it: this page
 * asks only once nothing keeps the dashboard shut (the same rule the dashboard's gate applies), so
 * a visit in the middle of setup counts nothing. When it is the registration, the app shell loads
 * the Meta Pixel for this ONE load and fires CompleteRegistration; every other load of the
 * assistant carries no pixel, as before (REQ-080).
 */
export const handler = define.middleware(async (ctx) => {
  const user = await loadUser(ctx.req);
  if (!user) {
    return new Response(null, { status: 302, headers: { Location: "/" } });
  }
  ctx.state.user = user;
  const registered = await claimRegistration(
    ctx.req,
    user,
    remoteIp(ctx.info),
    async () => {
      const open = await dashboardGateQuestions(ctx.req);
      // a profile that cannot be read cannot show setup is behind the account
      return open !== null && open.length === 0;
    },
  );
  if (registered) ctx.state.pixelEvents = [registered];
  return await ctx.next();
});
