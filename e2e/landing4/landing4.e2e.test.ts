/**
 * REQ-1171/1172/1173 — Raphael, 2026-11-25: "Look at the DocuMonster Creative November twenty
 * twenty six PDF There are some changes that we need to make to landing page. We want to
 * additionally to all of those changes, we want to remove... All of the emotional content from
 * Landing Four and make it just straight to the point. Value proposition."
 * REQ-1175 — "the Monster Assist demo form needs to be above the fold."
 * REQ-1176 — "Why did you remove the pricing section? So remove all the pricing from above the
 * fold and everywhere else and put the pricing section."
 *
 * /landing4 is the Monster Assist page of that brief (v2/creative-nov-2026): the value
 * proposition with the demo request beside it — the three qualifying questions, one at a time,
 * before the contact details — how it works, the site's pricing section, the team. REQ-148's
 * stories (the v4 mock: "Tú haces el trabajo", the ad photo, the code signup) are superseded with
 * the page they drove.
 *
 * The page: front-end/routes/landing4.tsx, its island Landing4Lead (→ POST /demo-request, mode
 * "assist") and front-end/static/landing4.css over landing2.css. The stories run on the fakes.
 *
 * REQ-1183 — Raphael, 2026-12-01: "landing 4 is currently for painters etc... we need to make it
 * generic." The page is the same page for every trade: who it is for, the description, the sample
 * and the business-name hint name none; the question about what the business does lists the whole
 * field.
 *
 * REQ-1184..1187 — Hans, on the recorded call of 2026-11-28, going through the page (Raphael,
 * 2026-12-01: "apply the changes needed"): "for trade and contracting businesses"; the trades as
 * a row of buttons; a sample that is typed "half-ass" and becomes "our real quote"; Monster
 * Assist's card registers like the other two.
 */
import { story, type StoryTools } from "#shots";
import { PUBLIC_PLANS } from "../../shared/quote-flow/pricing-plans.ts";

/** the four ad photos (REQ-1195 names) — none is on this page */
const AD_PHOTOS = [
  "familia-celebra-cumpleanos-de-la-abuela",
  "domingo-en-familia-carne-asada",
  "papa-ensena-a-su-hijo-a-andar-en-bici",
  "abrazo-el-dia-de-la-graduacion",
].map((n) => `img[src*='/${n}.jpg']`).join(", ");
const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
const DESKTOP = { width: 1280, height: 900 };
const LAPTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const SHORT_PHONE = { width: 375, height: 667 };
/** REQ-1186 — the first sample's message, as it is typed */
const FIRST_MSG =
  "sra johnson, 1600 oak st. pintar 3 cuartos 1150, zocalos 350, resanar y lijar paredes 300";
/** REQ-1185 — the trades, in the order the question lists them */
const TRADE_IDS =
  "hvac,plumbing,electrical,mechanical,framing,painting,landscaping,cleaning,roofing,flooring,remodeling,other";
const CARD_PLANS = PUBLIC_PLANS.filter((p) => !p.custom);
const LINE_PLANS = PUBLIC_PLANS.filter((p) => p.custom);
const price = (cents: number) => `$${Math.round(cents / 100)}`;

const count = async (page: StoryTools["page"], selector: string) =>
  await page.locator(selector).count();

const top = (page: StoryTools["page"], selector: string) =>
  page.locator(selector).evaluate((el: HTMLElement) =>
    el.getBoundingClientRect().top + globalThis.scrollY
  );

const inView = (page: StoryTools["page"], selector: string) =>
  page.locator(selector).evaluate((el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return r.top >= -2 && r.top < innerHeight;
  });

/** the POSTs the page made to a path, each with the body it carried */
function watchPosts(page: StoryTools["page"], path: string) {
  const bodies: Record<string, unknown>[] = [];
  page.on(
    "request",
    (req: { url(): string; method(): string; postData(): string | null }) => {
      if (req.method() !== "POST" || !req.url().includes(path)) return;
      try {
        bodies.push(JSON.parse(req.postData() ?? "{}"));
      } catch {
        bodies.push({});
      }
    },
  );
  return bodies;
}

/**
 * REQ-1186 — the sample takes turns by itself; a story that reads it picks the first one, which
 * ends the turns and leaves that sample whole (the button answers once the island has hydrated).
 */
