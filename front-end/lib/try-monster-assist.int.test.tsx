import { assert, assertEquals, assertMatch } from "@std/assert";
import { App } from "fresh";
import type { PageProps } from "fresh";
import type { FunctionComponent } from "preact";
import { render } from "preact-render-to-string";
import type { State } from "../utils.ts";
import * as appShell from "../routes/_app.tsx";
import * as tma from "../routes/try-monster-assist.tsx";
import * as landing4 from "../routes/landing4.tsx";
import * as terms from "../routes/terms.tsx";
import * as privacy from "../routes/privacy.tsx";
import * as refunds from "../routes/refund-policy.tsx";
import * as sms from "../routes/sms-terms.tsx";
import * as about from "../routes/about.tsx";
import * as clients from "../routes/our-clients.tsx";
import * as contact from "../routes/contact.tsx";
import OverviewVideoSection from "../components/OverviewVideoSection.tsx";
import { legalPathFor } from "../../shared/legal/terms.ts";
import { companyPage } from "../../shared/site/company-pages.ts";
import {
  CLIENT_IP_HEADER,
  forwardedHeaders,
  remoteIp,
} from "../routes/api/[...path].ts";

/**
 * REQ-1202..1212 — integration: the real /try-monster-assist route, and the seven pages its footer
 * opens, rendered by a Fresh app inside the real app shell (routes/_app.tsx — where the trackers
 * live). What the server sends is what a crawler, an ad reviewer and a visitor before any script
 * reads: the head in Nobel's structure, the free-first-quote hook and buttons, the header's links
 * and the sections they name, the footer's links that say where they came from, the way back on
 * each page they open, and the four trackers.
 */
const PATH = "/try-monster-assist";
type Fetch = (req: Request) => Response | Promise<Response>;
const g = globalThis as { __backendFetch?: Fetch };

// the policies' paths come from the one list (REQ-076: no page spells one by hand)
const FOOTER_PAGES = [
  { path: legalPathFor("terms"), mod: terms },
  { path: legalPathFor("privacy"), mod: privacy },
  { path: legalPathFor("refunds"), mod: refunds },
  { path: legalPathFor("sms"), mod: sms },
  { path: companyPage("about").path, mod: about },
  { path: companyPage("clients").path, mod: clients },
  { path: "/contact", mod: contact },
] as const;

type Page = FunctionComponent<PageProps<unknown, State>>;

async function get(
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  const prev = g.__backendFetch;
  g.__backendFetch = () =>
    new Response(JSON.stringify({ name: "Unauthorized" }), { status: 401 });
  try {
    let app = new App<State>()
      .appWrapper(appShell.default as unknown as Page)
      .route(PATH, { component: tma.default as Page })
      .route("/landing4", { component: landing4.default as Page });
    for (const p of FOOTER_PAGES) {
      app = app.route(p.path, {
        handler: p.mod.handler,
        component: p.mod.default as Page,
      });
    }
    const res = await app.handler()(
      new Request(`http://app${path}`, { headers }),
    );
    return { status: res.status, body: await res.text() };
  } finally {
    g.__backendFetch = prev;
  }
}

