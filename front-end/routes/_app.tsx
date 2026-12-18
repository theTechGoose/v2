import { asset } from "fresh/runtime";
import { define } from "../utils.ts";
import MobileViewport from "../islands/MobileViewport.tsx";
import ImpersonationBanner from "../islands/ImpersonationBanner.tsx";
import DemoAccountBar from "../islands/DemoAccountBar.tsx"; // REQ-1182
import DemoModeOverlay from "../islands/DemoModeOverlay.tsx";
import IdleLogout from "../islands/IdleLogout.tsx"; // REQ-929
import { idleMinutesOf } from "../../shared/idle-logout/mod.ts";
import {
  SEARCH_MODE_META,
  searchModeOf,
} from "../../shared/search-mode/mod.ts"; // REQ-1225
import {
  TEXT_SIZE_META,
  textSizeAppliesTo,
  textSizeOf,
} from "../../shared/text-size/mod.ts"; // REQ-1239
import { adminEndedNotice } from "../lib/demo-mode/pill-carry.ts";
import HtmlLang from "../islands/HtmlLang.tsx";
import MetaPixel from "../components/MetaPixel.tsx";
import GoogleTag from "../components/GoogleTag.tsx";
import GoogleTagManager, {
  GoogleTagManagerNoscript,
} from "../components/GoogleTagManager.tsx";
import CrazyEgg from "../components/CrazyEgg.tsx";
import {
  META_DOMAIN_VERIFICATION,
  META_DOMAIN_VERIFICATION_NAME,
} from "../../shared/meta-pixel/domain-verification.ts";
import {
  internalCookieScript,
  internalSwitchOf,
  isInternalVisit,
  pageAreaOf,
  pageContextScript,
} from "../../shared/meta-pixel/internal-traffic.ts"; // REQ-1286
import { visitorIdScript } from "../../shared/meta-pixel/visitor-id.ts"; // REQ-1287
import { privateAddressScript } from "../../shared/private-address/mod.ts"; // REQ-1291
import { readSessionCookie } from "../lib/api.ts";
import { type Lang, tFor } from "../lib/i18n.ts";
import { bootLangScript, resolveSsrLang } from "../lib/ssr-lang.ts";
import { DEMO_EARLY_SRC, DEMO_REJOIN_SRC } from "../lib/demo-mode/early-src.ts";
import { pmLangFromAcceptLanguage } from "../../shared/quote-flow/public-lang.ts";
import { isLandingPage } from "../../shared/landing-pages/mod.ts";

// Browser-side `lib/api.ts` reads window.__PUBLIC_BACKEND_URL to decide
// where to POST. Inline the SSR-side env so islands hit the standalone
// backend (api.aimonsters.com in prod, ngrok in dev) instead of bouncing
// through the Fresh /api/* proxy.
const PUBLIC_BACKEND_URL = typeof Deno !== "undefined"
  ? Deno.env.get("PUBLIC_BACKEND_URL") ?? ""
  : "";

// The app has NO service worker of its own, so any registration/CacheStorage
// found on this origin is a leftover (e.g. another project once served on
// this localhost port) that keeps serving STALE JS across tabs and server
// restarts. Purge it and reload once so the page picks up fresh modules.
// sessionStorage-guarded so a failed purge can never reload-loop.
const SW_PURGE_SCRIPT = `(async()=>{try{
var regs=navigator.serviceWorker?await navigator.serviceWorker.getRegistrations():[];
var keys=self.caches?await caches.keys():[];
if((regs.length||keys.length)&&!sessionStorage.getItem("pm:sw-purged")){
sessionStorage.setItem("pm:sw-purged","1");
await Promise.all(regs.map(function(r){return r.unregister()}));
await Promise.all(keys.map(function(k){return caches.delete(k)}));
console.warn("[pm] purged stale service worker/caches — reloading");
location.reload();}
}catch(_e){}})();`;

