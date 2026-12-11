/**
 * REQ-081 — Raphael, 2026-10-16: "take this mock … make it real at /landing2 and make sure all
 * aspects of the page are working." REQ-088/089/090 — Raphael, 2026-10-18: "this is the newest
 * itteration of landing2 can you update it?" — the v3 mock (documonster-landing, approved Oct 18).
 * REQ-092/093 — Raphael, 2026-10-19, on the shipped page: "the call us button on the bottom is
 * broken it should scroll us to call us, the 1-855 button to call does not pick up the phone app
 * or facetime etc..." and "big jobs plan or bids needs 10px of padding." REQ-094 — Raphael,
 * 2026-10-19, on that worktree: "go through this with a fine tooth comb." — the audit of the whole
 * page, and what it found. REQ-095 — "go through the landing page with a fine tooth comb again.
 * find any issues, fix them" — the second pass. REQ-096 — "run the fine tooth comb again" — the
 * third.
 *
 * "Real" means the page reads the site's one sources instead of carrying copies the mock had
 * inline: the plans and their prices (shared/quote-flow/pricing-plans.ts, P-08), the support
 * phone and the address (shared/legal/contact.ts, REQ-044), the four policy links
 * (shared/legal/terms.ts, REQ-076), both languages from the dictionaries (lang/*.json), the
 * Meta Pixel on it as on the other two websites (REQ-080), and no link into a hard-coded host —
 * the mock's "https://documonster.com/login" is the app's own /login. The images the mock ships
 * are tracked files under front-end/static (REQ-075): the monster, and now Art and Ben.
 */
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { isPixelPage } from "../../shared/meta-pixel/pixel";
import { planById, planFeatures, PUBLIC_PLANS } from "../../shared/quote-flow/pricing-plans";
import { LANDING_DICT } from "../../front-end/lib/landing-dict";
import {
  DEMO_DAY_COUNT,
  DEMO_DAY_WINDOW,
  DEMO_TIMES,
  demoMonthRange,
  demoTimeLabel,
  upcomingDemoDays,
} from "../../shared/demo-booking/mod";
import { OG_IMAGE } from "../../shared/quote-flow/site-meta";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const tracked = (rel: string) =>
  execSync(`git ls-files ${rel}`, { cwd: ROOT }).toString().trim() === rel;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");

const PAGE = "front-end/routes/landing2.tsx";
const CSS = "front-end/static/landing2.css";
const ISLANDS = [
  "front-end/islands/Landing2Signup.tsx",
  "front-end/islands/Landing2Demo.tsx",
];
const SOURCES = [PAGE, ...ISLANDS];
const CARD_PLANS = PUBLIC_PLANS.filter((p) => !p.custom);
const LINE_PLANS = PUBLIC_PLANS.filter((p) => p.custom);

