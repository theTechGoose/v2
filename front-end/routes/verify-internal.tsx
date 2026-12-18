import { asset, Head } from "fresh/runtime";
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
import CodeInput from "../islands/CodeInput.tsx";
import { demoCodeLength } from "../lib/demo-code.ts"; // REQ-1181
import { heldAddressValue } from "../../shared/private-address/mod.ts"; // REQ-1291

/**
 * /verify-internal?email=… (REQ-050) — the 6-digit step of the email login.
 * The same code widget as /verify, checking against /auth/verify-email-otp;
 * "Wrong email? Edit" returns to /login-internal.
 */
export default define.page(async function VerifyInternal(ctx) {
  const url = new URL(ctx.req.url);
  // REQ-1291 — the page takes the e-mail out of its own address before any tag reads it and
  // keeps it in a cookie only this page is sent: a load without it is answered from that
  const email = url.searchParams.get("email") ||
    heldAddressValue(ctx.req.headers.get("cookie"), "/verify-internal");
  if (!email) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/login-internal" },
    });
  }

  const user = await loadUser(ctx.req);
  if (user) {
    return new Response(null, {
      status: 302,
      headers: { Location: "/dashboard" },
    });
  }

  const lang: Lang = langFromCookie(ctx.req.headers.get("cookie")) ??
    pickLangFromAcceptLanguage(ctx.req.headers.get("accept-language"));
  // REQ-1181 — the shared demo account: its own code (nothing was mailed), in as many boxes as it has digits
  const demoSlots = demoCodeLength(url.searchParams.get("demo"));
  const h1Key = demoSlots ? "verifyInternal.demoH1" : "verifyInternal.h1";

  return (
    <>
      <Head>
        <DocTitle
          lang={lang}
          title={(l) => `${tFor(l, h1Key)} · ${tFor(l, "brand.name")}`}
        />
        <meta name="robots" content="noindex" />
        <link rel="stylesheet" href={asset("/verify.css")} />
      </Head>
      <div class="verify-shell">
        <div class="verify-card">
          <a href="/" class="brand" style="margin:0 auto 4px">
            <img
              src="/logo-monster.png"
              alt={tFor(lang, "brand.name")}
              style="width:38px;height:38px;flex-shrink:0"
            />
            <span>
              {tFor(lang, "brand.namePrefix")}
              <em style="font-style:normal;color:var(--brand-green)">{tFor(lang, "brand.nameSuffix")}</em>
            </span>
          </a>
          <h1 style="font-size:32px;margin-top:6px">
            {tFor(lang, h1Key)}
          </h1>
          <p class="muted" style="color:var(--fg-muted);font-size:16px">
            {demoSlots
              ? tFor(lang, "verifyInternal.demoLede", { n: demoSlots })
              : tFor(lang, "verifyInternal.lede")}{" "}
            <strong style="color:var(--fg)" data-cy="verify-email">
              {email}
            </strong>
          </p>
          <CodeInput
            email={email}
            initialLang={lang}
            editHref="/login-internal"
            editLabel={tFor(lang, "verifyInternal.editEmail")}
            demoSlots={demoSlots ?? undefined}
          />
        </div>
        <SiteFooter lang={lang} />
      </div>
    </>
  );
});