/** the text of the HTML, tags out, entities read, spaces folded */
const text = (html: string) =>
  html.replace(/<script[\s\S]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(
      /&quot;/g,
      '"',
    ).replace(/\s+/g, " ");
const attr = (html: string, re: RegExp) => html.match(re)?.[1] ?? null;
const meta = (html: string, key: string) =>
  attr(
    html,
    new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`),
  )?.replace(/&amp;/g, "&") ?? null;

Deno.test("REQ-1202 /try-monster-assist answers in Spanish first and in English on ?lang=en; /landing4 is still the page it was", async () => {
  const es = await get(PATH);
  assertEquals(es.status, 200);
  assertMatch(es.body, /<html[^>]* lang="es"/);
  assert(text(es.body).includes("Ayuda con tus cotizaciones,"));
  const en = await get(`${PATH}?lang=en`);
  assertEquals(en.status, 200);
  assert(text(en.body).includes("Help with your quotes,"));
  // the page that was tested keeps its own hook and its own head
  const l4 = await get("/landing4");
  assertEquals(l4.status, 200);
  assert(
    text(l4.body).includes("Paga por adelantado y recibe 50% de descuento"),
  );
  assert(!l4.body.includes("try-monster-assist.css"));
  assert(!l4.body.includes('class="l2 l4 tma"'));
});

Deno.test("REQ-1203 the hook and every call to action say the first quote or invoice is free, zero commitment — in both languages — and the 50%-off hook is not on this page", async () => {
  for (
    const [q, hook, cta, send, heading] of [
      [
        "",
        "Tu primera cotización o factura es gratis. Sin compromiso.",
        "Primera cotización gratis",
        "Quiero mi primera cotización gratis",
        "Pide tu primera cotización gratis con un Monster Success Specialist de nuestro equipo que habla español",
      ],
      [
        "?lang=en",
        "Your first quote or invoice is free. Zero commitment.",
        "Get my first quote free",
        "Get my first quote free",
        "Get your first quote free with one of our Spanish-speaking Monster Success Specialist team members",
      ],
    ]
  ) {
    const { body } = await get(`${PATH}${q}`);
    const t = text(body);
    // under the headline, in the card beside the faces, beside the send button, under how it works
    const hero = body.match(/data-cy="tma-hook"[^>]*>([^<]*)</)?.[1];
    assertEquals(hero, hook);
    assertEquals(
      body.match(/data-cy="tma-lead-hook"[^>]*>\s*([^<]*?)\s*</)?.[1],
      hook,
    );
    assertEquals(
      body.match(/data-cy="l4-lead-offer"[^>]*>([^<]*)</)?.[1],
      hook,
    );
    assert(t.includes(heading), `the card's heading: ${heading}`);
    assertEquals(
      body.match(/data-cy="tma-nav-cta"[^>]*>\s*([^<]*?)\s*</)?.[1],
      cta,
    );
    // the send button is the form's last step — not in the server's first paint: the story
    // (e2e/try-monster-assist) reaches it and reads this label there
    assert(send.length > 0);
    // every "#demo" button of the page carries one of the free-first-quote labels
    const demoButtons = [
      ...body.matchAll(
        /<a class="l2-btn[^"]*"[^>]*href="#demo"[^>]*>\s*([^<]*?)\s*</g,
      ),
    ].map((m) => m[1]);
    assert(demoButtons.length >= 3, `the #demo buttons: ${demoButtons.length}`);
    for (const label of demoButtons) {
      assertMatch(label, /gratis|free/i);
    }
    for (
      const gone of [
        "Paga por adelantado",
        "Pay up front",
        "50% off",
        "50% de descuento",
        "Solicitar demostración",
        "Request a demo",
      ]
    ) {
      assertEquals([gone, t.includes(gone)], [gone, false]);
    }
  }
});

