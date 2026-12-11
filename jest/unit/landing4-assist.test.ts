/**
 * REQ-1171/1172/1173 — Raphael, 2026-11-25: "Look at the DocuMonster Creative November twenty
 * twenty six PDF There are some changes that we need to make to landing page. We want to
 * additionally to all of those changes, we want to remove... All of the emotional content from
 * Landing Four and make it just straight to the point. Value proposition."
 * REQ-1175 — "the Monster Assist demo form needs to be above the fold."
 * REQ-1176 — "Why did you remove the pricing section? So remove all the pricing from above the
 * fold and everywhere else and put the pricing section."
 *
 * The PDF (v2/creative-nov-2026, the agency's brief of Nov 18) sells Monster Assist to painting and
 * remodeling businesses by a demo request, with a lead form that asks three qualifying questions
 * before the contact details. /landing4 is that page: the value proposition with the demo request
 * beside it, how it works, the site's pricing section, the team — and nothing that sells a
 * feeling. These pin the wiring; the stories (e2e/landing4) drive and measure the page.
 *
 * REQ-1183 — Raphael, 2026-12-01: "landing 4 is currently for painters etc... we need to make it
 * generic." The page is the same page for every trade: the audience line, the description, the
 * sample and the business-name hint name no trade, the question about what the business does
 * lists the whole field, and no answer to it counts against the lead.
 *
 * REQ-1184..1187 — Hans, on the recorded call of 2026-11-28 (11:10 to 21:30), going through
 * documonster.com/landing4; Raphael, 2026-12-01: "apply the changes needed". The audience line is
 * "for trade and contracting businesses" (REQ-1184); the question about what the business does is
 * a row of trades — "it's just buttons … HVAC, plumbing, electrical" (REQ-1185); the sample is a
 * rough message that becomes a real quote — "they type half-ass and it turns it into a
 * professional thing" (REQ-1186); Monster Assist's button registers like the other two (REQ-1187).
 */
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { isPixelPage } from "../../shared/meta-pixel/pixel";
import { isLandingPage } from "../../shared/landing-pages/mod";
import {
  L4_SAMPLES,
  type L4Quote,
} from "../../front-end/lib/landing4-samples";
import { PUBLIC_PLANS } from "../../shared/quote-flow/pricing-plans";
import {
  ASSIST_LABELS_EN,
  ASSIST_QUESTIONS,
  ASSIST_ROLES,
  ASSIST_TIMINGS,
  ASSIST_TRADES,
  ASSIST_TRADES_BEFORE,
  assistAnswersOf,
  assistLeadFit,
  assistOption,
} from "../../shared/assist-lead/mod";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const tracked = (rel: string) =>
  execSync(`git ls-files ${rel}`, { cwd: ROOT }).toString().trim() === rel;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");

const PAGE = "front-end/routes/landing4.tsx";
const LEAD = "front-end/islands/Landing4Lead.tsx";
const CSS = "front-end/static/landing4.css";
const SHARED = "shared/assist-lead/mod.ts";
const CLIENT = "front-end/clients/landing.ts";
const SAMPLE_ISLAND = "front-end/islands/Landing4Sample.tsx";
const SAMPLES = "front-end/lib/landing4-samples.ts";
const SOURCES = [PAGE, LEAD, CSS, SAMPLE_ISLAND];
const TEAM_PHOTOS = [
  "documonster-equipo-art.jpg",
  "documonster-equipo-ben.jpg",
  "documonster-equipo-sergio.jpg",
  "documonster-equipo-keren.jpg",
];
const CARD_PLANS = PUBLIC_PLANS.filter((p) => !p.custom);

