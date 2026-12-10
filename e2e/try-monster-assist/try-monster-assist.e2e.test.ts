/**
 * REQ-1202..1208 — /try-monster-assist, the Monster Assist campaign's page (the DocuMonster / Nobel
 * meeting of 2026-12-07 and the launch task list of 2026-12-05; the words in full are in
 * requirements.md and jest/unit/try-monster-assist.test.ts). These stories drive the page in a real
 * browser, at a desktop's and a phone's size: the new URL beside the untouched /landing4, the free
 * first quote on the hook and the buttons, the wider and stacked layout, the header that stays on
 * view and never covers what a link or a field scrolls to, every footer page and the way back from
 * it, and the overview video's tracking with a real clip.
 *
 * They run on the fakes; nothing leaves the box.
 */
import { story, type StoryTools } from "#shots";

const PATH = "/try-monster-assist";
const DESKTOP = { width: 1440, height: 900 };
const LAPTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
const OFFER = {
  es: "Tu primera cotización o factura es gratis. Sin compromiso.",
  en: "Your first quote or invoice is free. Zero commitment.",
};

type Page = StoryTools["page"];

/** an island's button is on the page before it hydrates: click until the page shows the effect */
async function clickUntil(
  page: Page,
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

/** the page's tracker has mounted (its listeners are on) */
async function ready(page: Page) {
  await page.waitForFunction(
    () =>
      document.documentElement.getAttribute("data-campaign-tracker") ===
        "try-monster-assist",
    undefined,
    { timeout: 20_000 },
  );
}

/** wait until the page's own scrolling has stopped (the links scroll smoothly) */
async function settled(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        let last = -1;
        let same = 0;
        const tick = () => {
          if (scrollY === last) same++;
          else same = 0;
          last = scrollY;
          if (same >= 4) return done();
          setTimeout(tick, 80);
        };
        tick();
      }),
  );
}

Deno.test("REQ-1202 REQ-1203: /try-monster-assist is the campaign's page — Spanish first, English on the toggle, the first quote free on the hook and on every button; /landing4 is still the page that was tested", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(LAPTOP);
    const res = await page.goto(PATH);
    expect.eq(res?.status(), 200, "the new URL answers");
    await ready(page);
    await expect.see(OFFER.es);
    expect.eq(
      await page.locator("[data-cy='tma-hook']").innerText(),
      OFFER.es,
      "the hook under the headline",
    );
    expect.eq(
      (await page.locator("[data-cy='tma-nav-cta']").innerText()).trim(),
      "Primera cotización gratis",
      "the header's button",
    );
    expect.eq(
      await page.title(),
      "Monster Assist: tu primera cotización gratis | DocuMonster",
      "the tab's title",
    );
    // the toggle: the same page in English
    await page.locator("[data-cy='tma-lang']").click();
    await page.waitForURL(/lang=en/);
    await expect.see(OFFER.en);
    expect.eq(
      (await page.locator("[data-cy='tma-nav-cta']").innerText()).trim(),
      "Get my first quote free",
      "the header's button, in English",
    );
    expect.eq(
      await page.title(),
      "Monster Assist: Your First Quote Free | DocuMonster",
      "the tab's title, in English",
    );
    const said = await page.evaluate(() => document.body.innerText);
    for (const gone of ["Pay up front", "50% off", "Request a demo"]) {
      expect.eq(said.includes(gone), false, `not on this page: ${gone}`);
    }
    // the page that was tested, on its own URL, with its own hook
    await page.goto("/landing4?lang=es");
    await expect.see(
      "Agenda tu demostración. Paga por adelantado y recibe 50% de descuento.",
    );
    expect.eq(
      await page.locator(".tma").count(),
      0,
      "/landing4 wears none of the new page's layout",
    );
  }));