async function holdFirstSample(page: StoryTools["page"]): Promise<void> {
  // REQ-1201: the numbered buttons are the named steps
  const first = page.locator("[data-cy='l4-sample-step']").first();
  const card = page.locator("[data-cy='l4-sample']");
  for (let i = 0; i < 20; i++) {
    await first.click({ timeout: 2_000 }).catch(() => {});
    const held = await card.evaluate((el: HTMLElement) =>
      el.dataset.phase === "ready" && el.dataset.sample === "painting" &&
      el.querySelector("[data-cy='l4-sample-msg']")?.getAttribute(
          "data-typed",
        ) ===
        String(
          (el.querySelector("[data-cy='l4-sample-msg']")?.textContent ?? "")
            .length,
        )
    );
    if (held) {
      // a second look a moment later: nothing is still turning
      await page.waitForTimeout(300);
      if (
        (await card.getAttribute("data-phase")) === "ready" &&
        (await card.getAttribute("data-sample")) === "painting"
      ) return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error("the sample never held on its first quote");
}

/** an island's button is on the page before it hydrates: click until the page shows the effect */
async function clickUntil(
  page: StoryTools["page"],
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await done()) return;
    try {
      await page.locator(selector).click({ timeout: 2_000 });
    } catch {
      // the button is gone or not clickable yet
    }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

/**
 * Where the first screen ends — the window's height, less the bar a phone keeps at the bottom —
 * and, for each selector, how far its bottom edge is from the top of the window with the page
 * unscrolled. One read, so the numbers belong to one layout.
 */
const foldOf = (page: StoryTools["page"], selectors: string[]) =>
  page.evaluate((sels: string[]) => {
    const bar = document.querySelector<HTMLElement>(
      "[data-cy='l4-stickybar']",
    );
    const shown = bar && getComputedStyle(bar).display !== "none";
    const fold = innerHeight -
      (shown && bar ? bar.getBoundingClientRect().height : 0);
    const edges = sels.map((s) => {
      const els = [...document.querySelectorAll<HTMLElement>(s)].filter((
        el,
      ) => el.getClientRects().length > 0);
      return {
        sel: s,
        n: els.length,
        top: Math.min(...els.map((el) => el.getBoundingClientRect().top)),
        bottom: Math.max(...els.map((el) => el.getBoundingClientRect().bottom)),
      };
    });
    return { fold, scrollY, edges };
  }, selectors);

/** what the old page sold with: none of it is on the page (REQ-1173) */
const GONE_ES = [
  "Tú haces el trabajo.",
  "Nosotros el papeleo.",
  "Los cumpleaños son para esto.",
  "Levántate del escritorio",
  "Recuperas tus noches con la familia",
  "Deja el Papeleo al Monstruo.",
  "llega a casa a tiempo",
  "Plan gratis",
  "Crear mi cotización gratis",
  "Empieza gratis hoy",
  "Menos que un café",
  "Menos que un burrito",
  "Una factura perdida te cuesta",
  "Sin robot ni menú",
];
const GONE_EN = [
  "You do the work.",
  "We do the paperwork.",
  "Birthdays are for this.",
  "Saturday is yours.",
  "You get your evenings with family back",
  "Leave the Paperwork to the Monster.",
  "get home on time",
  "Free plan",
  "Less than a coffee",
];

Deno.test("REQ-1171: /landing4 is the Monster Assist page of the November 2026 brief — who it is for and what it does with the demo request beside it, how it works, the pricing section (REQ-1176: the three plans from the one list, and the price nowhere else), the team; Spanish first, English on the toggle with the ad kept; nothing emotional is left on it (REQ-1173); a phone shows the sticky bar", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/landing4");
    // Spanish first: the brief's lines, word for word
    await expect.see("Para contratistas y negocios de oficios"); // REQ-1183, REQ-1184
    await expect.see("Ayuda con tus cotizaciones,");
    await expect.see("contratos y facturas.");
    await expect.see(
      "Con Monster Assist, puedes compartir los detalles de tu trabajo en español y recibir ayuda de nuestro equipo para preparar tus documentos.",
    );
    await expect.see("Atención por teléfono, texto y correo.");
    await expect.see("Conoce cómo funciona →");
    await expect.see("Solicita una demostración de Monster Assist");
    // REQ-1197: a real person from the team shows it (desktop: the line under the heading)
    await expect.see(
      "Cuéntanos sobre tu negocio y una persona real de nuestro equipo te muestra cómo funciona.",
    );
    await expect.see("Comparte los detalles");
    await expect.see("Cuéntanos sobre el trabajo en español.");
    await expect.see("Revisa tu documento");
    await expect.see(
      "Confirma los detalles y apruébalo antes de enviarlo a tu cliente.",
    );
    // the sample: the Spanish message, the English quote, marked a sample, ready for review (REQ-1186)
    await holdFirstSample(page);
    await expect.see(FIRST_MSG);
    await expect.see("Sarah Johnson");
    await expect.see("Muestra");
    await expect.see("Lista para que la revises");
    expect.eq(
      await page.evaluate(() => document.documentElement.lang),
      "es",
      "<html lang> is es",
    );
    expect.eq(
      await page.title(),
      "DocuMonster — Monster Assist: ayuda con tus cotizaciones, contratos y facturas",
      "the page's own title",
    );
    // the sections between the nav and the footer, in the order the page argues
    const order = [
      "l4-nav",
      "l4-hero",
      "l4-steps",
      "l4-plans",
      "l4-team",
      "l3-footer",
    ];
    let last = -1;
    for (const section of order) {
      expect.eq(
        await count(page, `[data-cy='${section}']`),
        1,
        `the ${section} section is on the page`,
      );
      const y = await top(page, `[data-cy='${section}']`);
      expect(
        y >= last,
        `${section} comes after the section before it (${y} ≥ ${last})`,
      );
      last = y;
    }
    expect.eq(
      await count(page, "[data-cy='l4-hero'] [data-cy='l4-lead']"),
      1,
      "the demo request is in the top section (REQ-1175)",
    );
    expect.eq(
      await count(page, "[data-cy='l4-steps'] [data-cy='l4-sample']"),
      1,
      "the sample sits beside the steps",
    );
    expect.eq(await count(page, "[data-cy='l4-step']"), 3, "three steps");
    expect.eq(await count(page, "#top"), 1, "#top is the page's top");
    // REQ-1173 — nothing that sold a feeling, and none of the old page's other cards
    for (
      const gone of [
        "ad",
        "signup",
        "proof",
        "outcomes",
        "outcome",
        "contact",
        "team",
        "demo",
        "plans",
        "faq",
        "final",
        "top",
        "steps",
      ]
    ) {
      expect.eq(
        await count(page, `[data-cy='l3-${gone}']`),
        0,
        `the old ${gone} section is gone`,
      );
    }
    for (const line of GONE_ES) await expect.notSee(line);
    expect.eq(
      await count(page, AD_PHOTOS),
      0,
      "no ad photo anywhere on the page",
    );
    const photos = await page.locator("main img").evaluateAll((
      imgs: HTMLImageElement[],
    ) => imgs.map((i) => new URL(i.src).pathname));
    // REQ-1198: the four faces are in the demo card too — still the same four people, nobody else
    expect.eq(
      [...new Set(photos)].join(","),
      "/documonster-equipo-art.jpg,/documonster-equipo-ben.jpg,/documonster-equipo-sergio.jpg,/documonster-equipo-keren.jpg",
      "the only photos are the four team members'",
    );
    expect.eq(
      await count(page, "[data-cy='l4-member']"),
      4,
      "four people, each named with their role",
    );
    // REQ-1176 — the pricing section: the three priced plans of the one list, in its order
    const cards = page.locator("[data-cy='l4-plan']");
    expect.eq(await cards.count(), CARD_PLANS.length, "one card per plan");
    for (const [i, p] of CARD_PLANS.entries()) {
      const card = cards.nth(i);
      expect.eq(await card.getAttribute("data-plan"), p.id, `card ${i}`);
      expect.eq(
        ((await card.locator("[data-cy='l4-plan-name']").textContent()) ?? "")
          .trim(),
        p.name,
        `${p.id}: its name`,
      );
      expect(
        ((await card.locator("[data-cy='l4-plan-price']").textContent()) ?? "")
          .includes(price(p.priceCents)),
        `${p.id}: its price is the list's (${price(p.priceCents)})`,
      );
      const text = (await card.textContent()) ?? "";
      for (const f of p.features) {
        expect(text.includes(f.es), `${p.id} includes "${f.es}"`);
      }
    }
    for (const p of LINE_PLANS) {
      expect(
        ((await page.locator("[data-cy='l4-projects']").textContent()) ?? "")
          .includes(p.name),
        `the ${p.name} line`,
      );
    }
    expect.eq(
      await page.locator(
        "[data-cy='l4-plan'][data-plan='free'] [data-cy='l4-plan-cta']",
      ).getAttribute("href"),
      "/signup?lang=es", // REQ-1200
      "Monster Free → the app's sign-up",
    );
    expect.eq(
      await page.locator(
        "[data-cy='l4-plan'][data-plan='monster'] [data-cy='l4-plan-cta']",
      ).getAttribute("href"),
      "/signup?lang=es", // REQ-1200
      "Monster → the app's sign-up",
    );
    // REQ-1187 — and Monster Assist's too: "If you want to sign up, sign up"
    const assistCta = page.locator(
      "[data-cy='l4-plan'][data-plan='assist'] [data-cy='l4-plan-cta']",
    );
    expect.eq(
      await assistCta.getAttribute("href"),
      "/signup?lang=es", // REQ-1200
      "Monster Assist → the app's sign-up",
    );
    expect.eq(
      ((await assistCta.textContent()) ?? "").trim(),
      "Registrarme",
      "Monster Assist's button says what it does",
    );
    // … and the price is nowhere else: every dollar figure on the page is in the pricing section
    // or on the sample quote
    const strays = await page.evaluate(() => {
      const out: string[] = [];
      const walk = document.createTreeWalker(document.body, 4);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const text = n.textContent ?? "";
        if (!/\$\s?\d/.test(text)) continue;
        const el = n.parentElement;
        if (!el || el.closest("script,style")) continue;
        if (el.closest("[data-cy='l4-plans'],[data-cy='l4-sample']")) continue;
        out.push(text.trim().slice(0, 60));
      }
      const meta = document.querySelector<HTMLMetaElement>(
        "meta[name='description']",
      )?.content ?? "";
      if (/\$\s?\d/.test(meta) || /\$\s?\d/.test(document.title)) {
        out.push("head");
      }
      return out;
    });
    expect.eq(strays.join(" | "), "", "no price outside the pricing section");
    // every button lands: how it works, then the demo form from the nav
    await page.locator("[data-cy='l4-hero'] a[href='#como-funciona']").click();
    expect(
      await inView(page, "#como-funciona"),
      "Conoce cómo funciona scrolls to the steps",
    );
    for (
      const from of [
        "[data-cy='l4-nav'] a[href='#demo']",
      ]
    ) {
      await page.locator("[data-cy='l4-team']").scrollIntoViewIfNeeded();
      await page.locator(from).click();
      expect(
        await inView(page, "#demo"),
        `${from} brings the demo request back on view`,
      );
    }
    expect.eq(
      await page.locator("[data-cy='l4-stickybar']").isVisible(),
      false,
      "no sticky bar on a desktop",
    );
    // the ad on the URL picks no photo; the toggle keeps it (the lead's origin, REQ-211)
    await page.goto("/landing4?ad=video1");
    await expect.see("Ayuda con tus cotizaciones,");
    expect.eq(await count(page, AD_PHOTOS), 0, "?ad= picks no photo");
    await page.locator("[data-cy='l4-lang']").click();
    await page.waitForURL((u: URL) => u.searchParams.get("lang") === "en");
    expect.eq(
      new URL(page.url()).searchParams.get("ad"),
      "video1",
      "the toggle keeps the ad",
    );
    // English on the toggle
    await expect.see("For trade and contracting businesses"); // REQ-1183, REQ-1184
    await expect.see("Help with your quotes,");
    await expect.see("contracts and invoices.");
    await expect.see("Support by phone, text and email.");
    await expect.see("How it works");
    await expect.see("Request a Monster Assist demo");
    await expect.see("Ready for your review");
    await expect.see("Step 1 of 4");
    for (const line of GONE_EN) await expect.notSee(line);
    expect.eq(
      await page.evaluate(() => document.documentElement.lang),
      "en",
      "<html lang> is en",
    );
    // the phone: the sticky bar (the demo request, the team), nothing wider than the screen
    await page.setViewportSize(PHONE);
    await page.goto("/landing4?lang=es"); // the toggle left the cookie on en
    await expect.see("Ayuda con tus cotizaciones,");
    const bar = page.locator("[data-cy='l4-stickybar']");
    expect(await bar.isVisible(), "the sticky bar shows on a phone");
    expect.eq(await bar.locator("a").count(), 2, "two buttons on the bar");
    expect.eq(
      await bar.locator("a[href='#demo']").count(),
      1,
      "Solicitar demostración → the demo request",
    );
    expect.eq(
      await bar.locator("a[href='#llamanos']").count(),
      1,
      "Llámanos → the team (REQ-092)",
    );
    const scrollW = await page.evaluate(() =>
      document.documentElement.scrollWidth
    );
    expect(scrollW <= PHONE.width, `nothing wider than the phone (${scrollW})`);
  }));

