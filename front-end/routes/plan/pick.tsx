import { define } from "../../utils.ts";
import { getSessionId, loadUser } from "../../lib/auth.ts";
import { ssrBackendPostAuthed } from "../../lib/backend-fetch.ts";
import type { UserPlan } from "../../clients/profile.ts";
import { afterPickOf, backOf, merchantOf, pickErrorQuery } from "../../lib/plan-return.ts";
import { trialMarker } from "../../../shared/meta-pixel/standard-events.ts";

/**
 * POST /plan/pick (REQ-055/059) — a plan card is a form that posts here (`planId`, `back`), and
 * the answer is where the browser goes next: the CRM's pay page for a paid pick — THIS tab, a
 * real navigation, no popup and nothing for a script to open — or back to the page that showed
 * the cards for free (stored; the wizard resumes PAST the plan step, settings reads free). A pick
 * the backend refuses goes back saying why (`?plan=email-required` — a paid plan needs an email
 * on the account; `?plan=error` — the CRM did not answer). Without a session: the front page.
 * REQ-106 — the paid pick answers at once, pending with no page yet: the browser goes to the
 * hand-off page (/plan/pay), which waits for the page and moves there the moment it is minted.
 * REQ-1274 — Monster Free picked as the account's FIRST plan (the backend's reply says so:
 * `trialStarted` — shared/meta-pixel isTrialStart) goes back with `px=trial:<account>`: the page it
 * lands on, the wizard or Settings → Billing, fires the ads' StartTrial with the id the server
 * sent its own copy under. Free picked after any other plan is a downgrade and carries nothing.
 */
export const handler = define.handlers({
  async POST(ctx) {
    const form = await ctx.req.formData();
    const planId = String(form.get("planId") ?? "");
    const back = backOf(String(form.get("back") ?? ""));
    // REQ-064 — the merchant account the card named (the test page's query param)
    const merchant = merchantOf(String(form.get("merchant") ?? ""));
    const user = await loadUser(ctx.req);
    if (!user) return redirect("/");
    const r = await ssrBackendPostAuthed<UserPlan>("/me/plan", { planId, back, ...(merchant ? { merchant } : {}) }, getSessionId(ctx.req))
      .catch(() => ({ ok: false as const, status: 0 }));
    if (!r.ok || !r.data) return redirect(`${back}${pickErrorQuery(r.status)}`);
    const next = afterPickOf(r.data, back);
    if (r.data.trialStarted === true && r.data.status === "free") {
      const to = new URL(next, ctx.url);
      to.searchParams.set("px", trialMarker(user.id));
      return redirect(to.pathname + to.search);
    }
    return redirect(next);
  },
});

function redirect(to: string): Response {
  return new Response(null, { status: 303, headers: { Location: to } });
}