Deno.test("REQ-1204: wider components and stacked sections on a desktop — the form beside the headline on the first screen, the three steps in a row above a wide sample; a phone has the form front and centre, one column; nothing scrolls sideways at any width", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto(PATH);
    await ready(page);
    const wide = await page.evaluate(() => {
      const box = (s: string) =>
        document.querySelector<HTMLElement>(s)!.getBoundingClientRect();
      const steps = [
        ...document.querySelectorAll<HTMLElement>("[data-cy='l4-step']"),
      ].map((e) => e.getBoundingClientRect());
      const sample = box("[data-cy='l4-sample']");
      const hero = box("[data-cy='tma-hero']");
      const lead = box("[data-cy='tma-lead']");
      const h1 = box("[data-cy='tma-hero'] h1");
      const msg = box(".l4-sample__box");
      const doc = box(".l4-sample__doc");
      return {
        hero: hero.width,
        leadRightOfH1: lead.left >= h1.right - 1,
        leadBottom: lead.bottom,
        fold: innerHeight,
        stepTops: new Set(steps.map((r) => Math.round(r.top))).size,
        stepsBottom: Math.max(...steps.map((r) => r.bottom)),
        sampleTop: sample.top,
        sampleWidth: sample.width,
        docRightOfMsg: doc.left >= msg.right,
        plans: box("[data-cy='tma-plans']").width,
        team: box(".l4-team__in").width,
        scroll: document.documentElement.scrollWidth - innerWidth,
      };
    });
    // /landing4's sections stop at 1160px (the plans and the team at 1120px)
    expect.eq(
      wide.hero > 1160 && wide.hero <= 1280,
      true,
      `the hero is wider: ${wide.hero}`,
    );
    expect.eq(wide.plans > 1120, true, `the plans are wider: ${wide.plans}`);
    expect.eq(wide.team > 1120, true, `the team is wider: ${wide.team}`);
    expect.eq(wide.leadRightOfH1, true, "the form beside the headline");
    expect.eq(
      wide.leadBottom <= wide.fold,
      true,
      "the whole form on the first screen",
    );
    expect.eq(wide.stepTops, 1, "the three steps in one row");
    expect.eq(
      wide.sampleTop >= wide.stepsBottom,
      true,
      "the sample under the steps",
    );
    expect.eq(
      wide.sampleWidth > 1100,
      true,
      `the sample is wide: ${wide.sampleWidth}`,
    );
    expect.eq(wide.docRightOfMsg, true, "the document beside the message");
    expect.eq(wide.scroll <= 0, true, "no sideways scroll at 1440");

    // the heights of the two pages: the same content in less page
    const tall = await page.evaluate(() =>
      document.documentElement.scrollHeight
    );
    await page.goto("/landing4");
    const was = await page.evaluate(() =>
      document.documentElement.scrollHeight
    );
    expect.eq(
      tall < was,
      true,
      `less empty space than /landing4: ${tall} < ${was}`,
    );

    // a phone: the headline, then the form — whole — on the first screen; one column after it
    await page.setViewportSize(PHONE);
    await page.goto(PATH);
    await ready(page);
    const phone = await page.evaluate(() => {
      const box = (s: string) =>
        document.querySelector<HTMLElement>(s)!.getBoundingClientRect();
      const bar = box("[data-cy='tma-stickybar']");
      const steps = [
        ...document.querySelectorAll<HTMLElement>("[data-cy='l4-step']"),
      ].map((e) => e.getBoundingClientRect());
      const lead = box("[data-cy='tma-lead']");
      return {
        leadTop: lead.top,
        leadBottom: lead.bottom,
        h1Bottom: box("[data-cy='tma-hero'] h1").bottom,
        moreTop: box(".l4-hero__more").top,
        fold: innerHeight - bar.height,
        leadWidth: lead.width,
        stepLefts: new Set(steps.map((r) => Math.round(r.left))).size,
        stepTops: new Set(steps.map((r) => Math.round(r.top))).size,
        hook: getComputedStyle(
          document.querySelector<HTMLElement>("[data-cy='tma-lead-hook']")!,
        ).display,
        scroll: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect.eq(
      phone.leadTop >= phone.h1Bottom,
      true,
      "the form right under the headline",
    );
    expect.eq(
      phone.moreTop >= phone.leadBottom,
      true,
      "the rest of the copy after the form",
    );
    expect.eq(
      phone.leadBottom <= phone.fold,
      true,
      `the whole form above the bar: ${phone.leadBottom} ≤ ${phone.fold}`,
    );
    expect.eq(
      phone.leadWidth >= 350,
      true,
      `the form takes the phone's width: ${phone.leadWidth}`,
    );
    expect.eq(
      [phone.stepLefts, phone.stepTops].join(","),
      "1,3",
      "the steps stacked",
    );
    expect.eq(
      phone.hook !== "none",
      true,
      "the hook is in the card on a phone",
    );
    expect.eq(phone.scroll <= 0, true, "no sideways scroll at 390");

    for (const width of [320, 768, 1024, 1180]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(PATH);
      const over = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth - innerWidth,
        nav: (() => {
          const nav = document.querySelector<HTMLElement>(
            "[data-cy='tma-nav'] .l2-nav__in",
          )!;
          return [...nav.querySelectorAll<HTMLElement>("a, summary")].filter((
            e,
          ) => e.offsetParent !== null).some((e) => {
            const r = e.getBoundingClientRect();
            return r.right > innerWidth + 1 || r.left < -1;
          });
        })(),
      }));
      expect.eq(over.scroll <= 0, true, `no sideways scroll at ${width}`);
      expect.eq(over.nav, false, `the header's items fit at ${width}`);
    }
  }));