Deno.test("REQ-1204 / REQ-1205 the page wears its own class and stylesheet; the header's logo goes to the top and each of its links names a section the page has", async () => {
  const { body } = await get(PATH);
  assertMatch(body, /class="l2 l4 tma" id="top"/);
  assertMatch(body, /<link[^>]+href="\/try-monster-assist\.css[^"]*"/);
  const header = body.slice(
    body.indexOf('data-cy="tma-nav"'),
    body.indexOf("</header>"),
  );
  assertMatch(header, /<a href="#top" class="l2-brand"/);
  const links = [...header.matchAll(/href="#([a-z-]+)"/g)].map((m) => m[1]);
  // the bar's links, the call to action, and the phone's menu
  for (const id of ["como-funciona", "planes", "llamanos", "demo"]) {
    assert(links.includes(id), `the header links to #${id}`);
    assert(
      new RegExp(`<(section|div)[^>]* id="${id}"`).test(body),
      `the page has #${id}`,
    );
  }
  assertMatch(header, /<details[^>]*data-tma-menu/);
  assertMatch(header, /class="l2-lang"/);
  assertMatch(header, /href="tel:/);
  // the order of the sections: the form's, how it works, the plans, the team
  const at = (s: string) => body.indexOf(s);
  const order = [
    'data-cy="tma-hero"',
    'data-cy="tma-steps"',
    'data-cy="tma-plans"',
    'data-cy="tma-team"',
    'data-cy="l3-footer"',
  ].map(at);
  assert(order.every((n) => n > 0));
  assertEquals([...order].sort((a, b) => a - b), order);
});

Deno.test("REQ-1206 every link of the page's footer says where it came from, and each of the seven pages it opens offers the way back — by ?from=, or by the Referer — and carries it on", async () => {
  const { body } = await get(PATH);
  const footer = body.slice(body.indexOf('data-cy="l3-footer"'));
  const from = "?from=%2Ftry-monster-assist";
  for (const p of FOOTER_PAGES.filter((p) => p.path !== "/contact")) {
    assert(
      footer.includes(`href="${p.path}${from}"`),
      `the footer links ${p.path} with its origin`,
    );
  }
  for (const p of FOOTER_PAGES) {
    for (
      const [how, res] of [
        ["?from=", await get(`${p.path}${from}`)],
        [
          "Referer",
          await get(p.path, { referer: `http://app${PATH}?lang=es` }),
        ],
      ] as const
    ) {
      assertEquals(res.status, 200, `${p.path} by ${how}`);
      const link = res.body.match(
        /<a href="([^"]*)" data-cy="back-to-landing"[^>]*>([^<]*)</,
      );
      assert(link, `${p.path} by ${how}: the link back`);
      assertEquals(link[1], "/try-monster-assist?lang=es");
      assertEquals(link[2], "← Volver a Monster Assist");
      // the page's own footer keeps naming the landing page, so the next policy leads back too
      const siteFooter = res.body.slice(res.body.indexOf("data-site-footer"));
      assert(
        siteFooter.includes(`href="${legalPathFor("privacy")}${from}"`),
        `${p.path} by ${how}: its footer carries the origin on`,
      );
      // the logo goes back too
      assert(
        res.body.includes('href="/try-monster-assist?lang=es" class="brand"'),
        `${p.path} by ${how}: the logo leads back`,
      );
    }
    // in English, in English
    const en = await get(`${p.path}${from}&lang=en`);
    assertMatch(
      en.body,
      /<a href="\/try-monster-assist\?lang=en" data-cy="back-to-landing"[^>]*>← Back to Monster Assist</,
    );
    // a visitor from anywhere else sees the page as it always was
    for (
      const plain of [
        await get(p.path),
        await get(`${p.path}?from=https://evil.example/landing4`),
        await get(`${p.path}?from=/dashboard`),
        await get(p.path, {
          referer: "https://evil.example/try-monster-assist",
        }),
      ]
    ) {
      assertEquals(plain.body.includes("back-to-landing"), false, p.path);
      assertEquals(
        /href="[^"]*[?&](amp;)?from=/.test(plain.body),
        false,
        p.path,
      );
    }
  }
  // another landing page gets its own, plainer words
  const fromL4 = await get(`${legalPathFor("terms")}?from=/landing4`);
  assertMatch(
    fromL4.body,
    /<a href="\/landing4\?lang=es" data-cy="back-to-landing"[^>]*>← Volver a la página anterior</,
  );
});