describe("REQ-081 /landing2 is wired to the site's one sources", () => {
  test("the route, its islands, its stylesheet and its images exist and are tracked", () => {
    for (const f of SOURCES) expect(exists(f)).toBe(true);
    expect(exists(CSS)).toBe(true);
    // REQ-075: an image a page references is a tracked file — the monster, Art and Ben (REQ-088)
    for (const img of ["documonster-monstruo-comiendo-papeleo.png", "documonster-equipo-art.jpg", "documonster-equipo-ben.jpg"]) {
      expect([img, tracked(`front-end/static/${img}`)]).toEqual([img, true]);
      expect(read(PAGE)).toMatch(new RegExp(`/${img.replace(".", "\\.")}`));
    }
    expect(read(PAGE)).toMatch(/\/landing2\.css/);
  });

  test("the plans are the one plan list — PUBLIC_PLANS — never a copy of names, prices or features; the custom plan is the call-us line", () => {
    const src = read(PAGE);
    expect(src).toMatch(/PUBLIC_PLANS/);
    expect(src).toMatch(/pricing-plans\.ts/);
    // no price typed by hand on the page
    for (const p of PUBLIC_PLANS) {
      if (!p.custom) {
        expect(src).not.toMatch(
          new RegExp(`"\\$${Math.round(p.priceCents / 100)}"`),
        );
      }
    }
    for (const src2 of SOURCES.map(read)) {
      expect(src2).not.toMatch(/Facturas ilimitadas|Unlimited invoices/);
    }
    // REQ-088: the cards and a line — the line names the custom plan from the list, not by hand;
    // REQ-119: three cards — Monster Assist+ is hidden from the site
    expect(src).toMatch(/data-cy="l2-projects"/);
    expect(src).not.toMatch(/Monster Projects/);
    expect(CARD_PLANS.map((p) => p.id)).toEqual(["free", "monster", "assist"]);
    expect(LINE_PLANS.map((p) => p.id)).toEqual(["projects"]);
  });

  test("the phone, the address and the policy links come from their shared modules; no hard-coded host", () => {
    const src = read(PAGE);
    expect(src).toMatch(/SUPPORT_PHONE_HREF/);
    expect(src).toMatch(/SUPPORT_PHONE_DISPLAY/);
    // REQ-1274 — the address is the one link every page shares (it opens on a map: Meta's
    // FindLocation), and that link reads it from the one source
    expect(src).toMatch(/<SiteAddressLink \/>/);
    expect(read("front-end/components/SiteAddress.tsx")).toMatch(/\{BUSINESS_ADDRESS\}/);
    expect(src).toMatch(/LEGAL_LINKS/);
    expect(src).toMatch(/data-legal-link/);
    for (const s of SOURCES.map(read)) {
      expect(s).not.toMatch(/855-362-8666|18553628666/);
      expect(s).not.toMatch(/https?:\/\/(www\.)?documonster\.com\//);
      expect(s).not.toMatch(/4505 Socastee/);
    }
  });

  test("every dictionary key the page and its islands read exists in BOTH languages, the two languages differ, and no landing2 key goes unread", () => {
    const page = read(PAGE);
    const keys = new Set<string>();
    // t("key") and t("key", { vars }) on the page — `t` prefixes "landing2."
    for (const m of page.matchAll(/\bt\("([A-Za-z0-9_.]+)"[,)]/g)) {
      keys.add(`landing2.${m[1]}`);
    }
    // the label lists handed to the islands: pick([ "a", "b", … ] as const)
    for (const block of page.matchAll(/pick\(\s*\[([\s\S]*?)\]\s*as const/g)) {
      for (const m of block[1].matchAll(/"([A-Za-z0-9_.]+)"/g)) {
        keys.add(`landing2.${m[1]}`);
      }
    }
    // the families the page enumerates by number or id (REQ-088: headline-only outcomes, no photo
    // key — the photos are files — four FAQ points, cards for the priced plans only)
    for (const n of [1, 2, 3]) keys.add(`landing2.outcome.${n}.title`);
    for (const n of [1, 2]) {
      for (const part of ["name", "role", "line"]) {
        keys.add(`landing2.team.${n}.${part}`);
      }
    }
    for (const n of [1, 2, 3, 4]) keys.add(`landing2.faqPoint.${n}`);
    for (const n of [1, 2, 3, 4]) {
      for (const part of ["q", "a"]) keys.add(`landing2.faq.${n}.${part}`);
    }
    for (const p of CARD_PLANS) {
      for (const part of ["sub", "cta"]) {
        keys.add(`landing2.plan.${p.id}.${part}`);
      }
    }
    // REQ-1192: and the two company pages' links (about, clients)
    for (const id of ["terms", "refunds", "privacy", "sms", "about", "clients"]) {
      keys.add(`landing2.footer.${id}`);
    }
    expect(keys.size).toBeGreaterThan(80);
    const missing = [...keys].filter((k) => !(k in en) || !(k in es));
    expect(missing).toEqual([]);
    // the two languages are two languages (a few labels are the same on purpose: names, a title)
    const same = [...keys].filter((k) =>
      en[k] === es[k] && /[a-z]{4}/.test(en[k])
    );
    expect(same.length).toBeLessThan(keys.size / 10);
    // no landing2 key sits in a dictionary unread
    const unread = Object.keys(en).filter((k) =>
      k.startsWith("landing2.") && !keys.has(k)
    );
    expect(unread).toEqual([]);
    expect(Object.keys(es).filter((k) => k.startsWith("landing2."))).toEqual(
      Object.keys(en).filter((k) => k.startsWith("landing2.")),
    );
  });

  test("the pixel loads on /landing2 as on the other two websites, and the app shell treats it as Spanish-first", () => {
    expect(isPixelPage("/landing2")).toBe(true);
    expect(isPixelPage("/landing2/")).toBe(true);
    // REQ-1189: the shell reads a landing page from the one rule (shared/landing-pages), no list
    expect(read("front-end/routes/_app.tsx")).toMatch(
      /const spanishFirst = isLandingPage\(url\.pathname\)/,
    );
    expect(
      /^\/landing\d*$/.test("/landing2"),
    ).toBe(true);
  });

  test("the signup island sends the code, confirms it against the real verify endpoint and fires the Lead once; the demo island posts the booking", () => {
    const signup = read(ISLANDS[0]);
    expect(signup).toMatch(/landingClient\.sendOtp/);
    expect(signup).toMatch(/verifyClient\.verifyOtp/);
    expect(signup).toMatch(/leadEvent/);
    expect(signup).toMatch(/firePixelEvent/);
    const demo = read(ISLANDS[1]);
    expect(demo).toMatch(/landingClient\.requestDemo/);
    expect(read("front-end/clients/landing.ts")).toMatch(/"\/demo-request"/);
  });

  test("the sitemap lists /landing2 next to the other websites", () => {
    expect(read("front-end/static/sitemap.xml")).toContain(
      "<loc>https://documonster.com/landing2</loc>",
    );
  });
});

/**
 * REQ-088/089/090 — the v3 mock: WhatsApp is nowhere on the page, the team's hours are 8 to 8, the
 * two consent boxes open ticked (REQ-097) and gate what they guard, and the demo posts the new booking
 * (a call with just a cell, or a day and a window) with the consent on it.
 */
describe("REQ-088 the v3 landing reads as the mock", () => {
  test("WhatsApp is nowhere on the page, its islands or its stylesheet", () => {
    for (const s of [...SOURCES, CSS].map(read)) {
      expect(s).not.toMatch(/wa\.me|whatsapp/i);
    }
    expect(read(PAGE)).not.toMatch(/SUPPORT_PHONE_E164/); // the WhatsApp line was its one use
  });

  test("the team answers 8 AM – 8 PM in both languages, and Art and Ben are named with their photos", () => {
    expect(es["landing2.hours"]).toMatch(/8 AM – 8 PM/);
    expect(en["landing2.hours"]).toMatch(/8 AM – 8 PM/);
    expect(es["landing2.team.1.name"]).toBe("Art");
    expect(es["landing2.team.2.name"]).toBe("Ben");
    expect(en["landing2.team.1.role"]).toBe("Monster Success Specialist");
    const page = read(PAGE);
    expect(page).toMatch(/documonster-equipo-art\.jpg/);
    expect(page).toMatch(/documonster-equipo-ben\.jpg/);
    expect(page).not.toMatch(/team\.\$\{n\}\.photo|\.photo\b/);
  });

  test("the sticky bar and the final CTA are start / call / demo — no email button, no WhatsApp", () => {
    const page = read(PAGE);
    const sticky =
      /data-cy="l2-stickybar"[\s\S]*?<\/div>\s*<\/div>/.exec(page)?.[0] ?? "";
    expect(sticky).toMatch(/#empezar/);
    expect(sticky).toMatch(/href="#llamanos"/); // REQ-092: Call us scrolls to the call-us section
    expect(sticky).not.toMatch(/SUPPORT_PHONE_HREF/);
    expect((sticky.match(/<a\b/g) ?? []).length).toBe(2);
    const final =
      /data-cy="l2-final"[\s\S]*?data-cy="l2-footer"/.exec(page)?.[0] ?? "";
    expect((final.match(/<a\b/g) ?? []).length).toBe(3);
    expect(final).toMatch(/href="#llamanos"/); // REQ-092
    expect(final).not.toMatch(/SUPPORT_PHONE_HREF/);
    expect(final).not.toMatch(/EMAIL_HREF|mailto/);
    expect(page).not.toMatch(/emailUs/);
  });
});

describe("REQ-089 the signup card's consent box", () => {
  test("starts ticked (REQ-097), is wired to the SMS terms, and the code waits for it", () => {
    const signup = read(ISLANDS[0]);
    expect(signup).toMatch(/const \[consent, setConsent\] = useState\(true\)/);
    const box = /<input[^>]*id="reg-consent"[\s\S]*?\/>/.exec(signup)?.[0] ??
      "";
    expect(box).toMatch(/type="checkbox"/);
    expect(box).toMatch(/checked=\{consent\}/);
    expect(box).not.toMatch(/checked(=\{true\}|=""|\s)/);
    expect(signup).toMatch(/if \(!consent\)[\s\S]*?labels\.errConsent/);
    // the terms link is the shared SMS-terms path, handed in by the route
    expect(read(PAGE)).toMatch(/smsTermsPath=\{/);
    expect(read(PAGE)).toMatch(/LEGAL_LINKS\.find\(\(l\) => l\.id === "sms"\)/);
    // the ¿Prefieres hablar? row dials the support line, handed in by the route
    expect(read(PAGE)).toMatch(/phoneHref=\{SUPPORT_PHONE_HREF\}/);
    expect(signup).toMatch(/preferTalk/);
    for (
      const k of [
        "landing2.consentA",
        "landing2.consentTerms",
        "landing2.errConsent",
        "landing2.preferTalk",
      ]
    ) {
      expect([k, k in es && k in en]).toEqual([k, true]);
    }
    // REQ-081's trust row and sub-line are gone with the mock
    for (
      const k of [
        "landing2.tr1",
        "landing2.regSubA",
        "landing2.orTalk",
        "landing2.whatsapp",
      ]
    ) {
      expect([k, k in es]).toEqual([k, false]);
    }
  });
});

describe("REQ-108 the demo card books a specific day and time", () => {
  test("the shared model: five days a page from tomorrow (REQ-102/105), and the times — 8:00 AM to 7:30 PM Eastern every half hour, twenty-four of them; the windows are gone", () => {
    expect(DEMO_DAY_COUNT).toBe(5);
    expect(DEMO_TIMES.length).toBe(24);
    expect(DEMO_TIMES[0]).toEqual({ id: "08:00", label: "8:00 AM" });
    expect(DEMO_TIMES[23]).toEqual({ id: "19:30", label: "7:30 PM" });
    expect(demoTimeLabel("10:30", "en")).toBe("10:30 AM (Eastern)");
    expect(demoTimeLabel("10:30", "es")).toBe("10:30 AM (hora del Este)");
  });

  test("the island is one form — the day strip, a time to pick, the name, the cell and the email, every one collected — Book My Demo; the call with just a cell is gone; the consent box starts ticked (REQ-097) and still gates it", () => {
    const demo = read(ISLANDS[1]);
    expect(demo).toMatch(/const \[consent, setConsent\] = useState\(true\)/);
    expect(demo).toMatch(/if \(!consent\)[\s\S]*?labels\.errConsent/);
    expect(demo).toMatch(/data-cy="l2-time"/);
    expect(demo).toMatch(/if \(!mail\) return setErr\(labels\.errEmailReq\)/);
    expect(demo).toMatch(/consent: true/);
    // REQ-117 — the morning/afternoon windows stay gone; the call with just a cell is back (its own test below)
    expect(demo).not.toMatch(/slots|DemoSlot|pickSlot/);
    const client = read("front-end/clients/landing.ts");
    expect(client).toMatch(/time: string;/);
    expect(client).not.toMatch(/slot/);
    // the route hands the days and the times from the one shared model
    const page = read(PAGE);
    expect(page).toMatch(/upcomingDemoDays\(lang\)/);
    expect(page).toMatch(/times=\{DEMO_TIMES\}/);
    expect(page).not.toMatch(/DEMO_SLOTS|"pickSlot"/);
  });

  test("the card's words are the checklist's, in both languages, and the button is Book My Demo", () => {
    expect(en["landing2.demoEyebrow"]).toBe("15-minute demo");
    expect(en["landing2.demoH"]).toBe("Want to see it first? Pick a day and time to book your demo.");
    expect(en["landing2.demoSub"]).toBe("Enter your name, phone number, and email, then select ‘Book My Demo.’");
    expect(en["landing2.submitDemo"]).toBe("Book My Demo");
    expect(es["landing2.demoEyebrow"]).toBe("Demo de 15 minutos");
    expect(es["landing2.demoH"]).toBe("¿Quieres verlo primero? Elige un día y una hora para agendar tu demo.");
    expect(es["landing2.demoSub"]).toBe("Pon tu nombre, tu celular y tu correo, y toca ‘Agendar mi demo’.");
    expect(es["landing2.submitDemo"]).toBe("Agendar mi demo");
    // the morning/afternoon window's name stays gone; Call me and its two links are back (REQ-117)
    for (const k of ["landing2.pickSlot"]) {
      expect([k, k in en, k in es]).toEqual([k, false, false]);
    }
    for (const k of ["landing2.pickTime", "landing2.errEmailReq"]) {
      expect([k, k in en && k in es]).toEqual([k, true]);
    }
  });
});

describe("REQ-092 the bottom Llámanos scrolls to the call-us section; the 1-855 buttons are plain tel: links", () => {
  test("the team section is the call-us anchor, and both bottom Call us buttons point at it", () => {
    const page = read(PAGE);
    const team = /<div[^>]*data-cy="l2-team"[^>]*>/.exec(page)?.[0] ?? "";
    expect(team).toMatch(/\bid="llamanos"/);
    expect((page.match(/\bid="llamanos"/g) ?? []).length).toBe(1);
    const sticky =
      /data-cy="l2-stickybar"[\s\S]*?<\/div>\s*<\/div>/.exec(page)?.[0] ?? "";
    const final =
      /data-cy="l2-final"[\s\S]*?data-cy="l2-footer"/.exec(page)?.[0] ?? "";
    for (const block of [sticky, final]) {
      const call = /<a\b[^>]*l2-btn--dark[^>]*>/.exec(block)?.[0] ?? "";
      expect(call).toMatch(/href="#llamanos"/);
      expect(call).not.toMatch(/SUPPORT_PHONE_HREF|tel:/);
    }
  });

  test("every 1-855 button is the shared tel: href with nothing in the way — the browser's dialer gets the number untouched", () => {
    const contact = read("shared/legal/contact.ts");
    expect(contact).toMatch(/export const SUPPORT_PHONE_E164 = "\+1\d{10}"/);
    expect(contact).toMatch(
      /export const SUPPORT_PHONE_HREF = `tel:\$\{SUPPORT_PHONE_E164\}`/,
    );
    const page = read(PAGE);
    const phones = page.match(/<a\b[^>]*href=\{SUPPORT_PHONE_HREF\}[^>]*>/g) ??
      [];
    expect(phones.length).toBe(4); // the nav, the team's button, the Projects line, the footer
    for (const a of phones) expect(a).not.toMatch(/onClick|target=|download/);
    const signup = read(ISLANDS[0]);
    const row = /<a\b[^>]*href=\{phoneHref\}[^>]*>/.exec(signup)?.[0] ?? "";
    expect(row).not.toBe("");
    expect(row).not.toMatch(/onClick|target=|download/);
    for (const s of SOURCES.map(read)) expect(s).not.toMatch(/href="tel:/);
  });
});

describe("REQ-093 the Big jobs, plans or bids line has 10px of padding", () => {
  test("the stylesheet gives the Projects line 10px of padding on every side, and no margin the page's paragraph reset would eat", () => {
    const css = read(CSS);
    const rule = /\.l2-plans__note \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/padding: 10px;/);
    expect(rule).not.toMatch(/margin/);
    // the paragraph reset (REQ-094: :where-scoped, so a class's own margin applies — the line
    // keeps padding, not a margin, because 10px of padding is what was asked)
    expect(css).toMatch(/\.l2 :where\(p\) \{\s*margin: 0;\s*\}/);
  });
});

/**
 * REQ-094 — "go through this with a fine tooth comb." What the audit of the shipped page found and
 * fixed: the paragraph reset ate two of the mock's margins (the plan blurbs, the plans subtitle);
 * the hero's 118% monster image widened the page on a tablet (a sideways scroll at 761–860px); the
 * share image every landing's og:image names, /og-card.png, was a 404 — never tracked; and the
 * signup's phone field carried `required`, so an empty Empezar gratis got the browser's tooltip in
 * the browser's language instead of the page's own message.
 */
describe("REQ-094 the fine-tooth comb — what the audit of the shipped page found", () => {
  test("the paragraph reset is :where-scoped, so a class's own margin applies: the plan blurbs and the plans subtitle keep the mock's spacing", () => {
    const css = read(CSS);
    expect(css).toMatch(/\.l2 :where\(p\) \{\s*margin: 0;\s*\}/);
    expect(css).not.toMatch(/\.l2 p \{/);
    const planSub = /\.l2-plan__sub \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(planSub).toMatch(/margin: -4px 0 4px;/);
    const plansSub = /\.l2-plans__sub \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(plansSub).toMatch(/margin-top: 6px;/);
  });

  test("the hero clips sideways overflow: the monster's oversized image cannot widen the page on a tablet", () => {
    const css = read(CSS);
    const hero = /\.l2-hero \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(hero).toMatch(/overflow-x: clip;/);
  });

  test("the share image every landing's og:image names is a tracked PNG of the size the tags declare, 1200×630", () => {
    const rel = `front-end/static${OG_IMAGE.path}`;
    expect([rel, tracked(rel)]).toEqual([rel, true]);
    const buf = fs.readFileSync(path.join(ROOT, rel));
    expect(buf.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect([buf.readUInt32BE(16), buf.readUInt32BE(20)]).toEqual([
      OG_IMAGE.width,
      OG_IMAGE.height,
    ]);
    expect([OG_IMAGE.width, OG_IMAGE.height]).toEqual([1200, 630]);
  });

  test("the signup's phone field carries no `required`: an empty send is answered by the page's own message, in the page's language", () => {
    const signup = read(ISLANDS[0]);
    const input = /<input[^>]*id="reg-phone"[\s\S]*?\/>/.exec(signup)?.[0] ??
      "";
    expect(input).not.toBe("");
    expect(input).not.toMatch(/\brequired\b/);
    expect(signup).toMatch(/labels\.errPhone/);
  });
});

/**
 * REQ-095 — "go through the landing page with a fine tooth comb again. find any issues, fix them."
 * The second pass: the page had no landmarks (every section a <div>; a screen reader had no header,
 * main or footer to jump to) and the brand's #top sat on the hero, below the nav; the head named
 * no hreflang alternates for the two language variants of one URL and gave the browser no early
 * word of the font host; the footer's year was typed into the dictionaries; the demo's window
 * group had no name where the day group has one; the hero's English note was unmarked on the
 * Spanish page; on a tablet the 58px headline ran to five lines in a 369px column; the footer's
 * policy links were 20px tap targets.
 */
describe("REQ-095 the second comb — landmarks, the head's language links, the year, the window group's name, the tablet headline, the footer's targets", () => {
  test("the page has its landmarks: the nav is a <header>, the sections a <main>, the footer a <footer>, and #top is the page itself", () => {
    const page = read(PAGE);
    expect(page).toMatch(/<header class="l2-nav" data-cy="l2-nav">/);
    expect(page).toMatch(/<main>/);
    expect(page).toMatch(/<footer class="l2-footer" data-cy="l2-footer">/);
    expect(page).toMatch(/<div class="l2" id="top">/);
    expect(page).not.toMatch(/id="top" class="l2-hero"/);
    expect((page.match(/\bid="top"/g) ?? []).length).toBe(1);
  });

  test("the head names the two language variants and a default for search engines, and warms the font host", () => {
    const page = read(PAGE);
    for (const l of ["es", "en"]) {
      expect(page).toMatch(
        new RegExp(
          `<link\\s+rel="alternate"\\s+hreflang="${l}"\\s+href=\\{absoluteUrl\\("/landing2\\?lang=${l}"\\)\\}`,
        ),
      );
    }
    expect(page).toMatch(
      /<link\s+rel="alternate"\s+hreflang="x-default"\s+href=\{absoluteUrl\("\/landing2"\)\}/,
    );
    expect(page).toMatch(
      /rel="preconnect"\s+href="https:\/\/fonts\.googleapis\.com"/,
    );
    expect(page).toMatch(
      /rel="preconnect"\s+href="https:\/\/fonts\.gstatic\.com"\s+crossorigin="anonymous"/,
    );
  });

  test("the footer's year is the clock's, in both languages", () => {
    expect(es["landing2.copyright"]).toBe("© {year} DocuMonster");
    expect(en["landing2.copyright"]).toBe("© {year} DocuMonster");
    const page = read(PAGE);
    expect(page).toMatch(/const year = new Date\(\)\.getFullYear\(\);/);
    expect(page).toMatch(/t\("copyright", \{ year \}\)/);
  });

  test("the demo's time field is named, in both languages, and the island reads the name (REQ-108: the window group it replaced)", () => {
    expect(es["landing2.pickTime"]).toBeTruthy();
    expect(en["landing2.pickTime"]).toBeTruthy();
    expect(es["landing2.pickTime"]).not.toBe(en["landing2.pickTime"]);
    const demo = read(ISLANDS[1]);
    expect(demo).toMatch(/<label class="l2-lbl" for="f-time">\{labels\.pickTime\}<\/label>/);
    expect(demo).toMatch(/pickTime: string;/);
    expect(read(PAGE)).toMatch(/"pickTime",/);
  });

  test("the hero note's English lines are marked English on the Spanish page (REQ-096 moved the mark off the note's Spanish label)", () => {
    expect(read(PAGE)).toMatch(/<div class="l2-note__quote" lang="en">/);
    expect(read(PAGE)).toMatch(/<div class="l2-note__signed" lang="en">/);
  });

  test("on a tablet the headlines scale between the phone's and the desktop's sizes", () => {
    const css = read(CSS);
    const tablet =
      /@media \(min-width: 761px\) and \(max-width: 1023px\) \{([\s\S]*?)\n\}/
        .exec(
          css,
        )?.[1] ?? "";
    expect(tablet).toMatch(/\.l2-h1 \{\s*font-size: clamp\(40px, 5vw, 48px\);/);
    expect(tablet).toMatch(/\.l2-h2 \{\s*font-size: clamp\(32px, 4vw, 36px\);/);
  });

  test("the footer's policy links are tap targets of at least 24px", () => {
    const css = read(CSS);
    const rule = /\.l2-footer__legal a \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toMatch(/display: inline-flex;/);
    expect(rule).toMatch(/align-items: center;/);
    expect(rule).toMatch(/min-height: 24px;/);
  });
});

/**
 * REQ-096 — "run the fine tooth comb again." The third pass: the stylesheet's link bypassed Fresh's
 * cache-busting (prod serves a plain static URL as no-store, so every view re-downloaded it, while
 * a busted one is immutable for a year); REQ-095's lang="en" sat on the whole hero note, Spanish
 * label included; the team's English role was unmarked; the signup card's title and the demo's
 * thanks were styled divs, invisible to a heading list; the language toggle's name said
 * "Idioma / Language" instead of where it goes.
 */
describe("REQ-096 the third comb — the stylesheet is cache-busted, the English lines are marked and nothing else, the cards' titles are headings, the toggle says where it goes", () => {
  test("the stylesheet link goes through Fresh's asset(), so a returning visitor's browser keeps it until the build changes and never keeps a stale one", () => {
    const page = read(PAGE);
    expect(page).toMatch(/import \{ asset, Head \} from "fresh\/runtime";/);
    expect(page).toMatch(
      /<link rel="stylesheet" href=\{asset\("\/landing2\.css"\)\} \/>/,
    );
  });

  test("lang=\"en\" marks the hero note's English lines and the team's English role — not the note's Spanish label", () => {
    const page = read(PAGE);
    expect(page).not.toMatch(/l2-note--got" lang="en"/);
    expect(page).toMatch(/<div class="l2-note__quote" lang="en">/);
    expect(page).toMatch(/<div class="l2-note__signed" lang="en">/);
    expect(page).toMatch(/<div class="l2-member__role" lang="en">/);
  });

  test("the signup card's title and the demo's thanks are headings, not styled divs", () => {
    const signup = read(ISLANDS[0]);
    expect((signup.match(/<h2 class="l2-signup__h">/g) ?? []).length).toBe(2);
    expect(signup).not.toMatch(/<div class="l2-signup__h">/);
    const demo = read(ISLANDS[1]);
    expect(demo).toMatch(/<h3 class="l2-h l2-thanks__h">/);
    expect(demo).not.toMatch(/<div class="l2-h l2-thanks__h">/);
  });

  test("the language toggle's name says where it goes, in both languages", () => {
    expect(es["landing2.langAria"]).toBe("Cambiar a inglés");
    expect(en["landing2.langAria"]).toBe("Switch to Spanish");
  });
});

/**
 * REQ-097 — Raphael, 2026-10-20: "all the 'Al tocar Empezar aceptas recibir textos de DocuMonster.
 * La frecuencia varía. Pueden aplicar tarifas. Responde STOP para cancelar. Términos' checkboxes
 * should be ticked." — every consent box on /landing2 opens ticked: the signup card's and the demo's.
 */
describe("REQ-097 every consent box on /landing2 is ticked when the page opens", () => {
  test("the signup's and the demo's boxes start ticked, stay a live checkbox the person can untick, and still hold the code and the call once unticked", () => {
    for (const island of ISLANDS) {
      const src = read(island);
      expect([
        island,
        /const \[consent, setConsent\] = useState\(true\)/.test(src),
      ]).toEqual([island, true]);
      expect([island, /setConsent\] = useState\(false\)/.test(src)]).toEqual([
        island,
        false,
      ]);
      const box = /<input[^>]*id="(?:reg|demo)-consent"[\s\S]*?\/>/.exec(src)
        ?.[0] ?? "";
      expect([island, box]).toEqual([
        island,
        expect.stringMatching(/type="checkbox"/),
      ]);
      // bound to the state, never a hard-coded attribute, and the person can untick it
      expect(box).toMatch(/checked=\{consent\}/);
      expect(box).not.toMatch(/checked(=\{true\}|=""|\s)/);
      expect(box).toMatch(/onChange=/);
      expect(src).toMatch(/if \(!consent\)[\s\S]*?labels\.errConsent/);
    }
  });
});

/**
 * REQ-102 — Raphael, 2026-10-20: "calendar days need to slide so that i can pick more than 5 days
 * out. arrow for good ux that is clickable." The demo's day picker offers every day the backend
 * accepts, five at a time, an arrow at each end sliding it a page; the pick survives the slide.
 */
describe("REQ-102 the demo's day picker slides — every day the backend accepts, five at a time, by arrow", () => {
  test("the shared model offers every day the backend accepts — DEMO_DAY_WINDOW from tomorrow, Eastern, consecutive — in whole pages of five, and the range names the month or the two months on view", () => {
    expect(DEMO_DAY_WINDOW).toBe(90);
    expect(DEMO_DAY_WINDOW % DEMO_DAY_COUNT).toBe(0); // the last page is a full one
    const days = upcomingDemoDays("en", new Date("2026-10-18T15:00:00Z"));
    expect(days.length).toBe(DEMO_DAY_WINDOW);
    expect(days[0].iso).toBe("2026-10-19");
    for (let i = 1; i < days.length; i++) {
      expect([i, days[i].iso]).toEqual([
        i,
        new Date(Date.parse(days[0].iso) + i * 86_400_000).toISOString().slice(
          0,
          10,
        ),
      ]);
    }
    expect(days[days.length - 1].iso).toBe("2027-01-16");
    // an Eastern evening is still today there: the first day offered is Eastern tomorrow
    expect(upcomingDemoDays("en", new Date("2026-10-19T02:00:00Z"))[0].iso)
      .toBe(
        "2026-10-19",
      );
    expect(demoMonthRange(days.slice(0, 5))).toBe("Oct");
    expect(demoMonthRange(days.slice(10, 15))).toBe("Oct – Nov"); // Oct 29 – Nov 2
    expect(
      demoMonthRange(
        upcomingDemoDays("es", new Date("2026-10-18T15:00:00Z")).slice(10, 15),
      ),
    ).toBe("Oct – Nov");
    expect(demoMonthRange([])).toBe("");
  });

  test("the backend's window is the shared constant, never its own number — the page offers exactly the days the backend takes", () => {
    const src = read(
      "backend/src/communication/domain/business/demo-request/mod.ts",
    );
    expect(src).toMatch(/DEMO_DAY_WINDOW/);
    expect(src).not.toMatch(/const WINDOW_DAYS = \d+/);
  });

  test("the island shows a page of DEMO_DAY_COUNT between two arrows named from the dictionaries, keeps the pick by its index across pages, and names the month(s) on view beside the label", () => {
    const demo = read(ISLANDS[1]);
    expect(demo).toMatch(/DEMO_DAY_COUNT/);
    expect(demo).toMatch(/data-cy="l2-days-prev"/);
    expect(demo).toMatch(/data-cy="l2-days-next"/);
    expect(demo).toMatch(/aria-label=\{labels\.prevDays\}/);
    expect(demo).toMatch(/aria-label=\{labels\.nextDays\}/);
    // REQ-105: the strip scrolls — the arrows go off at the first day on view and at a view of the last five
    expect(demo).toMatch(/disabled=\{first === 0\}/);
    expect(demo).toMatch(/disabled=\{first >= days\.length - DEMO_DAY_COUNT\}/);
    expect(demo).toMatch(/demoMonthRange\(shown\)/);
    expect(demo).toMatch(/data-cy="l2-days-range"/);
    expect(demo).toMatch(/prevDays: string;/);
    expect(demo).toMatch(/nextDays: string;/);
    // the pick is the day's index in the whole list, so it outlives the page on view (REQ-105: every day is in the row)
    expect(demo).toMatch(/days\.map\(\(d, i\) =>/);
    expect(demo).toMatch(/aria-pressed=\{i === day\}/);
    const page = read(PAGE);
    expect(page).toMatch(/"prevDays",/);
    expect(page).toMatch(/"nextDays",/);
    for (const k of ["landing2.prevDays", "landing2.nextDays"]) {
      expect([k, k in es && k in en]).toEqual([k, true]);
      expect([k, es[k] === en[k]]).toEqual([k, false]);
    }
    expect(es["landing2.prevDays"]).toBe("Días anteriores");
    expect(es["landing2.nextDays"]).toBe("Más días");
  });

  test("the stylesheet: the arrows are 36px targets the strip's height that read as buttons, the strip slides in 200 ms and stands still under reduced motion, and on a phone the arrows narrow so five days still fit", () => {
    const css = read(CSS);
    const strip = /\.l2-demo__strip \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(strip).toMatch(/grid-template-columns: 36px minmax\(0, 1fr\) 36px;/);
    expect(strip).toMatch(/align-items: stretch;/);
    const arrow = /\.l2-arrow \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(arrow).toMatch(/min-width: 36px;/);
    expect(arrow).toMatch(/cursor: pointer;/);
    expect(css).toMatch(/\.l2-arrow:disabled \{[^}]*opacity/);
    // REQ-105 amended the motion: the strip is a scroller the arrows scroll smoothly; the keyframe slide is gone
    expect(css).not.toMatch(/l2-slide-next|l2-slide-prev|l2-demo__days--/);
    const view = /\.l2-demo__view \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(view).toMatch(/scroll-behavior: smooth;/);
    const calm =
      /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css)
        ?.[1] ?? "";
    // the block stills every .l2 animation and plain-scrolls the strip — no second rule for it
    expect(calm).toMatch(/\.l2 \*,[\s\S]*?animation: none !important;/);
    expect(calm).toMatch(/scroll-behavior: auto !important;/);
    expect(calm).not.toMatch(/l2-demo__days/);
    const phone =
      /@media \(max-width: 760px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ??
        "";
    expect(phone).toMatch(
      /\.l2-demo__strip \{\s*grid-template-columns: 32px minmax\(0, 1fr\) 32px;/,
    );
  });
});

/**
 * REQ-120 — Raphael, 2026-10-23: "okay now on /landing2 can you please remove the logic that
 * changes the onboarding, everything just ends up on the plan picker onboarding page and they pick
 * the plan there." A button into the signup card names no plan (REQ-104's `data-plan` is gone);
 * the card keeps none and posts the phone and the code alone; the plan is picked in the wizard
 * (welcome-steps.test.ts).
 */
describe("REQ-120 no button on /landing2 names a plan: the card posts the phone and the code alone", () => {
  test("REQ-120 the four buttons into the card carry no plan; the plan cards keep their id on the card, never on the button", () => {
    const page = read(PAGE);
    const anchors = page.match(/<a[^>]*href="#empezar"[^>]*>/g) ?? [];
    expect(anchors.length).toBe(4);
    for (const a of anchors) expect(a).not.toMatch(/data-plan/);
    expect(page).not.toMatch(/data-plan="free"/);
    expect(page).toMatch(/data-cy="l2-plan"\s*data-plan=\{p\.id\}/);
  });

  test("REQ-120 the island keeps no plan, follows no click, shows none on the card, and posts the phone and the code alone", () => {
    const island = read("front-end/islands/Landing2Signup.tsx");
    expect(island).not.toMatch(/data-plan|setPlan|closest\(|addEventListener\("click"/);
    expect(island).toMatch(
      /verifyClient\.verifyOtp\(\{\s*phoneNumber: toE164\(phone\),\s*code: digits,\s*\}\)/,
    );
    const client = read("front-end/clients/verify.ts");
    expect(client).not.toMatch(/\bplan\b/);
  });
});

/**
 * REQ-107 — Raphael, 2026-10-20, on the shipped /landing2: "if you click start on the $99 it jumps
 * you to start free even though you ask, just change the text to get started." The $99 card's Sign
 * up opened the signup card titled "Start free in 30 seconds" with a "Start free" button (REQ-104
 * made it sign up for Monster, but it still said free). The card's title, button and consent line
 * say Get started / Empezar now, in both languages; the buttons INTO the card keep their own
 * words (the nav's and the Monster Free card's Start free, the paid cards' Sign up).
 */
describe("REQ-107 the signup card says Get started, not Start free", () => {
  test("REQ-107 the card's heading, button and consent line name no free in either language", () => {
    expect(en["landing2.regH"]).toBe("Get started in 30 seconds");
    expect(en["landing2.sendCode"]).toBe("Get started");
    expect(en["landing2.consentA"]).toMatch(/^By tapping Get started you agree/);
    expect(es["landing2.regH"]).toBe("Empieza en 30 segundos");
    expect(es["landing2.sendCode"]).toBe("Empezar");
    expect(es["landing2.consentA"]).toMatch(/^Al tocar Empezar aceptas/);
    for (const k of ["landing2.regH", "landing2.sendCode", "landing2.consentA"]) {
      expect([k, /free/i.test(en[k])]).toEqual([k, false]);
      expect([k, /gratis/i.test(es[k])]).toEqual([k, false]);
    }
    // the island renders those three as its title, its button and its consent line
    const island = read("front-end/islands/Landing2Signup.tsx");
    expect(island).toMatch(/<h2 class="l2-signup__h">\{labels\.regH\}<\/h2>/);
    expect(island).toMatch(/\{busy \? labels\.sending : labels\.sendCode\}/);
    expect(island).toMatch(/\{labels\.consentA\}/);
    // and the consent box beside that line is a tap target clear of REQ-344's 24px floor (it was 18px)
    expect(read("front-end/static/landing2.css")).toMatch(/\.l2-consent input \{\s*width: 26px;\s*height: 26px;/);
  });

  test("REQ-107 the buttons into the card keep their own words: Start free where it is free, Sign up on the paid cards", () => {
    expect(en["landing2.navCta"]).toBe("Start free");
    expect(en["landing2.plan.free.cta"]).toBe("Start free");
    expect(en["landing2.plan.monster.cta"]).toBe("Sign up");
    expect(en["landing2.plan.assist.cta"]).toBe("Sign up");
    expect(es["landing2.plan.monster.cta"]).toBe("Registrarme");
  });

  // REQ-118 — Raphael, 2026-10-22: "add another tier called monster assist + 399"; REQ-119 — Raphael,
  // 2026-10-23: "the monster assist + is a hidden item that can only be shown in the settings upgrade
  // panel not on the onboarding panel."
  test("REQ-119 Monster Assist+ is not a card on /landing2: three cards from the list, no line or button for it in either dictionary, no look by its id, and the plans grid is the three columns of .l2-three", () => {
    expect(CARD_PLANS.map((p) => p.id)).toEqual(["free", "monster", "assist"]);
    for (const d of [en, es]) {
      expect(d["landing2.plan.assist-plus.sub"]).toBeUndefined();
      expect(d["landing2.plan.assist-plus.cta"]).toBeUndefined();
      expect(Object.keys(d).filter((k) => k.startsWith("landing2.plan."))).toEqual(
        expect.arrayContaining(["landing2.plan.free.sub", "landing2.plan.monster.sub", "landing2.plan.assist.sub"]),
      );
    }
    expect(read(PAGE)).not.toMatch(/assist-plus/);
    expect(read(PAGE)).not.toMatch(/Assist\+/);
    const plans = /\.l2-three--plans \{([^}]*)\}/.exec(read(CSS))?.[1] ?? "";
    expect(plans).not.toMatch(/grid-template-columns/);
    expect(read(CSS)).toMatch(/\.l2-three \{\s*display: grid;\s*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  });
});

/**
 * REQ-105 — Raphael, 2026-10-20, on the pinned /landing2: "why cant i click and drag the calendar
 * on mobile? the expierence on mobile leds itself better to that." — "do it." — and on the first
 * cut, which held five days and flipped the page on the release: "the boxes should render smoothly
 * as you scroll, these fucking boxes dont render until you release". The strip is a scroller now:
 * every day in one row, five to the view's width, snapping to a day; a finger scrolls it natively,
 * the boxes moving under it; the arrows scroll it a page from wherever it stands; a mouse drags it
 * (front-end/lib/day-strip.ts holds the arithmetic, day-strip.test.ts proves it).
 */
describe("REQ-105 the demo's day strip scrolls under the finger — every day in one row, five to the width, snapping to a day", () => {
  test("the island renders every day in the row, reads the first day on view from the scroll, pages the arrows five from where the strip stands, drags under a mouse, and never picks the day a drag started on", () => {
    const demo = read(ISLANDS[1]);
    const imported =
      /import \{([^}]*)\} from "\.\.\/lib\/day-strip\.ts";/.exec(demo)?.[1] ??
        "";
    for (const name of ["firstOnView", "isDrag", "nearestStop", "pageTarget"]) {
      expect([name, imported.includes(name)]).toEqual([name, true]);
    }
    // the first cut's paging is gone with it (REQ-281)
    expect(demo).not.toMatch(
      /lib\/swipe\.ts|swipeDir|followOffset|slide\(|setPage|setSlid|l2-demo__days--/,
    );
    expect(demo).toMatch(/import \{ useRef, useState \} from "preact\/hooks";/);
    expect(demo).toMatch(/days\.map\(\(d, i\) =>/);
    // the view — the clipped cell between the arrows — is the scroller and carries the handlers
    const view =
      /<div\s+ref=\{viewRef\}\s+class=\{`l2-demo__view[\s\S]*?>/.exec(
        demo,
      )?.[0] ?? "";
    expect(view).toMatch(/onScroll=\{track\}/);
    expect(view).toMatch(/onPointerDown=\{grab\}/);
    expect(view).toMatch(/onPointerMove=\{follow\}/);
    expect(view).toMatch(/onPointerUp=\{release\}/);
    expect(view).toMatch(/onPointerCancel=\{release\}/);
    expect(view).toMatch(/onClickCapture=\{swallowClick\}/);
    // the first day on view is read off the scroll; the arrows send the strip five on from where it stands (or from where the last arrow sent it, while that scroll still runs)
    expect(demo).toMatch(
      /setFirst\(firstOnView\(el\.scrollLeft, stepOf\(el\)\)\)/,
    );
    expect(demo).toMatch(/disabled=\{first === 0\}/);
    expect(demo).toMatch(/disabled=\{first >= days\.length - DEMO_DAY_COUNT\}/);
    expect(demo).toMatch(
      /pageTarget\(\s*aim\.current \?\? first,\s*dir,\s*DEMO_DAY_COUNT,\s*days\.length,?\s*\)/,
    );
    expect(demo).toMatch(/el\.scrollTo\(\{ left: target \* stepOf\(el\) \}\)/);
    // a mouse drags the view directly while held — snapping off — and it settles on the nearest day when let go; a finger is the browser's own scroll, untouched
    expect(demo).toMatch(
      /if \(e\.pointerType !== "mouse" \|\| e\.button !== 0\) return;/,
    );
    expect(demo).toMatch(/setPointerCapture\(e\.pointerId\)/);
    expect(demo).toMatch(/el\.scrollLeft = t\.left - \(e\.clientX - t\.x\);/);
    expect(demo).toMatch(/l2-demo__view--held/);
    expect(demo).toMatch(
      /el\.scrollTo\(\{\s*left: nearestStop\(el\.scrollLeft, stepOf\(el\)\),\s*behavior: calm\(\),\s*\}\)/,
    );
    // a drag is not a tap: the click after one is swallowed once; a tap's click picks
    // the pointer is taken once the mouse has moved past the slack — never on the press, which would retarget a plain click away from its day
    expect(demo).toMatch(
      /if \(!t\.moved && isDrag\(dx, 0\)\) \{\s*t\.moved = true;\s*el\.setPointerCapture\(e\.pointerId\);/,
    );
    expect(demo).not.toMatch(
      /swallow\.current = false;\s*touch\.current = \{[^}]*\};\s*el\.setPointerCapture/,
    );
    expect(demo).toMatch(/swallow\.current = t\.moved;/);
    expect(demo).toMatch(
      /function swallowClick\(e: MouseEvent\) \{\s*if \(!swallow\.current\) return;\s*swallow\.current = false;\s*e\.stopPropagation\(\);\s*e\.preventDefault\(\);/,
    );
  });

  test("the stylesheet: the view is a horizontal scroller that snaps to a day and hides its bar, the row holds every day five to the width, a day is a snap stop, a held view snaps not, and reduced motion scrolls plainly", () => {
    const css = read(CSS);
    const view = /\.l2-demo__view \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(view).toMatch(/overflow-x: auto;/);
    expect(view).toMatch(/overflow-y: hidden;/);
    expect(view).toMatch(/scroll-snap-type: x mandatory;/);
    expect(view).toMatch(/scroll-padding: 3px;/); // the focus-ring padding, so a stop is a day's edge
    expect(view).toMatch(/scroll-behavior: smooth;/);
    expect(view).toMatch(/scrollbar-width: none;/);
    expect(view).toMatch(/overscroll-behavior-x: contain;/);
    expect(view).toMatch(/user-select: none;/);
    expect(view).not.toMatch(/touch-action|overflow: hidden|transition/);
    expect(css).toMatch(
      /\.l2-demo__view::-webkit-scrollbar \{\s*display: none;\s*\}/,
    );
    expect(css).toMatch(
      /\.l2-demo__view--held \{[^}]*scroll-snap-type: none;[^}]*\}/,
    );
    expect(css).toMatch(
      /\.l2-demo__view--held \{[^}]*scroll-behavior: auto;[^}]*\}/,
    );
    const days = /\.l2-demo__days \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(days).toMatch(/grid-auto-flow: column;/);
    expect(days).toMatch(
      /grid-auto-columns: calc\(\(100% - 4 \* 8px\) \/ 5\);/,
    );
    expect(days).not.toMatch(/grid-template-columns|transition|animation/);
    const day = /\.l2-day \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(day).toMatch(/scroll-snap-align: start;/);
    const phone =
      /@media \(max-width: 760px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ??
        "";
    expect(phone).toMatch(
      /\.l2-demo__days \{\s*gap: 6px;\s*grid-auto-columns: calc\(\(100% - 4 \* 6px\) \/ 5\);/,
    );
    const calm =
      /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(css)
        ?.[1] ?? "";
    expect(calm).toMatch(/scroll-behavior: auto !important;/);
  });
});

/**
 * REQ-109 — Raphael, 2026-10-21, the launch checklist: "Update Monster Free inclusions. Use the
 * following wording, with each item on its own line: Unlimited invoices · Up to five quotes and
 * contracts a month · Spanish and English output. Make sure the introduction, plan comparison, and
 * signup messaging are consistent. Monster Free is free forever."
 */
describe("REQ-109 Monster Free's inclusions are the three lines, free forever", () => {
  test("the shared plan lists exactly the three lines, each its own feature, in both languages, and its blurb says free forever", () => {
    // REQ-733 (cycle 5): the three lead the list, word for word; what every plan has follows them
    expect(planFeatures("free", "en").slice(0, 3)).toEqual([
      "Unlimited invoices",
      "Up to five quotes a month", // REQ-778 (dv1 d8) amends REQ-109: "The free plan limit is five quotes."
      "Spanish and English output",
    ]);
    expect(planFeatures("free", "es").slice(0, 3)).toEqual([
      "Facturas ilimitadas",
      "Hasta cinco cotizaciones al mes",
      "Documentos en español y en inglés",
    ]);
    expect(planById("free").blurb).toBe("Unlimited invoices. Up to five quotes a month. Spanish and English output. Free forever.");
  });

  test("the introduction, the plan cards and the signup messaging agree: the landing dictionary's free blurb is the plan's, /landing2's free card says forever and renders the plan's own lines", () => {
    expect(LANDING_DICT.en["price.t1.blurb"]).toBe(planById("free").blurb);
    expect(LANDING_DICT.es["price.t1.blurb"]).toBe("Facturas ilimitadas. Hasta cinco cotizaciones al mes. Documentos en español y en inglés. Gratis para siempre.");
    expect(en["landing2.plan.free.sub"]).toMatch(/Monster Free forever/);
    expect(es["landing2.plan.free.sub"]).toMatch(/Monster Free para siempre/);
    expect(read(PAGE)).toMatch(/\{p\.features\.map\(\(f\) => \(/);
  });
});

/**
 * REQ-110 — Raphael, 2026-10-21, the launch checklist: "Update 'One message. Three documents.'
 * Show a quote, contract, and invoice that visitors can click through. Use R Hernandez
 * consistently across all three previews so it is clear they belong to the same example. Keep the
 * presentation simple and make all three document types easy to see."
 */
describe("REQ-110 One message. Three documents.", () => {
  test("the proof band hosts the documents island: a quote, a contract and an invoice for R. Hernández, each a tab, the quote first, the same job on all three", () => {
    const page = read(PAGE);
    expect(page).toMatch(/<Landing2Docs\s/);
    expect(page).not.toMatch(/class="l2-card l2-quote" lang="en"/);
    const docs = read("front-end/islands/Landing2Docs.tsx");
    expect(docs).toMatch(/const TABS: readonly DocId\[\] = \["quote", "contract", "invoice"\];/);
    expect(docs).toMatch(/data-cy="l2-doc-tab"[\s\S]{0,80}data-doc=\{id\}/);
    for (const id of ["quote", "contract", "invoice"]) {
      expect(docs).toMatch(new RegExp(`data-cy="l2-doc" data-doc="${id}"`));
    }
    expect(docs).toMatch(/role="tablist"/);
    expect(docs).toMatch(/useState<DocId>\("quote"\)/);
    // one customer, one job, one reference — named once and rendered on all three
    expect(docs).toMatch(/const CUSTOMER = "R\. Hernández";/);
    expect(docs).toMatch(/const REF = "PM-2641";/);
    expect((docs.match(/\{CUSTOMER\}/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect((docs.match(/#\{REF\}/g) ?? []).length).toBe(3);
    for (const k of ["landing2.doc.quote", "landing2.doc.contract", "landing2.doc.invoice"]) {
      expect([k, k in en && k in es]).toEqual([k, true]);
    }
  });
});

/**
 * REQ-115 — Raphael, 2026-10-21, on the pinned /landing2 after booking the demo: "how do i see the
 * phone number entry on the demo i should be able to just go back and forth". The "Done!" card
 * replaced the form with nothing to press: the only way back to the entries was a reload. The
 * thanks card carries a way back now, and the form returns with the day, the time, the name, the
 * cell and the email as typed.
 */
describe("REQ-115 the demo's Done! card goes back to the form", () => {
  test("REQ-115 the way back is in both dictionaries, the route hands it to the island, and the island renders it on the thanks card — a tap target — returning to the form with the entries kept", () => {
    expect(en["landing2.thanksBack"]).toBe("← Back to the form");
    expect(es["landing2.thanksBack"]).toBe("← Volver al formulario");
    expect(read(PAGE)).toMatch(/"thanksNoText",\s*"thanksBack",/);
    const demo = read(ISLANDS[1]);
    expect(demo).toMatch(/thanksBack: string;/);
    expect(demo).toMatch(/data-cy="l2-demo-back"[\s\S]{0,120}onClick=\{\(\) => setSent\(null\)\}/);
    expect(demo).toMatch(/\{labels\.thanksBack\}/);
    // the control lives on the thanks card, before the form in the source: it exists only once the booking is in
    const done = demo.indexOf('data-cy="l2-demo-done"');
    const back = demo.indexOf('data-cy="l2-demo-back"');
    const form = demo.indexOf('data-cy="l2-demo-form"');
    expect(done > 0 && done < back && back < form).toBe(true);
    // the entries are state the thanks card never clears: going back shows them as typed
    expect(demo).not.toMatch(/setName\(""\)|setPhone\(""\)|setEmail\(""\)/);
    // a tap target clear of REQ-344's 24px floor
    expect(read(CSS)).toMatch(/\.l2-thanks__back \{[^}]*min-height: 24px;/);
  });
});

/**
 * REQ-117 — Raphael, 2026-10-21, on the pinned /landing2: "no where is the fucking component that
 * was there before?" and "well no its not booking only, call me should be there but clicking the
 * button then implements what we asked for." REQ-108 took "replace the current callback wording"
 * for "remove the callback" and deleted REQ-090's Call me. It is back, first on the card as it
 * was: just the cell and Call me; "I would rather pick a day and time to book my demo →" opens
 * the booking the checklist asked for; "← Just call me" comes back; the cell rides both ways.
 * The cross-links of REQ-116 — a misreading of "phone entry" — are gone.
 */
describe("REQ-117 Call me is back, first on the card, and the two views move between each other freely", () => {
  test("REQ-117 the island opens on Call me, books a call with mode call, switches to the booking and back; the route hands the three strings; the words are the old ones in both languages", () => {
    const demo = read(ISLANDS[1]);
    expect(demo).toMatch(/useState<View>\("quick"\)/);
    expect(demo).toMatch(/data-cy="l2-demo-call"/);
    expect(demo).toMatch(/id="demo-phone"/);
    expect(demo).toMatch(/data-cy="l2-pick-time"[\s\S]{0,160}setView\("pick"\)/);
    expect(demo).toMatch(/data-cy="l2-quick-mode"[\s\S]{0,160}setView\("quick"\)/);
    expect(demo).toMatch(/mode: "call",\s*name: "",\s*phone: e164,\s*email: "",\s*day: "",\s*time: "",/);
    expect(demo).toMatch(/mode: "demo",/);
    for (const k of ["callMe", "pickTimeLink", "quickLink"]) expect(demo).toMatch(new RegExp(`${k}: string;`));
    expect(read(PAGE)).toMatch(/"callMe",\s*"pickTimeLink",\s*"quickLink",/);
    // REQ-1172 added a third booking beside the two: /landing4's Monster Assist demo request
    expect(read("front-end/clients/landing.ts")).toMatch(/mode: "demo" \| "call" \| "assist";/);
    expect(en["landing2.callMe"]).toBe("Call me");
    expect(en["landing2.pickTimeLink"]).toBe("I would rather pick a day and time to book my demo →");
    expect(en["landing2.quickLink"]).toBe("← Just call me");
    expect(es["landing2.callMe"]).toBe("Llámenme");
    expect(es["landing2.pickTimeLink"]).toBe("Mejor elijo día y hora para mi demo →");
    expect(es["landing2.quickLink"]).toBe("← Solo llámenme");
    // the row the quick form lays its cell and its button on
    expect(read(CSS)).toMatch(/\.l2-demo__row \{/);
  });

  test("REQ-117 the cross-links of REQ-116 are gone: no Get started now → on the demo card, no Book a demo → on the sign-up card, no strings for them", () => {
    for (const k of ["landing2.demoToSignup", "landing2.toDemo"]) {
      expect(en[k]).toBeUndefined();
      expect(es[k]).toBeUndefined();
    }
    expect(read(PAGE)).not.toMatch(/l2-to-signup|demoToSignup|"toDemo"/);
    expect(read(ISLANDS[0])).not.toMatch(/l2-to-demo|toDemo/);
    expect(read(CSS)).not.toMatch(/\.l2-cross/);
  });
});