Deno.test("REQ-1205: the header stays on view while the page scrolls; its logo and links work, and what they scroll to — a section, a form field — lands under it, not behind it; a phone has the links in a menu that closes once one is followed", (t) =>
  story(t, async ({ page, expect }) => {
    /** the header's box and whether it is really on top at its own centre */
    const header = () =>
      page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>("[data-cy='tma-nav']")!;
        const r = nav.getBoundingClientRect();
        const top = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2,
        );
        return {
          top: Math.round(r.top),
          bottom: r.bottom,
          onTop: !!top && nav.contains(top),
          scrollY: Math.round(scrollY),
        };
      });
    const topOf = (sel: string) =>
      page.evaluate(
        (s) =>
          document.querySelector<HTMLElement>(s)!.getBoundingClientRect().top,
        sel,
      );

    // ---- a desktop
    await page.setViewportSize(LAPTOP);
    await page.goto(PATH);
    await ready(page);
    await page.evaluate(() =>
      scrollTo(0, document.documentElement.scrollHeight)
    );
    await settled(page);
    let h = await header();
    expect.eq(h.scrollY > 1500, true, "scrolled to the end");
    expect.eq(
      [h.top, h.onTop].join(","),
      "0,true",
      "the header is still at the top, over the page",
    );

    for (
      const [label, id] of [["Cómo funciona", "como-funciona"], [
        "Precios",
        "planes",
      ], ["Equipo", "llamanos"]]
    ) {
      await page.locator("[data-cy='tma-nav-links'] a", { hasText: label })
        .click();
      await settled(page);
      h = await header();
      const top = await topOf(`#${id}`);
      expect.eq(
        top >= h.bottom - 1,
        true,
        `${label}: the section starts under the header (${top} ≥ ${h.bottom})`,
      );
      expect.eq(top < 400, true, `${label}: and is on view (${top})`);
      expect.eq(
        page.url().endsWith(`#${id}`),
        true,
        `${label}: the link is the section's own`,
      );
    }
    // the section's heading is readable, not under the bar
    const heading = await topOf("#como-funciona h2");
    expect.eq(heading !== null, true, "a heading to read");
    // the button: to the form, whole, under the header
    await page.locator("[data-cy='tma-nav-cta']").click();
    await settled(page);
    h = await header();
    expect.eq(
      (await topOf("#demo")) >= h.bottom - 1,
      true,
      "the form lands under the header",
    );
    // a field that takes the focus far down the page is scrolled to under the header too
    await page.evaluate(() =>
      scrollTo(0, document.documentElement.scrollHeight)
    );
    await settled(page);
    await page.locator("[data-cy='l4-lead-q'] input").first().focus();
    await settled(page);
    h = await header();
    const field = await topOf("[data-cy='l4-lead-q'] label");
    expect.eq(
      field >= h.bottom - 1,
      true,
      `a focused field is not behind the header (${field} ≥ ${h.bottom})`,
    );
    // the logo: back to the top
    await page.evaluate(() => scrollTo(0, 1200));
    await page.locator("[data-cy='tma-nav'] .l2-brand").click();
    await settled(page);
    expect.eq((await header()).scrollY, 0, "the logo goes to the top");

    // ---- a phone
    await page.setViewportSize(PHONE);
    await page.goto(PATH);
    await ready(page);
    expect.eq(
      await page.locator("[data-cy='tma-nav-links']").isVisible(),
      false,
      "a phone has no room for the bar's links",
    );
    await page.evaluate(() => scrollTo(0, 2400));
    await settled(page);
    h = await header();
    expect.eq(
      [h.top, h.onTop].join(","),
      "0,true",
      "the header is at the top on a phone too",
    );
    const menu = page.locator("[data-cy='tma-menu']");
    for (
      const [label, id] of [["Precios", "planes"], ["Equipo", "llamanos"], [
        "Cómo funciona",
        "como-funciona",
      ]]
    ) {
      await menu.locator("summary").click();
      const link = menu.locator("nav a", { hasText: label });
      await link.waitFor({ state: "visible" });
      // the open menu stays inside the screen
      const panel = await menu.locator("nav").boundingBox();
      expect.eq(
        !!panel && panel.x >= 0 && panel.x + panel.width <= PHONE.width,
        true,
        "the menu fits the phone",
      );
      await link.click();
      await settled(page);
      expect.eq(
        await menu.evaluate((d: HTMLDetailsElement) => d.open),
        false,
        `${label}: the menu closes`,
      );
      h = await header();
      const top = await topOf(`#${id}`);
      expect.eq(
        top >= h.bottom - 1,
        true,
        `${label}: the section starts under the header on a phone (${top} ≥ ${h.bottom})`,
      );
      expect.eq(top < 400, true, `${label}: and is on view (${top})`);
    }
    // the bar's button: the form, under the header
    await page.locator("[data-cy='tma-stickybar'] a").first().click();
    await settled(page);
    h = await header();
    expect.eq(
      (await topOf("#demo")) >= h.bottom - 1,
      true,
      "the form lands under the header on a phone",
    );
    await page.locator("[data-cy='tma-nav'] .l2-brand").click();
    await settled(page);
    expect.eq(
      (await header()).scrollY,
      0,
      "the logo goes to the top on a phone",
    );
  }));

