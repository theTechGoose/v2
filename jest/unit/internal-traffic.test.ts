/**
 * REQ-1286 — the DocuMonster / Nobel meeting notes of 2026-12-16: "The tracking pixel captures
 * internal backend dashboard activity, skewing analytics data with administrative noise. GA4 and
 * GTM configurations lack granular differentiation between specific landing pages and backend
 * admin traffic." Raphael's own action: "Remove the tracking pixel: from the backend dashboard
 * pages and non-target website sections to avoid capturing internal demo noise in the analytics
 * data."
 *
 * The pixel was never on the dashboard's pages (REQ-080) beyond the one registration landing
 * Raphael asked for on 2026-12-11 (REQ-1274). The noise is the team's own browsers: a staff
 * member, a staff member acting as an account, the shared demo account — on the landings, the
 * login and Settings like anybody else. So a browser the team uses is marked (a cookie), and a
 * marked browser gets no Meta Pixel, no Crazy Egg and no server-side copy of a conversion, and
 * says `traffic_type: internal` to Google Analytics and Tag Manager. And every page says which
 * part of the site it is, so a report can tell a landing page from the app.
 */
import * as fs from "fs";
import * as path from "path";
import {
  INTERNAL_COOKIE,
  INTERNAL_MAX_AGE_S,
  internalCookieScript,
  internalSwitchOf,
  isInternalCookie,
  isInternalVisit,
  markInternalBrowser,
  pageAreaOf,
  pageContextScript,
} from "../../shared/meta-pixel/internal-traffic";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** run an inline script against a stand-in window; what it left behind */
function run(script: string, over: Record<string, unknown> = {}) {
  const cookies: string[] = [];
  const win: Record<string, unknown> = {
    location: { protocol: "https:", search: "" },
    ...over,
  };
  const doc = {
    set cookie(v: string) {
      cookies.push(v);
    },
    get cookie() {
      return "";
    },
  };
  new Function("window", "document", "dataLayer", "location", script)(
    win,
    doc,
    undefined,
    win.location,
  );
  return { win, cookies };
}

