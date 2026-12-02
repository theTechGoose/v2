/**
 * REQ-1190..1195 — Hans, on the recorded call of 2026-11-28 (21:34–23:40; asked for by Raphael
 * on 2026-12-01): "I need a site map for our website. And then I need you to do some SEO related
 * stuff … rename every image. We need to have meta tags for everything, descriptions for all the
 * pages … if we don't have an about us, we need to create an about us, and then like 'our
 * clients' … you can put them into the footer so it's not crowding up."
 *
 * The rendered site, read as a visitor and as a crawler reads it: /about and /our-clients in
 * Spanish and English on a phone and a laptop; the two links in every public footer (and not in
 * the app's or the documents'); every sitemap path answering; every public page's title,
 * description and canonical — each page's own; the Organization JSON-LD in the head of / and
 * /about after hydration; the renamed photos loading under their new names.
 *
 * Pages: front-end/routes/about.tsx, our-clients.tsx → components/CompanyPage.tsx
 * (static/company.css); the footers (components/SiteFooterView.tsx, routes/index.tsx,
 * landing*.tsx, components/Landing3Sections.tsx); static/sitemap.xml, robots.txt.
 */
import { story, type StoryTools } from "#shots";

const ORIGIN = "https://documonster.com";
const PHONE = { width: 390, height: 844 };
const LAPTOP = { width: 1280, height: 720 };

type Page = StoryTools["page"];
type Expect = StoryTools["expect"];

/** expect.eq compares by identity: arrays and objects are compared as JSON */
const same = (expect: Expect, a: unknown, b: unknown, msg: string) =>
  expect.eq(JSON.stringify(a), JSON.stringify(b), msg);

/** the head as a crawler reads it, and the page's shape, in one read */
const headOf = (page: Page) =>
  page.evaluate(() => {
    const attr = (sel: string, a: string) =>
      document.head.querySelector(sel)?.getAttribute(a) ?? null;
    return {
      title: document.title,
      lang: document.documentElement.lang,
      description: attr('meta[name="description"]', "content"),
      canonical: attr('link[rel="canonical"]', "href"),
      hreflang: Object.fromEntries(
        [...document.head.querySelectorAll('link[rel="alternate"][hreflang]')]
          .map((l) => [l.getAttribute("hreflang"), l.getAttribute("href")]),
      ),
      ogUrl: attr('meta[property="og:url"]', "content"),
      ogTitle: attr('meta[property="og:title"]', "content"),
      twitter: attr('meta[name="twitter:card"]', "content"),
      jsonLd: [
        ...document.head.querySelectorAll('script[type="application/ld+json"]'),
      ].map((s) => s.textContent ?? ""),
      h1: [...document.querySelectorAll("h1")].map((h) =>
        (h.textContent ?? "").trim()
      ),
      h2: [...document.querySelectorAll("main h2")].map((h) =>
        (h.textContent ?? "").trim()
      ),
      forms: document.querySelectorAll("main form, main input").length,
      overflow: document.documentElement.scrollWidth - innerWidth,
      links: [...document.querySelectorAll("main a[href]")].map((a) =>
        a.getAttribute("href")
      ),
    };
  });

/** every <img> of the page has loaded (scrolls each into view first: some are lazy) */
async function imagesLoaded(page: Page, sel: string) {
  return await page.evaluate(async (s: string) => {
    const imgs = [...document.querySelectorAll<HTMLImageElement>(s)];
    for (const img of imgs) {
      img.loading = "eager";
      img.scrollIntoView();
      if (!img.complete) {
        await new Promise((r) => {
          img.addEventListener("load", r, { once: true });
          img.addEventListener("error", r, { once: true });
          setTimeout(r, 8000);
        });
      }
    }
    return imgs.map((i) => ({
      src: new URL(i.src).pathname,
      ok: i.naturalWidth > 0,
      alt: i.alt,
    }));
  }, sel);
}

