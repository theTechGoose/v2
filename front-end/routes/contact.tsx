import { asset, Head } from "fresh/runtime";
import { define } from "../utils.ts";
import DocTitle from "../components/DocTitle.tsx";
import SiteFooter from "../components/SiteFooter.tsx";
import BackToLanding, { backHref } from "../components/BackToLanding.tsx";
import type { Lang } from "../lib/lang.ts";
import { tFor } from "../lib/i18n.ts";
import { publicPageHandler } from "../lib/public-page.ts";
import ContactForm from "../islands/ContactForm.tsx";

// Toll-free support line — the same public number the dashboard's "Call
// support" CTA and the site footer dial (REQ-044: one shared source).
import {
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
} from "../../shared/legal/contact.ts";
import { legalPathFor } from "../../shared/legal/terms.ts";
import { absoluteUrl } from "../../shared/quote-flow/site-meta.ts";

/** /contact — a public page like the four legal pages (REQ-122): an explicit
 *  ?lang= wins and is persisted, then the visitor's saved choice, then
 *  Spanish-first — so the English form a TCR reviewer is sent to is
 *  /contact?lang=en, whatever the reviewer's browser asks for. */
export const handler = publicPageHandler;

/**
 * /contact — public inquiry page. Renders a name/email/phone/subject/message
 * form with the SMS consent box (REQ-068, Hans's example) that posts to the
 * backend ContactPublicController (POST /contact). Reachable from the landing
 * footer's "Contact" link.
 */
export default define.page<typeof handler>(function Contact(ctx) {
  const lang: Lang = ctx.data.lang;
  // REQ-1206: the landing page the visitor came from (null from anywhere else)
  const back = ctx.data.back;

  const labels = {
    name: tFor(lang, "contactPage.name"),
    namePh: tFor(lang, "contactPage.namePh"),
    email: tFor(lang, "contactPage.email"),
    emailPh: tFor(lang, "contactPage.emailPh"),
    phone: tFor(lang, "contactPage.phone"),
    phonePh: tFor(lang, "contactPage.phonePh"),
    subject: tFor(lang, "contactPage.subject"),
    subjectPh: tFor(lang, "contactPage.subjectPh"),
    message: tFor(lang, "contactPage.message"),
    messagePh: tFor(lang, "contactPage.messagePh"),
    // REQ-068 — Hans's consent text; REQ-122 — HELP is a keyword replied to the
    // texting number, so the sentence names no phone number (TCR's ask)
    smsConsent: tFor(lang, "contactPage.smsConsent"),
    smsPrivacy: tFor(lang, "contactPage.smsPrivacy"),
    smsAnd: tFor(lang, "contactPage.smsAnd"),
    smsTerms: tFor(lang, "contactPage.smsTerms"),
    smsEnd: tFor(lang, "contactPage.smsEnd"),
    submit: tFor(lang, "contactPage.submit"),
    sending: tFor(lang, "contactPage.sending"),
    success: tFor(lang, "contactPage.success"),
    errorRate: tFor(lang, "contactPage.errorRate"),
    errorGeneric: tFor(lang, "contactPage.errorGeneric"),
    // REQ-708 (cycle 5, c1-setup-m15): the form's own per-field messages
    errName: tFor(lang, "contactPage.errName"),
    errEmail: tFor(lang, "contactPage.errEmail"),
    errSubject: tFor(lang, "contactPage.errSubject"),
    errMessage: tFor(lang, "contactPage.errMessage"),
  };

  return (
    <>
      <Head>
        <DocTitle
          lang={lang}
          title={(l) =>
            `${tFor(l, "contactPage.title")} · ${tFor(l, "brand.name")}`}
        />
        {
          /* REQ-218: /contact, /contact?lang=en and /contact?lang=es are one
            page; the sitemap lists the bare URL, and so does this. */
        }
        <link rel="canonical" href={absoluteUrl("/contact")} />
        {/* REQ-1194: the description the page never had */}
        <meta
          name="description"
          content={tFor(lang, "contactPage.metaDescription")}
        />
        <link rel="stylesheet" href={asset("/verify.css")} />
      </Head>
      <div class="verify-shell">
        <div class="verify-card" style="max-width:480px;text-align:left">
          <BackToLanding back={back} lang={lang} card />
          <a
            href={back ? backHref(back, lang) : "/"}
            class="brand"
            style="margin:0 auto 4px;justify-content:center"
          >
            <img
              src="/logo-monster.png"
              alt={tFor(lang, "brand.name")}
              style="width:38px;height:38px;flex-shrink:0"
            />
            <span>
              {tFor(lang, "brand.namePrefix")}
              <em style="font-style:normal;color:var(--brand-green)">
                {tFor(lang, "brand.nameSuffix")}
              </em>
            </span>
          </a>
          <h1 style="font-size:30px;margin:6px 0 0;text-align:center">
            {tFor(lang, "contactPage.heading")}
          </h1>
          <p style="color:var(--fg-muted);font-size:16px;margin:0 0 6px;text-align:center">
            {tFor(lang, "contactPage.subtitle")}
          </p>

          <ContactForm
            labels={labels}
            links={{
              privacy: legalPathFor("privacy"),
              sms: legalPathFor("sms"),
            }}
          />

          <p style="color:var(--fg-muted);font-size:14px;margin:2px 0 0;text-align:center">
            {tFor(lang, "contactPage.callPrefix")}{" "}
            <a
              href={SUPPORT_PHONE_HREF}
              style="color:var(--brand-green);font-weight:800;text-decoration:none"
            >
              {SUPPORT_PHONE_DISPLAY}
            </a>
          </p>
          {/* REQ-1206: a visitor from a landing page has the named link at the top instead */}
          {back ? null : (
            <a
              href="/"
              style="color:var(--fg-muted);font-size:14px;text-align:center;text-decoration:none"
            >
              {tFor(lang, "contactPage.back")}
            </a>
          )}
        </div>
        <SiteFooter lang={lang} from={back} />
      </div>
    </>
  );
});
