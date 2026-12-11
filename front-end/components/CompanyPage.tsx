import { asset, Head } from "fresh/runtime";
import { type Lang, tAround, tFor } from "../lib/i18n.ts";
import { LANDING_DICT } from "../lib/landing-dict.ts";
import SiteFooter from "./SiteFooter.tsx";
import DocTitle from "./DocTitle.tsx";
import BackToLanding, { backHref, withFrom } from "./BackToLanding.tsx";
import {
  CLIENT_TRADES,
  companyPage,
  type CompanyPageId,
  otherCompanyPage,
} from "../../shared/site/company-pages.ts";
import {
  SUPPORT_EMAIL,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
} from "../../shared/legal/contact.ts";
import {
  absoluteUrl,
  jsonLdScriptBody,
  organizationJsonLd,
  socialMetaTags,
} from "../../shared/quote-flow/site-meta.ts";
import { SiteAddressLink } from "./SiteAddress.tsx"; // REQ-1274

/** Art, Ben, Sergio and Keren — the team the landing pages show (landing3.team.*) */
const TEAM = [
  { n: 1, img: "/documonster-equipo-art.jpg" },
  { n: 2, img: "/documonster-equipo-ben.jpg" },
  { n: 3, img: "/documonster-equipo-sergio.jpg" },
  { n: 4, img: "/documonster-equipo-keren.jpg" },
];

type T = (key: string, vars?: Record<string, string>) => string;

/**
 * REQ-1190 / REQ-1191 — the two pages about the company: /about ("Sobre nosotros" / "About
 * us") and /our-clients ("Nuestros clientes" / "Who we serve"). Hans, on the call of
 * 2026-11-28: "if we don't have an about us, we need to create an about us, and then like 'our
 * clients' … who our clients are, who our target market is" — "we don't want to overload our
 * page with AI fake blogs."
 *
 * Plain reading pages under the website's own header (as the legal pages, LegalPage.tsx): the
 * brand, the Yo hablo Español / I speak English toggle as two ?lang= links, the website's links
 * and Log in; then one heading, a few sections, links to the other page, /contact and the home
 * page; then the site footer. No island, no form. The words are the dictionaries'
 * (`aboutPage.*`, `ourClientsPage.*`); the phone, the inbox and the address come from
 * shared/legal/contact.ts, the team's names and hours from the landing pages' own keys.
 *
 * The head: the page's own title (live, DocTitle), description, the canonical on the bare path,
 * hreflang es / en / x-default, the share tags (socialMetaTags) and — on /about only — the
 * business as Organization JSON-LD (REQ-1194). The stylesheets are linked, never inlined in the head
 * (an inline sheet can land inside an island boundary and be deleted on hydration).
 */
export default function CompanyPage(
  { id, lang, signedIn = false, back = null }: {
    id: CompanyPageId;
    lang: Lang;
    /** REQ-510: a signed-in visitor gets "Back to app" → /dashboard, not Log in */
    signedIn?: boolean;
    /** REQ-1206: the landing page the visitor came from — a link back to it under the header */
    back?: string | null;
  },
) {
  const page = companyPage(id);
  const other = otherCompanyPage(id);
  const t: T = (k, vars) => tFor(lang, `${page.ns}.${k}`, vars);
  const site = LANDING_DICT[lang];
  const title = t("docTitle");
  const description = t("metaDescription");
  return (
    <>
      <Head>
        <DocTitle lang={lang} title={(l) => tFor(l, `${page.ns}.docTitle`)} />
        <meta name="description" content={description} />
        <link rel="canonical" href={absoluteUrl(page.path)} />
        <link
          rel="alternate"
          hreflang="es"
          href={absoluteUrl(`${page.path}?lang=es`)}
        />
        <link
          rel="alternate"
          hreflang="en"
          href={absoluteUrl(`${page.path}?lang=en`)}
        />
        <link
          rel="alternate"
          hreflang="x-default"
          href={absoluteUrl(page.path)}
        />
        {socialMetaTags({ path: page.path, title, description, lang }).map((
          m,
        ) =>
          m.kind === "property"
            ? <meta key={m.key} property={m.key} content={m.content} />
            : <meta key={m.key} name={m.key} content={m.content} />
        )}
        {page.id === "about"
          ? (
            <script
              type="application/ld+json"
              // deno-lint-ignore react-no-danger
              dangerouslySetInnerHTML={{
                __html: jsonLdScriptBody(organizationJsonLd()),
              }}
            />
          )
          : null}
        <link rel="stylesheet" href={asset("/landing.css")} key="css-landing" />
        <link rel="stylesheet" href={asset("/company.css")} key="css-company" />
      </Head>

      {/* the website's header, as on "/" and the legal pages */}
      <div class="nav-wrap">
        <div class="container nav">
          {/* REQ-1206: a visitor from a landing page goes back to it by the logo too */}
          <a href={back ? backHref(back, lang) : "/"} class="brand">
            <img src="/logo-monster.png" alt="DocuMonster" />
            <span>
              {site.brand1}
              <em style="font-style:normal;color:var(--brand-green)">
                {site.brand2}
              </em>
            </span>
          </a>
          <div class="lang-toggle" role="group" aria-label="Language">
            <a
              href={withFrom(`${page.path}?lang=es`, back)}
              data-company-lang="es"
              class={lang === "es" ? "on" : ""}
              aria-current={lang === "es" ? "true" : undefined}
              aria-label="Yo hablo Español"
            >
              <span class="lang-toggle__full">Yo hablo Español</span>
              <span class="lang-toggle__abbr" aria-hidden="true">ES</span>
            </a>
            <a
              href={withFrom(`${page.path}?lang=en`, back)}
              data-company-lang="en"
              class={lang === "en" ? "on" : ""}
              aria-current={lang === "en" ? "true" : undefined}
              aria-label="I speak English"
            >
              <span class="lang-toggle__full">I speak English</span>
              <span class="lang-toggle__abbr" aria-hidden="true">EN</span>
            </a>
          </div>
          <nav class="nav-links">
            <a href="/#features">{site["nav.features"]}</a>
            <a href="/#how-it-works">{site["nav.how"]}</a>
            <a href="/#pricing">{site["nav.pricing"]}</a>
          </nav>
          {signedIn
            ? (
              <a href="/dashboard" class="btn btn-outline">
                {site["nav.backToApp"]}
              </a>
            )
            : <a href="/login" class="btn btn-outline">{site["nav.login"]}</a>}
        </div>
        <BackToLanding back={back} lang={lang} />
      </div>

      <main class="company" data-company-page={page.id} lang={lang}>
        <article class="company__wrap">
          <h1>{t("h1")}</h1>
          <p class="company__lead">{t("lead")}</p>
          {page.id === "about"
            ? (
              <AboutSections
                t={t}
                lang={lang}
                otherPath={withFrom(other.path, back)}
                back={back}
              />
            )
            : (
              <ClientsSections
                t={t}
                lang={lang}
                otherPath={withFrom(other.path, back)}
                back={back}
              />
            )}
        </article>
      </main>
      <SiteFooter lang={lang} from={back} />
    </>
  );
}