// REQ-189 — a page whose island code fails to load reloads itself ONCE. A browser that kept an
// island module from before an edit (Safari did, ignoring Vite's no-cache) imports a module that
// no longer exists, the module script fails, and nothing on the page hydrates. On the module
// script's error event (capture — it does not bubble) or the import-failure rejection (Safari:
// "Importing a module script failed."; Chromium/Firefox: "… dynamically imported module"), every
// module the page loaded is refetched bypassing the cache and the page reloads. At most once per
// 30 s per tab (sessionStorage), so a page that is really broken never loops.
// AMENDMENT — Safari reuses module scripts across navigations whatever the cache headers say (the
// replica frame ran an old sidebar silently, no error to recover from). On a dev host, after every
// load, each module the page loaded is refetched bypassing the cache (which refreshes Safari's
// copy) and its ETag compared with the one this tab saw last time; any change means the page
// just ran stale code, so it reloads once (same 30 s cooldown) and runs the fresh copy.
const MODULE_RECOVERY_SCRIPT = `(function(){try{
var done=false;
// a fetch whose body is never read stays open in the browser's network stack (Playwright's
// networkidle never fires, DevTools shows it pending): read nothing, release everything
function drain(r){try{if(r&&r.body)return r.body.cancel().catch(function(){})}catch(_e){}}
function recover(){
var last=Number(sessionStorage.getItem("pm:module-reloaded")||0);
if(done||Date.now()-last<30000)return;
done=true;sessionStorage.setItem("pm:module-reloaded",String(Date.now()));
var urls=performance.getEntriesByType("resource").map(function(e){return e.name}).filter(function(u){return /\\/@id\\/|\\/@fs\\/|\\.[jt]sx?(\\?|$)/.test(u)});
console.warn("[pm] island code failed to load — refetching "+urls.length+" modules and reloading once");
Promise.all(urls.map(function(u){return fetch(u,{cache:"reload"}).then(drain).catch(function(){})})).then(function(){location.reload()},function(){location.reload()});
}
document.addEventListener("error",function(e){var t=e.target;if(t&&t.tagName==="SCRIPT"&&t.type==="module")recover()},true);
if(/^(localhost|127\\.0\\.0\\.1)$/.test(location.hostname)){
window.addEventListener("load",function(){
var urls=performance.getEntriesByType("resource").map(function(e){return e.name}).filter(function(u){return /\\/@id\\/|\\/@fs\\/|\\.[jt]sx?(\\?|$)/.test(u)});
var prev={};try{prev=JSON.parse(sessionStorage.getItem("pm:module-etags")||"{}")}catch(_e){}
var next={},changed=[];
Promise.all(urls.map(function(u){return fetch(u,{cache:"reload"}).then(function(r){var e=r.headers.get("etag")||"";if(e)next[u]=e;if(e&&prev[u]&&prev[u]!==e)changed.push(u);return drain(r)}).catch(function(){})})).then(function(){
sessionStorage.setItem("pm:module-etags",JSON.stringify(next));
if(changed.length===0)return;
var last=Number(sessionStorage.getItem("pm:module-reloaded")||0);
if(Date.now()-last<30000)return;
sessionStorage.setItem("pm:module-reloaded",String(Date.now()));
console.warn("[pm] "+changed.length+" dev module(s) changed since this tab's cache — reloading once");
location.reload();
});
});}
window.addEventListener("unhandledrejection",function(e){var m=e.reason&&(e.reason.message||String(e.reason))||"";if(/Importing a module script failed|dynamically imported module/i.test(m))recover()});
}catch(_e){}})();`;

