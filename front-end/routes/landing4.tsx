import { asset, Head } from "fresh/runtime";
import { define } from "../utils.ts";
import Landing4Lead, {
  type Landing4LeadLabels,
  type Landing4LeadQuestion,
} from "../islands/Landing4Lead.tsx";
import Landing4Sample, {
  type Landing4SampleLabels,
} from "../islands/Landing4Sample.tsx";
import { L4_SAMPLES } from "../lib/landing4-samples.ts";
import { tFor, type Vars } from "../lib/i18n.ts";
import {
  type Lang,
  langFromCookie,
  pickLangFromAcceptLanguage,
} from "../lib/lang.ts";
import {
  absoluteUrl,
  socialMetaTags,
} from "../../shared/quote-flow/site-meta.ts";
import { PUBLIC_PLANS } from "../../shared/quote-flow/pricing-plans.ts";
import { ASSIST_QUESTIONS } from "../../shared/assist-lead/mod.ts";
import { leadOriginOf } from "../../shared/lead-origin/mod.ts";
import {
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
} from "../../shared/legal/contact.ts";
import {
  Brand,
  Footer,
  MONSTER_IMG,
  pick,
  SMS_TERMS_PATH,
  Tick,
  VANITY,
} from "../components/Landing3Sections.tsx";

/**
 * REQ-1171/1172/1173/1175/1176 — /landing4, the page the November 2026 creative brief's ads land
 * on (v2/creative-nov-2026; Raphael, 2026-11-25: "There are some changes that we need to make to
 * landing page … remove all of the emotional content from Landing Four and make it just straight
 * to the point. Value proposition."), said plainly, in four sections:
 *
 *   1. the value proposition — who it is for and what the plan does — WITH the demo request
 *      beside it, on the first screen (REQ-1175: "the … demo form needs to be above the fold"):
 *      `#demo`, the three qualifying questions before the contact details
 *      (islands/Landing4Lead.tsx → POST /demo-request);
 *   2. how it works — the brief's three steps, beside the sample: a Spanish message and the
 *      English quote it became (fictional, marked a sample);
 *   3. the pricing section — the site's own: the three priced plans and the custom one's line,
 *      read from the one plan list (REQ-1176: "put the pricing section"; the price is said
 *      nowhere else on the page, and no figure is typed here);
 *   4. the team — `#llamanos`: the four people with their role, the phone, the email, the hours.
 *
 * Nothing sells a feeling and nothing promises a turnaround time; no photo but the four faces. The
 * `?ad=` on the URL picks nothing: it is kept on the language toggle and rides the form's post as
 * the lead's origin (REQ-211). Spanish first (REQ-002), English on the one-link toggle, on the l2
 * design system with landing4.css for this page's own layouts. REQ-148 (the v4 mock) is superseded.
 *
 * REQ-1183 — Raphael, 2026-12-01: "landing 4 is currently for painters etc... we need to make it
 * generic." The brief sold to two trades; the page is the same page for every one. Who it is for
 * ("Para contratistas y negocios de servicios"), the description, the sample and the business-name
 * hint name no trade; the only place one is named is the form's question about what the business
 * does, whose options are the whole field (shared/assist-lead).
 *
 * REQ-1184..1187 — Hans, on the recorded call of 2026-11-28, going through this page: the audience
 * line is "Para contratistas y negocios de oficios" / "For trade and contracting businesses"; the
 * question about the business is a row of trades; the sample is a message typed in a hurry that
 * becomes a real quote (islands/Landing4Sample.tsx); Monster Assist's card registers.
 *
 * REQ-1197..1201 — Hans's texts of 2026-12-02, before the campaign that lands here launches: the
 * demo card says the demo is "with one of our Spanish Speaking Monster Success Specialist team
 * members" and shows the four of them (their own photos, the team section's); one hook — book
 * your demo, pay up front, get 50% off (`landing4.offer`, the one place it is worded) — under the
 * headline and beside the send button; the plan buttons open /signup, a page that reads as signing
 * up with "Have an account? Log In Here!"; and the sample walks a job from quote to invoice in four
 * labelled examples.
 */
const PATH = "/landing4" as const;
const EMAIL = "hello@documonster.com";
const EMAIL_HREF = `mailto:${EMAIL}`;