Deno.test("REQ-1207 the head, in Nobel's structure and the page's language: title, description, robots, canonical, hreflang, Open Graph, Twitter, JSON-LD", async () => {
  for (
    const [q, lang, title, ogTitle] of [
      [
        "",
        "es",
        "Monster Assist: tu primera cotización gratis | DocuMonster",
        "Monster Assist: tu primera cotización gratis",
      ],
      [
        "?lang=en",
        "en",
        "Monster Assist: Your First Quote Free | DocuMonster",
        "Monster Assist: Your First Quote Free",
      ],
    ]
  ) {
    const { body } = await get(`${PATH}${q}`);
    const head = body.slice(0, body.indexOf("</head>"));
    assertEquals(head.match(/<title>([^<]*)<\/title>/)?.[1], title);
    assertEquals((head.match(/<title>/g) ?? []).length, 1);
    const description = meta(head, "description")!;
    assert(description.length >= 110 && description.length <= 160, description);
    assertMatch(
      description,
      lang === "es" ? /gratis y sin compromiso/ : /free, with zero commitment/,
    );
    assertEquals(
      meta(head, "robots"),
      "index, follow, max-image-preview:large",
    );
    const url = "https://documonster.com/try-monster-assist";
    assertEquals(attr(head, /<link rel="canonical" href="([^"]*)"/), url);
    assertEquals(
      attr(head, /<link rel="alternate" hreflang="es" href="([^"]*)"/),
      `${url}?lang=es`,
    );
    assertEquals(
      attr(head, /<link rel="alternate" hreflang="en" href="([^"]*)"/),
      `${url}?lang=en`,
    );
    assertEquals(
      attr(head, /<link rel="alternate" hreflang="x-default" href="([^"]*)"/),
      url,
    );
    assertEquals(meta(head, "og:type"), "website");
    assertEquals(meta(head, "og:site_name"), "DocuMonster");
    assertEquals(meta(head, "og:title"), ogTitle);
    assertEquals(meta(head, "og:url"), url);
    assertEquals(meta(head, "og:image"), "https://documonster.com/og-card.png");
    assertEquals(meta(head, "og:locale"), lang === "es" ? "es_US" : "en_US");
    assert(meta(head, "og:description")!.length <= 110);
    assert(meta(head, "og:image:alt")!.length > 20);
    assertEquals(meta(head, "twitter:card"), "summary_large_image");
    assertEquals(meta(head, "twitter:title"), ogTitle);
    assertEquals(
      meta(head, "twitter:image"),
      "https://documonster.com/og-card.png",
    );
    assertEquals(meta(head, "twitter:image:alt"), meta(head, "og:image:alt"));
    // the structured data parses, and says what the page says
    const raw = head.match(
      /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/,
    )?.[1];
    assert(raw, "the JSON-LD script");
    const ld = JSON.parse(raw) as {
      "@context": string;
      "@graph": Record<string, unknown>[];
    };
    assertEquals(ld["@context"], "https://schema.org");
    const page = ld["@graph"].find((n) => n["@type"] === "WebPage")!;
    const service = ld["@graph"].find((n) => n["@type"] === "Service")!;
    assertEquals(page.url, url);
    assertEquals(page.name, title);
    assertEquals(page.description, description);
    assertEquals(page.inLanguage, lang === "es" ? "es-US" : "en-US");
    assertEquals(service.name, "Monster Assist");
    assertEquals(
      (service.provider as Record<string, unknown>).name,
      "DocuMonster",
    );
    assertEquals(JSON.stringify(ld).includes("aggregateRating"), false);
    assertEquals(JSON.stringify(ld).includes('"price"'), false);
  }
});

Deno.test("REQ-1208 no overview video is published yet, so the page has no video section; with one, the section is a real player with captions that keeps the video's shape", async () => {
  const { body } = await get(PATH);
  assertEquals(body.includes('data-cy="tma-video"'), false);
  assertEquals(body.includes("<video"), false);

  assertEquals(
    render(<OverviewVideoSection video={null} heading="h" aria="a" />),
    "",
  );
  const html = render(
    <OverviewVideoSection
      video={{
        src: "/video/overview-es.mp4",
        poster: "/video/overview-es.jpg",
        width: 1280,
        height: 720,
        captions: [
          { src: "/video/overview-es.vtt", srclang: "es", label: "Español" },
          { src: "/video/overview-en.vtt", srclang: "en", label: "English" },
        ],
      }}
      heading="Mira cómo funciona Monster Assist"
      aria="Video: cómo funciona Monster Assist"
    />,
  );
  assertMatch(
    html,
    /<section class="tma-video" data-cy="tma-video" aria-label="Video: cómo funciona Monster Assist"/,
  );
  assertMatch(html, /<h2[^>]*>Mira cómo funciona Monster Assist<\/h2>/);
  assertMatch(html, /style="aspect-ratio:1280 \/ 720"/);
  const video = html.match(/<video[^>]*>/)![0];
  for (
    const a of [
      "controls",
      "playsinline",
      'preload="metadata"',
      'poster="/video/overview-es.jpg"',
    ]
  ) {
    assert(video.toLowerCase().includes(a), `the player has ${a}`);
  }
  assertEquals(/autoplay/i.test(html), false);
  // Fresh stamps a static file's URL with the build's id, so a new upload is never served stale
  assertMatch(
    html,
    /<source src="\/video\/overview-es\.mp4(\?__frsh_c=[0-9a-f]+)?" type="video\/mp4"/,
  );
  assertEquals((html.match(/<track /g) ?? []).length, 2);
  assertMatch(
    html,
    /<track[^>]*kind="captions"[^>]*src="\/video\/overview-es\.vtt"[^>]*srclang="es"[^>]*label="Español"[^>]*default/,
  );
});