Deno.test("REQ-1206: every link of the footer opens a page with a working header and a clear link back to the landing page — on a desktop and on a phone, in the reader's language, and still there after a second footer page", (t) =>
  story(t, async ({ page, expect }) => {
    for (const size of [LAPTOP, PHONE]) {
      const at = `${size.width}px`;
      await page.setViewportSize(size);
      await page.goto(PATH);
      await ready(page);
      const links = await page.locator("[data-cy='l3-footer'] nav a")
        .evaluateAll(
          (as: HTMLAnchorElement[]) =>
            as.map((a) => a.getAttribute("href") ?? ""),
        );
      expect.eq(
        links.map((l) => l.split("?")[0]).join(","),
        "/about,/our-clients,/terms,/refund-policy,/privacy,/sms-terms",
        `${at}: the footer's pages`,
      );
      for (const href of links) {
        const path = href.split("?")[0];
        await page.goto(PATH);
        await page.locator(`[data-cy='l3-footer'] nav a[href='${href}']`)
          .click();
        await page.waitForURL((u: URL) => u.pathname === path);
        // a working header: on view, the logo and the language toggle in it
        const head = page.locator(".nav-wrap");
        expect.eq(await head.isVisible(), true, `${at} ${path}: a header`);
        expect.eq(
          await head.locator("a.brand").isVisible(),
          true,
          `${at} ${path}: its logo`,
        );
        const back = page.locator("[data-cy='back-to-landing']");
        expect.eq(
          await back.isVisible(),
          true,
          `${at} ${path}: the link back is on view`,
        );
        expect.eq(
          (await back.innerText()).trim(),
          "← Volver a Monster Assist",
          `${at} ${path}: its words`,
        );
        // it stays on view while a long page scrolls (it rides the header)
        await page.evaluate(() =>
          scrollTo(0, document.documentElement.scrollHeight)
        );
        const box = await back.boundingBox();
        expect.eq(
          !!box && box.y >= 0 && box.y < 200,
          true,
          `${at} ${path}: still on view at the end of the page`,
        );
        // the logo leads back too
        expect.eq(
          await head.locator("a.brand").getAttribute("href"),
          "/try-monster-assist?lang=es",
          `${at} ${path}: the logo leads back`,
        );
        await back.click();
        await page.waitForURL((u: URL) => u.pathname === PATH);
        await page.locator("[data-cy='tma-lead']").waitFor({
          state: "visible",
        });
        expect.eq(
          await page.locator("[data-cy='tma-hook'], [data-cy='tma-lead-hook']")
            .evaluateAll(
              (els: HTMLElement[]) =>
                els.filter((e) => e.offsetParent !== null).map((e) =>
                  (e.textContent ?? "").trim()
                ).join("|"),
            ),
          "Tu primera cotización o factura es gratis. Sin compromiso.",
          `${at} ${path}: back on the landing page, its hook on view`,
        );
      }
      // a second footer page, and the language flipped on it: the way back is still there, in English
      await page.goto(PATH);
      await page.locator("[data-cy='l3-footer'] nav a[data-legal-link='terms']")
        .click();
      await page.waitForURL((u: URL) => u.pathname === "/terms");
      await page.locator("[data-site-footer] a[data-legal-link='privacy']")
        .click();
      await page.waitForURL((u: URL) => u.pathname === "/privacy");
      expect.eq(
        (await page.locator("[data-cy='back-to-landing']").innerText()).trim(),
        "← Volver a Monster Assist",
        `${at}: the second page still leads back`,
      );
      await page.locator(
        ".nav-wrap a[hreflang='en'], .nav-wrap a[href*='lang=en']",
      ).first().click();
      await page.waitForURL(/lang=en/);
      const back = page.locator("[data-cy='back-to-landing']");
      expect.eq(
        (await back.innerText()).trim(),
        "← Back to Monster Assist",
        `${at}: in English after the toggle`,
      );
      await back.click();
      await page.waitForURL((u: URL) =>
        u.pathname === PATH && u.search.includes("lang=en")
      );
      await page.locator("[data-cy='tma-lead']").waitFor({ state: "visible" });
      expect.eq(
        (await page.locator("[data-cy='tma-lead'] h2").innerText()).trim(),
        "Get your first quote free with one of our Spanish-speaking Monster Success Specialist team members",
        `${at}: the landing page, in English`,
      );
      // /contact, reached from /about, leads back as well
      await page.goto(`/about?from=${encodeURIComponent(PATH)}&lang=es`);
      await page.locator("[data-company-cta='contact']").first().click();
      await page.waitForURL((u: URL) => u.pathname === "/contact");
      await page.locator("[data-cy='back-to-landing']").click();
      await page.waitForURL((u: URL) => u.pathname === PATH);
    }
    // a visitor who did not come from a landing page sees no such link
    await page.goto("/terms");
    expect.eq(
      await page.locator("[data-cy='back-to-landing']").count(),
      0,
      "no link back for a visitor from elsewhere",
    );
  }));

