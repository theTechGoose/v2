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
 */
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";
import { isPixelPage } from "../../shared/meta-pixel/pixel";
import { PUBLIC_PLANS } from "../../shared/quote-flow/pricing-plans";
import {
  ASSIST_LABELS_EN,
  ASSIST_QUESTIONS,
  ASSIST_ROLES,
  ASSIST_TIMINGS,
  ASSIST_TRADES,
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
const SOURCES = [PAGE, LEAD, CSS];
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
  return keys;
}

const own = (dict: Record<string, string>) =>
  Object.keys(dict).filter((k) => k.startsWith("landing4."));
/** the sample's own figure — a fictional job's $1,800 — is the one amount written in the page's source */
const SAMPLE = /const SAMPLE_MSG[\s\S]*?\n\};\n/;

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
    // REQ-1183: the audience is every trade, no longer the brief's two
    expect(es["landing4.tag"]).toBe(
      "Para contratistas y negocios de servicios",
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
      /export function Footer[\s\S]*BUSINESS_ADDRESS[\s\S]*LEGAL_LINKS/,
    );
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
    expect(read("front-end/routes/_app.tsx")).toMatch(/"\/landing4"/);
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
    expect([...ASSIST_TRADES]).toEqual([
      "construction",
      "landscaping",
      "plumbing",
      "other",
    ]);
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
      "Construcción o remodelación",
      "Jardinería o limpieza",
      "Plomería, electricidad o A/C",
      "Otro servicio",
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
    expect(es["landing4.leadH"]).toBe(
      "Solicita una demostración de Monster Assist",
    );
    // REQ-1175/1176: the closing sentence of the brief's intro — the rest is the headline beside it, the price the pricing section's
    expect(es["landing4.leadIntro"]).toBe(
      "Cuéntanos sobre tu negocio y te mostramos cómo funciona.",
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
    expect(how).toMatch(/data-cy="l4-sample"/);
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
    expect(src).toMatch(SAMPLE);
    for (const s of SOURCES.map(read)) {
      expect(s.replace(SAMPLE, "")).not.toMatch(/\$\s?\d/);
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

  test("each card's button does what it says: Monster Free and Monster go to the app's sign-up, Monster Assist to the demo form", () => {
    const src = read(PAGE);
    const cta = /const PLAN_CTA[\s\S]*?\n\};\n/.exec(src)?.[0] ?? "";
    expect(cta).toMatch(/free: \{ href: "\/login"/);
    expect(cta).toMatch(/monster: \{ href: "\/login"/);
    expect(cta).toMatch(/assist: \{ href: "#demo"/);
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

  test("the audience line and the description say who the page is for without naming a trade, in both languages", () => {
    expect(es["landing4.tag"]).toBe(
      "Para contratistas y negocios de servicios",
    );
    expect(en["landing4.tag"]).toBe("For contractors and service businesses");
    expect(es["landing4.metaDescription"]).toBe(
      "Cotizaciones, contratos y facturas para contratistas y negocios de servicios. Comparte los detalles de tu trabajo en español y recibe ayuda de nuestro equipo con Monster Assist.",
    );
    expect(en["landing4.metaDescription"]).toBe(
      "Quotes, contracts and invoices for contractors and service businesses. Share your job details in Spanish and get help from our team with Monster Assist.",
    );
  });

  test("no landing4 string names a trade outside the options of the question that asks for one — the business-name hint included", () => {
    for (const dict of [en, es]) {
      for (const k of own(dict).filter((k) => !isTradeOption(k))) {
        expect([k, TRADE.test(dict[k])]).toEqual([k, false]);
      }
    }
    expect(es["landing4.businessPh"]).toBe("Servicios García");
    expect(en["landing4.businessPh"]).toBe("Servicios García");
  });

  test("the sample is a job of no trade: the message, the quote line it became, and nothing else in the page's source names one", () => {
    const src = read(PAGE);
    expect(src).toMatch(
      /const SAMPLE_MSG =\s*"Trabajo para María López\. Materiales y mano de obra: \$1,800\.";/,
    );
    expect(src).toMatch(/line1: "Job for María López",/);
    expect(src).toMatch(/line2: "Materials & labor",/);
    // the code, comments aside (they tell where the page came from)
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(
      /^\s*\/\/.*$/gm,
      "",
    );
    expect(TRADE.exec(code)?.[0] ?? "").toBe("");
    for (const f of [LEAD, CSS]) {
      const body = read(f).replace(/\/\*[\s\S]*?\*\//g, "");
      expect([f, TRADE.exec(body)?.[0] ?? ""]).toEqual([f, ""]);
    }
  });

  test("the question about what the business does lists the whole field — construction or remodeling, landscaping or cleaning, plumbing with electrical and A/C, another service — in both languages and in the team's email", () => {
    const said = (dict: Record<string, string>) =>
      ASSIST_TRADES.map((o) => dict[`landing4.q.trade.${o}`]);
    expect(said(es)).toEqual([
      "Construcción o remodelación",
      "Jardinería o limpieza",
      "Plomería, electricidad o A/C",
      "Otro servicio",
    ]);
    expect(said(en)).toEqual([
      "Construction or remodeling",
      "Landscaping or cleaning",
      "Plumbing, electrical or HVAC",
      "Another service",
    ]);
    expect(ASSIST_TRADES.map((o) => ASSIST_LABELS_EN.trade.options[o]))
      .toEqual(said(en));
    // the options the question had before are in neither dictionary any more
    for (const gone of ["painting", "remodeling", "flooring"]) {
      expect([gone, `landing4.q.trade.${gone}` in es]).toEqual([gone, false]);
      expect([gone, `landing4.q.trade.${gone}` in en]).toEqual([gone, false]);
    }
  });

  test("a page opened before the release still posts the old options: each is read as construction, and nothing else is let in", () => {
    for (const before of ["painting", "remodeling", "flooring"]) {
      expect([before, assistOption("trade", before)]).toEqual([
        before,
        "construction",
      ]);
    }
    expect(
      assistAnswersOf({ role: "owner", trade: " painting ", timing: "week" }),
    ).toEqual({
      ok: true,
      answers: { role: "owner", trade: "construction", timing: "week" },
    });
    for (const no of ["roofing", "toString", "constructor", "__proto__", ""]) {
      expect([no, assistOption("trade", no)]).toEqual([no, undefined]);
    }
    // only the trade question has options it used to have
    expect(assistOption("role", "painting")).toBeUndefined();
    expect(assistOption("timing", "painting")).toBeUndefined();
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