Deno.test("REQ-1175: the demo form is above the fold on /landing4 — on a laptop the whole card (its heading, the question with every option, Continuar) is inside the window beside the headline; on a phone it comes straight after the headline and all of it is above the bottom bar; on a short phone the question and every option are; in both languages, with nothing scrolled", (t) =>
  story(t, async ({ page, expect }) => {
    const HEAD = "[data-cy='l4-hero'] h1";
    const CARD = "[data-cy='l4-lead']";
    const QUESTION =
      "[data-cy='l4-lead-q'] legend, [data-cy='l4-lead-q'] label";
    const NEXT = "[data-cy='l4-lead-next']";
    for (const lang of ["es", "en"]) {
      // a laptop: the headline and the whole card, side by side, on the first screen
      await page.setViewportSize(LAPTOP);
      await page.goto(`/landing4?lang=${lang}`);
      await page.locator(NEXT).waitFor({ state: "visible" });
      let f = await foldOf(page, [HEAD, CARD, QUESTION, NEXT]);
      expect.eq(f.scrollY, 0, "nothing is scrolled");
      for (const e of f.edges) {
        expect(e.n > 0, `${lang} laptop: ${e.sel} is on view`);
        expect(
          e.top >= 0 && e.bottom <= f.fold,
          `${lang} laptop: ${e.sel} is above the fold (${
            Math.round(e.bottom)
          } ≤ ${f.fold})`,
        );
      }
      const side = await page.evaluate(() => {
        const h = document.querySelector("[data-cy='l4-hero'] h1")!
          .getBoundingClientRect();
        const c = document.querySelector("[data-cy='l4-lead']")!
          .getBoundingClientRect();
        return c.left >= h.right - 1;
      });
      expect(side, `${lang} laptop: the card stands beside the headline`);
      // a phone: the headline, then the whole card, above the bottom bar
      await page.setViewportSize(PHONE);
      await page.goto(`/landing4?lang=${lang}`);
      await page.locator(NEXT).waitFor({ state: "visible" });
      f = await foldOf(page, [HEAD, CARD, QUESTION, NEXT]);
      expect.eq(f.scrollY, 0, "nothing is scrolled");
      expect(f.fold < PHONE.height, "the bottom bar takes its strip");
      for (const e of f.edges) {
        expect(
          e.n > 0 && e.top >= 0 && e.bottom <= f.fold,
          `${lang} phone: ${e.sel} is above the fold (${
            Math.round(e.bottom)
          } ≤ ${Math.round(f.fold)})`,
        );
      }
      expect(
        f.edges[0].bottom <= f.edges[1].top,
        `${lang} phone: the card comes after the headline`,
      );
      // a short phone: the question and every one of its options
      await page.setViewportSize(SHORT_PHONE);
      await page.goto(`/landing4?lang=${lang}`);
      await page.locator(NEXT).waitFor({ state: "visible" });
      f = await foldOf(page, [HEAD, QUESTION]);
      for (const e of f.edges) {
        expect(
          e.n > 0 && e.top >= 0 && e.bottom <= f.fold,
          `${lang} short phone: ${e.sel} is above the fold (${
            Math.round(e.bottom)
          } ≤ ${Math.round(f.fold)})`,
        );
      }
    }
    // and nothing above the fold says a price (REQ-1176)
    await page.setViewportSize(LAPTOP);
    await page.goto("/landing4?lang=es");
    const said = await page.evaluate(() =>
      (document.querySelector<HTMLElement>("[data-cy='l4-hero']")?.innerText ??
        "").match(/\$\s?\d+/g) ?? []
    );
    expect.eq(said.join(","), "", "no price in the top of the page");
  }));