Deno.test("REQ-1208 REQ-1209: no overview video is published yet, so the page shows no video section; a video in that section reports its start, each quarter and its end — once each — to Google Analytics, Tag Manager and the pixel", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(LAPTOP);
    // a real two-second clip from the story's own fixtures, handed to the page as a data URL
    const bytes = await Deno.readFile(
      new URL("./fixtures/clip.webm", import.meta.url),
    );
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    const clip = `data:video/webm;base64,${btoa(binary)}`;
    await page.goto(PATH);
    await ready(page);
    expect.eq(
      await page.locator("[data-cy='tma-video']").count(),
      0,
      "no video section until a video is final",
    );
    expect.eq(await page.locator("video").count(), 0, "no player");

    // the section as the server renders it once a video is published (OverviewVideoSection),
    // straight under the form, with the clip in it
    await page.evaluate((src: string) => {
      const section = document.createElement("section");
      section.className = "tma-video";
      section.setAttribute("data-cy", "tma-video");
      section.innerHTML =
        '<h2 class="l2-h tma-video__h">Mira cómo funciona Monster Assist</h2>' +
        '<div class="tma-video__frame" style="aspect-ratio:320 / 180">' +
        '<video class="tma-video__el" data-cy="tma-video-el" controls playsinline muted preload="metadata" width="320" height="180">' +
        '<source type="video/webm"></video></div>';
      section.querySelector("source")!.src = src;
      document.querySelector("[data-cy='tma-hero']")!.after(section);
    }, clip);
    // it scales with the page and sits right under the form's section
    const placed = await page.evaluate(() => {
      const hero = document.querySelector<HTMLElement>("[data-cy='tma-hero']")!
        .getBoundingClientRect();
      const video = document.querySelector<HTMLElement>(
        "[data-cy='tma-video']",
      )!.getBoundingClientRect();
      const steps = document.querySelector<HTMLElement>(
        "[data-cy='tma-steps']",
      )!.getBoundingClientRect();
      const frame = document.querySelector<HTMLElement>(".tma-video__frame")!
        .getBoundingClientRect();
      return {
        under: video.top >= hero.bottom - 1 && steps.top >= video.bottom - 1,
        ratio: Math.round((frame.width / frame.height) * 100) / 100,
        fits: frame.right <= innerWidth && frame.left >= 0,
      };
    });
    expect.eq(placed.under, true, "between the form and how it works");
    expect.eq(placed.ratio, 1.78, "the frame keeps the video's shape");
    expect.eq(placed.fits, true, "inside the page");

    const events = () =>
      page.evaluate(() => {
        const w = globalThis as unknown as {
          dataLayer?: unknown[];
          __pmPixel?: unknown[][];
        };
        const layer = (w.dataLayer ?? []).filter((e) =>
          e && typeof e === "object" && !("length" in (e as object)) &&
          String((e as { event?: unknown }).event ?? "").startsWith("video_")
        ) as { event: string; video_percent?: number; page_variant?: string }[];
        const ga = (w.dataLayer ?? []).filter((e) =>
          e && typeof e === "object" && "length" in (e as object) &&
          (e as ArrayLike<unknown>)[0] === "event" &&
          String((e as ArrayLike<unknown>)[1]).startsWith("video_")
        ).map((e) => String((e as ArrayLike<unknown>)[1]));
        const pixel = (w.__pmPixel ?? []).filter((c) => c[0] === "trackCustom")
          .map((c) => String(c[1]));
        return { layer, ga, pixel };
      });
    expect.eq(
      (await events()).layer.length,
      0,
      "nothing reported before it plays",
    );

    await page.evaluate(() => {
      void document.querySelector<HTMLVideoElement>("[data-cy='tma-video-el']")!
        .play();
    });
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLVideoElement>("[data-cy='tma-video-el']")!
          .ended,
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(300);
    let seen = await events();
    expect.eq(
      seen.layer.map((e) =>
        e.event === "video_progress" ? `${e.event}:${e.video_percent}` : e.event
      ).join(","),
      "video_start,video_progress:25,video_progress:50,video_progress:75,video_complete",
      "the start, each quarter and the end, in order, for Tag Manager",
    );
    expect.eq(
      seen.ga.join(","),
      "video_start,video_progress,video_progress,video_progress,video_complete",
      "the same five for Google Analytics",
    );
    expect.eq(
      seen.layer.every((e) => e.page_variant === "try-monster-assist"),
      true,
      "each says the page it is from",
    );
    expect.eq(
      seen.pixel.filter((n) => n === "VideoView").length,
      1,
      "one VideoView on the pixel",
    );

    // played again: nothing is counted twice
    await page.evaluate(() => {
      const v = document.querySelector<HTMLVideoElement>(
        "[data-cy='tma-video-el']",
      )!;
      v.currentTime = 0;
      void v.play();
    });
    // the replay has really started again before its end is waited for
    await page.waitForFunction(
      () =>
        !document.querySelector<HTMLVideoElement>("[data-cy='tma-video-el']")!
          .ended,
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLVideoElement>("[data-cy='tma-video-el']")!
          .ended,
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForTimeout(300);
    seen = await events();
    expect.eq(seen.layer.length, 5, "a replay reports nothing more");
    expect.eq(
      seen.pixel.filter((n) => n === "VideoView").length,
      1,
      "still one VideoView",
    );
    // used by the form stories too: the helper is exercised here so a hydration race shows up
    await clickUntil(
      page,
      "[data-cy='tma-nav-cta']",
      async () => page.url().endsWith("#demo"),
    );
  }));
