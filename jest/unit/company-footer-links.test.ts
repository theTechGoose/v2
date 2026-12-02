/**
 * REQ-1192 — Hans, on the recorded call of 2026-11-28 (21:34–23:40; asked for by Raphael on
 * 2026-12-01): "we just need to add a few pages, and you can put them into the footer so it's
 * not crowding up."
 *
 * Every public footer links /about and /our-clients: the site footer (SiteFooterView, full
 * block — /contact, the legal pages, /login …), the website "/" (its own footer, whose words the
 * client-side toggle swaps from LANDING_DICT), /landing, /landing2, /landing5 (their own
 * footers) and /landing3 + /landing4 (the shared `Footer` in Landing3Sections). The signed-in
 * app's compact footer and the customer documents' footer do NOT gain marketing links.
 */
import * as fs from "fs";
import * as path from "path";
import { COMPANY_PAGES } from "../../shared/site/company-pages";
import { LANDING_DICT } from "../../front-end/lib/landing-dict";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");

/** the <footer> … </footer> of a source, from its marker on */
function footerOf(src: string, marker: RegExp): string {
  const start = src.search(marker);
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("</footer>", start);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
}

/** the function body of a named component in SiteFooterView.tsx */
function componentOf(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThan(-1);
  const next = src.indexOf("\nfunction ", start + 1);
  const nextConst = src.indexOf("\nconst ", start + 1);
  const ends = [next, nextConst].filter((i) => i > start);
  return src.slice(start, ends.length ? Math.min(...ends) : undefined);
}

describe("REQ-1192 the footers link the two new pages", () => {
  test("REQ-1192 the labels: Sobre nosotros / About us, Nuestros clientes / Who we serve — the same words in every dictionary a footer reads", () => {
    const want = {
      es: { about: "Sobre nosotros", clients: "Nuestros clientes" },
      en: { about: "About us", clients: "Who we serve" },
    };
    for (const lang of ["es", "en"] as const) {
      const d = lang === "es" ? es : en;
      const w = want[lang];
      expect(d["aboutPage.navLabel"]).toBe(w.about);
      expect(d["ourClientsPage.navLabel"]).toBe(w.clients);
      expect([
        d["siteFooter.about"],
        d["landing2.footer.about"],
        d["landing3.footer.about"],
        d["landing5.footer.about"],
        d["promoLanding.footerAbout"],
        LANDING_DICT[lang]["footer.about"],
      ]).toEqual(Array(6).fill(w.about));
      expect([
        d["siteFooter.clients"],
        d["landing2.footer.clients"],
        d["landing3.footer.clients"],
        d["landing5.footer.clients"],
        d["promoLanding.footerClients"],
        LANDING_DICT[lang]["footer.clients"],
      ]).toEqual(Array(6).fill(w.clients));
    }
  });

  test("REQ-1192 the site footer's full block renders the two links from the one list; its words come from siteFooterCopy", () => {
    const view = read("front-end/components/SiteFooterView.tsx");
    const words = read("front-end/components/SiteFooter.tsx");
    expect(words).toMatch(/COMPANY_PAGES\.map/);
    const full = componentOf(view, "SiteFooterView");
    expect(full).toMatch(/data-site-footer-company/);
    expect(full).toMatch(/copy\.company\.map/);
    expect(full).toMatch(/data-company-link=\{l\.id\}/);
  });

  test("REQ-1192 the signed-in app's compact footer and the customer documents' footer gain no marketing link", () => {
    const view = read("front-end/components/SiteFooterView.tsx");
    for (const name of ["CompactFooter", "DocumentFooter"]) {
      const body = componentOf(view, name);
      expect([name, /company/i.test(body)]).toEqual([name, false]);
      expect(body).not.toMatch(/\/about|\/our-clients/);
    }
  });

  test("REQ-1192 every landing footer renders the two links from the one list, with its own dictionary", () => {
    const cases: [string, RegExp, RegExp][] = [
      [
        "front-end/routes/index.tsx",
        /<footer class="footer">/,
        /t\(`footer\.\$\{l\.id\}`\)|data-i18n=\{`footer\.\$\{l\.id\}`\}/,
      ],
      [
        "front-end/routes/landing.tsx",
        /<footer class="pm-footer">/,
        /PROMO_COMPANY_KEY\[l\.id\]/,
      ],
      [
        "front-end/routes/landing2.tsx",
        /<footer class="l2-footer"/,
        /t\(`footer\.\$\{l\.id\}`\)/,
      ],
      [
        "front-end/routes/landing5.tsx",
        /<footer class="l5-footer"/,
        /t\(`footer\.\$\{l\.id\}`\)/,
      ],
      [
        "front-end/components/Landing3Sections.tsx",
        /<footer class="l2-footer" data-cy="l3-footer">/,
        /t\(`footer\.\$\{l\.id\}`\)/,
      ],
    ];
    for (const [file, marker, label] of cases) {
      const footer = footerOf(read(file), marker);
      expect([file, /COMPANY_PAGES\.map/.test(footer)]).toEqual([file, true]);
      expect([file, /data-company-link=\{l\.id\}/.test(footer)]).toEqual([
        file,
        true,
      ]);
      expect([file, label.test(footer)]).toEqual([file, true]);
    }
    // /landing4 renders the shared Footer — its route is not edited for this
    expect(read("front-end/routes/landing4.tsx")).toMatch(
      /<Footer t=\{t3\} \/>/,
    );
  });

  test("REQ-1192 the paths the footers link are the two pages'", () => {
    expect(COMPANY_PAGES.map((p) => p.path)).toEqual([
      "/about",
      "/our-clients",
    ]);
    expect(COMPANY_PAGES.map((p) => p.id)).toEqual(["about", "clients"]);
  });
});