async function checkCompanyPage(
  page: Page,
  expect: Expect,
  o: {
    path: string;
    other: string;
    lang: "es" | "en";
    h1: string;
    titleHas: string;
    see: string[];
  },
) {
  for (const size of [PHONE, LAPTOP]) {
    await page.setViewportSize(size);
    await page.goto(`${o.path}?lang=${o.lang}`);
    await page.waitForLoadState("load");
    const h = await headOf(page);
    const at = `${o.path}?lang=${o.lang} at ${size.width}`;
    same(expect, h.lang, o.lang, `${at}: <html lang>`);
    same(expect, h.h1, [o.h1], `${at}: one <h1>`);
    expect(h.h2.length >= 3, `${at}: real <h2> sections (${h.h2.join(" | ")})`);
    expect(h.title.includes(o.titleHas), `${at}: the title (${h.title})`);
    expect(
      (h.description ?? "").length > 100,
      `${at}: a description (${h.description})`,
    );
    same(expect, h.canonical, `${ORIGIN}${o.path}`, `${at}: canonical`);
    same(expect, h.hreflang, {
      es: `${ORIGIN}${o.path}?lang=es`,
      en: `${ORIGIN}${o.path}?lang=en`,
      "x-default": `${ORIGIN}${o.path}`,
    }, `${at}: hreflang`);
    same(expect, h.ogUrl, `${ORIGIN}${o.path}`, `${at}: og:url`);
    same(expect, h.ogTitle, h.title, `${at}: og:title is the title`);
    same(expect, h.twitter, "summary_large_image", `${at}: twitter card`);
    same(expect, h.forms, 0, `${at}: no form`);
    expect(
      h.overflow <= 0,
      `${at}: nothing wider than the window (${h.overflow}px)`,
    );
    for (const href of [o.other, "/contact", "/"]) {
      expect(
        h.links.includes(href),
        `${at}: links ${href} (${h.links.join(", ")})`,
      );
    }
    // in the page's own content (the header's links say "Qué hacemos" too, hidden on a phone)
    for (const text of o.see) {
      const shown = await page.locator("main").getByText(text).first()
        .isVisible();
      expect(shown, `${at}: the page shows "${text}"`);
    }
  }
}

Deno.test("REQ-1190: /about says who DocuMonster is and who it is for — Spanish first, English on ?lang=en, readable on a phone and a laptop; its head carries the Organization JSON-LD after hydration", (t) =>
  story(t, async ({ page, expect }) => {
    await checkCompanyPage(page, expect, {
      path: "/about",
      other: "/our-clients",
      lang: "es",
      h1: "Sobre nosotros",
      titleHas: "contratistas hispanos",
      see: ["Qué hacemos", "Quién te contesta", "Art", "Keren", "855-362-8666"],
    });
    await checkCompanyPage(page, expect, {
      path: "/about",
      other: "/our-clients",
      lang: "en",
      h1: "About us",
      titleHas: "Spanish-speaking contractors",
      see: ["What we do", "Who answers", "Sergio", "hello@documonster.com"],
    });
    // ?lang=en was kept (pm_lang), as on every public page; a new visitor's bare URL is Spanish
    await page.goto("/about");
    same(
      expect,
      (await headOf(page)).h1,
      ["About us"],
      "/about keeps the English pick",
    );
    await page.context().clearCookies();
    await page.goto("/about");
    same(
      expect,
      (await headOf(page)).h1,
      ["Sobre nosotros"],
      "/about is Spanish first",
    );
    // the team's photos load under their new names, with an alt
    const photos = await imagesLoaded(page, "main img");
    expect(photos.length === 4, `four team photos (${JSON.stringify(photos)})`);
    for (const p of photos) {
      expect(p.ok, `${p.src} loaded`);
      expect(
        p.src.startsWith("/documonster-equipo-"),
        `${p.src} is the renamed photo`,
      );
      expect(p.alt.length > 0, `${p.src} has an alt (${p.alt})`);
    }
    // structured data, in the head, after the islands hydrated
    await page.waitForTimeout(1500);
    const ld = (await headOf(page)).jsonLd;
    same(expect, ld.length, 1, "/about: one JSON-LD block in the head");
    const org = JSON.parse(ld[0] ?? "{}");
    same(expect, org["@type"], "Organization", "/about: an Organization");
    same(
      expect,
      org.knowsLanguage,
      ["es", "en"],
      "/about: Spanish and English",
    );
    same(
      expect,
      org.contactPoint?.[0]?.telephone,
      "+18553628666",
      "/about: the support line",
    );
  }));

