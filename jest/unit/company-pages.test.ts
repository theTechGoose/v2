/**
 * REQ-1190 / REQ-1191 — Hans, on the recorded call of 2026-11-28 (21:34–23:40; asked for by
 * Raphael on 2026-12-01): "if we don't have an about us, we need to create an about us, and then
 * like 'our clients', and we need to talk about who our clients are — that we are working with
 * Hispanic trade business owners in America, these are all the different trades that we do.
 * Because right now Google and AI platforms aren't finding us. … we don't want to overload our
 * page with AI fake blogs … I want that basic concept: who our clients are, who our target
 * market is."
 *
 * /about ("Sobre nosotros" / "About us") and /our-clients ("Nuestros clientes" / "Who we
 * serve"): public pages like /contact (publicPageHandler: Spanish first, ?lang=en), one <h1>,
 * real <h2> sections, their own title, description, canonical, hreflang and share tags, links
 * to each other, to /contact and to the home page, no form. These pin the wiring and the words;
 * e2e/company-pages drives the rendered pages.
 */
import * as fs from "fs";
import * as path from "path";
import {
  CLIENT_TRADES,
  COMPANY_PAGES,
  companyPage,
} from "../../shared/site/company-pages";
import {
  BUSINESS_ADDRESS,
  SUPPORT_EMAIL,
  SUPPORT_PHONE_DISPLAY,
} from "../../shared/legal/contact";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");
const DICTS = { es, en };

const ABOUT = "front-end/routes/about.tsx";
const CLIENTS = "front-end/routes/our-clients.tsx";
const VIEW = "front-end/components/CompanyPage.tsx";
const CSS = "front-end/static/company.css";

/** every key of a namespace, in one language */
const keysOf = (dict: Record<string, string>, ns: string) =>
  Object.keys(dict).filter((k) => k.startsWith(`${ns}.`));

/** all the words of a page in one language, as a reader gets them */
const wordsOf = (dict: Record<string, string>, ns: string) =>
  keysOf(dict, ns).map((k) => dict[k]).join("\n");