/**
 * REQ-1186 — the sample quote's own words are the real document's (the `quoteDoc` dictionary the
 * customer's page reads), in English: the language the customer reads the quote in, whichever
 * language this page is in. The samples themselves: lib/landing4-samples.ts.
 */
const DOC_KEYS = {
  tag: "quoteDoc.docTag",
  from: "quoteDoc.from",
  to: "quoteDoc.to",
  job: "quoteDoc.jobDetails",
  description: "quoteDoc.tableDescription",
  amount: "quoteDoc.tableAmount",
  total: "quoteDoc.agreementValue",
  deposit: "quoteDoc.milestone.deposit",
  onSigning: "quoteDoc.milestone.onSigning",
  balance: "quoteDoc.milestone.balance",
  onCompletion: "quoteDoc.milestone.onCompletion",
  signHere: "quoteDoc.signHere",
} as const;
const DOC_LABELS = Object.fromEntries(
  Object.entries(DOC_KEYS).map(([id, k]) => [id, tFor("en", k)]),
) as Landing4SampleLabels["doc"];

/**
 * REQ-1201 — an invoice example's own words are the real invoice page's (routes/i/[id].tsx), in
 * English, its milestone line built the way that page builds it ("Invoice 1 of 2 — Deposit").
 */
const milestone = (idx: number, part: string) =>
  `${tFor("en", "publicInvoice.milestone.head", { idx, total: 2 })} — ${
    tFor("en", part)
  }`;
const INV_LABELS: Landing4SampleLabels["inv"] = {
  tag: tFor("en", "publicInvoice.docTitle"),
  billTo: tFor("en", "publicInvoice.billTo"),
  deposit: milestone(1, "publicInvoice.milestone.deposit"),
  final: milestone(2, "publicInvoice.milestone.finalPayment"),
  paidSoFar: tFor("en", "publicInvoice.paidSoFar"),
  balanceDue: tFor("en", "public.doc.balanceDue"),
  amount: tFor("en", "public.doc.amountLabel"),
  paid: tFor("en", "public.doc.paidLabel"),
};

/** Art, Ben, Sergio and Keren — their photos tracked under static (REQ-075) */
const TEAM = [
  { n: 1, img: "/documonster-equipo-art.jpg" },
  { n: 2, img: "/documonster-equipo-ben.jpg" },
  { n: 3, img: "/documonster-equipo-sergio.jpg" },
  { n: 4, img: "/documonster-equipo-keren.jpg" },
];

/** the pricing section's cards and line: the one plan list (REQ-1176) */
const CARD_PLANS = PUBLIC_PLANS.filter((p) => !p.custom);
const LINE_PLANS = PUBLIC_PLANS.filter((p) => p.custom);
/** the card the site marks as its most popular, on every page that prices the plans */
const POPULAR = "monster";
/**
 * Where each card's button goes: the app's own sign-up (the page has no code card). REQ-1187 —
 * Hans, on the recorded call of 2026-11-28 (15:55): "Monster Assist … it takes you to request a
 * demo. So it puts you back with the questions … I think it should just be register as well. …
 * If you want to sign up, sign up." The assisted plan's card registers like the other two;
 * the demo request stays where it is, at the top of the page and on the bar.
 */
/**
 * REQ-1200 — Hans, 2026-12-02: "When you click any of the buttons below the pricing it needs to
 * take you to a page that makes them feel like they are signing up but now it says "Welcome Back"
 * … We just need that to be a different page". The three buttons open /signup (routes/signup.tsx),
 * in the page's language; /login stays the returning person's page.
 */
const SIGNUP = "/signup" as const;
const PLAN_CTA: Record<string, { href: string; own: boolean }> = {
  free: { href: SIGNUP, own: false },
  monster: { href: SIGNUP, own: false },
  assist: { href: SIGNUP, own: false },
};
const DEFAULT_CTA = { href: "#demo", own: true };