Deno.test("REQ-1191: /our-clients says who the clients are and lists the trades — both languages, phone and laptop", (t) =>
  story(t, async ({ page, expect }) => {
    await checkCompanyPage(page, expect, {
      path: "/our-clients",
      other: "/about",
      lang: "es",
      h1: "Nuestros clientes",
      titleHas: "contratistas hispanos",
      see: [
        "Los oficios con los que trabajamos",
        "Plomería",
        "Electricidad",
        "Framing",
        "Techos",
        "Pisos",
        "Remodelación",
        "Otros servicios",
      ],
    });
    await checkCompanyPage(page, expect, {
      path: "/our-clients",
      other: "/about",
      lang: "en",
      h1: "Who we serve",
      titleHas: "Hispanic contractors",
      see: [
        "The trades we work with",
        "HVAC",
        "Plumbing",
        "Mechanical",
        "Landscaping",
        "Cleaning",
        "Roofing",
        "Flooring",
      ],
    });
    const trades = await page.locator("[data-company-trades] li").count();
    same(expect, trades, 12, "twelve trades in the list");
    same(
      expect,
      (await headOf(page)).jsonLd.length,
      0,
      "/our-clients carries no Organization block (that is / and /about)",
    );
  }));

Deno.test("REQ-1192: every public footer links /about and /our-clients — /, the five landings, /contact, a policy page and the new pages; a click lands on the page", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(PHONE);
    for (
      const p of [
        "/",
        "/landing",
        "/landing2",
        "/landing3",
        "/landing4",
        "/landing5",
        "/contact",
        "/terms",
        "/about",
        "/our-clients",
      ]
    ) {
      await page.goto(`${p}${p.includes("?") ? "&" : "?"}lang=es`);
      const links = await page.evaluate(() =>
        [...document.querySelectorAll("footer [data-company-link]")].map((
          a,
        ) => ({
          id: a.getAttribute("data-company-link"),
          href: a.getAttribute("href"),
          text: (a.textContent ?? "").trim(),
        }))
      );
      same(expect, links, [
        { id: "about", href: "/about", text: "Sobre nosotros" },
        { id: "clients", href: "/our-clients", text: "Nuestros clientes" },
      ], `${p}: the footer's two links`);
    }
    await page.goto("/landing3?lang=en");
    const en = await page.locator("footer [data-company-link]")
      .allTextContents();
    same(
      expect,
      en.map((s: string) => s.trim()),
      ["About us", "Who we serve"],
      "/landing3?lang=en: in English",
    );
    await page.locator("footer [data-company-link='clients']")
      .scrollIntoViewIfNeeded();
    await page.locator("footer [data-company-link='clients']").click();
    await page.waitForURL("**/our-clients");
    await expect.see("Who we serve");
  }));

Deno.test("REQ-1193: every path in /sitemap.xml answers 200 on the site, and robots.txt names the new pages", (t) =>
  story(t, async ({ page, expect, http }) => {
    await page.goto("/sitemap.xml");
    const xml = await (await http("/sitemap.xml")).text();
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) =>
      m[1].slice(ORIGIN.length) || "/"
    );
    for (
      const p of [
        "/about",
        "/our-clients",
        "/terms",
        "/privacy",
        "/refund-policy",
        "/sms-terms",
      ]
    ) {
      expect(paths.includes(p), `the sitemap lists ${p}`);
    }
    for (const p of paths) {
      const r = await http(p, { redirect: "manual" });
      await r.body?.cancel();
      same(expect, r.status, 200, `${p} answers 200`);
    }
    const robots = await (await http("/robots.txt")).text();
    expect(/^Allow: \/about$/m.test(robots), "robots.txt allows /about");
    expect(
      /^Allow: \/our-clients$/m.test(robots),
      "robots.txt allows /our-clients",
    );
  }));

