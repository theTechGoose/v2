/**
 * REQ-1202..1213 — the DocuMonster / Nobel meeting of 2026-12-07 (Gemini's notes, pasted by Raphael
 * 2026-12-10 with "do all of these things") and the launch task list of 2026-12-05:
 *
 *   REQ-1202 "Rename Landing Page: Change the landing page URL to try monster assist."
 *   REQ-1203 "Update the call to action language to prioritize free initial quotes or invoices." —
 *            "a free 1st quote with zero commitment"
 *   REQ-1204 "Adjust the landing page layout by widening components and stacking sections."
 *   REQ-1205 "Make the header remain visible as visitors scroll."
 *   REQ-1206 "Add a working header and a clear link back to the landing page on each page."
 *   REQ-1207 "Update the page title and meta description" — Nobel's structure ("meta data
 *            example.docx": title, description, robots, canonical, Open Graph, Twitter, JSON-LD)
 *   REQ-1208 "embed an overview video … directly beneath the primary landing page form"
 *   REQ-1209 "Define the event name, trigger condition and destination platform for each event."
 *   REQ-1210 "Verify that UTM parameters are captured and attributed correctly."
 *   REQ-1211 "Configure server-side tracking through the Conversions API … event deduplication"
 *   REQ-1212 "Verify that tracking is installed and active on the landing page." (Crazy Egg)
 *   REQ-1213 "Test the complete lead journey"
 *
 * These pin the pure rules, the words and the wiring; the int tests render the routes and post the
 * request, the stories (e2e/try-monster-assist) drive the page.
 */
import * as fs from "fs";
import {
  autoEventsConfig,
  pixelAutoEventsScript,
} from "../../shared/meta-pixel/standard-events";
import * as path from "path";
import {
  CAMPAIGN_PAGES,
  isLandingPage,
  landingReturnPath,
} from "../../shared/landing-pages/mod";
import { isCrazyEggPage } from "../../shared/crazy-egg/script";
import {
  isPixelPage,
  pixelConfig,
  PROD_PIXEL_ID,
  RETIRED_PIXEL_IDS,
} from "../../shared/meta-pixel/pixel";
import {
  attributionFromSearch,
  attributionLabel,
  attributionOf,
  leadOriginHere,
  leadOriginLabel,
  leadOriginOf,
  leadSourceFor,
} from "../../shared/lead-origin/mod";
import {
  CAMPAIGN_EVENTS,
  campaignEventDef,
  PRIMARY_CONVERSION,
  trackCampaignEvent,
  videoMilestones,
} from "../../shared/campaign-events/mod";
import {
  OVERVIEW_VIDEOS,
  overviewVideoFor,
} from "../../shared/overview-video/mod";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");

const PATH = "/try-monster-assist";
const PAGE = "front-end/routes/try-monster-assist.tsx";
const CSS = "front-end/static/try-monster-assist.css";
const LEAD = "front-end/islands/Landing4Lead.tsx";
const TRACKER = "front-end/islands/CampaignTracker.tsx";

describe("REQ-1202 the campaign's page is /try-monster-assist", () => {
  test("REQ-1202 the route exists and names its own path; /landing4 is still there, as it was tested", () => {
    expect(exists(PAGE)).toBe(true);
    expect(read(PAGE)).toMatch(/const PATH = "\/try-monster-assist" as const/);
    expect(exists("front-end/routes/landing4.tsx")).toBe(true);
    expect(read("front-end/routes/landing4.tsx")).toMatch(
      /const PATH = "\/landing4" as const/,
    );
  });

  test("REQ-1202 it is a landing page by the one rule: the trackers, the Spanish-first shell and the sitemap know it", () => {
    expect(CAMPAIGN_PAGES).toContain(PATH);
    for (const p of [PATH, `${PATH}/`]) {
      expect([p, isLandingPage(p)]).toEqual([p, true]);
      expect([p, isPixelPage(p)]).toEqual([p, true]);
      expect([p, isCrazyEggPage(p)]).toEqual([p, true]);
    }
    for (const p of ["/try-monster-assistx", "/try", "/try-monster-assist/x"]) {
      expect([p, isLandingPage(p)]).toEqual([p, false]);
    }
    expect(read("front-end/static/sitemap.xml")).toContain(
      "<loc>https://documonster.com/try-monster-assist</loc>",
    );
    expect(read("front-end/static/robots.txt")).toMatch(
      /^Allow: \/try-monster-assist$/m,
    );
  });
});

