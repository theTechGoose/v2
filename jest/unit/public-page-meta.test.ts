/**
 * REQ-1194 — Hans, on the recorded call of 2026-11-28 (21:34–23:40; asked for by Raphael on
 * 2026-12-01): "We need to have meta tags for everything, descriptions for all the pages,
 * focusing on keywords like Spanish speaking contractors, Spanish speaking tradesmen, Hispanic
 * contractors, Hispanic tradesmen. … right now Google and AI platforms aren't finding us."
 *
 * Every public page has a title, a meta description and a canonical. The pages that had them
 * keep theirs (the ad-tested landings are not touched); what was missing is filled: a
 * description on /contact and on the four policy pages. "/" and /about carry the business as
 * Organization structured data (JSON-LD), in the head only, built from the one source of the
 * contact details. e2e/company-pages reads the rendered heads (uniqueness, the JSON-LD after
 * hydration).
 */
import * as fs from "fs";
import * as path from "path";
import {
  absoluteUrl,
  jsonLdScriptBody,
  organizationJsonLd,
  SITE_ORIGIN,
} from "../../shared/quote-flow/site-meta";
import {
  BUSINESS_ADDRESS,
  BUSINESS_ADDRESS_PARTS,
  SUPPORT_EMAIL,
  SUPPORT_PHONE_E164,
} from "../../shared/legal/contact";
import { LEGAL_LINKS } from "../../shared/legal/terms";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");

/** the source that renders a public page's head: the route, or the component it hands off to */
const HEAD_SOURCE: Record<string, string> = {
  "/": "front-end/routes/index.tsx",
  "/landing": "front-end/routes/landing.tsx",
  "/landing2": "front-end/routes/landing2.tsx",
  "/landing3": "front-end/routes/landing3.tsx",
  "/landing4": "front-end/routes/landing4.tsx",
  "/landing5": "front-end/routes/landing5.tsx",
  "/contact": "front-end/routes/contact.tsx",
  "/terms": "front-end/components/LegalPage.tsx",
  "/privacy": "front-end/components/LegalPage.tsx",
  "/refund-policy": "front-end/components/LegalPage.tsx",
  "/sms-terms": "front-end/components/LegalPage.tsx",
  "/about": "front-end/components/CompanyPage.tsx",
  "/our-clients": "front-end/components/CompanyPage.tsx",
};

describe("REQ-1194 every public page has a title, a description and a canonical", () => {
  test("REQ-1194 each page's head source carries the three", () => {
    for (const [page, file] of Object.entries(HEAD_SOURCE)) {
      const src = read(file);
      expect([page, /<title>|<DocTitle/.test(src)]).toEqual([page, true]);
      expect([page, /<meta\s+name="description"/.test(src)]).toEqual([
        page,
        true,
      ]);
      expect([page, /<link\s+rel="canonical"/.test(src)]).toEqual([
        page,
        true,
      ]);
    }
  });

  test("REQ-1194 /contact's description, in both languages", () => {
    const src = read("front-end/routes/contact.tsx");
    expect(src).toMatch(
      /<meta\s+name="description"\s+content=\{tFor\(lang, "contactPage\.metaDescription"\)\}/,
    );
    for (const d of [es, en]) {
      expect(d["contactPage.metaDescription"].length).toBeGreaterThan(80);
      expect(d["contactPage.metaDescription"].length).toBeLessThanOrEqual(170);
    }
  });

  test("REQ-1194 each policy page's own description, in both languages, all different", () => {
    const src = read("front-end/components/LegalPage.tsx");
    expect(src).toMatch(
      /<meta\s+name="description"\s+content=\{tFor\(lang, `legalPage\.metaDescription\.\$\{id\}`\)\}/,
    );
    for (const d of [es, en]) {
      const descs = LEGAL_LINKS.map((l) =>
        d[`legalPage.metaDescription.${l.id}`]
      );
      for (const s of descs) {
        expect([s, typeof s === "string" && s.length > 80 && s.length <= 170])
          .toEqual([s, true]);
      }
      expect(new Set(descs).size).toBe(LEGAL_LINKS.length);
    }
  });
});

describe("REQ-1194 Organization structured data on / and /about", () => {
  const org = organizationJsonLd() as Record<string, unknown> & {
    contactPoint: Record<string, unknown>[];
    address: Record<string, string>;
  };

  test("REQ-1194 name, url, logo, the support line, the address, Spanish and English, the United States", () => {
    expect(org["@context"]).toBe("https://schema.org");
    expect(org["@type"]).toBe("Organization");
    expect(org.name).toBe("DocuMonster");
    expect(org.legalName).toBe("Paperwork Monster Inc.");
    expect(org.url).toBe(`${SITE_ORIGIN}/`);
    expect(org.logo).toBe(absoluteUrl("/logo.png"));
    expect(fs.existsSync(path.join(ROOT, "front-end/static/logo.png"))).toBe(
      true,
    );
    expect(org.email).toBe(SUPPORT_EMAIL);
    expect(org.knowsLanguage).toEqual(["es", "en"]);
    expect(org.areaServed).toEqual({ "@type": "Country", name: "US" });
    expect(org.contactPoint).toEqual([
      {
        "@type": "ContactPoint",
        telephone: SUPPORT_PHONE_E164,
        contactType: "customer support",
        email: SUPPORT_EMAIL,
        areaServed: "US",
        availableLanguage: ["es", "en"],
      },
    ]);
    expect(org.address).toEqual({
      "@type": "PostalAddress",
      streetAddress: "4505 Socastee Blvd",
      addressLocality: "Myrtle Beach",
      addressRegion: "SC",
      postalCode: "29588",
      addressCountry: "US",
    });
  });

  test("REQ-1194 the address parts are the one address, not a second copy", () => {
    const p = BUSINESS_ADDRESS_PARTS;
    expect(`${p.street}, ${p.city}, ${p.region} ${p.postalCode}`).toBe(
      BUSINESS_ADDRESS,
    );
  });

  test("REQ-1194 the script body is JSON a parser reads back, with no way to close the script early", () => {
    const body = jsonLdScriptBody({ a: "</script><b>" });
    expect(body).not.toMatch(/</);
    expect(JSON.parse(body)).toEqual({ a: "</script><b>" });
  });

  test("REQ-1194 / and /about put it in the head; the landing pages under test and /our-clients do not", () => {
    const index = read("front-end/routes/index.tsx");
    const head = index.slice(index.indexOf("<Head>"), index.indexOf("</Head>"));
    expect(head).toMatch(/type="application\/ld\+json"/);
    expect(head).toMatch(/jsonLdScriptBody\(organizationJsonLd\(\)\)/);
    const view = read("front-end/components/CompanyPage.tsx");
    const vhead = view.slice(view.indexOf("<Head>"), view.indexOf("</Head>"));
    expect(vhead).toMatch(/page\.id === "about"/);
    expect(vhead).toMatch(/type="application\/ld\+json"/);
    for (
      const f of ["landing", "landing2", "landing3", "landing4", "landing5"]
    ) {
      expect([f, /ld\+json/.test(read(`front-end/routes/${f}.tsx`))]).toEqual([
        f,
        false,
      ]);
    }
  });
});
