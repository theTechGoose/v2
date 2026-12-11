import { asset, Head } from "fresh/runtime";
import { personLanguage } from "../../shared/person-name/mod.ts"; // REQ-631
import { define } from "../utils.ts";
import DocTitle from "../components/DocTitle.tsx";
import SiteFooter from "../components/SiteFooter.tsx";
import { loadUser } from "../lib/auth.ts";
import {
  type Lang,
  langFromCookie,
  pickLangFromAcceptLanguage,
} from "../lib/lang.ts";
import { tFor } from "../lib/i18n.ts";
import { loadProfileSnapshot } from "../lib/onboarding-gate.ts";
import {
  isStaff,
  onboardingAnswered,
} from "../../shared/quote-flow/onboarding-questions.ts";
import WelcomeWizard from "../islands/WelcomeWizard.tsx";
import { MetaPixelEvent } from "../components/MetaPixel.tsx";
import {
  receiptEvents,
  trialEventFrom,
} from "../../shared/meta-pixel/standard-events.ts";

/**
 * /welcome — the onboarding wizard.
 *
 * REQ-091: onboarding happens until every one of its questions is answered.
 * Entered by every verified code while a question is open (the backend's
 * redirectTo), by the dashboard's gate (routes/dashboard/_middleware.ts) and
 * by voluntary visits. It redirects in one direction only:
 *   - no session              → 302 /           (sign in first)
 *   - every question answered → 302 /dashboard  (nothing left to ask)
 *   - otherwise               → render the wizard: the open questions alone,
 *                               never one already answered (REQ-121)
 *
 * Skip puts a question off for now; the skip stamp (`onboardedAt`) is a
 * record, never a gate — the wizard asks again next time. REQ-227: a step's
 * Skip stamps the question deferred, which opens the dashboard (not this
 * page's rule); staff (super admins) are never sent through this wizard.
 */
export default define.page(async function Welcome(ctx) {
  const user = await loadUser(ctx.req);
  if (!user) {
    return new Response(null, { status: 302, headers: { Location: "/" } });
  }

  // In-process SSR fetch (lib/onboarding-gate.ts) — the HTTP profile client
  // self-fetches the public URL (508 Loop Detected on Deno Deploy) or falls
  // back to BACKEND_URL=localhost, which fails in prod and left this page
  // stuck on welcome.loadError.
  const snapshot = await loadProfileSnapshot(ctx.req);

  // REQ-091: nothing left to ask → the dashboard. (A profile that cannot load
  // shows the load error below, never a loop.) REQ-227: staff never meet the
  // customer wizard (nor its CompleteRegistration pixel).
  if (snapshot && (onboardingAnswered(snapshot) || isStaff(snapshot))) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/dashboard" },
    });
  }

  // REQ-1274: what the way back here says this load is (`?px=`): the pay page's receipt with the
  // plan active (AddPaymentInfo, Purchase, Subscribe — REQ-080's marker), or the first pick of
  // Monster Free (StartTrial). The registration is no longer counted here: it is the account's
  // first landing on the dashboard (routes/dashboard/_middleware.ts).
  const px = ctx.url.searchParams.get("px");
  const landed = [...receiptEvents(px), trialEventFrom(px)].filter((e) =>
    e !== null
  );

  const lang: Lang = personLanguage(snapshot?.user, snapshot?.actor) ??
    (langFromCookie(ctx.req.headers.get("cookie")) ??
      pickLangFromAcceptLanguage(ctx.req.headers.get("accept-language")));

  return (
    <>
      <Head>
        <DocTitle
          lang={lang}
          title={(l) =>
            `${tFor(l, "welcome.docTitle")} · ${tFor(l, "brand.name")}`}
        />
        <link key="css-welcome" rel="stylesheet" href={asset("/welcome.css")} />
        <link
          key="css-plan-cards"
          rel="stylesheet"
          href={asset("/plan-cards.css")}
        />
        {
          /* REQ-080: the receipt's way back (/plan/return ?px=sub:…) is a
            Subscribe with the plan's price; REQ-1274: and an AddPaymentInfo
            and a Purchase; a first pick of Monster Free (?px=trial:…) is a
            StartTrial. Each once per browser, by its own id. */
        }
        {landed.map((event) => (
          <MetaPixelEvent key={event.eventId} event={event} />
        ))}
      </Head>
      <div class="welcome-shell">
        <a
          href="/"
          class="welcome-shell__brand"
          aria-label={tFor(lang, "brand.name")}
        >
          <img
            src="/logo-monster.png"
            alt=""
            width={34}
            height={34}
          />
          <span>
            {tFor(lang, "brand.namePrefix")}
            <em>{tFor(lang, "brand.nameSuffix")}</em>
          </span>
        </a>
        {snapshot
          ? (
            <WelcomeWizard
              snapshot={snapshot}
              suggestedState={snapshot.suggestedState}
              initialLang={lang}
            />
          )
          : (
            <p class="welcome-shell__error">
              {tFor(lang, "welcome.loadError")}
            </p>
          )}
        <SiteFooter lang={lang} />
      </div>
    </>
  );
});