Deno.test("REQ-1209 the page marks its calls to action with where they are, and mounts the tracker and the form that report the events", async () => {
  const { body } = await get(PATH);
  for (
    const where of [
      "header",
      "how_it_works",
      "pricing",
      "team",
      "sticky_bar",
      "menu",
    ]
  ) {
    assert(body.includes(`data-ev-loc="${where}"`), `a location: ${where}`);
  }
  assert(
    (body.match(/data-ev="cta"/g) ?? []).length >= 6,
    "the marked calls to action",
  );
  // the form is in the page (the tracker paints nothing: the stories read its mark on <html>)
  assertMatch(body, /data-cy="l4-lead-form"/);
});

Deno.test("REQ-1210 the campaign on the URL rides the language toggle, so a visitor who flips the language is still that ad's visitor", async () => {
  const { body } = await get(
    `${PATH}?utm_source=facebook&utm_medium=paid_social&utm_campaign=assist_es_dec&fbclid=IwAR0abc&ad=video1&junk=1`,
  );
  const href = body.match(/<a class="l2-lang" href="([^"]*)"/)![1].replace(
    /&amp;/g,
    "&",
  );
  const q = new URL(href, "http://app").searchParams;
  assertEquals(q.get("lang"), "en");
  assertEquals(q.get("utm_source"), "facebook");
  assertEquals(q.get("utm_medium"), "paid_social");
  assertEquals(q.get("utm_campaign"), "assist_es_dec");
  assertEquals(q.get("fbclid"), "IwAR0abc");
  assertEquals(q.get("ad"), "video1");
  assertEquals(q.has("junk"), false);
  // with none, the toggle is the bare one
  const bare = await get(PATH);
  assertEquals(
    bare.body.match(/<a class="l2-lang" href="([^"]*)"/)![1],
    `${PATH}?lang=en`,
  );
});

Deno.test("REQ-1211 the API proxy tells the backend the browser's address — its own reading, never a header a browser sent", () => {
  const sent = new Headers({
    cookie: "_fbp=fb.1.1.2",
    "user-agent": "UA",
    referer: "https://documonster.com/try-monster-assist",
    [CLIENT_IP_HEADER]: "6.6.6.6",
    host: "documonster.com",
  });
  const out = forwardedHeaders(sent, "203.0.113.9");
  assertEquals(out.get(CLIENT_IP_HEADER), "203.0.113.9");
  assertEquals(out.get("cookie"), "_fbp=fb.1.1.2");
  assertEquals(out.get("user-agent"), "UA");
  assertEquals(
    out.get("referer"),
    "https://documonster.com/try-monster-assist",
  );
  assertEquals(out.has("host"), false);
  // no address known: the browser's own claim is still dropped
  assertEquals(forwardedHeaders(sent, "").has(CLIENT_IP_HEADER), false);
  assertEquals(
    remoteIp({
      remoteAddr: { hostname: "203.0.113.9", port: 1, transport: "tcp" },
    }),
    "203.0.113.9",
  );
  assertEquals(remoteIp(undefined), "");
  assertEquals(remoteIp({ remoteAddr: { path: "/tmp/sock" } }), "");
});