Deno.test("REQ-1194: every public page has its own title, a description and a canonical, in Spanish and in English; / carries the Organization JSON-LD in its head after hydration", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(LAPTOP);
    const pages = [
      "/",
      "/landing",
      "/landing2",
      "/landing3",
      "/landing4",
      "/landing5",
      "/contact",
      "/terms",
      "/privacy",
      "/refund-policy",
      "/sms-terms",
      "/about",
      "/our-clients",
    ];
    for (const lang of ["es", "en"]) {
      const titles = new Map<string, string>();
      const descs = new Map<string, string>();
      for (const p of pages) {
        await page.goto(`${p}?lang=${lang}`);
        const h = await headOf(page);
        const at = `${p}?lang=${lang}`;
        expect(h.title.trim().length > 0, `${at}: a title`);
        expect(
          (h.description ?? "").trim().length > 40,
          `${at}: a description (${h.description})`,
        );
        same(
          expect,
          h.canonical,
          `${ORIGIN}${p === "/" ? "/" : p}`,
          `${at}: canonical`,
        );
        expect(
          !titles.has(h.title),
          `${at}: its own title (${h.title} — also ${titles.get(h.title)})`,
        );
        expect(
          !descs.has(h.description ?? ""),
          `${at}: its own description (also ${descs.get(h.description ?? "")})`,
        );
        titles.set(h.title, p);
        descs.set(h.description ?? "", p);
      }
    }
    await page.goto("/");
    await page.waitForLoadState("load");
    await page.waitForTimeout(1500);
    const ld = (await headOf(page)).jsonLd;
    same(expect, ld.length, 1, "/: one JSON-LD block in the head");
    const org = JSON.parse(ld[0] ?? "{}");
    same(expect, org.name, "DocuMonster", "/: the Organization's name");
    same(expect, org.address?.postalCode, "29588", "/: the address");
    same(
      expect,
      org.areaServed,
      { "@type": "Country", name: "US" },
      "/: the United States",
    );
  }));

Deno.test("REQ-1195: the renamed photos load under their new names on the landings, with their alt; the old names are gone", (t) =>
  story(t, async ({ page, expect, http }) => {
    await page.setViewportSize(LAPTOP);
    await page.goto("/landing3?lang=es");
    const l3 = await imagesLoaded(
      page,
      "main img, .l3-ad img, [data-cy='l3-member'] img",
    );
    const want = [
      "/familia-celebra-cumpleanos-de-la-abuela.jpg",
      "/domingo-en-familia-carne-asada.jpg",
      "/papa-ensena-a-su-hijo-a-andar-en-bici.jpg",
      "/abrazo-el-dia-de-la-graduacion.jpg",
      "/documonster-equipo-art.jpg",
      "/documonster-equipo-keren.jpg",
    ];
    for (const src of want) {
      const img = l3.find((i) => i.src === src);
      expect(
        !!img && img.ok,
        `/landing3 shows ${src} (${JSON.stringify(img)})`,
      );
      expect((img?.alt ?? "").length > 0, `${src} has an alt`);
    }
    await page.goto("/landing2?lang=es");
    const l2 = await imagesLoaded(page, "img");
    expect(
      l2.some((i) =>
        i.src === "/documonster-monstruo-comiendo-papeleo.png" && i.ok
      ),
      "/landing2 shows the monster under its new name",
    );
    for (
      const old of ["/team-art.jpg", "/ad-cumple.jpg", "/monster-paper.png"]
    ) {
      const r = await http(old);
      await r.body?.cancel();
      same(expect, r.status, 404, `${old} is gone`);
    }
  }));