describe("REQ-1190 / REQ-1191 the two pages exist, public, built like /contact", () => {
  test("REQ-1190 REQ-1191 the routes, the shared view and its stylesheet exist; the paths are /about and /our-clients (never /clients — the signed-in app's)", () => {
    for (const f of [ABOUT, CLIENTS, VIEW, CSS]) {
      expect([f, exists(f)]).toEqual([f, true]);
    }
    expect(COMPANY_PAGES.map((p) => [p.id, p.path])).toEqual([
      ["about", "/about"],
      ["clients", "/our-clients"],
    ]);
    expect(COMPANY_PAGES.map((p) => p.path)).not.toContain("/clients");
  });

  test("REQ-1190 REQ-1191 each route answers through publicPageHandler (Spanish first, ?lang= wins and is kept) and renders the shared view for its own page", () => {
    for (const [file, id] of [[ABOUT, "about"], [CLIENTS, "clients"]]) {
      const src = read(file);
      expect(src).toMatch(/export const handler = publicPageHandler;/);
      expect(src).toMatch(new RegExp(`<CompanyPage\\s+id="${id}"`));
      expect(src).not.toMatch(/<form|Form\b.*from "\.\.\/islands/);
    }
  });

  test("REQ-1190 REQ-1191 the view's head: the live title, the description, the canonical on the bare path, hreflang es / en / x-default, the share tags from the one tag set, a linked stylesheet (no <style> in the head)", () => {
    const src = read(VIEW);
    expect(src).toMatch(/<DocTitle/);
    expect(src).toMatch(/<meta\s+name="description"/);
    expect(src).toMatch(
      /<link\s+rel="canonical"\s+href=\{absoluteUrl\(page\.path\)\}/,
    );
    expect(src).toMatch(/hreflang="es"[\s\S]*?\?lang=es/);
    expect(src).toMatch(/hreflang="en"[\s\S]*?\?lang=en/);
    expect(src).toMatch(
      /hreflang="x-default"\s+href=\{absoluteUrl\(page\.path\)\}/,
    );
    expect(src).toMatch(/socialMetaTags\(\{/);
    expect(src).toMatch(/asset\("\/company\.css"\)/);
    expect(src).not.toMatch(/<style/);
    // REQ-1206: the footer carries on the landing page the visitor came from
    expect(src).toMatch(/<SiteFooter lang=\{lang\} from=\{back\} \/>/);
  });

  test("REQ-1190 REQ-1191 one <h1>, real <h2> sections, links to the other page, /contact and the home page; no form, no island", () => {
    const src = read(VIEW);
    expect((src.match(/<h1\b/g) ?? []).length).toBe(1);
    expect(src).toMatch(/<h2\b/);
    expect(src).toMatch(/<section\b/);
    // REQ-1206: /contact keeps naming the landing page the visitor came from; "start" is that
    // page when there is one, else the home page
    expect(src).toMatch(/href=\{withFrom\("\/contact", back\)\}/);
    expect(src).toMatch(/href=\{back \? backHref\(back, lang\) : "\/"\}/);
    expect(src).toMatch(/other\.path/);
    expect(src).not.toMatch(/<form|<input|islands\//);
  });

  test("REQ-1190 REQ-1191 the pages' words exist in both languages, the same keys", () => {
    for (const ns of ["aboutPage", "ourClientsPage"]) {
      const esKeys = keysOf(es, ns).sort();
      expect(esKeys.length).toBeGreaterThan(8);
      expect(keysOf(en, ns).sort()).toEqual(esKeys);
      for (const k of esKeys) {
        expect([k, es[k].trim().length > 0, en[k].trim().length > 0]).toEqual([
          k,
          true,
          true,
        ]);
      }
    }
    for (const p of COMPANY_PAGES) {
      expect(companyPage(p.id)).toBe(p);
    }
  });

  test("REQ-1190 REQ-1191 the titles and descriptions are their own, a search result's length, and name the pages' subject", () => {
    for (const lang of ["es", "en"] as const) {
      const d = DICTS[lang];
      const titles = [d["aboutPage.docTitle"], d["ourClientsPage.docTitle"]];
      const descs = [
        d["aboutPage.metaDescription"],
        d["ourClientsPage.metaDescription"],
      ];
      expect(new Set(titles).size).toBe(2);
      expect(new Set(descs).size).toBe(2);
      for (const t of titles) {
        expect([t, t.length <= 65]).toEqual([t, true]);
        expect(t).toMatch(/DocuMonster/);
      }
      for (const s of descs) {
        expect([s, s.length >= 110 && s.length <= 170]).toEqual([s, true]);
      }
    }
    expect(es["aboutPage.docTitle"]).toMatch(/contratistas hispanos/i);
    expect(es["ourClientsPage.docTitle"]).toMatch(/contratistas hispanos/i);
    expect(en["aboutPage.docTitle"]).toMatch(/Spanish-speaking contractors/);
    expect(en["ourClientsPage.docTitle"]).toMatch(/Hispanic contractors/);
  });
});

describe("REQ-1190 /about says what DocuMonster is, who it is for, how the team helps and how to reach it", () => {
  test("REQ-1190 the headings: Sobre nosotros / About us, then what we do, who it is for, who answers, how to start", () => {
    expect(es["aboutPage.h1"]).toBe("Sobre nosotros");
    expect(en["aboutPage.h1"]).toBe("About us");
    expect(es["aboutPage.navLabel"]).toBe("Sobre nosotros");
    expect(en["aboutPage.navLabel"]).toBe("About us");
    for (const n of [1, 2, 3, 4]) {
      expect(es[`aboutPage.s${n}.h`]).toBeTruthy();
      expect(en[`aboutPage.s${n}.h`]).toBeTruthy();
    }
  });

  test("REQ-1190 the words carry the keywords naturally: contratistas que hablan español / hispanos, negocios de oficios; Spanish-speaking / Hispanic contractors", () => {
    const esWords = wordsOf(es, "aboutPage");
    const enWords = wordsOf(en, "aboutPage");
    expect(esWords).toMatch(/contratistas que hablan español/);
    expect(esWords).toMatch(/contratistas hispanos/);
    expect(esWords).toMatch(/negocios de oficios/);
    expect(enWords).toMatch(/Spanish-speaking contractors/);
    expect(enWords).toMatch(/Hispanic contractors/);
    expect(enWords).toMatch(/trade businesses/);
  });

  test("REQ-1190 the team is the site's four, by the names the landing pages print, and the hours are the site's", () => {
    for (const lang of ["es", "en"] as const) {
      const d = DICTS[lang];
      for (const n of [1, 2, 3, 4]) {
        expect(d["aboutPage.s3.p"]).toContain(d[`landing3.team.${n}.name`]);
      }
    }
    expect(read(VIEW)).toMatch(/"landing3\.hours"/);
  });

  test("REQ-1190 the contact details come from the one source, never retyped in the words", () => {
    const src = read(VIEW);
    expect(src).toMatch(/SUPPORT_PHONE_DISPLAY/);
    expect(src).toMatch(/SUPPORT_PHONE_HREF/);
    // REQ-1274 — the address is the one link every page shares (it opens on a map: Meta's
    // FindLocation), and that link reads it from the one source
    expect(src).toMatch(/<SiteAddressLink \/>/);
    expect(read("front-end/components/SiteAddress.tsx")).toMatch(
      /\{BUSINESS_ADDRESS\}/,
    );
    expect(src).toMatch(/SUPPORT_EMAIL/);
    expect(SUPPORT_EMAIL).toBe("hello@documonster.com");
    for (const ns of ["aboutPage", "ourClientsPage"]) {
      for (const lang of ["es", "en"] as const) {
        const words = wordsOf(DICTS[lang], ns);
        expect(words).not.toContain(SUPPORT_PHONE_DISPLAY);
        expect(words).not.toContain(BUSINESS_ADDRESS);
        expect(words).not.toContain(SUPPORT_EMAIL);
      }
    }
  });
});

describe("REQ-1191 /our-clients says who the clients are and lists the trades", () => {
  test("REQ-1191 the headings: Nuestros clientes / Who we serve", () => {
    expect(es["ourClientsPage.h1"]).toBe("Nuestros clientes");
    expect(en["ourClientsPage.h1"]).toBe("Who we serve");
    expect(es["ourClientsPage.navLabel"]).toBe("Nuestros clientes");
    expect(en["ourClientsPage.navLabel"]).toBe("Who we serve");
  });

  test("REQ-1191 Hans's sentence: Hispanic owners of trade businesses in the United States", () => {
    expect(es["ourClientsPage.lead"]).toMatch(
      /dueños hispanos de negocios de oficios[\s\S]*Estados Unidos/,
    );
    expect(en["ourClientsPage.lead"]).toMatch(
      /Hispanic owners of trade and contracting businesses in the United States/,
    );
    expect(wordsOf(en, "ourClientsPage")).toMatch(/tradesmen/);
    expect(wordsOf(es, "ourClientsPage")).toMatch(
      /contratistas que hablan español/,
    );
  });

  test("REQ-1191 the trades, in the brief's order: HVAC, plumbing, electrical, mechanical, framing, painting, landscaping, cleaning, roofing, flooring, remodeling, other services — each named in both languages, rendered as a list", () => {
    expect(CLIENT_TRADES).toEqual([
      "hvac",
      "plumbing",
      "electrical",
      "mechanical",
      "framing",
      "painting",
      "landscaping",
      "cleaning",
      "roofing",
      "flooring",
      "remodeling",
      "other",
    ]);
    const enNames = CLIENT_TRADES.map((t) => en[`ourClientsPage.trade.${t}`]);
    expect(enNames.map((s) => s.split(" (")[0])).toEqual([
      "HVAC",
      "Plumbing",
      "Electrical",
      "Mechanical",
      "Framing",
      "Painting",
      "Landscaping",
      "Cleaning",
      "Roofing",
      "Flooring",
      "Remodeling",
      "Other services",
    ]);
    for (const t of CLIENT_TRADES) {
      expect(es[`ourClientsPage.trade.${t}`]).toBeTruthy();
    }
    const src = read(VIEW);
    expect(src).toMatch(/CLIENT_TRADES\.map/);
    expect(src).toMatch(/<ul[^>]*data-company-trades/);
  });
});

describe("REQ-1190 / REQ-1191 no invented facts", () => {
  test("REQ-1190 REQ-1191 no year, no count of clients, no testimonial, no award, no guarantee, no time promise, no price", () => {
    for (const ns of ["aboutPage", "ourClientsPage"]) {
      for (const lang of ["es", "en"] as const) {
        const words = wordsOf(DICTS[lang], ns);
        // no number at all: no founding year, no "500 contractors", no price, no "in 24 hours"
        expect([ns, lang, words.match(/\d/g)]).toEqual([ns, lang, null]);
        expect(words).not.toMatch(/\$/);
        expect(words).not.toMatch(
          /trusted|award|guarantee|garantiza|garantía|confían|premio|testimon|líder|leader|best|mejor|#1|número uno/i,
        );
      }
    }
  });
});