// REQ-195 — page transitions: every same-origin navigation cross-fades and slides through the
// View Transitions API (static/motion.css opts in with @view-transition). This classic,
// parser-blocking script (the spec requires it in <head>, not a module) tags the transition with
// a type — "back" for a history traversal backwards, "same" for a reload or a ?query change on
// the same path, nothing for a forward move — so the CSS can slide the right way.
const MOTION_SCRIPT = `(function(){try{
window.__pmMotion=1;
addEventListener("pagereveal",function(e){
var vt=e.viewTransition;if(!vt)return;
var act=navigation&&navigation.activation;if(!act)return;
var from=act.from&&new URL(act.from.url),to=new URL(act.entry.url);
if(from&&from.pathname===to.pathname)vt.types.add("same");
else if(act.navigationType==="traverse"&&act.from&&act.from.index>act.entry.index)vt.types.add("back");
else vt.types.add("forward");
});
}catch(_e){}})();`;

export default define.page(function App(ctx) {
  const { Component } = ctx;
  // P-67: only mount the impersonation banner when the request actually
  // carries a session cookie. pm_session is HttpOnly, so the island can't
  // gate itself client-side — without this SSR gate it probed
  // /api/admin/whoami on EVERY page for anonymous visitors too, spraying
  // transient 5xx/refused noise across login/logout transitions.
  const hasSession =
    readSessionCookie(ctx.req.headers.get("cookie")) !== undefined;
  // SSR-resolve <html lang> so the very first paint declares the right
  // language (screen readers, crawlers, browser translate prompts).
  //
  // REQ-231: the request's own language (lib/ssr-lang.ts resolveSsrLang — the
  // same one every island on this page was rendered in) when it names one: a
  // page that resolved its own language on ctx.state.lang (REQ-122: the public
  // pages — the four legal pages and /contact — through lib/public-page.ts),
  // else an explicit ?lang= (a Spanish ad set links "/?lang=es"), else the
  // signed-in user's language, else the visitor's persisted pm_lang choice.
  // With none: the two marketing landings are Spanish-first BY PRODUCT
  // DECISION (lib/lang.ts pickLangFromAcceptLanguage) and render ES regardless
  // of the browser, so <html lang> must say "es" to match what they actually
  // paint; every other surface — the public customer documents, the branded
  // 404 — follows the visitor's own Accept-Language, which is why English
  // pages used to be mislabelled <html lang="es">.
  const url = new URL(ctx.req.url);
  // REQ-1189: a landing page is Spanish-first by the one rule the trackers read too, so a page
  // made later (/landing6) is one without being added to a list here.
  const spanishFirst = isLandingPage(url.pathname);
  const ssrLang = resolveSsrLang(ctx);
  // (ctx.state.lang is resolveSsrLang's first source too; REQ-122 pins that
  // the page's own language is the first thing the shell asks.)
  const lang: Lang = ctx.state.lang ?? ssrLang ??
    (spanishFirst ? "es" : pmLangFromAcceptLanguage(
      ctx.req?.headers?.get("accept-language"),
    ) ??
      "es");
  // REQ-231: the language the islands were rendered in goes first, so the
  // browser's module-load seed (lib/lang.ts) hydrates them in that language.
  const bootScript = bootLangScript(ssrLang) +
    (PUBLIC_BACKEND_URL
      ? `window.__PUBLIC_BACKEND_URL=${JSON.stringify(PUBLIC_BACKEND_URL)};`
      : "") +
    SW_PURGE_SCRIPT + MODULE_RECOVERY_SCRIPT;
  // REQ-1239 — the person's own text size on the app's pages (a customer's page keeps its own)
  const textSize = hasSession && ctx.state.user &&
      textSizeAppliesTo(url.pathname)
    ? textSizeOf(ctx.state.user)
    : "normal";
  // REQ-1286 — is this page load the team's own? A staff member's session, the address's switch
  // (?internal=1 / ?internal=0), or a browser already marked. Decided once, here: an internal
  // visit gets no Meta Pixel and no Crazy Egg, and says so to Google Analytics and Tag Manager.
  const internal = isInternalVisit({
    cookie: ctx.req.headers.get("cookie"),
    search: url.search,
    staff: ctx.state.user?.superAdmin === true,
  });
  const contextScript =
    // REQ-1291 — a person's phone or e-mail leaves the page's address before anything reads it
    privateAddressScript() +
    // REQ-1286 — which part of the site this page is (and that the visit is internal)
    pageContextScript({ area: pageAreaOf(url.pathname), internal }) +
    // REQ-1287 — the browser's persistent id, before any tag reads it
    visitorIdScript() +
    // REQ-1286 — the mark itself: kept fresh on an internal visit, taken off when asked
    (internal
      ? internalCookieScript("on")
      : internalSwitchOf(url.search) === "off"
      ? internalCookieScript("off")
      : "");
  return (
    <html lang={lang}>
      <head>
        <meta charset="utf-8" />
        {
          /* REQ-1286 / REQ-1287: the page's context — its part of the site, an internal visit,
            the browser's persistent id — on the dataLayer before Tag Manager's snippet and
            Google's tag run, so every tag and trigger of the page can read it. */
        }
        <script
          data-page-context={pageAreaOf(url.pathname)}
          // Server-built from fixed words (the page's area is one of six names; no request text).
          // deno-lint-ignore react-no-danger
          dangerouslySetInnerHTML={{ __html: contextScript }}
        />
        {
          /* REQ-183: Google Tag Manager's container snippet, "as high as
            possible inside <head>, on every page" — Google's loader on the
            real deploy (GTM_ID, else the production container — REQ-183
            AMENDMENT 2026-11-17), the app's own fake on the gate and a dev box. */
        }
        <GoogleTagManager />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content"
        />
        <meta name="theme-color" content="#144852" />
        {
          /* REQ-1284: Meta's domain verification tag for documonster.com — in the served <head>
            of every page (Meta reads the home page's), never added by a script. */
        }
        <meta
          name={META_DOMAIN_VERIFICATION_NAME}
          content={META_DOMAIN_VERIFICATION}
        />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="icon" type="image/png" href="/favicon.png" />
        <link rel="apple-touch-icon" href="/logo.png" />
        <title>{tFor(lang, "brand.name")}</title>
        {/* REQ-195 — the motion system: page transitions, entrances, press feedback */}
        {/* REQ-858 — keyed, or a page's lone unkeyed <Head> link takes its place */}
        <link key="css-motion" rel="stylesheet" href={asset("/motion.css")} />
        <script
          // Server-built page-transition tagging (no user input).
          // deno-lint-ignore react-no-danger
          dangerouslySetInnerHTML={{ __html: MOTION_SCRIPT }}
        />
        {
          /* REQ-124: the Google tag (gtag.js, G-RN3H6L5263) on every page —
            Google's loader on the real deploy, the app's own fake on the gate
            and a dev box. */
        }
        <GoogleTag internal={internal} area={pageAreaOf(url.pathname)} />
        {
          /* REQ-080: the Meta Pixel, on the ad funnel's pages only (the two
            landings, the code page, the welcome wizard, the plan pages,
            settings, login) — Meta's loader on the real deploy with
            META_PIXEL_ID set, the app's own fake on the gate and a dev box,
            nothing on the real deploy without an id. REQ-1274: and for the
            one load a route says is an ads event outside the funnel — the
            dashboard's registration landing (ctx.state.pixelEvents). */
        }
        {internal
          ? null
          : <MetaPixel path={url.pathname} events={ctx.state.pixelEvents} />}
        {
          /* REQ-125: Crazy Egg's tracking script — theirs on the real deploy, the
            app's own fake on the gate and a dev box. REQ-1189: on every landing
            page and the public pages (shared/crazy-egg isCrazyEggPage). */
        }
        {internal ? null : <CrazyEgg path={url.pathname} />}
        {bootScript
          ? (
            <script
              // Server-built boot script (no user input).
              // deno-lint-ignore react-no-danger
              dangerouslySetInnerHTML={{ __html: bootScript }}
            />
          )
          : null}
        {
          /* REQ-648 (demo-loop cycle 5, M3 + c4-m28): a page of a customer
            in a demo opens its link at once — a module script of its own,
            never waiting for the islands' code (the overlay takes it over). */
        }
        {hasSession && DEMO_EARLY_SRC
          ? <script type="module" async src={DEMO_EARLY_SRC} />
          : null}
        {
          /* REQ-892 (demo-loop run 6, m3): a page WITHOUT a session — the landing a sign-out
            lands on, a public page — watches for the customer signing in again in another tab
            when this browser tab's demo was dropped by that sign-out, and rejoins. */
        }
        {!hasSession && DEMO_REJOIN_SRC
          ? <script type="module" async src={DEMO_REJOIN_SRC} />
          : null}
        {
          /* REQ-1225 — the person's own top-bar search (simple | full): the search island reads
            it here on mount, so every page's top bar follows without a prop on each route. A
            meta, last in the head: <html> and <body> stay as REQ-812 and REQ-183 pin them. */
        }
        {hasSession && ctx.state.user
          ? (
            <meta
              name={SEARCH_MODE_META}
              content={searchModeOf(ctx.state.user)}
            />
          )
          : null}
        {
          /* REQ-1239 — the person's text size, and — only for a bigger size — the script that
            multiplies the letters. Last in the head, after every stylesheet above it. */
        }
        {hasSession && ctx.state.user
          ? <meta name={TEXT_SIZE_META} content={textSize} />
          : null}
        {textSize !== "normal" ? <script src={asset("/text-size.js")} /> : null}
      </head>
      <body>
        {
          /* REQ-183: Google Tag Manager's noscript iframe, "right after the
            opening <body> tag, on every page" (the real deploy only). */
        }
        <GoogleTagManagerNoscript />
        {
          /* Global keyboard handling: mirrors visualViewport.height into
            --app-vh on every page. iOS Safari overlays the soft keyboard
            without shrinking 100dvh, so page shells anchored to --app-vh
            track the space above the keyboard (inputs/buttons never get
            trapped behind it). Android is covered by interactive-widget
            above; this makes iOS behave the same. Renders nothing. */
        }
        <MobileViewport />
        {
          /* Keeps <html lang> in sync with the in-app language toggle
            (langSignal) after hydration. SSR sets the initial value above from
            the pm_lang cookie; this covers the logged-in case where the
            language comes from the user's profile (no cookie). Renders
            nothing. */
        }
        <HtmlLang initial={lang} />
        {
          /* Global super-admin impersonation banner. Mounted only for
            requests that carry a session cookie (SSR gate above); it then
            self-gates on /admin/whoami — renders nothing for ordinary
            sessions. */
        }
        {hasSession ? <ImpersonationBanner /> : null}
        {
          /* REQ-1182 — the shared demo account says so on every page (and carries its Reset):
            self-gates on /demo-account/status, renders nothing for every other account. */
        }
        {hasSession ? <DemoAccountBar /> : null}
        {
          /* REQ-153 — demo mode: self-gates on /demo-mode/active, renders nothing otherwise.
            REQ-647 (cycle 5, c2-p13-r) — /admin's "?demo=ended&by=…" handover is read here, so
            the notice is in the server's HTML: on first paint, hydrated or not. */
        }
        {hasSession
          ? (
            <DemoModeOverlay
              endedNotice={adminEndedNotice(url.pathname, url.search)}
            />
          )
          : null}
        {
          /* REQ-929 — sign out after inactivity: on the signed-in app pages (their middleware put
            the person on ctx.state.user), with HER own minutes; 0 renders nothing until Settings
            picks a time. */
        }
        {hasSession && ctx.state.user
          ? <IdleLogout minutes={idleMinutesOf(ctx.state.user)} />
          : null}
        <Component />
      </body>
    </html>
  );
});