/** every dictionary key the page reads: t4("k") is landing4's, t3("k") landing3's; pick(t4, [...]) landing4's */
function keysRead(): Set<string> {
  const src = read(PAGE);
  const keys = new Set<string>();
  for (const m of src.matchAll(/\bt([34])\("([A-Za-z0-9_.]+)"[,)]/g)) {
    keys.add(`landing${m[1]}.${m[2]}`);
  }
  for (
    const block of src.matchAll(/\bpick\(\s*t4,\s*\[([\s\S]*?)\]\s*as const/g)
  ) {
    for (const m of block[1].matchAll(/"([A-Za-z0-9_.]+)"/g)) {
      keys.add(`landing4.${m[1]}`);
    }
  }
  // the families the page enumerates: the three steps, the three questions and their options
  for (const n of [1, 2, 3]) {
    keys.add(`landing4.step.${n}.t`);
    keys.add(`landing4.step.${n}.d`);
  }
  for (const q of ASSIST_QUESTIONS) {
    keys.add(`landing4.q.${q.id}`);
    for (const o of q.options) keys.add(`landing4.q.${q.id}.${o}`);
  }
  for (const n of [1, 2, 3, 4]) {
    keys.add(`landing3.team.${n}.name`);
    keys.add(`landing3.team.${n}.role`);
  }
  // REQ-1201 — each example's line, read by its id
  for (const x of L4_SAMPLES) keys.add(`landing4.exCap.${x.id}`);
  return keys;
}

const own = (dict: Record<string, string>) =>
  Object.keys(dict).filter((k) => k.startsWith("landing4."));
/** REQ-1185 — the trades, in the order Hans named them */
const TRADES = [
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
];
const TRADES_ES = [
  "A/C",
  "Plomería",
  "Electricidad",
  "Mecánica",
  "Framing",
  "Pintura",
  "Jardinería",
  "Limpieza",
  "Techos",
  "Pisos",
  "Remodelación",
  "Otro",
];
const TRADES_EN = [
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
  "Other",
];

describe("REQ-1171 /landing4 is the Monster Assist page of the November 2026 creative brief", () => {
  test("the route, its island, its stylesheet and the shared options exist; the page rides the l2 design system and no longer loads /landing3's stylesheet", () => {
    for (const f of [PAGE, LEAD, CSS, SHARED]) {
      expect([f, exists(f)]).toEqual([f, true]);
    }
    const src = read(PAGE);
    expect(src).toMatch(/key="css-landing2"[\s\S]*?asset\("\/landing2\.css"\)/);
    expect(src).toMatch(/key="css-landing4"[\s\S]*?asset\("\/landing4\.css"\)/);
    expect(src).not.toMatch(/landing3\.css/);
    expect(src).toMatch(/const PATH = "\/landing4" as const/);
    expect(src).toMatch(/absoluteUrl\(PATH\)/);
    expect(src).toMatch(/hreflang="es"/);
    expect(src).toMatch(/hreflang="en"/);
    expect(src).toMatch(/hreflang="x-default"/);
    expect(src).toMatch(/socialMetaTags\(/);
    expect(src).toMatch(/t4\("docTitle"\)/);
    expect(src).toMatch(/t4\("metaDescription"\)/);
  });

  test("the Spanish page says what the brief's ads say, word for word", () => {
    // REQ-1183: the audience is every trade, no longer the brief's two; REQ-1184: in Hans's words
    expect(es["landing4.tag"]).toBe(
      "Para contratistas y negocios de oficios",
    );
    expect(`${es["landing4.h1a"]} ${es["landing4.h1b"]}`).toBe(
      "Ayuda con tus cotizaciones, contratos y facturas.",
    );
    expect(es["landing4.sub"]).toBe(
      "Con Monster Assist, puedes compartir los detalles de tu trabajo en español y recibir ayuda de nuestro equipo para preparar tus documentos.",
    );
    expect(es["landing4.channels"]).toBe(
      "Atención por teléfono, texto y correo.",
    );
    expect(es["landing4.cta"]).toBe("Solicita una demostración");
    expect(es["landing4.seeHow"]).toBe("Conoce cómo funciona →");
    expect(es["landing4.step.1.t"]).toBe("Comparte los detalles");
    expect(es["landing4.step.1.d"]).toBe(
      "Cuéntanos sobre el trabajo en español.",
    );
    expect(es["landing4.step.2.t"]).toBe("Ayuda de nuestro equipo");
    expect(es["landing4.step.2.d"]).toBe(
      "Con Monster Assist, nuestro equipo te ayuda a preparar tus cotizaciones, contratos y facturas.",
    );
    expect(es["landing4.step.3.t"]).toBe("Revisa tu documento");
    expect(es["landing4.step.3.d"]).toBe(
      "Confirma los detalles y apruébalo antes de enviarlo a tu cliente.",
    );
    expect(es["landing4.teamH"]).toBe("Ayuda de nuestro equipo");
    // the sample is ready for the person's review, never "for your customer": they approve first
    expect(es["landing4.ready"]).toBe("Lista para que la revises");
    expect(en["landing4.ready"]).toBe("Ready for your review");
    expect(en["landing4.cta"]).toBe("Request a demo");
  });

  test("every in-page link is the demo request, how it works, the team or the top; the sticky bar is the demo request and the team (REQ-092)", () => {
    const src = read(PAGE);
    const hrefs = [...src.matchAll(/href="(#[^"]*)"/g)].map((m) => m[1]);
    expect([...new Set(hrefs)].sort()).toEqual(
      ["#como-funciona", "#demo", "#llamanos", "#top"].sort(),
    );
    expect(src).toMatch(/id="demo"/);
    expect(src).toMatch(/id="como-funciona"/);
    expect(src).toMatch(/id="llamanos"/);
    expect(src).not.toMatch(/#empezar|#contacto/);
    expect(src).not.toMatch(/Landing2Signup|Landing3Contact|Landing2Demo/);
    const sticky = /data-cy="l4-stickybar"[\s\S]*?<\/div>/.exec(src)?.[0] ?? "";
    expect(sticky).toMatch(/href="#demo"/);
    expect(sticky).toMatch(/href="#llamanos"/);
    expect(sticky).not.toMatch(/SUPPORT_PHONE_HREF/);
    const nav = /data-cy="l4-nav"[\s\S]*?<\/header>/.exec(src)?.[0] ?? "";
    expect(nav).toMatch(/href="#demo"/);
  });

  test("no turnaround time is promised anywhere on the page (the brief: do not imply an unverified turnaround time)", () => {
    const TURNAROUND =
      /\bhoy\b|today|ma[ñn]ana|tomorrow|minut|segundo|second|al instante|instant|mismo d[ií]a|same day|r[aá]pid|fast|quick|enseguida|right away|lo antes posible|as soon as/i;
    for (const dict of [en, es]) {
      for (const k of own(dict)) {
        expect([k, TURNAROUND.test(dict[k])]).toEqual([k, false]);
      }
    }
    // and the page borrows none of /landing3's lines that do
    const src = read(PAGE);
    for (const k of ["demoSub", "contactSub", "thanksSub", "errRateDemo"]) {
      expect(src).not.toMatch(new RegExp(`t3\\("${k}"`));
    }
    expect(en["landing3.demoSub"]).toMatch(/today/); // (what is being kept off the page)
  });

  test("every key the page reads exists in BOTH languages, no landing4 key goes unread, and the two dictionaries carry the same keys", () => {
    const keys = keysRead();
    const mine = [...keys].filter((k) => k.startsWith("landing4."));
    expect(mine.length).toBeGreaterThan(40);
    expect([...keys].filter((k) => !(k in en) || !(k in es))).toEqual([]);
    expect(own(en).filter((k) => !keys.has(k))).toEqual([]);
    expect(own(es)).toEqual(own(en));
    // two languages (a few labels are the same on purpose: a name, a placeholder)
    const same = mine.filter((k) => en[k] === es[k] && /[a-z]{4}/.test(en[k]));
    expect(same.length).toBeLessThan(mine.length / 8);
  });

  test("the phone, the email, the address and the policy links come from their shared modules; the only photos are the four team members', tracked files", () => {
    const src = read(PAGE);
    expect(src).toMatch(/SUPPORT_PHONE_HREF/);
    expect(src).toMatch(/<Footer /); // /landing3's footer: the address, the four LEGAL_LINKS, the year
    expect(read("front-end/components/Landing3Sections.tsx")).toMatch(
      /export function Footer[\s\S]*<SiteAddressLink \/>[\s\S]*LEGAL_LINKS/,
    );
    // REQ-1274 — the address is the one link every page shares; it reads the one source
    expect(read("front-end/components/SiteAddress.tsx")).toMatch(/\{BUSINESS_ADDRESS\}/);
    for (const s of SOURCES.map(read)) {
      expect(s).not.toMatch(/855-362-8666|18553628666/);
      expect(s).not.toMatch(/https?:\/\/(www\.)?documonster\.com\//);
      expect(s).not.toMatch(/4505 Socastee/);
      expect(s).not.toMatch(/wa\.me|whatsapp/i);
    }
    for (const img of TEAM_PHOTOS) {
      expect(src).toMatch(new RegExp(img.replace(".", "\\.")));
      expect([img, tracked(`front-end/static/${img}`)]).toEqual([img, true]);
    }
  });

  test("the ?ad= on the URL is kept on the language toggle (the lead's origin, REQ-211), read as an id and never as a photo", () => {
    const src = read(PAGE);
    expect(src).toMatch(/leadOriginOf/);
    expect(src).toMatch(/data-cy="l4-lang"/);
    expect(src).not.toMatch(/landing-ads\.ts|adFromUrl|adPhoto|pickAd/);
  });

  test("the pixel loads on /landing4, the app shell treats it as Spanish-first, and the sitemap lists it", () => {
    expect(isPixelPage("/landing4")).toBe(true);
    // REQ-1189: the shell asks the one rule what a landing page is, no list of paths
    expect(isLandingPage("/landing4")).toBe(true);
    expect(read("front-end/routes/_app.tsx")).toMatch(
      /const spanishFirst = isLandingPage\(url\.pathname\)/,
    );
    expect(read("front-end/static/sitemap.xml")).toContain(
      "<loc>https://documonster.com/landing4</loc>",
    );
  });
});

describe("REQ-1172 /landing4's demo request asks the brief's three qualifying questions before the contact details", () => {
  test("the three questions are the brief's, word for word, in the brief's order; the role's and the timing's options are the brief's, the trade's are the whole field (REQ-1183)", () => {
    expect(ASSIST_QUESTIONS.map((q) => q.id)).toEqual([
      "role",
      "trade",
      "timing",
    ]);
    expect([...ASSIST_ROLES]).toEqual(["owner", "admin", "other"]);
    expect([...ASSIST_TRADES]).toEqual(TRADES); // REQ-1185
    expect([...ASSIST_TIMINGS]).toEqual(["week", "month", "later", "info"]);
    const said = (id: string, options: readonly string[]) => [
      es[`landing4.q.${id}`],
      ...options.map((o) => es[`landing4.q.${id}.${o}`]),
    ];
    expect(said("role", ASSIST_ROLES)).toEqual([
      "¿Cuál es tu función en el negocio?",
      "Soy propietario o copropietario",
      "Me encargo de la administración",
      "Otra función",
    ]);
    expect(said("trade", ASSIST_TRADES)).toEqual([
      "¿A qué se dedica tu negocio?",
      ...TRADES_ES,
    ]);
    expect(said("timing", ASSIST_TIMINGS)).toEqual([
      "¿Cuándo necesitas preparar tu próxima cotización o factura?",
      "Esta semana",
      "En los próximos 30 días",
      "Más adelante",
      "Solo estoy buscando información",
    ]);
  });

  test("the card's heading, its line and the completion are the brief's lead form", () => {
    // REQ-1197 (amends REQ-1172): Hans's sentence — the demo is with a Spanish-speaking specialist
    expect(es["landing4.leadH"]).toBe(
      "Solicita una demostración de Monster Assist con un Monster Success Specialist de nuestro equipo que habla español",
    );
    // REQ-1175/1176: the closing sentence of the brief's intro — the rest is the headline beside it, the price the pricing section's;
    // REQ-1197: a real person from the team shows it
    expect(es["landing4.leadIntro"]).toBe(
      "Cuéntanos sobre tu negocio y una persona real de nuestro equipo te muestra cómo funciona.",
    );
    expect(es["landing4.doneH"]).toBe(
      "Gracias por tu interés en Monster Assist",
    );
    expect(es["landing4.doneSub"]).toBe(
      "Nuestro equipo te contactará para conocer tu negocio y mostrarte cómo funciona el servicio. Ten a mano los detalles del trabajo para el que necesitas una cotización o factura.",
    );
  });

  test("the island asks the questions first, then the name, the business, the cell and the email; it posts an assist request, the consent box ticked on open (REQ-097), and a sent request is a pixel Lead", () => {
    const island = read(LEAD);
    expect(island).toMatch(/assist-lead\/mod\.ts/);
    expect(island).toMatch(/landingClient\.requestDemo/);
    expect(island).toMatch(/mode: "assist"/);
    expect(island).toMatch(/useState\(true\)/);
    expect(island).toMatch(/firePixelEvent/);
    expect(island).toMatch(/leadEvent/);
    const at = (needle: string) => {
      const i = island.indexOf(needle);
      expect([needle, i > -1]).toEqual([needle, true]);
      return i;
    };
    const order = [
      at('data-cy="l4-lead-q"'),
      at('id="lead-name"'),
      at('id="lead-business"'),
      at('id="lead-phone"'),
      at('id="lead-email"'),
      at('id="lead-consent"'),
      at('data-cy="l4-lead-submit"'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // any email domain: the island's rule is the shape of an address, nothing about who hosts it
    expect(island).not.toMatch(/gmail|yahoo|hotmail|outlook|corporate/i);
    const client = read(CLIENT);
    expect(client).toMatch(/"demo" \| "call" \| "assist"/);
    for (const f of ["business", "role", "trade", "timing"]) {
      expect(client).toMatch(new RegExp(`\\b${f}\\?:`));
    }
    expect(read(PAGE)).toMatch(/<Landing4Lead/);
  });
});

describe("REQ-1173 /landing4 has no emotional content: the value proposition, straight to the point", () => {
  test("none of the emotional sections is rendered: no ad photo, no outcomes, no closing photo band, no proof chat, no FAQ", () => {
    const src = read(PAGE);
    // of /landing3's sections the page takes the footer and the small parts, nothing else
    const taken =
      /import \{([^}]*)\} from "\.\.\/components\/Landing3Sections\.tsx"/
        .exec(src)?.[1] ?? "";
    const names = taken.split(",").map((n) => n.trim()).filter(Boolean);
    expect(names.length).toBeGreaterThan(0);
    const ALLOWED = [
      "Brand",
      "Footer",
      "MONSTER_IMG",
      "pick",
      "SMS_TERMS_PATH",
      "Tick",
      "VANITY",
    ];
    expect(names.filter((n) => !ALLOWED.includes(n))).toEqual([]);
    expect(src).not.toMatch(
      /<(AdHero|Outcomes|Closing|Proof|Faq|Plans|Signup|Contact|Demo|Body)\b/,
    );
    expect(src).not.toMatch(/l3-ad|l3-outcome|l3-final|l3-proof|l3-faq/);
    for (const s of SOURCES.map(read)) {
      expect(s).not.toMatch(/ad-(cumple|domingo|sabado|graduacion)/);
      expect(s).not.toMatch(/\/ad-[a-z]+\.jpg/);
    }
  });

  test("the page reads none of /landing3's emotional lines — the plan cards' coffee-and-burrito lines and the lost-invoice line included", () => {
    const keys = [...keysRead()].filter((k) => k.startsWith("landing3."));
    const EMOTIONAL =
      /^landing3\.(ad\.|adAlt\.|heroTag|heroSub|outcome\.|closeH|closeSub|faq|plansSub|plan\.[a-z-]+\.sub|teamH|teamSub|team\.\d\.line|proof|msg\d|doc\.|regH|regSub|docTitle|metaDescription)/;
    expect(keys.filter((k) => EMOTIONAL.test(k))).toEqual([]);
    expect(keys.length).toBeGreaterThan(8); // (it does read the shared labels: fields, hours, pricing, footer)
    expect(read(PAGE)).not.toMatch(/\.sub`\)/);
  });

  test("no landing4 string, in either language, carries the vocabulary of the old page", () => {
    const FEELING =
      /familia|family|cumplea|birthday|domingo|sunday|s[aá]bado|saturday|graduaci|graduation|noche|evening|a casa|get home|monstruo|papeleo|paperwork|escritorio|desk|preocup|worry|tranquil|peace of mind|estr[eé]s|stress|feliz|happy|sue[ñn]|dream|caf[eé]|coffee|burrito|competencia|competitor|sorpresa|surprise|robot/i;
    for (const dict of [en, es]) {
      for (const k of own(dict)) {
        expect([k, FEELING.test(dict[k])]).toEqual([k, false]);
      }
    }
    for (
      const gone of [
        "h1b:Nosotros el papeleo.",
        "freePill:Plan gratis: 5 cotizaciones al mes",
        "note:Empieza con una cotización. Explora más cuando estés listo.",
      ]
    ) {
      const [k, v] = gone.split(/:(.*)/s);
      expect(es[`landing4.${k}`]).not.toBe(v);
    }
  });
});

describe("REQ-1175 /landing4: the Monster Assist demo form is above the fold", () => {
  test("the demo card is in the top section of the page — after the headline, before how it works, the pricing and the team", () => {
    const src = read(PAGE);
    const order = [
      "l4-hero",
      "l4-lead",
      "l4-steps",
      "l4-plans",
      "l4-team",
    ].map((cy) => src.indexOf(`data-cy="${cy}"`));
    expect(order.every((i) => i > -1)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const top = /data-cy="l4-hero"[\s\S]*?<\/section>/.exec(src)?.[0] ?? "";
    expect(top).toMatch(/<h1 /);
    expect(top).toMatch(/id="demo"/);
    expect(top).toMatch(/<Landing4Lead/);
    // the sample moved down beside the steps
    expect(top).not.toMatch(/l4-sample/);
    const how = /data-cy="l4-steps"[\s\S]*?<\/section>/.exec(src)?.[0] ?? "";
    expect(how).toMatch(/<Landing4Sample\s/); // REQ-1186: the sample is its own island
  });

  test("the form is one small card at a time: one question on view, a tapped option moves on, Continuar and Atrás are there, the step line counts the four steps", () => {
    const island = read(LEAD);
    expect(island).toMatch(/hidden=\{step !== i\}/); // each question shows on its own step
    expect(island).toMatch(/data-cy="l4-lead-next"/);
    expect(island).toMatch(/data-cy="l4-lead-back"/);
    expect(island).toMatch(/setTimeout\(/); // the tap that moves on by itself
    expect(island).toMatch(/labels\.steps\[step\]/);
    expect(es["landing4.stepOf"]).toBe("Paso {n} de {total}");
    expect(en["landing4.stepOf"]).toBe("Step {n} of {total}");
    expect(read(PAGE)).toMatch(/t4\("stepOf",/);
    // the stylesheet lays the card beside the headline, and under it on a phone
    const css = read(CSS);
    expect(css).toMatch(/grid-area:\s*form/);
    expect(css).toMatch(/"head form"/);
  });
});

describe("REQ-1176 /landing4: the pricing section is back, and the price is nowhere else on the page", () => {
  test("the pricing section renders the one plan list — the three priced plans and the Projects line — and types no figure and no plan name", () => {
    const src = read(PAGE);
    expect(src).toMatch(/PUBLIC_PLANS/);
    expect(src).toMatch(/pricing-plans\.ts/);
    expect(src).toMatch(/data-cy="l4-plans"/);
    expect(src).toMatch(/data-cy="l4-plan"/);
    expect(src).toMatch(/data-cy="l4-projects"/);
    expect(src).toMatch(/\.features\.map/);
    expect(src).toMatch(/priceCents/);
    expect(CARD_PLANS.map((p) => p.id)).toEqual(["free", "monster", "assist"]);
    // REQ-1186: the samples' own figures — fictional jobs — live in their own file, nowhere else
    expect(read(SAMPLES)).toMatch(/\$\s?\d/);
    for (const s of SOURCES.map(read)) {
      expect(s).not.toMatch(/\$\s?\d/);
      for (const p of CARD_PLANS) {
        if (p.priceCents > 0) {
          expect(s).not.toMatch(
            new RegExp(`\\b${Math.round(p.priceCents / 100)}\\b`),
          );
        }
      }
      expect(s).not.toMatch(/Facturas ilimitadas|Unlimited invoices/);
      expect(s).not.toMatch(/Monster (Free|Projects)/);
    }
  });

  test("each card's button does what it says: every one of the three goes to the app's sign-up — Monster Assist too (REQ-1187), on /signup (REQ-1200)", () => {
    const src = read(PAGE);
    const cta = /const PLAN_CTA[\s\S]*?\n\};\n/.exec(src)?.[0] ?? "";
    expect(src).toMatch(/const SIGNUP = "\/signup" as const/);
    expect(cta).toMatch(/free: \{ href: SIGNUP/);
    expect(cta).toMatch(/monster: \{ href: SIGNUP/);
    expect(cta).toMatch(/assist: \{ href: SIGNUP/);
    expect(cta).not.toMatch(/#demo/);
    expect(es["landing3.plan.assist.cta"]).toBe("Registrarme");
    expect(en["landing3.plan.assist.cta"]).toBe("Sign up");
    expect(src).not.toMatch(/documonster\.com\/login/);
    expect(es["landing3.plan.free.cta"]).toBe("Empezar gratis");
    expect(es["landing3.plan.monster.cta"]).toBe("Registrarme");
  });

  test("the price is said nowhere else: no landing4 string carries a figure or takes one, and the head's description takes none", () => {
    for (const dict of [en, es]) {
      for (const k of own(dict)) {
        expect([k, /\$\s?\d|\b\d{3}\b|\{price\}/.test(dict[k])]).toEqual([
          k,
          false,
        ]);
      }
    }
    for (const k of ["priceLine", "perMonth", "planSub", "planIncludes"]) {
      expect([k, `landing4.${k}` in es]).toEqual([k, false]);
    }
    const src = read(PAGE);
    expect(src).not.toMatch(/price:\s*PRICE|l4-offer/);
    // the one place a price is computed is inside the pricing section
    const outside = src.replace(/data-cy="l4-plans"[\s\S]*?<\/section>/, "");
    expect(outside).not.toMatch(/priceCents/);
  });
});

describe("REQ-1183 /landing4 is generic: the same page for every trade, not for painting and remodeling businesses", () => {
  /** what names one trade — the words the page carried while it was the painting campaign's */
  const TRADE =
    /pintur|pintar|pintor|paint|drywall|remodel|\bpisos?\b|azulejo|flooring|\btile|habitaci|\brooms?\b/i;
  /** the one place a trade is named: the options of the question that asks what the business does */
  const isTradeOption = (k: string) => k.startsWith("landing4.q.trade.");

  test("no landing4 string names a trade outside the options of the question that asks for one — the business-name hint included", () => {
    for (const dict of [en, es]) {
      for (const k of own(dict).filter((k) => !isTradeOption(k))) {
        expect([k, TRADE.test(dict[k])]).toEqual([k, false]);
      }
    }
    expect(es["landing4.businessPh"]).toBe("Servicios García");
    expect(en["landing4.businessPh"]).toBe("Servicios García");
  });

  test("the page's own source names no trade: the samples (REQ-1186, REQ-1201) are jobs of different ones, in their own file", () => {
    for (const f of [PAGE, LEAD, CSS, SAMPLE_ISLAND]) {
      // the code, comments aside (they tell where the page came from)
      const code = read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(
        /^\s*\/\/.*$/gm,
        "",
      );
      expect([f, TRADE.exec(code)?.[0] ?? ""]).toEqual([f, ""]);
    }
  });

  test("no answer to it counts against the lead: the fit is the person's role and the 30 days, whatever the business does", () => {
    for (const trade of ASSIST_TRADES) {
      expect([
        trade,
        assistLeadFit({ role: "owner", trade, timing: "week" }),
      ]).toEqual([trade, { fit: true, misses: [] }]);
    }
    const none = assistLeadFit({
      role: "other",
      trade: "other",
      timing: "info",
    });
    expect(none).toEqual({
      fit: false,
      misses: [
        "not an owner or administrator",
        "no document needed in the next 30 days",
      ],
    });
    expect(read(SHARED)).not.toMatch(/a trade outside/);
  });
});

describe("REQ-1184 /landing4 says who it is for in Hans's words: for trade and contracting businesses", () => {
  test("REQ-1184 the audience line and the description, in both languages", () => {
    expect(en["landing4.tag"]).toBe("For trade and contracting businesses");
    expect(es["landing4.tag"]).toBe("Para contratistas y negocios de oficios");
    expect(en["landing4.metaDescription"]).toBe(
      "Quotes, contracts and invoices for trade and contracting businesses. Share your job details in Spanish and get help from our team with Monster Assist.",
    );
    expect(es["landing4.metaDescription"]).toBe(
      "Cotizaciones, contratos y facturas para contratistas y negocios de oficios. Comparte los detalles de tu trabajo en español y recibe ayuda de nuestro equipo con Monster Assist.",
    );
    expect(read(PAGE)).toMatch(/class="l4-pill">\{t4\("tag"\)\}/);
  });
});

describe("REQ-1185 /landing4 asks what the business does with a row of trades, as buttons", () => {
  test("REQ-1185 the twelve options, in the order Hans named them, in both languages and in the team's email", () => {
    expect([...ASSIST_TRADES]).toEqual(TRADES);
    expect(ASSIST_TRADES.map((o) => es[`landing4.q.trade.${o}`])).toEqual(
      TRADES_ES,
    );
    expect(ASSIST_TRADES.map((o) => en[`landing4.q.trade.${o}`])).toEqual(
      TRADES_EN,
    );
    expect(ASSIST_TRADES.map((o) => ASSIST_LABELS_EN.trade.options[o]))
      .toEqual(TRADES_EN);
    // no option is left over from the four the question had for a day (REQ-1183)
    for (const dict of [en, es]) {
      expect(
        own(dict).filter((k) => k.startsWith("landing4.q.trade.")).sort(),
      ).toEqual(TRADES.map((o) => `landing4.q.trade.${o}`).sort());
    }
  });

  test("REQ-1185 every option is a short word or two — a button, not a sentence", () => {
    for (const label of [...TRADES_ES, ...TRADES_EN]) {
      expect([label, label.length <= 12]).toEqual([label, true]);
    }
  });

  test("REQ-1185 a page opened before the release still posts yesterday's options: construction is read as remodeling, the three older ones are options again, and nothing else is let in", () => {
    expect({ ...ASSIST_TRADES_BEFORE }).toEqual({
      construction: "remodeling",
    });
    expect(assistOption("trade", "construction")).toBe("remodeling");
    for (const still of ["painting", "remodeling", "flooring", "landscaping", "plumbing", "other"]) {
      expect([still, assistOption("trade", still)]).toEqual([still, still]);
    }
    expect(
      assistAnswersOf({ role: "owner", trade: " construction ", timing: "week" }),
    ).toEqual({
      ok: true,
      answers: { role: "owner", trade: "remodeling", timing: "week" },
    });
    for (const no of ["carpentry", "toString", "constructor", "__proto__", ""]) {
      expect([no, assistOption("trade", no)]).toEqual([no, undefined]);
    }
    // only the trade question has options it used to have
    expect(assistOption("role", "construction")).toBeUndefined();
    expect(assistOption("timing", "construction")).toBeUndefined();
  });

  test("REQ-1185 the many options are smaller buttons that pack into rows: the island marks a question with more than six, and the stylesheet tightens only that one", () => {
    expect(read(LEAD)).toMatch(/data-many=\{q\.options\.length > 6 \? "" : undefined\}/);
    const css = read(CSS);
    expect(css).toMatch(/\.l4-q\[data-many\] \.l4-q__opts\s*\{[^}]*gap: 6px/);
    expect(css).toMatch(
      /\.l4-q\[data-many\] \.l4-opt span\s*\{[^}]*font-size: 14px[^}]*\}/,
    );
    // a button stays a finger's size
    expect(css).toMatch(
      /\.l4-q\[data-many\] \.l4-opt span\s*\{[^}]*min-height: 44px[^}]*\}/,
    );
  });
});

describe("REQ-1186 /landing4's sample: a message typed in a hurry becomes a real quote", () => {
  const money = (v: string) => Number(v.replace(/[$,]/g, ""));

  /** REQ-1201 — the quote examples (the invoices made from them: jest/unit/landing4-hans-1202) */
  const QUOTES = L4_SAMPLES.filter((x): x is L4Quote => x.kind === "quote");

  test("REQ-1186 the quotes are jobs of two different trades, each a rough Spanish message and the quote it became (REQ-1201: the water heater is gone, two invoices sit between)", () => {
    expect(QUOTES.map((x) => x.id)).toEqual([
      "painting",
      "landscaping",
    ]);
    for (const x of QUOTES) {
      // typed in a hurry: lower case, no accents, no currency sign, the client and the street in it
      expect([x.id, x.msg]).toEqual([x.id, x.msg.toLowerCase()]);
      expect([x.id, /[áéíóúñ$]/.test(x.msg)]).toEqual([x.id, false]);
      const last = x.client.name.split(" ").at(-1)!.toLowerCase();
      expect(x.msg).toContain(last);
      expect(x.msg).toContain(
        x.client.street.split(" ").slice(0, 2).join(" ").toLowerCase(),
      );
      // every price in the quote is one the message gave
      for (const line of x.lines) {
        expect(x.msg).toContain(String(money(line.amount)));
      }
    }
  });

  test("REQ-1186 the quote is a real one: who it is from, the client with an address, a phone and an email, the job, its lines, the total, the deposit and the balance", () => {
    for (const x of QUOTES) {
      expect(x.number).toMatch(/^Q-\d{3}$/);
      expect(x.client.name.split(" ").length).toBeGreaterThanOrEqual(2);
      expect(x.client.street).toMatch(/^\d+ \S+ \S+/);
      expect(x.client.city).toMatch(/, [A-Z]{2} \d{5}$/);
      expect(x.job.length).toBeGreaterThan(8);
      expect(x.lines.length).toBeGreaterThanOrEqual(3);
      const sum = x.lines.reduce((n, l) => n + money(l.amount), 0);
      expect([x.id, money(x.total)]).toEqual([x.id, sum]);
      expect([x.id, money(x.deposit) + money(x.balance)]).toEqual([x.id, sum]);
    }
  });

  test("REQ-1186 nobody real is in a sample: the phones are from the range kept for fiction (555-01xx) and the emails end in .example", () => {
    for (const x of QUOTES) {
      expect(x.client.phone).toMatch(/^\(\d{3}\) 555-01\d{2}$/);
      expect(x.client.email).toMatch(/^[a-z.]+@[a-z]+\.example$/);
    }
    expect(new Set(QUOTES.map((x) => x.client.name)).size).toBe(2);
  });

  test("REQ-1186 the quote's own words are the real document's (the quoteDoc dictionary), in English — the page words only what is around it", () => {
    const src = read(PAGE);
    for (
      const k of [
        "docTag",
        "from",
        "to",
        "jobDetails",
        "tableDescription",
        "tableAmount",
        "agreementValue",
        "milestone.deposit",
        "milestone.onSigning",
        "milestone.balance",
        "milestone.onCompletion",
        "signHere",
      ]
    ) {
      expect([k, src.includes(`"quoteDoc.${k}"`)]).toEqual([k, true]);
      expect([k, typeof en[`quoteDoc.${k}`]]).toEqual([k, "string"]);
    }
    expect(src).toMatch(/tFor\("en", k\)/);
    for (const k of ["fromMsg", "toQuote", "sample", "yourBiz", "yourBizHint", "ready", "sampleOf"]) {
      expect([k, typeof es[`landing4.${k}`], typeof en[`landing4.${k}`]])
        .toEqual([k, "string", "string"]);
    }
  });

  test("REQ-1186 the message is typed and the quote follows, one sample after another — and a person can stop it, pick a sample, or ask for no motion", () => {
    const src = read(SAMPLE_ISLAND);
    expect(read(PAGE)).toMatch(/<Landing4Sample\s/);
    expect(read(PAGE)).toMatch(/samples=\{L4_SAMPLES\}/);
    expect(src).toMatch(/data-cy="l4-sample"/);
    expect(src).toMatch(/"l4-sample-msg"/);
    expect(src).toMatch(/"l4-sample-doc"/);
    // every sample's message and quote share one cell, so the card never changes height
    expect(src).toMatch(/data-off=/);
    expect(read(CSS)).toMatch(/\.l4-sample__stack > \*\s*\{[^}]*grid-area: 1 \/ 1/);
    expect(src).toMatch(/data-cy="l4-sample-step"/); // REQ-1201: the numbered buttons are named steps
    // the first sample is whole in the server's HTML: typing starts only in a browser that allows motion
    expect(src).toMatch(/prefers-reduced-motion: reduce/);
    expect(src).toMatch(/IntersectionObserver/);
    expect(src).toMatch(/useState<Phase>\("ready"\)/);
    // hovering, focusing or picking holds it
    expect(src).toMatch(/onPointerEnter/);
    expect(src).toMatch(/onFocusIn/);
    expect(src).toMatch(/aria-pressed/);
    expect(read(CSS)).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.l4-sample/,
    );
  });
});

describe("REQ-1188 /landing4's demo request is captured as it is typed, sent or not", () => {
  const src = read(LEAD);

  test("REQ-1188 the form saves a draft a moment after every change — an answer, a letter in a field, the consent box, the step — and never a letter at a time", () => {
    expect(src).toMatch(/const DRAFT_SAVE_MS = 700;/);
    expect(src).toMatch(/landingClient\.saveLeadDraft\(/);
    // every field's change, the box and the step schedule a save …
    expect(src).toMatch(
      /useEffect\(\(\) => \{\s*if \(draftId\.current\) draftSoon\(\);\s*\}, \[step, name, business, phone, email, consent\]\);/,
    );
    // … and so does an answer: the radios are not state
    expect(src).toMatch(/function picked\(i: number\) \{\s*setErr\(null\);\s*draftSoon\(\);/);
    expect(src).toMatch(/onChange=\{draftSoon\}/);
    // the same words twice are one save; nothing typed is no save
    expect(src).toMatch(/if \(body === draftSaved\.current\) return;/);
    expect(src).toMatch(/return draftHasContent\(draft\) \? draft : null;/);
  });

  test("REQ-1188 a tab that is hidden or closed sends what it holds at once, on a request that outlives the page", () => {
    expect(src).toMatch(/document\.addEventListener\("visibilitychange", leaving\)/);
    expect(src).toMatch(/addEventListener\("pagehide", gone\)/);
    expect(src).toMatch(/document\.visibilityState === "hidden"\) saveDraft\(true\)/);
    expect(src).toMatch(/leaving \? \{ keepalive: true \} : \{\}/);
    expect(read("front-end/lib/api.ts")).toMatch(
      /\.\.\.\(opts\.keepalive \? \{ keepalive: true \} : \{\}\)/,
    );
  });

  test("REQ-1188 the draft has an id of its own, kept for the tab; the request names it when it is sent, and nothing is saved after", () => {
    expect(src).toMatch(/const DRAFT_KEY = "pm:l4-draft";/);
    expect(src).toMatch(/sessionStorage\.getItem\(DRAFT_KEY\)/);
    expect(src).toMatch(/DRAFT_ID_RE\.test\(had\)/);
    expect(src).toMatch(/newDraftId\(\)/);
    expect(src).toMatch(/\.\.\.\(draftId\.current \? \{ draft: draftId\.current \} : \{\}\)/);
    expect(src).toMatch(/sent\.current = true;/);
    expect(src).toMatch(/if \(sent\.current\) return;/);
    expect(src).toMatch(/sessionStorage\.removeItem\(DRAFT_KEY\)/);
    const client = read(CLIENT);
    expect(client).toMatch(/saveLeadDraft\(/);
    expect(client).toMatch(/"\/lead-draft",\s*withLeadOrigin\(input\)/);
    expect(client).toMatch(/draft\?: string;/);
  });

  test("REQ-1188 a failed save is nothing the person hears about: no error is shown, and the next change saves again", () => {
    const save = /function saveDraft[\s\S]*?\n  \}\n/.exec(src)?.[0] ?? "";
    expect(save).toMatch(/\.catch\(\(\) => \{/);
    expect(save).not.toMatch(/setErr\(/);
    expect(save).toMatch(/draftSaved\.current = "";/);
  });

  test("REQ-1188 the admin page shows where people stop — the super admin's card, read from the report, in both languages", () => {
    const route = read("front-end/routes/admin/index.tsx");
    expect(route).toMatch(/user\?\.superAdmin === true \? <LeadDraftsCard \/> : null/);
    const card = read("front-end/islands/LeadDraftsCard.tsx");
    expect(card).toMatch(/adminClient\.leadDrafts\(\)/);
    expect(card).toMatch(/if \(!report\) return null;/);
    expect(card).toMatch(/: stopOf\(d\)\}/);
    expect(card).toMatch(/min-width:760px/); // a phone scrolls the list sideways; nothing is crushed
    expect(read("front-end/clients/admin.ts")).toMatch(/"\/lead-draft\/report"/);
    const keys = [
      "title",
      "sub",
      "empty",
      "latest",
      "col.when",
      "col.who",
      "col.reach",
      "col.stop",
      "col.page",
      "state.sent",
      "state.told",
      ...["started", "role", "trade", "timing", "contact", "name", "business", "phone", "email", "sent"].map((k) => `step.${k}`),
      // where a draft stopped, worded in the page's language from the step and the fields
      ...["q1", "q2", "q3", "contact", "all", "none", "filled", "empty"].map((k) => `stop.${k}`),
      ...["name", "business", "phone", "email"].map((k) => `field.${k}`),
    ];
    for (const k of keys) {
      expect([k, typeof en[`adminDrafts.${k}`], typeof es[`adminDrafts.${k}`]])
        .toEqual([k, "string", "string"]);
    }
    for (const dict of [en, es]) {
      expect(
        Object.keys(dict).filter((k) => k.startsWith("adminDrafts.")).sort(),
      ).toEqual(keys.map((k) => `adminDrafts.${k}`).sort());
    }
  });

  test("REQ-1188 the privacy policy says it, in English and in Spanish: what is entered into a form is collected as it is entered, before the form is submitted", () => {
    expect(read("shared/legal/terms.ts")).toMatch(
      /interactions with the Services, including information you enter into a form on our websites as you enter it, before the form is submitted\./,
    );
    expect(read("shared/legal/terms.es.ts")).toMatch(
      /las interacciones con los Servicios, incluida la información que usted escribe en un formulario de nuestros sitios web a medida que la escribe, antes de enviar el formulario\./,
    );
  });
});
