import { page } from "fresh";
import { asset, Head } from "fresh/runtime";
import { define } from "../utils.ts";
import DocTitle from "../components/DocTitle.tsx";
import SiteFooter from "../components/SiteFooter.tsx";
import { loadUser } from "../lib/auth.ts";
import type { Lang } from "../lib/lang.ts";
import { tFor } from "../lib/i18n.ts";
import { resolvePageLang } from "../lib/page-lang.ts";
import { pickedLangHeaders } from "../lib/public-page.ts";
import { langToggleHref } from "../../shared/quote-flow/public-lang.ts";
import LoginForm from "../islands/LoginForm.tsx";
import { rejoinTarget } from "../lib/login-rejoin.ts";
import PublicLangToggle from "../islands/PublicLangToggle.tsx";

/**
 * REQ-1200 — /signup, where the pricing buttons go. Hans, 2026-12-02: "When you click any of the
 * buttons below the pricing it needs to take you to a page that makes them feel like they are
 * signing up but now it says "Welcome Back" like they already have an account. We just need that
 * to be a different page but also if they accidentally hit that they should be able to "Log In"
 * and that should be obvious. like "Have an account? Log In Here!""
 *
 * The same phone → code → /verify flow as /login (LoginForm, in sign-up mode): the first code a
 * number verifies makes its account, and the welcome wizard picks the plan (REQ-120). So this page
 * is /login's mechanism with sign-up words, and a line under the form for the person who already
 * has an account. A visitor already signed in is sent on exactly as /login sends them.
 */
export const handler = define.handlers({
  async GET(ctx) {
    const user = await loadUser(ctx.req);
    if (user) {
      return new Response(null, {
        status: 302,
        headers: { Location: rejoinTarget(new URL(ctx.req.url).search) },
      });
    }
    // the public pages' one resolver: ?lang= (persisted), then the saved choice, then Spanish
    const { lang, picked } = resolvePageLang(ctx.req);
    ctx.state.lang = lang;
    return page({ lang }, { headers: pickedLangHeaders(picked) });
  },
});

export default define.page<typeof handler>(function Signup(ctx) {
  const lang: Lang = ctx.data.lang;
  const loginHref = `/login?lang=${lang}`;
  return (
    <>
      <Head>
        <link
          key="css-public-lang"
          rel="stylesheet"
          href={asset("/public-lang.css")}
        />
        <DocTitle
          lang={lang}
          title={(l) =>
            `${tFor(l, "signupPage.title")} · ${tFor(l, "brand.name")}`}
        />
        <link key="css-verify" rel="stylesheet" href={asset("/verify.css")} />
      </Head>
      <div class="verify-shell">
        <div class="verify-card">
          <PublicLangToggle
            lang={lang}
            hrefs={{
              en: langToggleHref(ctx.req.url, "en"),
              es: langToggleHref(ctx.req.url, "es"),
            }}
          />
          <a href="/" class="brand" style="margin:0 auto 8px">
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
          <h1 style="font-size:32px;margin-top:6px">
            {tFor(lang, "signupPage.heading")}
          </h1>
          <p
            class="muted"
            style="color:var(--fg-muted);font-size:16px;margin-bottom:20px"
          >
            {tFor(lang, "signupPage.subtitle")}
          </p>
          <LoginForm mode="signup" />
          {/* the person who already has an account: obvious, right under the form */}
          <p
            data-cy="signup-login"
            style="margin:18px 0 0;padding:12px 14px;border:2px solid var(--border,#d8dcd5);border-radius:12px;text-align:center;font-size:16px;color:var(--fg)"
          >
            {tFor(lang, "signupPage.haveAccount")}{" "}
            <a
              href={loginHref}
              style="font-weight:800;color:var(--brand-green,#519843);text-decoration:underline;text-underline-offset:3px"
            >
              {tFor(lang, "signupPage.logIn")}
            </a>
          </p>
        </div>
        <SiteFooter lang={lang} />
      </div>
    </>
  );
});