describe("REQ-1286 the team's own browsers are not ad traffic", () => {
  it("REQ-1286 a marked browser is read off its cookie — pm_internal=1 and nothing else", () => {
    expect(INTERNAL_COOKIE).toBe("pm_internal");
    expect(isInternalCookie("pm_internal=1")).toBe(true);
    expect(isInternalCookie("pm_lang=es; pm_internal=1; _fbp=fb.1.1.2")).toBe(
      true,
    );
    for (
      const no of [
        null,
        undefined,
        "",
        "pm_internal=0",
        "pm_internal=",
        "pm_internal=true",
        "xpm_internal=1",
        "pm_internal_x=1",
        "pm_lang=es",
      ]
    ) {
      expect(isInternalCookie(no)).toBe(false);
    }
  });

  it("REQ-1286 ?internal=1 marks a browser and ?internal=0 unmarks it; any other value is not a switch", () => {
    expect(internalSwitchOf("?internal=1")).toBe("on");
    expect(internalSwitchOf("?utm_source=fb&internal=1")).toBe("on");
    expect(internalSwitchOf("?internal=0")).toBe("off");
    for (
      const none of ["", "?", "?internal", "?internal=yes", "?internals=1"]
    ) {
      expect(internalSwitchOf(none)).toBeNull();
    }
  });

  it("REQ-1286 a visit is internal when a staff member is signed in, when the address says so, or when the browser is marked — and the address can take the mark off", () => {
    expect(isInternalVisit({})).toBe(false);
    expect(isInternalVisit({ cookie: "pm_lang=es", search: "?lang=es" })).toBe(
      false,
    );
    expect(isInternalVisit({ cookie: "pm_internal=1" })).toBe(true);
    expect(isInternalVisit({ search: "?internal=1" })).toBe(true);
    expect(isInternalVisit({ cookie: "pm_internal=1", search: "?internal=0" }))
      .toBe(false);
    // staff are staff whatever the address says
    expect(isInternalVisit({ staff: true })).toBe(true);
    expect(isInternalVisit({ staff: true, search: "?internal=0" })).toBe(true);
  });

  it("REQ-1286 every page says which part of the site it is: a landing page, the site, signing in, the app, a customer's document, the staff's pages", () => {
    const area = (p: string) => pageAreaOf(p);
    // the front page is a landing page by the site's own rule (shared/landing-pages)
    expect(
      ["/", "/try-monster-assist", "/landing4", "/landing2", "/landing9"].map(
        area,
      ),
    ).toEqual(Array(5).fill("landing"));
    expect(
      ["/about", "/contact", "/our-clients", "/privacy", "/terms/"].map(area),
    ).toEqual(Array(5).fill("site"));
    expect(["/login", "/signup", "/verify", "/login-internal"].map(area))
      .toEqual(["auth", "auth", "auth", "auth"]);
    expect(
      [
        "/q/abc",
        "/i/abc",
        "/i/abc/receipt",
        "/co/abc",
        "/s/x1",
        "/pay/fake",
        "/sign/tok",
        "/worker",
      ]
        .map(area),
    ).toEqual(Array(8).fill("customer"));
    expect(
      [
        "/admin",
        "/admin/accounts",
        "/admins",
        "/accounts-manager",
        "/ops/approve",
        "/demo/stage",
      ].map(area),
    )
      .toEqual(Array(6).fill("admin"));
    expect(
      [
        "/dashboard",
        "/settings",
        "/welcome",
        "/quotes/new",
        "/plan/pick",
        "/assistant",
        "/something-new",
      ]
        .map(area),
    ).toEqual(Array(7).fill("app"));
    // a name that only starts like another is not that part
    expect(area("/administrators-guide")).toBe("app");
    expect(area("/qr")).toBe("app");
  });

  it("REQ-1286 the page's context reaches Tag Manager as plain dataLayer values and Google Analytics as a set command — before either tag loads; internal is said only for an internal visit", () => {
    const plain = run(pageContextScript({ area: "landing", internal: false }));
    const layer = plain.win.dataLayer as unknown[];
    expect(layer[0]).toEqual({ page_area: "landing" });
    // gtag's own form: the arguments object of a call
    expect(Array.from(layer[1] as ArrayLike<unknown>)).toEqual([
      "set",
      { content_group: "landing" },
    ]);
    expect(Object.prototype.toString.call(layer[1])).toBe("[object Arguments]");
    expect(layer).toHaveLength(2);

    const team = run(pageContextScript({ area: "app", internal: true }));
    const tl = team.win.dataLayer as unknown[];
    expect(tl[0]).toEqual({ page_area: "app", traffic_type: "internal" });
    expect(Array.from(tl[1] as ArrayLike<unknown>)).toEqual([
      "set",
      { content_group: "app", traffic_type: "internal" },
    ]);
    // a dataLayer that is already there is kept
    const kept = run(pageContextScript({ area: "site", internal: false }), {
      dataLayer: [{ event: "earlier" }],
    });
    expect((kept.win.dataLayer as unknown[])[0]).toEqual({ event: "earlier" });
    expect(kept.win.dataLayer as unknown[]).toHaveLength(3);
  });

  it("REQ-1286 the mark is a first-party cookie for the whole site, kept as long as a browser keeps one, secure on https; taking it off expires it", () => {
    expect(INTERNAL_MAX_AGE_S).toBe(400 * 24 * 3600);
    const on = run(internalCookieScript("on")).cookies;
    expect(on).toEqual([
      "pm_internal=1;path=/;max-age=34560000;samesite=lax;secure",
    ]);
    const http = run(internalCookieScript("on"), {
      location: { protocol: "http:" },
    }).cookies;
    expect(http).toEqual([
      "pm_internal=1;path=/;max-age=34560000;samesite=lax",
    ]);
    const off = run(internalCookieScript("off")).cookies;
    expect(off).toEqual(["pm_internal=;path=/;max-age=0;samesite=lax;secure"]);
    // the same mark from a page that is already running (an island that learned who is signed in)
    const jar: string[] = [];
    const doc = {
      set cookie(v: string) {
        jar.push(v);
      },
    };
    markInternalBrowser({ document: doc, location: { protocol: "https:" } });
    expect(jar).toEqual(on);
    expect(() => markInternalBrowser(undefined)).not.toThrow();
  });

  it("REQ-1286 the shell decides once and acts on it: no Meta Pixel and no Crazy Egg for an internal visit, the context script first in the head, Google's tag told", () => {
    const app = read("front-end/routes/_app.tsx");
    expect(app).toMatch(/isInternalVisit\(\{/);
    expect(app).toMatch(/staff: ctx\.state\.user\?\.superAdmin === true/);
    expect(app).toMatch(/internal\s*\?\s*null\s*:\s*\(?\s*<MetaPixel /);
    expect(app).toMatch(/internal\s*\?\s*null\s*:\s*<CrazyEgg /);
    expect(app).toMatch(/<GoogleTag internal=\{internal\} \/>/);
    // the context is on the dataLayer before Tag Manager's snippet and before Google's tag
    const ctxAt = app.indexOf("data-page-context");
    expect(ctxAt).toBeGreaterThan(0);
    expect(ctxAt).toBeLessThan(app.indexOf("<GoogleTagManager />"));
    expect(ctxAt).toBeLessThan(app.indexOf("<GoogleTag internal"));
    // Google's tag: the snippet is Google's own for a visitor; an internal visit says so in config
    const tag = read("shared/google-tag/tag.ts");
    expect(tag).toMatch(/traffic_type/);
  });

  it("REQ-1286 a browser learns it is the team's where the app already learns who is signed in: staff acting as an account, and the shared demo account", () => {
    expect(read("front-end/islands/ImpersonationBanner.tsx")).toMatch(
      /markInternalBrowser\(/,
    );
    expect(read("front-end/islands/DemoAccountBar.tsx")).toMatch(
      /markInternalBrowser\(/,
    );
  });

  it("REQ-1286 the server's copies follow: the two forms' controllers and the registration landing read the mark, and Meta's client refuses an internal event", () => {
    for (
      const f of [
        "backend/src/communication/entrypoints/demo-request-controller/mod.ts",
        "backend/src/communication/entrypoints/contact-public-controller/mod.ts",
      ]
    ) {
      expect(read(f)).toMatch(
        /internal: isInternalCookie\(header\("cookie"\)\)/,
      );
    }
    expect(read("front-end/lib/pixel-registration.ts")).toMatch(
      /isInternalCookie\(/,
    );
    expect(read("backend/src/communication/domain/data/meta-capi/mod.ts"))
      .toMatch(/reason: "internal"/);
  });
});