/** the two ways forward every page ends with: start (the home page) and write to us (/contact) */
function Ctas(
  { t, lang, back }: { t: T; lang: Lang; back: string | null },
) {
  return (
    <div class="company__ctas">
      {/* REQ-1206: "start" is the landing page the visitor came from, when there is one */}
      <a
        href={back ? backHref(back, lang) : "/"}
        class="btn btn-primary"
        data-company-cta="start"
      >
        {t("s4.start")}
      </a>
      <a
        href={withFrom("/contact", back)}
        class="btn btn-outline"
        data-company-cta="contact"
      >
        {t("s4.write")}
      </a>
    </div>
  );
}

/** /about: what we do, who it is for, who answers, how to start */
function AboutSections(
  { t, lang, otherPath, back }: {
    t: T;
    lang: Lang;
    otherPath: string;
    back: string | null;
  },
) {
  return (
    <>
      <section>
        <h2>{t("s1.h")}</h2>
        <p>{t("s1.p1")}</p>
        <p>{t("s1.p2")}</p>
      </section>
      <section>
        <h2>{t("s2.h")}</h2>
        <p>{t("s2.p")}</p>
        <p>
          <a href={otherPath} class="company__link" data-company-other>
            {t("s2.link")} →
          </a>
        </p>
      </section>
      <section>
        <h2>{t("s3.h")}</h2>
        <p>{t("s3.p")}</p>
        <p class="company__hours">{tFor(lang, "landing3.hours")}</p>
        <ul class="company__team" data-company-team>
          {TEAM.map((m) => {
            const name = tFor(lang, `landing3.team.${m.n}.name`);
            return (
              <li key={m.n}>
                <img
                  src={m.img}
                  alt={t("s3.photoAlt", { name })}
                  width="96"
                  height="96"
                  loading="lazy"
                />
                <span>{name}</span>
              </li>
            );
          })}
        </ul>
      </section>
      <section>
        <h2>{t("s4.h")}</h2>
        <p>{t("s4.p")}</p>
        <dl class="company__contact">
          <dt>{t("s4.phoneLbl")}</dt>
          <dd>
            <a href={SUPPORT_PHONE_HREF} data-site-phone>
              {SUPPORT_PHONE_DISPLAY}
            </a>
          </dd>
          <dt>{t("s4.emailLbl")}</dt>
          <dd>
            <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </dd>
          <dt>{t("s4.addressLbl")}</dt>
          <dd data-site-address>
            <SiteAddressLink />
          </dd>
        </dl>
        <Ctas t={t} lang={lang} back={back} />
      </section>
    </>
  );
}

/** /our-clients: who they are, the trades, what they have in common, the invitation */
function ClientsSections(
  { t, lang, otherPath, back }: {
    t: T;
    lang: Lang;
    otherPath: string;
    back: string | null;
  },
) {
  // the phone number is a link inside the sentence: the words around its {phone} slot
  const [beforePhone, afterPhone] = tAround(
    lang,
    "ourClientsPage.s4.p",
    "phone",
  );
  return (
    <>
      <section>
        <h2>{t("s1.h")}</h2>
        <p>{t("s1.p")}</p>
      </section>
      <section>
        <h2>{t("s2.h")}</h2>
        <ul class="company__trades" data-company-trades>
          {CLIENT_TRADES.map((trade) => (
            <li key={trade} data-trade={trade}>{t(`trade.${trade}`)}</li>
          ))}
        </ul>
        <p>{t("s2.after")}</p>
      </section>
      <section>
        <h2>{t("s3.h")}</h2>
        <p>{t("s3.p1")}</p>
        <p>{t("s3.p2")}</p>
      </section>
      <section>
        <h2>{t("s4.h")}</h2>
        <p>
          {beforePhone}
          <a href={SUPPORT_PHONE_HREF} data-site-phone class="company__phone">
            {SUPPORT_PHONE_DISPLAY}
          </a>
          {afterPhone}
        </p>
        <Ctas t={t} lang={lang} back={back} />
        <p>
          <a href={otherPath} class="company__link" data-company-other>
            {t("s4.about")} →
          </a>
        </p>
      </section>
    </>
  );
}
