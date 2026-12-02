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
    await expect.see("Para contratistas y negocios de servicios"); // REQ-1183
    await expect.see("Ayuda con tus cotizaciones,");
    await expect.see("contratos y facturas.");
    await expect.see(
      "Con Monster Assist, puedes compartir los detalles de tu trabajo en español y recibir ayuda de nuestro equipo para preparar tus documentos.",
    );
    await expect.see("Atención por teléfono, texto y correo.");
    await expect.see("Conoce cómo funciona →");
    await expect.see("Solicita una demostración de Monster Assist");
    await expect.see(
      "Cuéntanos sobre tu negocio y te mostramos cómo funciona.",
    );
    await expect.see("Comparte los detalles");
    await expect.see("Cuéntanos sobre el trabajo en español.");
    await expect.see("Revisa tu documento");
    await expect.see(
      "Confirma los detalles y apruébalo antes de enviarlo a tu cliente.",
    );
    // the sample: the Spanish message, the English quote, marked a sample, ready for review
    await expect.see(
      "Trabajo para María López. Materiales y mano de obra: $1,800.",
    );
    await expect.see("Job for María López");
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
    expect.eq(
      photos.join(","),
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
      "/login",
      "Monster Free → the app's sign-up",
    );
    expect.eq(
      await page.locator(
        "[data-cy='l4-plan'][data-plan='monster'] [data-cy='l4-plan-cta']",
      ).getAttribute("href"),
      "/login",
      "Monster → the app's sign-up",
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
    // every button lands: how it works, then the demo form from the nav and from the Assist card
    await page.locator("[data-cy='l4-hero'] a[href='#como-funciona']").click();
    expect(
      await inView(page, "#como-funciona"),
      "Conoce cómo funciona scrolls to the steps",
    );
    for (
      const from of [
        "[data-cy='l4-plan'][data-plan='assist'] [data-cy='l4-plan-cta']",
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
    await expect.see("For contractors and service businesses"); // REQ-1183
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
      "¿A qué se dedica tu negocio? / Construcción o remodelación / Jardinería o limpieza / Plomería, electricidad o A/C / Otro servicio",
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
    await question("trade").locator("input[value='construction']").check();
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
      "admin,construction,month",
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
      "assist,admin,construction,month",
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
    tag: "Para contratistas y negocios de servicios",
    was: "Para negocios de pintura y remodelación",
    description:
      "Cotizaciones, contratos y facturas para contratistas y negocios de servicios. Comparte los detalles de tu trabajo en español y recibe ayuda de nuestro equipo con Monster Assist.",
    trade:
      "¿A qué se dedica tu negocio? / Construcción o remodelación / Jardinería o limpieza / Plomería, electricidad o A/C / Otro servicio",
  },
  en: {
    tag: "For contractors and service businesses",
    was: "For painting and remodeling businesses",
    description:
      "Quotes, contracts and invoices for contractors and service businesses. Share your job details in Spanish and get help from our team with Monster Assist.",
    trade:
      "What does your business do? / Construction or remodeling / Landscaping or cleaning / Plumbing, electrical or HVAC / Another service",
  },
} as const;
/** what names one trade — the words the page carried while it was the painting campaign's */
const TRADE_WORDS =
  "pintur|pintar|pintor|paint|drywall|remodel|\\bpisos?\\b|azulejo|flooring|\\btile|habitaci|\\brooms?\\b";

Deno.test("REQ-1183: /landing4 is generic — the same page for every trade: who it is for, the description, the sample and the business-name hint name no trade, in Spanish and in English; the only place one is named is the question that asks what the business does, which lists the whole field on one line each; and a business of another service goes through the form and is posted as it answered", (t) =>
  story(t, async ({ page, expect }) => {
    const posts = watchPosts(page, "/demo-request");
    for (const lang of ["es", "en"] as const) {
      const said = GENERIC[lang];
      await page.setViewportSize(DESKTOP);
      await page.goto(`/landing4?lang=${lang}`);
      await expect.see(said.tag);
      await expect.notSee(said.was);
      // the sample: a job of no trade, the Spanish message and the English quote it became
      await expect.see(
        "Trabajo para María López. Materiales y mano de obra: $1,800.",
      );
      await expect.see("Job for María López");
      await expect.notSee("Pintar 3 habitaciones");
      await expect.notSee("Interior painting, 3 rooms");
      // one read of the whole page: its head, every text on it, every hint in a field
      const read = await page.evaluate((words: string) => {
        const TRADE = new RegExp(words, "i");
        const ASKS = "[data-cy='l4-lead-q'][data-q='trade']";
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
        const q = document.querySelector<HTMLElement>(ASKS);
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
        "construction,landscaping,plumbing,other",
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
              const line = parseFloat(getComputedStyle(s).lineHeight);
              const pad = parseFloat(getComputedStyle(s).paddingTop) +
                parseFloat(getComputedStyle(s).paddingBottom);
              return {
                text: (s.textContent ?? "").trim(),
                lines: Math.round(
                  (s.getBoundingClientRect().height - pad) /
                    line,
                ),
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
          return {
            rows,
            fold,
            card: card.bottom,
            scrollY,
            wide: document.documentElement.scrollWidth,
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