Deno.test("REQ-1172: the demo request on /landing4 asks the three qualifying questions, one at a time, before the contact details — Continuar waits for an answer, a tapped option moves on, then the name, the business, the cell and the email are each asked for, any email domain is taken, the consent box holds the post, going back keeps every entry, and the request posts once as an assist request with the answers and the ad, then thanks the person", (t) =>
  story(t, async ({ page, expect }) => {
    const posts = watchPosts(page, "/demo-request");
    await page.setViewportSize(DESKTOP);
    await page.goto("/landing4?ad=video1");
    await expect.see("Solicita una demostración de Monster Assist");
    const form = page.locator("[data-cy='l4-lead-form']");
    const question = (q: string) =>
      form.locator(`[data-cy='l4-lead-q'][data-q='${q}']`);
    const stepLine = async () =>
      ((await page.locator("[data-cy='l4-lead-step']").textContent()) ?? "")
        .trim();
    // the three questions and their options, in the brief's words
    expect.eq(await count(page, "[data-cy='l4-lead-q']"), 3, "three questions");
    const said = async (q: string) =>
      [
        ((await question(q).locator("legend").textContent()) ?? "").trim(),
        ...(await question(q).locator("label").allTextContents()).map((
          s: string,
        ) => s.trim()),
      ].join(" / ");
    expect.eq(
      await said("role"),
      "¿Cuál es tu función en el negocio? / Soy propietario o copropietario / Me encargo de la administración / Otra función",
      "the role question",
    );
    expect.eq(
      await said("trade"),
      "¿A qué se dedica tu negocio? / A/C / Plomería / Electricidad / Mecánica / Framing / Pintura / Jardinería / Limpieza / Techos / Pisos / Remodelación / Otro",
      "the trade question",
    );
    expect.eq(
      await said("timing"),
      "¿Cuándo necesitas preparar tu próxima cotización o factura? / Esta semana / En los próximos 30 días / Más adelante / Solo estoy buscando información",
      "the timing question",
    );
    // one at a time: the first question is on view, nothing else is asked yet
    expect.eq(await stepLine(), "Paso 1 de 4", "the first of four steps");
    expect.eq(await question("role").isVisible(), true, "the role is asked");
    expect.eq(
      [
        await question("trade").isVisible(),
        await question("timing").isVisible(),
        await page.locator("#lead-name").isVisible(),
      ].join(","),
      "false,false,false",
      "the next questions and the contact details wait their turn",
    );
    // Continuar waits for an answer
    await clickUntil(
      page,
      "[data-cy='l4-lead-next']",
      async () =>
        (await count(page, "[data-cy='l4-lead-form'] [role='alert']")) > 0,
    );
    await expect.see("Elige una opción para continuar.");
    expect.eq(await stepLine(), "Paso 1 de 4", "still on the first question");
    // a tapped option moves on by itself
    await question("role").locator("input[value='admin']").check();
    await question("trade").waitFor({ state: "visible" });
    expect.eq(await stepLine(), "Paso 2 de 4", "the second step");
    expect.eq(
      await count(page, "[data-cy='l4-lead-form'] [role='alert']"),
      0,
      "the notice is gone",
    );
    await question("trade").locator("input[value='remodeling']").check();
    await question("timing").waitFor({ state: "visible" });
    expect.eq(await stepLine(), "Paso 3 de 4", "the third step");
    await question("timing").locator("input[value='month']").check();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    expect.eq(await stepLine(), "Paso 4 de 4", "the contact details are last");
    await expect.see("Tus datos de contacto");
    expect.eq(
      await page.locator("#lead-consent").isChecked(),
      true,
      "the consent box is ticked when the page opens (REQ-097)",
    );
    // each of the four details is asked for, by name
    const send = page.locator("[data-cy='l4-lead-submit']");
    await send.click();
    await expect.see("Escribe tu nombre.");
    await page.locator("#lead-name").fill("José García");
    await send.click();
    await expect.see("Escribe el nombre de tu negocio.");
    await page.locator("#lead-business").fill("Pinturas García LLC");
    await send.click();
    await expect.see("Escribe un celular válido.");
    const cell = `512${digits()}`;
    await page.locator("#lead-phone").fill(cell);
    await send.click();
    await expect.see("Escribe tu correo.");
    await page.locator("#lead-email").fill("jose.garcia");
    await send.click();
    await expect.see("Ese correo no se ve bien.");
    await page.locator("#lead-email").fill("jose.garcia@gmail.com"); // no corporate domain asked for
    // unticked: held on the page
    await page.locator("#lead-consent").uncheck();
    await send.click();
    await expect.see(
      "Marca la casilla para que podamos escribirte o llamarte.",
    );
    expect.eq(posts.length, 0, "nothing posted until every field and the box");
    // back through the questions and forward again: every entry is as it was left
    const back = page.locator("[data-cy='l4-lead-back']");
    const next = page.locator("[data-cy='l4-lead-next']");
    await back.click();
    await question("timing").waitFor({ state: "visible" });
    await back.click();
    await question("trade").waitFor({ state: "visible" });
    const chosen = await form.locator("[data-cy='l4-lead-q'] input:checked")
      .evaluateAll((els: HTMLInputElement[]) => els.map((e) => e.value));
    expect.eq(
      chosen.join(","),
      "admin,remodeling,month",
      "the answers are kept",
    );
    await next.click();
    await question("timing").waitFor({ state: "visible" });
    await next.click();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    expect.eq(
      [
        await page.locator("#lead-name").inputValue(),
        await page.locator("#lead-business").inputValue(),
        await page.locator("#lead-email").inputValue(),
      ].join(" | "),
      "José García | Pinturas García LLC | jose.garcia@gmail.com",
      "the entries are kept",
    );
    // ticked again: the request is posted once and the person is thanked in the brief's words
    await page.locator("#lead-consent").check();
    await send.click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    await expect.see("Gracias por tu interés en Monster Assist");
    await expect.see(
      "Nuestro equipo te contactará para conocer tu negocio y mostrarte cómo funciona el servicio. Ten a mano los detalles del trabajo para el que necesitas una cotización o factura.",
    );
    expect.eq(posts.length, 1, "one POST /demo-request");
    const body = posts[0];
    expect.eq(
      [body.mode, body.role, body.trade, body.timing].join(","),
      "assist,admin,remodeling,month",
      "an assist request with the three answers",
    );
    expect.eq(
      [body.name, body.business, body.email].join(" | "),
      "José García | Pinturas García LLC | jose.garcia@gmail.com",
      "the name, the business and the email",
    );
    expect.eq(
      String(body.phone).replace(/\D/g, "").slice(-10),
      cell,
      "the cell",
    );
    expect.eq(
      [body.day, body.time, body.lang, body.consent].join(","),
      ",,es,true",
      "no day, no time; the language and the consent",
    );
    expect.eq(
      [body.page, body.ad].join("?ad="),
      "/landing4?ad=video1",
      "the page and the ad ride along (REQ-211)",
    );
    // a sent request is a pixel Lead (the fake records every call)
    const lead = await page.evaluate(() =>
      ((globalThis as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
        .filter((c) => c[0] === "track" && c[1] === "Lead").length
    );
    expect.eq(lead, 1, "one Lead on the pixel");
  }));

/** REQ-1183 — what the page says to every trade, and the question that asks which one */
const GENERIC = {
  es: {
    tag: "Para contratistas y negocios de oficios", // REQ-1184
    was: "Para negocios de pintura y remodelación",
    description:
      "Cotizaciones, contratos y facturas para contratistas y negocios de oficios. Comparte los detalles de tu trabajo en español y recibe ayuda de nuestro equipo con Monster Assist.",
    trade: // REQ-1185
      "¿A qué se dedica tu negocio? / A/C / Plomería / Electricidad / Mecánica / Framing / Pintura / Jardinería / Limpieza / Techos / Pisos / Remodelación / Otro",
    other: "Otro",
  },
  en: {
    tag: "For trade and contracting businesses", // REQ-1184
    was: "For painting and remodeling businesses",
    description:
      "Quotes, contracts and invoices for trade and contracting businesses. Share your job details in Spanish and get help from our team with Monster Assist.",
    trade: // REQ-1185
      "What does your business do? / HVAC / Plumbing / Electrical / Mechanical / Framing / Painting / Landscaping / Cleaning / Roofing / Flooring / Remodeling / Other",
    other: "Other",
  },
} as const;
/** what names one trade — the words the page carried while it was the painting campaign's */
const TRADE_WORDS =
  "pintur|pintar|pintor|paint|drywall|remodel|\\bpisos?\\b|azulejo|flooring|\\btile|habitaci|\\brooms?\\b";

Deno.test("REQ-1183 / REQ-1184 / REQ-1185: /landing4 is generic — the same page for every trade: who it is for (for trade and contracting businesses), the description and the business-name hint name no trade, in Spanish and in English; the only places one is named are the question that asks what the business does — twelve trades, one button each, on one line, three rows on a laptop and four on a phone with the whole card above the fold — and the sample's example jobs; and a business of another service goes through the form and is posted as it answered", (t) =>
  story(t, async ({ page, expect }) => {
    const posts = watchPosts(page, "/demo-request");
    for (const lang of ["es", "en"] as const) {
      const said = GENERIC[lang];
      await page.setViewportSize(DESKTOP);
      await page.goto(`/landing4?lang=${lang}`);
      await expect.see(said.tag);
      await expect.notSee(said.was);
      // the old sample is gone; the new ones (REQ-1186) are jobs of three trades, in their own card
      await expect.notSee("Pintar 3 habitaciones");
      await expect.notSee("Interior painting, 3 rooms");
      await expect.notSee("Job for María López");
      // one read of the whole page: its head, every text on it, every hint in a field
      const read = await page.evaluate((words: string) => {
        const TRADE = new RegExp(words, "i");
        // the question that asks for the trade, and the sample card's three example jobs
        const ASKS =
          "[data-cy='l4-lead-q'][data-q='trade'],[data-cy='l4-sample']";
        const named: string[] = [];
        const walk = document.createTreeWalker(document.body, 4);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const text = (n.textContent ?? "").trim();
          const el = n.parentElement;
          if (!text || !el || el.closest("script,style")) continue;
          if (el.closest(ASKS)) continue;
          if (TRADE.test(text)) named.push(text.slice(0, 70));
        }
        const hints = [
          ...document.querySelectorAll<HTMLInputElement>("input[placeholder]"),
        ].map((i) => i.placeholder);
        const head = [
          document.title,
          ...[...document.querySelectorAll<HTMLMetaElement>(
            "meta[name='description'],meta[property^='og:'],meta[name^='twitter:']",
          )].map((m) => m.content),
        ];
        for (const s of [...hints, ...head]) {
          if (TRADE.test(s)) named.push(s.slice(0, 70));
        }
        const q = document.querySelector<HTMLElement>(
          "[data-cy='l4-lead-q'][data-q='trade']",
        );
        return {
          named,
          description: document.querySelector<HTMLMetaElement>(
            "meta[name='description']",
          )?.content ?? "",
          hint: document.querySelector<HTMLInputElement>("#lead-business")
            ?.placeholder ?? "",
          trade: q
            ? [
              q.querySelector("legend")?.textContent ?? "",
              ...[...q.querySelectorAll("label")].map((l) =>
                l.textContent ?? ""
              ),
            ].map((s) => s.trim()).join(" / ")
            : "",
          values: q
            ? [...q.querySelectorAll<HTMLInputElement>("input")].map((i) =>
              i.value
            ).join(",")
            : "",
        };
      }, TRADE_WORDS);
      expect.eq(
        read.named.join(" | "),
        "",
        `${lang}: no trade is named outside the question that asks for one`,
      );
      expect.eq(read.description, said.description, `${lang}: the description`);
      expect.eq(read.hint, "Servicios García", `${lang}: the business hint`);
      expect.eq(read.trade, said.trade, `${lang}: the trade question`);
      expect.eq(
        read.values,
        TRADE_IDS,
        `${lang}: its options`,
      );
      // the question on view: every option on one line on a laptop, a phone and a short phone;
      // and where the first question's whole card is above the fold (REQ-1175: a laptop, a
      // phone), this one's is too
      for (const size of [LAPTOP, PHONE, SHORT_PHONE]) {
        await page.setViewportSize(size);
        await page.goto(`/landing4?lang=${lang}`);
        const role = page.locator(
          "[data-cy='l4-lead-q'][data-q='role'] input[value='owner']",
        );
        const trade = page.locator("[data-cy='l4-lead-q'][data-q='trade']");
        await clickUntil(page, "[data-cy='l4-lead-next']", async () => {
          if (await trade.isVisible()) return true;
          if (!(await role.isChecked())) {
            await role.check({ force: true }).catch(() => {});
          }
          return await trade.isVisible();
        });
        const laid = await page.evaluate(() => {
          const q = document.querySelector<HTMLElement>(
            "[data-cy='l4-lead-q'][data-q='trade']",
          )!;
          const rows = [...q.querySelectorAll<HTMLElement>("label span")].map(
            (s) => {
              // the lines the words themselves take (a button is taller than its one line)
              const range = document.createRange();
              range.selectNodeContents(s);
              const tops = new Set(
                [...range.getClientRects()].map((r) => Math.round(r.top)),
              );
              return {
                text: (s.textContent ?? "").trim(),
                lines: tops.size,
                clipped: s.scrollWidth > s.clientWidth + 1,
              };
            },
          );
          const bar = document.querySelector<HTMLElement>(
            "[data-cy='l4-stickybar']",
          );
          const shown = bar && getComputedStyle(bar).display !== "none";
          const fold = innerHeight -
            (shown && bar ? bar.getBoundingClientRect().height : 0);
          const card = document.querySelector<HTMLElement>(
            "[data-cy='l4-lead']",
          )!.getBoundingClientRect();
          const spans = [...q.querySelectorAll<HTMLElement>("label span")];
          return {
            rows,
            fold,
            card: card.bottom,
            scrollY,
            wide: document.documentElement.scrollWidth,
            // REQ-1185 — how many rows the buttons pack into, and the smallest one's height
            packed: new Set(
              spans.map((x) => Math.round(x.getBoundingClientRect().top)),
            ).size,
            low: Math.min(
              ...spans.map((x) => x.getBoundingClientRect().height),
            ),
          };
        });
        const at = `${lang} ${size.width}×${size.height}`;
        expect.eq(
          laid.rows.filter((r) => r.lines !== 1 || r.clipped).map((r) =>
            `${r.text} (${r.lines} lines)`
          ).join(" | "),
          "",
          `${at}: every option of the trade question is on one line, unclipped`,
        );
        expect.eq(laid.rows.length, 12, `${at}: twelve trades (REQ-1185)`);
        expect(
          laid.low >= 44,
          `${at}: every button is a finger's size (the smallest is ${laid.low} px tall)`,
        );
        if (size === LAPTOP) {
          expect.eq(laid.packed, 3, `${at}: the twelve pack into three rows`);
        }
        if (size === PHONE) {
          expect.eq(laid.packed, 4, `${at}: the twelve pack into four rows`);
        }
        if (size !== SHORT_PHONE) {
          expect(
            laid.scrollY === 0 && laid.card <= laid.fold,
            `${at}: the whole card is above the fold with the trade question on view (${
              Math.round(laid.card)
            } ≤ ${Math.round(laid.fold)}, scrolled ${laid.scrollY})`,
          );
        }
        expect(
          laid.wide <= size.width,
          `${at}: nothing wider than the window (${laid.wide})`,
        );
      }
    }
    // a business of another service: through the form like any other
    await page.setViewportSize(DESKTOP);
    await page.goto("/landing4?lang=es&ad=video1");
    const form = page.locator("[data-cy='l4-lead-form']");
    const question = (q: string) =>
      form.locator(`[data-cy='l4-lead-q'][data-q='${q}']`);
    await clickUntil(
      page,
      "[data-cy='l4-lead-q'][data-q='role'] input[value='owner']",
      () => question("trade").isVisible(),
    );
    await question("trade").locator("input[value='other']").check();
    await question("timing").waitFor({ state: "visible" });
    await question("timing").locator("input[value='week']").check();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    await page.locator("#lead-name").fill("Rosa Méndez");
    await page.locator("#lead-business").fill("Limpieza Total LLC");
    const cell = `512${digits()}`;
    await page.locator("#lead-phone").fill(cell);
    await page.locator("#lead-email").fill("rosa@limpiezatotal.com");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    await expect.see("Gracias por tu interés en Monster Assist");
    expect.eq(posts.length, 1, "one POST /demo-request");
    expect.eq(
      [posts[0].mode, posts[0].role, posts[0].trade, posts[0].timing].join(
        ",",
      ),
      "assist,owner,other,week",
      "an assist request from a business of another service",
    );
    expect.eq(
      [posts[0].business, posts[0].page, posts[0].ad].join(" | "),
      "Limpieza Total LLC | /landing4 | video1",
      "the business, the page and the ad",
    );
  }));

Deno.test("REQ-1185: a roofer finds their trade among the buttons — tapping it moves on, and the request is posted with it", (t) =>
  story(t, async ({ page, expect }) => {
    const posts = watchPosts(page, "/demo-request");
    await page.setViewportSize(PHONE);
    await page.goto("/landing4?lang=es");
    const form = page.locator("[data-cy='l4-lead-form']");
    const question = (q: string) =>
      form.locator(`[data-cy='l4-lead-q'][data-q='${q}']`);
    await clickUntil(
      page,
      "[data-cy='l4-lead-q'][data-q='role'] input[value='owner']",
      () => question("trade").isVisible(),
    );
    await expect.see("¿A qué se dedica tu negocio?");
    for (
      const label of ["A/C", "Plomería", "Electricidad", "Techos", "Otro"]
    ) {
      expect(
        await question("trade").getByText(label, { exact: true }).isVisible(),
        `the button "${label}" is on view`,
      );
    }
    // a finger lands on the button's own radio, which covers it
    await question("trade").locator("label.l4-opt", {
      has: page.getByText("Techos", { exact: true }),
    }).locator("input").click();
    await question("timing").waitFor({ state: "visible" });
    await question("timing").locator("input[value='month']").check();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    await page.locator("#lead-name").fill("Luis Ortega");
    await page.locator("#lead-business").fill("Techos Ortega");
    await page.locator("#lead-phone").fill(`512${digits()}`);
    await page.locator("#lead-email").fill("luis@techosortega.com");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    expect.eq(posts.length, 1, "one POST /demo-request");
    expect.eq(
      [posts[0].mode, posts[0].role, posts[0].trade, posts[0].timing].join(","),
      "assist,owner,roofing,month",
      "the request carries the trade that was tapped",
    );
  }));

Deno.test("REQ-1186: the sample is a message typed in a hurry that becomes a real quote — the first one whole in the server's HTML; on view it is typed letter by letter, then the quote arrives with who it is from, the client's address, phone and email, every line with its price, the total, the deposit and the balance; the next sample follows without the card changing height; a numbered button picks one and ends the turns; nothing moves for a person who asked for no motion; it fits a phone", (t) =>
  story(t, async ({ page, expect, http }) => {
    const card = page.locator("[data-cy='l4-sample']");
    const state = () =>
      card.evaluate((el: HTMLElement) => {
        const msg = el.querySelector<HTMLElement>("[data-cy='l4-sample-msg']");
        return {
          phase: el.dataset.phase ?? "",
          sample: el.dataset.sample ?? "",
          typed: Number(msg?.getAttribute("data-typed") ?? -1),
          full: (msg?.textContent ?? "").length,
          seen: msg?.querySelector(".l4-sample__typed")?.textContent ?? "",
          height: Math.round(el.getBoundingClientRect().height),
        };
      });
    const until = async (
      what: string,
      ok: (s: Awaited<ReturnType<typeof state>>) => boolean,
      ms = 20_000,
    ) => {
      const end = Date.now() + ms;
      let last = await state();
      while (Date.now() < end) {
        last = await state();
        if (ok(last)) return last;
        await page.waitForTimeout(60);
      }
      throw new Error(`${what} never happened — ${JSON.stringify(last)}`);
    };

    // the server's HTML: the first sample whole — no script needed to read it
    const res = await http("/landing4?lang=es");
    const html = await res.text();
    expect(html.includes("Sarah Johnson"), "the first quote is in the HTML");
    expect(
      html.replace(/<[^>]+>/g, "").includes(FIRST_MSG),
      "the first message is in the HTML, whole",
    );

    await page.setViewportSize(LAPTOP);
    await page.goto("/landing4?lang=es");
    await expect.see("Tu mensaje, en español");
    await card.scrollIntoViewIfNeeded();
    // on view: the message is typed from its first letter …
    const typing = await until(
      "typing",
      (s) => s.phase === "typing" && s.typed > 3 && s.typed < s.full,
    );
    expect.eq(typing.sample, "painting", "the first sample is typed first");
    expect.eq(
      typing.seen,
      FIRST_MSG.slice(0, typing.seen.length),
      "what is on view is the start of the message",
    );
    expect.eq(typing.full, FIRST_MSG.length, "the box holds the whole message");
    const more = await until("more letters", (s) => s.typed > typing.typed);
    expect(more.typed > typing.typed, "letter after letter");
    // … then the quote arrives
    const ready = await until(
      "the quote",
      (s) => s.phase === "ready" && s.sample === "painting",
    );
    expect.eq(ready.typed, ready.full, "the message is whole");
    await expect.see(FIRST_MSG);
    const doc = page.locator("[data-cy='l4-sample-doc']");
    // it fades in: a moment later it is in full view, its lines with it
    await page.waitForFunction(
      () => {
        const el = document.querySelector<HTMLElement>(
          "[data-cy='l4-sample-doc']",
        );
        const cells = [
          ...(el?.querySelectorAll<HTMLElement>("tbody td") ?? []),
        ];
        return !!el && getComputedStyle(el).opacity === "1" &&
          cells.every((c) => getComputedStyle(c).opacity === "1");
      },
      null,
      { timeout: 5_000 },
    );
    const text = async (sel: string) =>
      ((await doc.locator(sel).innerText()) ?? "").replace(/\s+/g, " ").trim();
    expect.eq(
      await text("[data-cy='l4-doc-from']"),
      "FROM Tu negocio Tu logo, tu teléfono y tu licencia",
      "who it is from: the visitor's own business",
    );
    expect.eq(
      await text("[data-cy='l4-doc-to']"),
      "TO Sarah Johnson 1600 Oak Street Raleigh, NC 27601 (919) 555-0142 sarah.johnson@mail.example",
      "the client: the name, the address, the phone, the email",
    );
    expect.eq(
      await text(".l4-doc__table tbody"),
      "Paint 3 bedrooms: walls and ceilings, two coats $1,150 Baseboards: sand, caulk and paint $350 Wall repair: patch, tape and sand before paint $300",
      "every line with its price — the ones the message gave",
    );
    expect.eq(
      await text(".l4-doc__table tfoot"),
      "Agreement value $1,800",
      "the total",
    );
    expect.eq(
      await text(".l4-doc__pay"),
      "Deposit · Due on signing $900 Balance · On completion $900",
      "the deposit and the balance",
    );
    await expect.see("Quote + Agreement");
    await expect.see("Q-027");
    expect.eq(await text(".l4-doc__sign"), "SIGN HERE", "the line to sign on");
    expect.eq(
      await doc.evaluate((el: HTMLElement) => getComputedStyle(el).opacity),
      "1",
      "the quote is in full view",
    );
    // the next sample is typed and its document follows (REQ-1201: example 1's quote as the
    // deposit invoice); the card is as tall as it was
    const second = await until(
      "the second example",
      (s) => s.phase === "ready" && s.sample === "painting-deposit",
      30_000,
    );
    await expect.see("INV-041");
    expect.eq(second.height, ready.height, "the card did not change height");
    // a numbered button: that sample, whole, and the turns end
    const third = page.locator("[data-cy='l4-sample-step']").nth(2);
    expect.eq(
      await third.getAttribute("title"),
      "Ejemplo 3 de 4",
      "the third button's name",
    );
    await third.click();
    const picked = await until(
      "the picked sample",
      (s) => s.phase === "ready" && s.sample === "landscaping",
    );
    expect.eq(picked.typed, picked.full, "the picked message is whole");
    expect.eq(await third.getAttribute("aria-pressed"), "true", "it is marked");
    await expect.see("Karen Davis");
    await page.waitForTimeout(8_000);
    const later = await state();
    expect.eq(
      `${later.sample} ${later.phase}`,
      "landscaping ready",
      "eight seconds on, the picked sample is still there",
    );

    // no motion asked for: the first sample stays whole, nothing is typed
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/landing4?lang=en");
    await expect.see("Your message, in Spanish");
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(2_500);
    const still = await state();
    expect.eq(
      `${still.sample} ${still.phase} ${still.typed === still.full}`,
      "painting ready true",
      "reduced motion: the first sample, whole, not typed",
    );
    expect.eq(
      await text("[data-cy='l4-doc-from']"),
      "FROM Your business Your logo, your phone and your license",
      "the English page words what is around the quote",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // a phone: the card fits the window's width and nothing in the quote is cut
    await page.setViewportSize(PHONE);
    await page.goto("/landing4?lang=es");
    await card.scrollIntoViewIfNeeded();
    await holdFirstSample(page);
    const fit = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>("[data-cy='l4-sample']")!;
      const cut = [...el.querySelectorAll<HTMLElement>(
        "[data-cy='l4-sample-doc'] *",
      )].filter((x) =>
        x.children.length === 0 && x.scrollWidth > x.clientWidth + 1
      ).map((x) => (x.textContent ?? "").slice(0, 30));
      const r = el.getBoundingClientRect();
      return {
        wide: document.documentElement.scrollWidth,
        left: Math.round(r.left),
        right: Math.round(r.right),
        cut,
      };
    });
    expect(
      fit.wide <= PHONE.width,
      `nothing wider than the phone (${fit.wide})`,
    );
    expect(
      fit.left >= 0 && fit.right <= PHONE.width,
      `the card is inside the window (${fit.left}–${fit.right})`,
    );
    expect.eq(fit.cut.join(" | "), "", "nothing in the quote is cut");
  }));