describe("REQ-1203 the call to action: the first quote or invoice is free, zero commitment", () => {
  test("REQ-1203 the hook, in one entry, in both languages", () => {
    expect(es["tma.offer"]).toBe(
      "Tu primera cotización o factura es gratis. Sin compromiso.",
    );
    expect(en["tma.offer"]).toBe(
      "Your first quote or invoice is free. Zero commitment.",
    );
  });

  test("REQ-1203 the buttons say it: the header's, the bar's and the form's send button", () => {
    expect(es["tma.navCta"]).toBe("Primera cotización gratis");
    expect(en["tma.navCta"]).toBe("Get my first quote free");
    expect(es["tma.submit"]).toBe("Quiero mi primera cotización gratis");
    expect(en["tma.submit"]).toBe("Get my first quote free");
    const src = read(PAGE);
    expect(src).toMatch(/tma\("navCta"\)/);
    expect(src).toMatch(/submit: tma\("submit"\)/);
    expect(src).toMatch(/offer: tma\("offer"\)/);
  });

  test("REQ-1203 the card's heading keeps who answers (REQ-1197) and names the free first quote", () => {
    expect(es["tma.leadH"]).toBe(
      "Pide tu primera cotización gratis con un Monster Success Specialist de nuestro equipo que habla español",
    );
    expect(en["tma.leadH"]).toBe(
      "Get your first quote free with one of our Spanish-speaking Monster Success Specialist team members",
    );
  });

  test("REQ-1203 nothing of the page's own words is the 50%-off hook, and no turnaround is promised (REQ-1171)", () => {
    for (const dict of [en, es]) {
      const own = Object.keys(dict).filter((k) => k.startsWith("tma."));
      expect(own.length).toBeGreaterThan(15);
      for (const k of own) {
        expect([k, /50\s?%/.test(dict[k])]).toEqual([k, false]);
        expect([k, /\b(hoy|today|24 ?h|minutos|minutes|instant)/i.test(dict[k])])
          .toEqual([k, false]);
      }
    }
    // the same keys in both languages
    const keys = (d: Record<string, string>) =>
      Object.keys(d).filter((k) => k.startsWith("tma.")).sort();
    expect(keys(en)).toEqual(keys(es));
    // the page never reads landing4's hook
    expect(read(PAGE)).not.toMatch(/t4\("offer"\)/);
  });
});