Deno.test("REQ-1211 / REQ-1212 the shell loads the four trackers on /try-monster-assist: the Meta Pixel, Google Analytics, Tag Manager and Crazy Egg", async () => {
  const { body } = await get(PATH);
  // off the real deploy these are the app's own fakes (REQ-318); which loader is the unit tests' matter
  // REQ-1290 — the pixel starts with no person data (the id and the person's hashes are handed
  // over when a form is accepted); REQ-1287's id is still set before it
  assertMatch(
    body,
    /fbq\('init','\d{15,16}'\);fbq\('track','PageView'\);/,
  );
  assertMatch(body, /fbq\('track','PageView'\)/);
  // REQ-1223: Meta's history tracking is off before init — an in-page #demo link is no second PageView
  assertMatch(body, /fbq\.disablePushState=true;fbq\('init'/);
  assertMatch(body, /gtag\('config',\s*'G-[A-Z0-9]+'/);
  assertMatch(body, /GTM-[A-Z0-9]+|gtm-fake\.js/);
  assertMatch(body, /crazyegg|crazy-egg/i);
});

// REQ-1284 — the meeting notes of 2026-12-16: "Update the business domain in the Meta profile: to
// documonster.com only." Meta verifies the domain off a tag in the served <head>.
Deno.test("REQ-1284 the shell's served head carries Meta's domain verification tag for documonster.com — on the campaign page and on /landing4 alike", async () => {
  for (const path of [PATH, "/landing4"]) {
    const page = await get(path);
    assertEquals(page.status, 200);
    const head = page.body.slice(
      page.body.indexOf("<head>"),
      page.body.indexOf("</head>"),
    );
    assertEquals(
      meta(head, "facebook-domain-verification"),
      "b0z9w1l2zk40imn39bb0otjk8z9lfe",
      path,
    );
  }
});

// REQ-1285 — the meeting notes of 2026-12-16: "Fix the missing input box: for the other option on
// the website's qualifying questions so visitors can type in a description of their business."
Deno.test("REQ-1285 the campaign page's trade question is served with Other's box — hidden until Other is the answer, labelled and worded in the page's language, cut to 80 characters; /landing4 has no such box", async () => {
  const box = (html: string) =>
    html.match(
      /<div class="l4-q__other"[^>]*>[\s\S]*?<\/div>/,
    )?.[0] ?? "";
  const es = box((await get(PATH)).body);
  assertMatch(
    es,
    /^<div class="l4-q__other" hidden[^>]*data-cy="l4-lead-trade-other-box"/,
  );
  assertMatch(
    es,
    /<label class="l2-lbl" for="lead-trade-other">Describe tu negocio<\/label>/,
  );
  assertMatch(es, /<input[^>]*id="lead-trade-other"[^>]*>/);
  const input = es.match(/<input[^>]*>/)?.[0] ?? "";
  assertMatch(input, /type="text"/);
  assertMatch(input, /maxlength="80"/i);
  assertMatch(input, /placeholder="Ej\.: impuestos y notaría"/);
  // it is in the trade question, after its buttons — and no radio of the form is checked for it
  const body = (await get(PATH)).body;
  const trade = body.slice(
    body.indexOf('data-q="trade"'),
    body.indexOf('data-q="timing"'),
  );
  assert(
    trade.includes('value="other"') &&
      trade.indexOf('value="other"') < trade.indexOf("l4-q__other"),
  );
  const en = box((await get(`${PATH}?lang=en`)).body);
  assertMatch(en, /for="lead-trade-other">Describe your business<\/label>/);
  assertMatch(en, /placeholder="E\.g\. taxes and notary"/);
  // the ad-tested page is the page it was
  const l4 = (await get("/landing4")).body;
  assert(l4.includes('data-q="trade"'));
  assert(!l4.includes("l4-q__other") && !l4.includes("lead-trade-other"));
});

// REQ-1286 — the meeting notes of 2026-12-16: "The tracking pixel captures internal backend
// dashboard activity, skewing analytics data with administrative noise. GA4 and GTM configurations
// lack granular differentiation between specific landing pages and backend admin traffic."
Deno.test("REQ-1286 a visitor's page is served as before plus its part of the site; a browser the team uses is served no Meta Pixel and no Crazy Egg, and Google's tags are told the visit is internal — by its mark or by the address, which can also take the mark off", async () => {
  const ctxOf = (html: string) =>
    html.match(
      /<script data-page-context="([a-z]+)"[^>]*>([\s\S]*?)<\/script>/,
    );
  // a visitor
  const visitor = (await get(PATH)).body;
  const v = ctxOf(visitor);
  assertEquals(v?.[1], "landing");
  assert(v![2].includes('d.push({"page_area":"landing"});'));
  // REVISION: Analytics takes the area and the id from its config call, not from a `set`
  assert(!v![2].includes('"set"'));
  assert(
    visitor.includes(
      "gtag('config', 'G-RN3H6L5263', {'content_group': 'landing', 'visitor_id': window.__pmVid});",
    ),
  );
  assert(!visitor.includes("traffic_type"));
  assert(!visitor.includes("pm_internal="));
  assertMatch(visitor, /fbq\('track','PageView'\)/);
  assertMatch(visitor, /data-crazy-egg=/);
  // the context is on the dataLayer before Tag Manager's snippet and Google's tag
  const at = (html: string, s: string) => html.indexOf(s);
  assert(at(visitor, "data-page-context") > 0);
  assert(at(visitor, "data-page-context") < at(visitor, "data-gtm="));
  assert(at(visitor, "data-page-context") < at(visitor, "data-google-tag="));

  // a marked browser, and one whose address says so
  for (
    const team of [
      (await get(PATH, { cookie: "pm_lang=es; pm_internal=1" })).body,
      (await get(`${PATH}?internal=1`)).body,
    ]
  ) {
    assert(!team.includes("fbq("), "no Meta Pixel");
    assert(!team.includes("data-meta-pixel"), "no pixel script of any kind");
    assert(!team.includes("data-crazy-egg"), "no Crazy Egg");
    const t = ctxOf(team);
    assert(
      t![2].includes(
        'd.push({"page_area":"landing","traffic_type":"internal"});',
      ),
    );
    assert(
      team.includes(
        "gtag('config', 'G-RN3H6L5263', {'content_group': 'landing', 'visitor_id': window.__pmVid, 'traffic_type': 'internal'});",
      ),
    );
    // the mark is written (again): it lasts as long as the browser comes back
    assert(
      t![2].includes(
        'document.cookie="pm_internal=1;path=/;max-age=34560000;samesite=lax"',
      ),
    );
    assertMatch(
      team,
      /gtag\('config', 'G-[A-Z0-9]+', \{[^}]*'traffic_type': 'internal'\}\);/,
    );
    // Google's two tags still load: the visit is reported, as internal
    assertMatch(team, /data-gtm=/);
    assertMatch(team, /data-google-tag=/);
    // and the page itself is the page
    assert(text(team).includes("Ayuda con tus cotizaciones,"));
  }

  // the address takes the mark off: this very load is a visitor's again
  const off =
    (await get(`${PATH}?internal=0`, { cookie: "pm_internal=1" })).body;
  assertMatch(off, /fbq\('track','PageView'\)/);
  assert(!off.includes("traffic_type"));
  assert(
    ctxOf(off)![2].includes(
      'document.cookie="pm_internal=;path=/;max-age=0;samesite=lax"',
    ),
  );

  // another part of the site says its own name
  assertEquals(ctxOf((await get("/contact")).body)?.[1], "site");
  assertEquals(ctxOf((await get("/landing4")).body)?.[1], "landing");
});

// REQ-1287 — the meeting notes of 2026-12-16: "Implement a persistent ID using the Facebook
// tracking pixel: stored in local storage with an expiration policy and hash session data to track
// cross-page user journeys and conversions in GA4."
Deno.test("REQ-1287 every page is served the persistent id's script before any tag — the store, the 90 days, the cookie, the dataLayer and gtag's set — and the pixel's init reads the id", async () => {
  for (const path of [PATH, "/contact", "/landing4"]) {
    const { body } = await get(path);
    const ctx =
      body.match(/<script data-page-context="[a-z]+"[^>]*>([\s\S]*?)<\/script>/)
        ?.[1] ?? "";
    assert(ctx.includes('var K="pm:vid",T=7776000000,'), path);
    assert(
      ctx.includes(
        'document.cookie="pm_vid="+v+";path=/;max-age=7776000;samesite=lax"',
      ),
      path,
    );
    assert(ctx.includes("window.__pmVid=v;"), path);
    assert(ctx.includes("d.push({visitor_id:v});"), path);
    // REVISION: the id reaches Analytics in its config call, which runs after this script
    assert(!ctx.includes('"set"'), path);
    assert(body.includes("'visitor_id': window.__pmVid"), path);
    assert(
      body.indexOf("window.__pmVid=v;") <
        body.indexOf("'visitor_id': window.__pmVid"),
      path,
    );
    assert(body.indexOf("window.__pmVid=v;") < body.indexOf("data-gtm="), path);
  }
  const page = (await get(PATH)).body;
  assert(page.indexOf("window.__pmVid=v;") < page.indexOf("fbq('init'"));
  // a browser the team uses keeps its id too (Google's tags still report it, as internal)
  assert(
    (await get(PATH, { cookie: "pm_internal=1" })).body.includes(
      "window.__pmVid=v;",
    ),
  );
});