Deno.test("REQ-1187: Monster Assist's card registers like the other two — its button says Registrarme and opens the app's sign-up; the demo request is still at the top of the page and on the bar", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto("/landing4?lang=es");
    const labels = await page.locator("[data-cy='l4-plan-cta']").evaluateAll((
      els: HTMLAnchorElement[],
    ) =>
      els.map((a) =>
        `${a.closest("[data-plan]")?.getAttribute("data-plan")}: ${
          (a.textContent ?? "").trim()
        } → ${a.getAttribute("href")}`
      )
    );
    expect.eq(
      labels.join(" | "),
      // REQ-1200: the sign-up page, in the page's language
      "free: Empezar gratis → /signup?lang=es | monster: Registrarme → /signup?lang=es | assist: Registrarme → /signup?lang=es",
      "the three cards' buttons",
    );
    expect.eq(
      await page.locator("[data-cy='l4-plans'] a[href='#demo']").count(),
      0,
      "no card sends the visitor back to the questions",
    );
    expect(
      await page.locator("[data-cy='l4-nav'] a[href='#demo']").count() === 1 &&
        await page.locator("[data-cy='l4-stickybar'] a[href='#demo']")
            .count() === 1,
      "the demo request is still on the nav and on the bar",
    );
    await page.locator(
      "[data-cy='l4-plan'][data-plan='assist'] [data-cy='l4-plan-cta']",
    ).click();
    await page.waitForURL(/\/signup(\?|$)/, { timeout: 15_000 });
    expect.eq(
      new URL(page.url()).pathname,
      "/signup",
      "the button opened the sign-up (REQ-1200)",
    );
  }));