describe("REQ-1204 wider components, stacked sections, less dead space", () => {
  test("REQ-1204 the page has its own stylesheet on top of landing4's, and wears its own class", () => {
    expect(exists(CSS)).toBe(true);
    const src = read(PAGE);
    expect(src).toMatch(/asset\("\/landing4\.css"\)/);
    expect(src).toMatch(/asset\("\/try-monster-assist\.css"\)/);
    expect(src).toMatch(/class="l2 l4 tma"/);
  });

  test("REQ-1204 the sections are wider than /landing4's 1160px and the steps stand in a row above the sample", () => {
    const css = read(CSS);
    expect(css).toMatch(/--tma-wide:\s*1280px/);
    expect(css).toMatch(/\.tma \.l4-steps__in\s*\{[^}]*grid-template-columns:\s*1fr/);
    expect(css).toMatch(
      /\.tma \.l4-steps__list\s*\{[^}]*grid-template-columns:\s*repeat\(3/,
    );
  });

  test("REQ-1204 the order: the form with the headline, the video, how it works, the plans, the team", () => {
    const src = read(PAGE);
    const at = (s: string) => src.indexOf(s);
    const order = [
      'data-cy="tma-hero"',
      "<OverviewVideoSection",
      'data-cy="tma-steps"',
      'data-cy="tma-plans"',
      'data-cy="tma-team"',
      "<Footer",
    ].map(at);
    expect(order.every((n) => n > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe("REQ-1205 the header stays on view while the page scrolls", () => {
  test("REQ-1205 the header is sticky and anchors land under it, not behind it", () => {
    const css = read(CSS);
    expect(css).toMatch(/\.tma \.l2-nav\s*\{[^}]*position:\s*sticky/);
    expect(css).toMatch(/\.tma \.l2-nav\s*\{[^}]*top:\s*0/);
    expect(css).toMatch(/scroll-padding-top:\s*var\(--tma-nav-h\)/);
  });

  test("REQ-1205 the logo goes to the top and each link names a section that exists", () => {
    const src = read(PAGE);
    expect(src).toMatch(/<a href="#top" class="l2-brand"/);
    for (const id of ["como-funciona", "planes", "llamanos", "demo"]) {
      expect([id, src.includes(`href="#${id}"`)]).toEqual([id, true]);
      expect([id, src.includes(`id="${id}"`)]).toEqual([id, true]);
    }
    for (const k of ["tma.nav.how", "tma.nav.plans", "tma.nav.team", "tma.menu"]) {
      expect([k, Boolean(es[k] && en[k])]).toEqual([k, true]);
    }
  });
});

describe("REQ-1206 a footer page has a clear link back to the landing page", () => {
  test("REQ-1206 the page a visitor came from: the link's ?from=, else the Referer of the same host; only ever a landing page, never the front page", () => {
    expect(landingReturnPath({ from: PATH })).toBe(PATH);
    expect(landingReturnPath({ from: "/landing4" })).toBe("/landing4");
    expect(landingReturnPath({ from: `${PATH}?utm_source=x#demo` })).toBe(PATH);
    expect(landingReturnPath({ from: "/" })).toBeNull();
    expect(landingReturnPath({ from: "/dashboard" })).toBeNull();
    expect(landingReturnPath({ from: "//evil.example/landing4" })).toBeNull();
    expect(landingReturnPath({ from: "https://evil.example/landing4" }))
      .toBeNull();
    expect(landingReturnPath({ from: "javascript:alert(1)" })).toBeNull();
    expect(landingReturnPath({})).toBeNull();
    expect(
      landingReturnPath({
        referer: `https://documonster.com${PATH}?lang=en`,
        host: "documonster.com",
      }),
    ).toBe(PATH);
    expect(
      landingReturnPath({
        referer: "https://evil.example/landing4",
        host: "documonster.com",
      }),
    ).toBeNull();
    expect(
      landingReturnPath({
        referer: "https://documonster.com/",
        host: "documonster.com",
      }),
    ).toBeNull();
    expect(
      landingReturnPath({ referer: "not a url", host: "documonster.com" }),
    ).toBeNull();
    // the link's own word wins over the Referer
    expect(
      landingReturnPath({
        from: "/landing5",
        referer: `https://documonster.com${PATH}`,
        host: "documonster.com",
      }),
    ).toBe("/landing5");
  });

  test("REQ-1206 every page of the footer asks for it and renders it: the policies, the company pages, /contact", () => {
    expect(read("front-end/lib/public-page.ts")).toMatch(/landingReturnPath\(/);
    for (
      const f of [
        "front-end/components/LegalPage.tsx",
        "front-end/components/CompanyPage.tsx",
        "front-end/routes/contact.tsx",
      ]
    ) {
      expect([f, /<BackToLanding/.test(read(f))]).toEqual([f, true]);
    }
    expect(read("front-end/components/BackToLanding.tsx")).toMatch(
      /data-cy="back-to-landing"/,
    );
    for (const k of ["publicPage.backTo.tma", "publicPage.backTo.landing"]) {
      expect([k, Boolean(es[k] && en[k])]).toEqual([k, true]);
    }
    expect(es["publicPage.backTo.tma"]).toBe("← Volver a Monster Assist");
    expect(en["publicPage.backTo.tma"]).toBe("← Back to Monster Assist");
  });

  test("REQ-1206 the campaign page's footer links say where they came from", () => {
    expect(read(PAGE)).toMatch(/<Footer t=\{t3\} from=\{PATH\}/);
    expect(read("front-end/components/Landing3Sections.tsx")).toMatch(
      /from\?: string/,
    );
  });
});

describe("REQ-1207 the page's title and metadata, in Nobel's structure", () => {
  test("REQ-1207 a title of search-result length and a description under 160 characters, in each language", () => {
    expect(es["tma.docTitle"]).toBe(
      "Monster Assist: tu primera cotización gratis | DocuMonster",
    );
    expect(en["tma.docTitle"]).toBe(
      "Monster Assist: Your First Quote Free | DocuMonster",
    );
    for (const d of [es, en]) {
      expect(d["tma.docTitle"].length).toBeLessThanOrEqual(60);
      expect(d["tma.metaDescription"].length).toBeGreaterThanOrEqual(110);
      expect(d["tma.metaDescription"].length).toBeLessThanOrEqual(160);
      expect(d["tma.ogTitle"].length).toBeLessThanOrEqual(60);
      expect(d["tma.ogDescription"].length).toBeLessThanOrEqual(110);
      expect(d["tma.ogImageAlt"].length).toBeGreaterThan(20);
    }
  });

  test("REQ-1207 the head carries every part of the structure: robots, canonical, hreflang, Open Graph, Twitter, JSON-LD", () => {
    const src = read(PAGE);
    expect(src).toMatch(/name="robots"/);
    expect(src).toMatch(/index, follow, max-image-preview:large/);
    expect(src).toMatch(/rel="canonical" href=\{absoluteUrl\(PATH\)\}/);
    expect(src).toMatch(/hreflang="x-default"/);
    expect(src).toMatch(/socialMetaTags\(/);
    expect(src).toMatch(/application\/ld\+json/);
    expect(src).toMatch(/campaignPageJsonLd\(/);
    const meta = read("shared/quote-flow/site-meta.ts");
    expect(meta).toMatch(/twitter:card/);
    expect(meta).toMatch(/export function campaignPageJsonLd/);
  });
});

describe("REQ-1208 the overview video stands directly beneath the form", () => {
  test("REQ-1208 no video is published until one is final: the list is empty and the page shows no section", () => {
    expect(OVERVIEW_VIDEOS).toEqual({});
    expect(overviewVideoFor("es")).toBeNull();
    expect(overviewVideoFor("en")).toBeNull();
  });

  test("REQ-1208 a language's own video, else the other language's; captions ride along", () => {
    const esVideo = {
      src: "/v/es.mp4",
      poster: "/v/es.jpg",
      width: 1280,
      height: 720,
      captions: [{ src: "/v/es.vtt", srclang: "es", label: "Español" }],
    };
    expect(overviewVideoFor("es", { es: esVideo })).toBe(esVideo);
    expect(overviewVideoFor("en", { es: esVideo })).toBe(esVideo);
    const enVideo = { ...esVideo, src: "/v/en.mp4" };
    expect(overviewVideoFor("en", { es: esVideo, en: enVideo })).toBe(enVideo);
  });

  test("REQ-1208 the section is the page's second, a real <video> with controls, captions and no autoplay", () => {
    const c = read("front-end/components/OverviewVideoSection.tsx");
    expect(c).toMatch(/data-cy="tma-video"/);
    expect(c).toMatch(/<video/);
    expect(c).toMatch(/controls/);
    expect(c).toMatch(/playsInline/);
    expect(c).toMatch(/preload="metadata"/);
    expect(c).toMatch(/<track/);
    expect(c).not.toMatch(/autoPlay|autoplay/);
    expect(c).toMatch(/if \(!video\) return null/);
  });
});

describe("REQ-1209 the conversion events: a name, a trigger and a destination each", () => {
  test("REQ-1209 the primary conversion is the successful lead submission — GA4 generate_lead, Meta Lead, browser and server", () => {
    expect(PRIMARY_CONVERSION).toBe("lead");
    const lead = campaignEventDef("lead");
    expect(lead.primary).toBe(true);
    expect(lead.ga4).toBe("generate_lead");
    expect(lead.meta).toEqual({ name: "Lead", kind: "standard" });
    expect(lead.server).toBe(true);
    expect(CAMPAIGN_EVENTS.filter((e) => e.primary).map((e) => e.id)).toEqual([
      "lead",
    ]);
  });

  test("REQ-1209 CTA clicks, video views and form starts are tracked separately, each with its trigger written down", () => {
    const ids = CAMPAIGN_EVENTS.map((e) => e.id);
    for (
      const id of [
        "form_start",
        "form_step",
        "form_error",
        "cta_click",
        "phone_click",
        "video_start",
        "video_progress",
        "video_complete",
      ] as const
    ) {
      expect([id, ids.includes(id)]).toEqual([id, true]);
      const def = campaignEventDef(id);
      expect(def.primary).toBe(false);
      expect(def.server).toBe(false);
      expect(def.trigger.length).toBeGreaterThan(20);
      expect(def.ga4).toMatch(/^[a-z_]+$/);
    }
    expect(campaignEventDef("form_start").meta).toEqual({
      name: "FormStart",
      kind: "custom",
    });
    expect(campaignEventDef("cta_click").meta).toEqual({
      name: "CTAClick",
      kind: "custom",
    });
    expect(campaignEventDef("video_start").meta).toEqual({
      name: "VideoView",
      kind: "custom",
    });
    // REQ-1274: a phone link's Contact is the site-wide events script's, on every pixel page —
    // this page included — so the campaign's own event names none (one click, one Contact)
    expect(campaignEventDef("phone_click").meta).toBeNull();
    const page = autoEventsConfig("/try-monster-assist");
    expect([page.landing, page.app]).toEqual([true, false]);
    expect(pixelAutoEventsScript(page)).toContain("track('Contact'");
    // a failed submission is a diagnostic of its own and never a Meta event
    expect(campaignEventDef("form_error").meta).toBeNull();
  });

  test("REQ-1209 one event goes to GA4 (gtag), to Tag Manager's dataLayer (an object a trigger can read) and to the pixel", () => {
    const gtag = jest.fn();
    const fbq = jest.fn();
    const dataLayer: unknown[] = [];
    const fired = trackCampaignEvent(
      "cta_click",
      { click_location: "header", click_text: "Primera cotización gratis" },
      { gtag, fbq, dataLayer },
      { page_variant: "try-monster-assist", page_lang: "es" },
    );
    expect(fired).toBe(true);
    const params = {
      click_location: "header",
      click_text: "Primera cotización gratis",
      page_variant: "try-monster-assist",
      page_lang: "es",
    };
    expect(gtag).toHaveBeenCalledWith("event", "cta_click", params);
    expect(dataLayer).toEqual([{ event: "cta_click", ...params }]);
    expect(fbq).toHaveBeenCalledWith("trackCustom", "CTAClick", params);
  });

  test("REQ-1209 an event with no Meta name never reaches the pixel; a page with no tracker loaded does not throw", () => {
    const fbq = jest.fn();
    const dataLayer: unknown[] = [];
    trackCampaignEvent("form_error", { error_type: "server" }, {
      fbq,
      dataLayer,
    });
    expect(fbq).not.toHaveBeenCalled();
    expect(dataLayer).toEqual([{ event: "form_error", error_type: "server" }]);
    expect(trackCampaignEvent("cta_click", {}, {})).toBe(true);
    expect(trackCampaignEvent("cta_click", {}, undefined)).toBe(false);
  });

  test("REQ-1209 the lead is counted once per event id: a second call sends nothing anywhere", () => {
    const store: Record<string, string> = {};
    const w = {
      gtag: jest.fn(),
      fbq: jest.fn(),
      dataLayer: [] as unknown[],
      localStorage: {
        getItem: (k: string) => store[k] ?? null,
        setItem: (k: string, v: string) => void (store[k] = v),
      },
    };
    expect(
      trackCampaignEvent("lead", { form_id: "monster-assist" }, w, {}, {
        eventId: "lead:abc12345",
      }),
    ).toBe(true);
    expect(
      trackCampaignEvent("lead", { form_id: "monster-assist" }, w, {}, {
        eventId: "lead:abc12345",
      }),
    ).toBe(false);
    expect(w.fbq).toHaveBeenCalledTimes(1);
    expect(w.fbq).toHaveBeenCalledWith(
      "track",
      "Lead",
      { form_id: "monster-assist" },
      { eventID: "lead:abc12345" },
    );
    expect(w.gtag).toHaveBeenCalledTimes(1);
    expect(w.gtag).toHaveBeenCalledWith("event", "generate_lead", {
      form_id: "monster-assist",
      event_id: "lead:abc12345",
    });
    expect(w.dataLayer).toEqual([{
      event: "generate_lead",
      form_id: "monster-assist",
      event_id: "lead:abc12345",
    }]);
    // a lead without an id is never sent: it could not be deduplicated
    expect(trackCampaignEvent("lead", {}, w)).toBe(false);
    expect(w.fbq).toHaveBeenCalledTimes(1);
  });

  test("REQ-1209 a video's progress: each quarter once, as it is crossed", () => {
    expect(videoMilestones(0, 10)).toEqual([]);
    expect(videoMilestones(10, 26)).toEqual([25]);
    expect(videoMilestones(26, 80)).toEqual([50, 75]);
    expect(videoMilestones(80, 100)).toEqual([]);
    expect(videoMilestones(0, 100)).toEqual([25, 50, 75]);
  });

  test("REQ-1209 the page mounts the tracker and marks its buttons; the form reports its start, its steps, a failure and — only after the server said ok — the lead", () => {
    const src = read(PAGE);
    expect(src).toMatch(/<CampaignTracker/);
    expect(src).toMatch(/data-ev-loc="header"/);
    expect(src).toMatch(/data-ev-loc="sticky_bar"/);
    expect(src).toMatch(/data-ev-loc="pricing"/);
    expect(exists(TRACKER)).toBe(true);
    const lead = read(LEAD);
    expect(lead).toMatch(/"form_start"/);
    expect(lead).toMatch(/"form_step"/);
    expect(lead).toMatch(/"form_error"/);
    // the lead is reported inside the branch the server's ok opens, and nowhere else
    const ok = lead.slice(lead.indexOf("if (res.ok) {"));
    const okBranch = ok.slice(0, ok.indexOf("} else if"));
    expect(okBranch).toMatch(/"lead"/);
    expect(lead.replace(okBranch, "")).not.toMatch(/track\(\s*"lead"/);
  });
});

describe("REQ-1210 the campaign's UTM parameters ride with the lead", () => {
  test("REQ-1210 the six UTM parameters and the click ids are read off a URL; anything else is ignored", () => {
    expect(
      attributionFromSearch(
        "?utm_source=facebook&utm_medium=paid_social&utm_campaign=Monster%20Assist%20ES&utm_content=carousel_1&utm_term=contratistas&utm_id=123&fbclid=IwAR0abc&lang=es&ad=cumple",
      ),
    ).toEqual({
      utm_source: "facebook",
      utm_medium: "paid_social",
      utm_campaign: "Monster Assist ES",
      utm_content: "carousel_1",
      utm_term: "contratistas",
      utm_id: "123",
      fbclid: "IwAR0abc",
    });
    expect(attributionFromSearch("?lang=es")).toBeUndefined();
    expect(attributionFromSearch("")).toBeUndefined();
  });

  test("REQ-1210 a posted value is read leniently: markup and control characters dropped, long values cut, junk ignored", () => {
    expect(
      attributionOf({
        utm_source: " face<b>book\n ",
        utm_campaign: "x".repeat(500),
        utm_medium: 7,
        other: "y",
      }),
    ).toEqual({ utm_source: "facebook", utm_campaign: "x".repeat(100) });
    expect(attributionOf(null)).toBeUndefined();
    expect(attributionOf("utm_source=x")).toBeUndefined();
    expect(attributionOf({ utm_source: "   " })).toBeUndefined();
  });

  test("REQ-1210 the lead's origin carries it: the page, the ad and the campaign, into the CRM's lead source", () => {
    const origin = leadOriginOf({
      page: PATH,
      utm: {
        utm_source: "facebook",
        utm_medium: "paid_social",
        utm_campaign: "assist_es_dec",
        utm_content: "video_1",
        fbclid: "IwAR0abc",
      },
    });
    expect(origin).toEqual({
      page: PATH,
      utm: {
        utm_source: "facebook",
        utm_medium: "paid_social",
        utm_campaign: "assist_es_dec",
        utm_content: "video_1",
        fbclid: "IwAR0abc",
      },
    });
    // the page's label is what it always was; the campaign has its own
    expect(leadOriginLabel(origin)).toBe(PATH);
    expect(attributionLabel(origin?.utm)).toBe(
      "utm_source=facebook, utm_medium=paid_social, utm_campaign=assist_es_dec, utm_content=video_1",
    );
    expect(leadSourceFor("documonster.com", origin)).toBe(
      "documonster.com · /try-monster-assist · utm_source=facebook, utm_medium=paid_social, utm_campaign=assist_es_dec, utm_content=video_1",
    );
  });

  test("REQ-1210 a visit without UTM parameters is a lead like any other: the origin is the page alone", () => {
    expect(leadOriginOf({ page: PATH })).toEqual({ page: PATH });
    expect(leadOriginOf({ page: PATH, utm: {} })).toEqual({ page: PATH });
    expect(leadOriginOf({ page: PATH, utm: "junk" })).toEqual({ page: PATH });
    expect(leadSourceFor("documonster.com", { page: PATH })).toBe(
      "documonster.com · /try-monster-assist",
    );
    expect(attributionLabel(undefined)).toBe("");
  });

  test("REQ-1210 the browser's side: what the visit was tagged with, kept for the visit, else what the URL says now", () => {
    expect(
      leadOriginHere({ pathname: PATH, search: "?utm_source=ig&ad=uno" }),
    ).toEqual({ page: PATH, ad: "uno", utm: { utm_source: "ig" } });
    // the visitor went to a policy and came back on a bare link: the stored campaign still rides
    expect(
      leadOriginHere({ pathname: PATH, search: "" }, {
        utm_source: "facebook",
        utm_campaign: "c1",
      }),
    ).toEqual({
      page: PATH,
      utm: { utm_source: "facebook", utm_campaign: "c1" },
    });
    expect(leadOriginHere({ pathname: PATH, search: "" })).toEqual({
      page: PATH,
    });
  });

  test("REQ-1210 the page captures it on arrival and every landing post attaches it", () => {
    expect(exists("front-end/lib/attribution.ts")).toBe(true);
    const lib = read("front-end/lib/attribution.ts");
    expect(lib).toMatch(/export function captureAttribution/);
    expect(lib).toMatch(/export function readAttribution/);
    expect(read(TRACKER)).toMatch(/captureAttribution\(/);
    expect(read("front-end/clients/landing.ts")).toMatch(/readAttribution\(\)/);
  });
});

describe("REQ-1211 the Meta Pixel on the new data set, and the Conversions API beside it", () => {
  test("REQ-1211 production runs on the new data set; the retired one is ignored even while the environment still names it", () => {
    expect(PROD_PIXEL_ID).toBe("1464713341904619");
    expect(RETIRED_PIXEL_IDS).toContain("2171074380473986");
    const real = { DENO_DEPLOY: "true" };
    expect(pixelConfig({ ...real })?.id).toBe(PROD_PIXEL_ID);
    expect(pixelConfig({ ...real, META_PIXEL_ID: "2171074380473986" })?.id)
      .toBe(PROD_PIXEL_ID);
    expect(pixelConfig({ ...real, META_PIXEL_ID: "999999999999999" })?.id)
      .toBe("999999999999999");
    expect(pixelConfig({ ...real, META_PIXEL_ID: "abc<script>" })?.id).toBe(
      PROD_PIXEL_ID,
    );
    expect(pixelConfig({ ...real })?.mode).toBe("real");
    // the gate and a dev box stay on the fake
    expect(pixelConfig({})?.mode).toBe("fake");
    expect(pixelConfig({ META_PIXEL_ID: PROD_PIXEL_ID })?.mode).toBe("fake");
  });

  test("REQ-1211 the server sends the same Lead the browser does, and the browser fires it with the id the server answered", () => {
    expect(
      exists("backend/src/communication/domain/business/meta-capi/mod.ts"),
    ).toBe(true);
    expect(exists("backend/src/communication/domain/data/meta-capi/mod.ts"))
      .toBe(true);
    const ctl = read(
      "backend/src/communication/entrypoints/demo-request-controller/mod.ts",
    );
    expect(ctl).toMatch(/this\.capi\.lead\(/);
    expect(ctl).toMatch(/eventId/);
    const lead = read(LEAD);
    expect(lead).toMatch(/res\.eventId/);
  });
});

describe("REQ-1212 Crazy Egg records the campaign's page", () => {
  test("REQ-1212 the account's own script loads on /try-monster-assist, at any width — the shell has no device gate", () => {
    expect(isCrazyEggPage(PATH)).toBe(true);
    const shell = read("front-end/routes/_app.tsx");
    expect(shell).toMatch(/<CrazyEgg path=\{url\.pathname\} \/>/);
    expect(read("front-end/components/CrazyEgg.tsx")).not.toMatch(
      /user-agent|isMobile|matchMedia/i,
    );
  });
});

describe("REQ-1213 the complete lead journey is a story of its own", () => {
  test("REQ-1213 the story file is there and names the journey's checks", () => {
    const f = "e2e/try-monster-assist/lead-journey.e2e.test.ts";
    expect(exists(f)).toBe(true);
    const src = read(f);
    for (
      const s of [
        "REQ-1213",
        "utm_source",
        "generate_lead",
        "form_error",
        "counted once",
      ]
    ) {
      expect([s, src.includes(s)]).toEqual([s, true]);
    }
  });
});

describe("REQ-1223 one visit is one PageView: an in-page link is not a second page", () => {
  const { pixelBootScript, REAL_PIXEL_LOADER, FAKE_PIXEL_LOADER, PROD_PIXEL_ID, FAKE_PIXEL_ID } = jest.requireActual(
    "../../shared/meta-pixel/pixel",
  );

  it("REQ-1223 the snippet turns off Meta's history tracking before the pixel starts, for the real loader and the fake", () => {
    for (const cfg of [{ id: PROD_PIXEL_ID, loader: REAL_PIXEL_LOADER }, { id: FAKE_PIXEL_ID, loader: FAKE_PIXEL_LOADER }]) {
      const boot: string = pixelBootScript(cfg);
      const off = boot.indexOf("fbq.disablePushState=true");
      // (REQ-1287 — the init call goes on with the browser's persistent id)
      const init = boot.indexOf(`fbq('init','${cfg.id}'`);
      const made = boot.indexOf(`'${cfg.loader}');`);
      // set on the page's fbq once the snippet has made it, and before init reads it
      expect([off > made && made > 0, init > 0 && off < init]).toEqual([true, true]);
      // still exactly one PageView of the snippet's own
      expect(boot.split("fbq('track','PageView')").length - 1).toBe(1);
    }
  });

  it("REQ-1223 no page of the site moves between pages without a full load, so nothing else relied on it", () => {
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.name === "node_modules" || e.name === "_fresh"
          ? []
          : e.isDirectory()
          ? walk(path.join(dir, e.name))
          : /\.(tsx?|js)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)
          ? [path.join(dir, e.name)]
          : []
      );
    const clientNav = ["routes", "components", "islands"].flatMap((d) => walk(path.join(ROOT, "front-end", d)))
      .filter((f) => /f-client-nav/.test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(ROOT, f));
    expect(clientNav).toEqual([]);
  });
});