export default define.page(function Landing4(ctx) {
  const url = new URL(ctx.req.url);
  const q = url.searchParams.get("lang");
  const lang: Lang = (q === "en" || q === "es")
    ? q
    : (langFromCookie(ctx.req.headers.get("cookie")) ??
      pickLangFromAcceptLanguage(ctx.req.headers.get("accept-language")));
  const t4 = (k: string, vars?: Vars) => tFor(lang, `landing4.${k}`, vars);
  const t3 = (k: string, vars?: Vars) => tFor(lang, `landing3.${k}`, vars);

  // the ad that brought the person: an id the forms post (REQ-211), kept when the language flips
  const ad = leadOriginOf({ page: PATH, ad: url.searchParams.get("ad") ?? "" })
    ?.ad;
  const other = new URLSearchParams({ lang: lang === "es" ? "en" : "es" });
  if (ad) other.set("ad", ad);

  const questions: Landing4LeadQuestion[] = ASSIST_QUESTIONS.map((qn) => ({
    id: qn.id,
    q: t4(`q.${qn.id}`),
    options: qn.options.map((o) => ({ id: o, label: t4(`q.${qn.id}.${o}`) })),
  }));
  /** the questions, then the contact details */
  const total = questions.length + 1;
  const labels: Landing4LeadLabels = {
    ...pick(
      t4,
      [
        "contactH",
        "next",
        "back",
        "business",
        "businessPh",
        "submit",
        "errAnswers",
        "errBusiness",
        "errSubmit",
        "errRate",
        "doneH",
        "doneSub",
      ] as const,
    ),
    // REQ-1199 — the hook, again beside the send button: the same one entry as the hero's
    offer: t4("offer"),
    steps: Array.from(
      { length: total },
      (_, i) => t4("stepOf", { n: i + 1, total }),
    ),
    // the labels every landing form shares are /landing3's
    name: t3("name"),
    namePh: t3("namePh"),
    phone: t3("phone"),
    phonePh: t3("phonePh"),
    email: t3("email"),
    emailPh: t3("emailPh"),
    consent: t3("demoConsent"),
    consentTerms: t3("consentTerms"),
    submitting: t3("submitting"),
    errName: t3("errName"),
    errPhone: t3("errPhoneReq"),
    errEmailReq: t3("errEmailReq"),
    errEmailBad: t3("errEmailBad"),
    errConsent: t3("errConsentDemo"),
  };
  const say = (f: { en: string; es: string }) => (lang === "es" ? f.es : f.en);
  // REQ-1186 — the words around the sample, in the page's language; the quote's own in English
  const sampleLabels: Landing4SampleLabels = {
    fromMsg: t4("fromMsg"),
    toQuote: t4("toQuote"),
    sample: t4("sample"),
    yourBiz: t4("yourBiz"),
    yourBizHint: t4("yourBizHint"),
    ready: t4("ready"),
    toInvoice: t4("toInvoice"),
    picker: t4("samplePicker"),
    sampleOf: L4_SAMPLES.map((_, n) =>
      t4("sampleOf", { n: n + 1, total: L4_SAMPLES.length })
    ),
    // REQ-1201 — each example's step name and the line that says what it is
    steps: L4_SAMPLES.map((s) =>
      s.kind === "quote"
        ? t4("ex.quote")
        : s.milestone === "deposit"
        ? t4("ex.deposit")
        : t4("ex.final")
    ),
    caps: L4_SAMPLES.map((s) => t4(`exCap.${s.id}`)),
    next: t4("exNext"),
    doc: DOC_LABELS,
    inv: INV_LABELS,
  };

  return (
    <>
      <Head>
        <title>{t4("docTitle")}</title>
        <meta name="description" content={t4("metaDescription")} />
        <link rel="canonical" href={absoluteUrl(PATH)} />
        <link
          rel="alternate"
          hreflang="es"
          href={absoluteUrl(`${PATH}?lang=es`)}
        />
        <link
          rel="alternate"
          hreflang="en"
          href={absoluteUrl(`${PATH}?lang=en`)}
        />
        <link rel="alternate" hreflang="x-default" href={absoluteUrl(PATH)} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossorigin="anonymous"
        />
        {socialMetaTags({
          path: PATH,
          title: t4("docTitle"),
          description: t4("metaDescription"),
          lang,
        }).map((m) =>
          m.kind === "property"
            ? <meta key={m.key} property={m.key} content={m.content} />
            : <meta key={m.key} name={m.key} content={m.content} />
        )}
        <link
          key="css-landing2"
          rel="stylesheet"
          href={asset("/landing2.css")}
        />
        <link
          key="css-landing4"
          rel="stylesheet"
          href={asset("/landing4.css")}
        />
      </Head>

      <div class="l2 l4" id="top">
        <header class="l2-nav" data-cy="l4-nav">
          <div class="l2-nav__in">
            <a href="#top" class="l2-brand">
              <img src={MONSTER_IMG} alt="" />
              <Brand cls="l2-brand__name" />
            </a>
            <div class="l2-row">
              <a
                class="l2-lang"
                href={`${PATH}?${other.toString()}`}
                hreflang={lang === "es" ? "en" : "es"}
                aria-label={t3("langAria")}
                data-cy="l4-lang"
              >
                <span class={lang === "es" ? "on" : ""}>ES</span>
                <span class={lang === "en" ? "on" : ""}>EN</span>
              </a>
              <a class="l2-nav__phone l2-hide-m" href={SUPPORT_PHONE_HREF}>
                {VANITY}
              </a>
              {/* on a phone the bar at the bottom carries this button */}
              <a
                class="l2-btn l2-btn--primary l2-btn--sm l2-hide-m"
                href="#demo"
              >
                {t4("navCta")}
              </a>
            </div>
          </div>
        </header>
        <div class="l2-bunting" aria-hidden="true" />
        <main>
          {/* ---------- 1. THE VALUE PROPOSITION, WITH THE DEMO REQUEST ---------- */}
          <section class="l4-hero" data-cy="l4-hero">
            <div class="l4-hero__head">
              <span class="l4-pill">{t4("tag")}</span>
              <h1 class="l2-h l2-h1 l4-hero__h1">
                <span>{t4("h1a")}</span>
                <span class="l4-accent">{t4("h1b")}</span>
              </h1>
              {/* REQ-1199 — the hook: Hans's one offer, worded in one place (landing4.offer) */}
              <p class="l4-hook" data-cy="l4-hook">{t4("offer")}</p>
            </div>
            {/* the first screen's form (REQ-1175); every "request a demo" button comes back here */}
            <div id="demo" class="l2-card l4-lead" data-cy="l4-lead">
              <h2 class="l2-h l4-lead__h">{t4("leadH")}</h2>
              {/* REQ-1198 — the four specialists the heading names, their own photos */}
              <div class="l4-lead__who">
                <div class="l4-lead__team" data-cy="l4-lead-team">
                  {TEAM.map((m) => (
                    <img
                      key={m.n}
                      class="l4-lead__face"
                      src={m.img}
                      alt={t3(`team.${m.n}.name`)}
                      width="40"
                      height="40"
                    />
                  ))}
                </div>
                <p class="l4-lead__intro">{t4("leadIntro")}</p>
                {
                  /* REQ-1199 — on a phone the hook stands here, beside the faces, in the line's place:
                    the hero above has no room left for it with the whole card on the first screen */
                }
                <p class="l4-lead__hook" data-cy="l4-lead-hook">
                  {t4("offer")}
                </p>
              </div>
              <Landing4Lead
                lang={lang}
                labels={labels}
                questions={questions}
                smsTermsPath={SMS_TERMS_PATH}
              />
            </div>
            <div class="l4-hero__more">
              <p class="l4-hero__sub">{t4("sub")}</p>
              <p class="l4-hero__channels">{t4("channels")}</p>
              <a class="l4-hero__see" href="#como-funciona">
                {t4("seeHow")}
              </a>
            </div>
          </section>

          {/* ---------- 2. HOW IT WORKS ---------- */}
          <section id="como-funciona" class="l4-steps" data-cy="l4-steps">
            <h2 class="l2-h l2-h2 l4-steps__h">{t4("stepsH")}</h2>
            <div class="l4-steps__in">
              <ol class="l4-steps__list">
                {[1, 2, 3].map((n) => (
                  <li class="l4-step" key={n} data-cy="l4-step">
                    <span class="l4-step__n" aria-hidden="true">{n}</span>
                    <div>
                      <h3 class="l4-step__t">{t4(`step.${n}.t`)}</h3>
                      <p class="l4-step__d">{t4(`step.${n}.d`)}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <Landing4Sample
                samples={L4_SAMPLES}
                labels={sampleLabels}
                lang={lang}
              />
            </div>
          </section>

          {/* ---------- 3. THE PRICING SECTION ---------- */}
          <section id="planes" class="l2-wrap l2-plans" data-cy="l4-plans">
            <div class="l2-plans__head">
              <span class="l2-eyebrow l2-eyebrow--forest">
                {t3("plansEyebrow")}
              </span>
              <h2 class="l2-h l2-h2">{t3("plansH")}</h2>
            </div>
            <div class="l2-three l2-three--plans">
              {CARD_PLANS.map((p) => {
                const popular = p.id === POPULAR;
                const cta = PLAN_CTA[p.id] ?? DEFAULT_CTA;
                return (
                  <div
                    class={`l2-card l2-plan ${
                      popular ? "l2-plan--featured" : ""
                    }`}
                    key={p.id}
                    data-cy="l4-plan"
                    data-plan={p.id}
                    data-popular={popular ? "" : undefined}
                  >
                    {popular
                      ? <span class="l2-plan__pop">{t3("popular")}</span>
                      : null}
                    <div class="l2-plan__name" data-cy="l4-plan-name">
                      {p.name}
                    </div>
                    <div data-cy="l4-plan-price">
                      <span class="l2-h l2-plan__price">
                        {`$${Math.round(p.priceCents / 100)}`}
                      </span>
                      <span class="l2-plan__per">{t3("perMonth")}</span>
                    </div>
                    <div class="l2-plan__feats">
                      {p.features.map((f) => (
                        <div class="l2-check" key={f.id}>
                          <Tick color={popular ? "#F4A125" : "#3EA448"} />
                          <span>{say(f)}</span>
                        </div>
                      ))}
                    </div>
                    <a
                      class={`l2-btn l2-btn--plan ${
                        popular ? "l2-btn--primary" : "l2-btn--ghost"
                      }`}
                      href={cta.own ? cta.href : `${cta.href}?lang=${lang}`}
                      data-cy="l4-plan-cta"
                    >
                      {cta.own ? t4("cta") : t3(`plan.${p.id}.cta`)}
                    </a>
                  </div>
                );
              })}
            </div>
            {LINE_PLANS.map((p) => (
              <p class="l2-plans__note" key={p.id} data-cy="l4-projects">
                {t3("projectsA")}
                {p.name}
                {t3("projectsB")}
                <a href={SUPPORT_PHONE_HREF}>{VANITY}</a>
              </p>
            ))}
          </section>

          {/* ---------- 4. THE TEAM ---------- */}
          <section id="llamanos" class="l4-team" data-cy="l4-team">
            <div class="l4-team__in">
              <div class="l4-team__copy">
                <span class="l2-eyebrow l2-eyebrow--forest">
                  {t4("teamEyebrow")}
                </span>
                <h2 class="l2-h l2-h2">{t4("teamH")}</h2>
                <p class="l4-team__sub">{t4("channels")}</p>
                <a
                  class="l2-btn l2-btn--dark l2-btn--lg l2-self-start"
                  href={SUPPORT_PHONE_HREF}
                >
                  {VANITY}
                </a>
                <div class="l4-team__lines">
                  <span>
                    <strong>1-{SUPPORT_PHONE_DISPLAY}</strong> · {t3("hours")}
                  </span>
                  <span>
                    <strong>{t3("emailUsLbl")}</strong>{" "}
                    <a href={EMAIL_HREF}>{EMAIL}</a>
                  </span>
                </div>
              </div>
              <ul class="l4-team__people">
                {TEAM.map((m) => (
                  <li class="l2-card l4-member" key={m.n} data-cy="l4-member">
                    <img
                      class="l4-member__photo"
                      src={m.img}
                      alt={t3(`team.${m.n}.name`)}
                      width="72"
                      height="72"
                      loading="lazy"
                    />
                    <div>
                      <div class="l4-member__name">
                        {t3(`team.${m.n}.name`)}
                      </div>
                      <div class="l4-member__role" lang="en">
                        {t3(`team.${m.n}.role`)}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </main>
        <Footer t={t3} />
        <div class="l2-stickybar" data-cy="l4-stickybar">
          <a class="l2-btn l2-btn--primary l2-btn--bar" href="#demo">
            {t4("navCta")}
          </a>
          <a class="l2-btn l2-btn--dark l2-btn--bar" href="#llamanos">
            {t3("callUs")}
          </a>
        </div>
      </div>
    </>
  );
});