const JSON_HEADERS = { "content-type": "application/json" };

Deno.test("REQ-1188: the demo request is captured as it is typed, sent or not — nothing goes before the person does anything; an answer, then the name, the cell and the email are each saved a moment after they change (a word, not a letter, per save), all under one id with the page and the ad; a tab that is hidden sends what it holds at once; the report is closed to the public and shows the super admin who started the form and where they stopped, on the admin page too; and a request that is sent marks its draft sent", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const saves = watchPosts(page, "/lead-draft");
    const lastWith = async (
      what: string,
      ok: (b: Record<string, unknown>) => boolean,
    ) => {
      for (let i = 0; i < 100; i++) {
        const hit = [...saves].reverse().find(ok);
        if (hit) return hit;
        await page.waitForTimeout(100);
      }
      throw new Error(
        `no save with ${what} — ${JSON.stringify(saves.slice(-2))}`,
      );
    };
    const who = `Luis ${digits()}`;
    await page.setViewportSize(DESKTOP);
    await page.goto("/landing4?lang=es&ad=video1");
    const form = page.locator("[data-cy='l4-lead-form']");
    const question = (q: string) =>
      form.locator(`[data-cy='l4-lead-q'][data-q='${q}']`);
    // a visitor who only looks sends nothing
    await page.waitForTimeout(1_500);
    expect.eq(saves.length, 0, "nothing is saved before anything is answered");

    // the first answer is a draft
    await clickUntil(
      page,
      "[data-cy='l4-lead-q'][data-q='role'] input[value='owner']",
      () => question("trade").isVisible(),
    );
    const first = await lastWith("the role", (b) => b.role === "owner");
    const id = String(first.id);
    expect(/^[a-z0-9]{24}$/.test(id), `the draft has an id of its own (${id})`);
    expect.eq(
      [first.page, first.ad, first.lang, first.name].join(" | "),
      "/landing4 | video1 | es | ",
      "the page, the ad and the language ride along",
    );
    await question("trade").locator("input[value='roofing']").click();
    await question("timing").waitFor({ state: "visible" });
    await question("timing").locator("input[value='week']").click();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    const answered = await lastWith(
      "the three answers",
      (b) => b.timing === "week" && b.step === 4,
    );
    expect.eq(
      [answered.role, answered.trade, answered.timing].join(","),
      "owner,roofing,week",
      "the answers as they stand",
    );

    // the name, typed letter by letter: saved a moment after the last letter, not once a letter
    const before = saves.length;
    await page.locator("#lead-name").pressSequentially(who, { delay: 40 });
    const named = await lastWith("the name", (b) => b.name === who);
    expect(
      saves.length - before <= 3,
      `a word, not a letter, per save (${
        saves.length - before
      } saves for ${who.length} letters)`,
    );
    expect.eq(String(named.id), id, "the same draft");
    // half a number is kept as typed: that is where people stop
    await page.locator("#lead-phone").pressSequentially("512555", {
      delay: 30,
    });
    const half = await lastWith(
      "half a cell",
      (b) => String(b.phone).replace(/\D/g, "") === "512555",
    );
    expect.eq(String(half.name), who, "the name is still on the draft");

    // the tab is hidden with a change not saved yet: it goes at once
    await page.locator("#lead-phone").pressSequentially("0142", { delay: 20 });
    await page.locator("#lead-email").fill("luis@techos");
    const n = saves.length;
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "hidden",
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(250);
    expect(saves.length > n, "hiding the tab sent the draft without waiting");
    const hidden = saves.at(-1)!;
    expect.eq(
      [
        hidden.id,
        hidden.name,
        String(hidden.phone).replace(/\D/g, ""),
        hidden.email,
      ].join(" | "),
      `${id} | ${who} | 5125550142 | luis@techos`,
      "what the form held when the tab was hidden",
    );
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        value: "visible",
        configurable: true,
      });
    });
    expect.eq(
      await page.locator("[data-cy='l4-lead-form'] [role='alert']").count(),
      0,
      "saving shows the person nothing",
    );

    // the report: closed to the public …
    const closed = await http("/api/lead-draft/report");
    expect.eq(closed.status, 401, "the report is not public");
    await closed.body?.cancel();
    // … and the super admin's: who started the form and where they stopped
    const phone = `+1512${digits()}`;
    let r = await http("/api/auth/verify", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ phoneNumber: phone, code: "000000" }),
    });
    let body = await r.json();
    let cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
    if (body.recoverable === true) {
      r = await http("/api/auth/start-fresh", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ token: body.recoveryToken }),
      });
      body = await r.json();
      cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
    }
    if (!cookie) {
      throw new Error(`sign-in: no cookie (${JSON.stringify(body)})`);
    }
    const auth = { ...JSON_HEADERS, cookie };
    const boot = await http("/api/admin/bootstrap", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        phoneNumber: phone,
        token: Deno.env.get("SUPERADMIN_BOOTSTRAP_TOKEN") ?? "",
      }),
    });
    expect.eq(boot.status, 200, `bootstrap super admin (${await boot.text()})`);
    const report = await (await http("/api/lead-draft/report", {
      headers: auth,
    })).json();
    const mine = (report.drafts as Record<string, unknown>[]).find((d) =>
      d.id === id
    );
    expect(!!mine, "the draft is in the report");
    expect.eq(
      [
        mine?.name,
        mine?.phone,
        mine?.email,
        mine?.state,
        mine?.stop,
        mine?.page,
      ]
        .join(" | "),
      `${who} | +15125550142 | luis@techos | open | the contact details: name, phone, email filled; business empty | /landing4?ad=video1`,
      "who, how to reach them, and where they stopped",
    );
    expect(
      report.funnel.started >= 1 && report.funnel.phone >= 1,
      "the counts include it",
    );

    // the person sends the form after all: the draft reads sent
    await page.locator("#lead-business").fill("Techos Ortega");
    await page.locator("#lead-email").fill("luis@techosortega.com");
    const posts = watchPosts(page, "/demo-request");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    expect.eq(String(posts[0]?.draft), id, "the request names its draft");
    const after = await (await http("/api/lead-draft/report", {
      headers: auth,
    })).json();
    const done = (after.drafts as Record<string, unknown>[]).find((d) =>
      d.id === id
    );
    expect.eq(
      [done?.state, done?.stop, done?.business].join(" | "),
      "sent | sent | Techos Ortega",
      "the draft of a sent request reads sent",
    );
    const settled = saves.length;
    await page.waitForTimeout(1_200);
    expect.eq(saves.length, settled, "nothing is saved after the form is sent");

    // the admin page's card
    const [name, value] = cookie.split("=");
    const hosts = new Set([
      new URL(baseUrl).hostname,
      "localhost",
      "127.0.0.1",
    ]);
    await page.context().addCookies([...hosts].map((domain) => ({
      name,
      value,
      domain,
      path: "/",
    })));
    await page.goto("/admin?lang=en");
    const card = page.locator("[data-cy='adm-drafts']");
    await card.waitFor({ state: "visible", timeout: 20_000 });
    await expect.see("Demo form: where people stop");
    expect.eq(
      await card.locator("[data-cy='adm-drafts-funnel'] tr").count(),
      10,
      "the ten steps of the funnel",
    );
    const row = card.locator("[data-cy='adm-draft']", { hasText: who });
    expect.eq(await row.count(), 1, "the draft is listed");
    expect.eq(await row.getAttribute("data-state"), "sent", "listed as sent");
    expect(
      ((await row.innerText()) ?? "").includes("+15125550142"),
      "with the cell it left",
    );
  }));
