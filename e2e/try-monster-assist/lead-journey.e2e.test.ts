/**
 * REQ-1213 — the launch task list of 2026-12-05, "Test complete lead journey": "Open the landing
 * page using the final tagged campaign links. Test navigation, CTA buttons, video playback and
 * form submission on desktop and mobile. Confirm that submitted leads reach the correct sales
 * workflow. Confirm that GA4, Google Tag Manager and Meta record the correct events. Confirm that
 * campaign attribution is preserved throughout the process. Confirm that failed submissions do not
 * generate lead events. Confirm that successful submissions are counted once."
 *
 * With it, what the journey is made of: REQ-1209 (the events — a name, a trigger, a destination
 * each: generate_lead / Lead is the conversion; cta_click, form_start, form_step, form_error apart),
 * REQ-1210 (the UTM parameters ride the lead, and a visit with none is a lead like any other),
 * REQ-1211 (the browser's Lead carries the event id the server's Conversions API copy does) and
 * REQ-1212 (Crazy Egg is on the page at a desktop's and a phone's width).
 *
 * The stories run on the fakes: Google's tags, Meta's pixel and Crazy Egg are the app's own fake
 * loaders, which record what they were told; the server's copy stays in memory; nothing leaves.
 * (The video's events have their own story, with a real clip, in try-monster-assist.e2e.test.ts.)
 */
import { story, type StoryTools } from "#shots";

const PATH = "/try-monster-assist";
const LAPTOP = { width: 1280, height: 720 };
const PHONE = { width: 390, height: 844 };
/** a final ad link's tags */
const TAGS = {
  utm_source: "facebook",
  utm_medium: "paid_social",
  utm_campaign: "assist_es_dec",
  utm_content: "video_1",
  fbclid: "IwAR0storyclick",
};
const TAGGED = `${PATH}?${new URLSearchParams(TAGS)}`;

type Page = StoryTools["page"];

/** seven digits whose exchange never starts with 0 or 1 (a number a carrier would refuse) */
const digits = () =>
  String(2 + Math.floor(Math.random() * 8)) +
  String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");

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

async function ready(page: Page) {
  await page.waitForFunction(
    () =>
      document.documentElement.getAttribute("data-campaign-tracker") ===
        "try-monster-assist",
    undefined,
    { timeout: 20_000 },
  );
}

interface Seen {
  /** Tag Manager's objects: { event, …params } */
  layer: Record<string, unknown>[];
  /** Google Analytics' calls: gtag("event", name, params) */
  ga: { name: string; params: Record<string, unknown> }[];
  /** the pixel's calls after init and PageView: [method, name, params, options] */
  pixel: {
    method: string;
    name: string;
    params: Record<string, unknown>;
    eventID?: string;
  }[];
}

/** everything the page told the three destinations so far — read in one go */
function seen(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    const w = globalThis as unknown as {
      dataLayer?: unknown[];
      __pmPixel?: unknown[][];
    };
    const all = w.dataLayer ?? [];
    const isArgs = (e: unknown) =>
      !!e && typeof e === "object" && "length" in (e as object);
    return {
      layer: all.filter((e) =>
        e && typeof e === "object" && !isArgs(e) &&
        typeof (e as { event?: unknown }).event === "string" &&
        !String((e as { event: string }).event).startsWith("gtm.")
      ).map((e) => ({ ...(e as Record<string, unknown>) })),
      ga: all.filter((e) =>
        isArgs(e) && (e as ArrayLike<unknown>)[0] === "event"
      ).map((e) => ({
        name: String((e as ArrayLike<unknown>)[1]),
        params: {
          ...((e as ArrayLike<unknown>)[2] as Record<string, unknown>),
        },
      })),
      pixel: (w.__pmPixel ?? []).filter((c) =>
        c[0] === "track" || c[0] === "trackCustom"
      )
        .filter((c) => c[1] !== "PageView").map((c) => ({
          method: String(c[0]),
          name: String(c[1]),
          params: { ...((c[2] ?? {}) as Record<string, unknown>) },
          eventID: (c[3] as { eventID?: string } | undefined)?.eventID,
        })),
    };
  });
}
/** REQ-1274 — what the visitor DID, as the pixel was told: everything but the views (the page
 *  opened, its plans scrolled into view), which arrive whenever the page shows them */
const did = (s: Seen) =>
  s.pixel.filter((p) => p.name !== "ViewContent").map((p) =>
    `${p.method}:${p.name}`
  );
const names = (s: Seen) => ({
  layer: s.layer.map((e) => String(e.event)),
  ga: s.ga.map((e) => e.name),
  pixel: s.pixel.map((e) => e.name),
});
const count = (list: string[], name: string) =>
  list.filter((n) => n === name).length;

/** every POST to /demo-request: what was sent and what came back */
function watchRequests(page: Page) {
  const sent: Record<string, unknown>[] = [];
  const answers: Record<string, unknown>[] = [];
  page.on(
    "request",
    (req: { url(): string; method(): string; postData(): string | null }) => {
      if (req.method() === "POST" && req.url().includes("/demo-request")) {
        try {
          sent.push(JSON.parse(req.postData() ?? "{}"));
        } catch {
          sent.push({});
        }
      }
    },
  );
  page.on(
    "response",
    async (
      res: {
        url(): string;
        request(): { method(): string };
        json(): Promise<unknown>;
      },
    ) => {
      if (
        res.request().method() === "POST" && res.url().includes("/demo-request")
      ) {
        try {
          answers.push(await res.json() as Record<string, unknown>);
        } catch {
          answers.push({});
        }
      }
    },
  );
  return { sent, answers };
}
async function until(cond: () => boolean, ms = 15_000) {
  const t0 = Date.now();
  while (!cond() && Date.now() - t0 < ms) {
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** the three questions, answered; the contact details are on view after it */
async function answerQuestions(page: Page) {
  const contact = page.locator("#lead-name");
  const q = (id: string) =>
    page.locator(`[data-cy='l4-lead-q'][data-q='${id}']`);
  // the first tap waits for the island (a tap before it hydrates is kept, but does not move on)
  await clickUntil(
    page,
    "[data-cy='l4-lead-q'][data-q='role'] label:has(input[value='owner'])",
    () => q("trade").isVisible(),
  );
  await q("trade").locator("label:has(input[value='remodeling'])").click();
  await q("timing").waitFor({ state: "visible" });
  await q("timing").locator("label:has(input[value='week'])").click();
  await contact.waitFor({ state: "visible" });
}
async function fillContact(page: Page, cell: string, name = "Marta Ruiz") {
  await page.locator("#lead-name").fill(name);
  await page.locator("#lead-business").fill("Ruiz Remodeling");
  await page.locator("#lead-phone").fill(cell);
  await page.locator("#lead-email").fill("marta@ruizremodeling.example");
}

Deno.test("REQ-1213 REQ-1209 REQ-1210 REQ-1211: the lead journey from a tagged ad link on a desktop — the trackers are on, a CTA click and the form's start and steps are reported apart, a failed submission is no lead, a successful one is a lead counted once everywhere with the server's event id, and the campaign rides it through a footer page and back", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(LAPTOP);
    const { sent, answers } = watchRequests(page);
    // a clean browser: no campaign kept from another story
    await page.goto(PATH);
    await page.evaluate(() => {
      sessionStorage.clear();
      localStorage.clear();
    });

    // ---- the final tagged link
    await page.goto(TAGGED);
    await ready(page);
    const trackers = await page.evaluate(() => {
      const w = globalThis as unknown as {
        __pmPixel?: unknown[][];
        dataLayer?: unknown[];
      };
      return {
        gtm: document.documentElement.getAttribute("data-gtm-loaded"),
        ga: document.documentElement.getAttribute("data-google-tag-loaded"),
        pixel: (w.__pmPixel ?? []).filter((c) =>
          c[0] === "init" || c[1] === "PageView"
        ).map((c) => String(c[0]) + ":" + String(c[1]).slice(0, 8)).join(","),
        egg: !!document.querySelector("script[data-crazy-egg]"),
        kept: sessionStorage.getItem("pm:attr"),
      };
    });
    expect.eq(trackers.gtm, "fake", "Tag Manager is on the page");
    expect.eq(trackers.ga, "fake", "Google Analytics is on the page");
    expect.eq(
      /^init:\d+,track:PageView$/.test(trackers.pixel),
      true,
      `the pixel: one init, one PageView (${trackers.pixel})`,
    );
    expect.eq(trackers.egg, true, "Crazy Egg is on the page (REQ-1212)");
    expect.eq(
      trackers.kept,
      JSON.stringify(TAGS),
      "the campaign on the link is kept for the visit",
    );
    let s = names(await seen(page));
    expect.eq(
      s.layer.join(","),
      "",
      "no event before the visitor does anything",
    );

    // ---- navigation and a CTA: its own event, with where it is and its words
    await clickUntil(
      page,
      "[data-cy='tma-nav-cta']",
      async () => (await seen(page)).layer.length > 0,
    );
    let all = await seen(page);
    expect.eq(
      names(all).layer.join(","),
      "cta_click",
      "one cta_click for Tag Manager",
    );
    expect.eq(
      [
        all.layer[0].click_location,
        all.layer[0].click_text,
        all.layer[0].page_variant,
        all.layer[0].page_lang,
      ].join(" | "),
      "header | Primera cotización gratis | try-monster-assist | es",
      "where it is, what it says, the page and the language",
    );
    expect.eq(
      names(all).ga.join(","),
      "cta_click",
      "one cta_click for Google Analytics",
    );
    // REQ-1274 — opening a landing page is Meta's ViewContent (the site-wide script), before any
    // click; the page's plans scrolling into view is another, whenever that happens — so what the
    // visitor DID is read apart from what they saw
    expect.eq(
      (all.pixel[0]?.name ?? "") + " " +
        String(all.pixel[0]?.params.content_category ?? ""),
      "ViewContent landing_page",
      "the pixel's first event is the page's ViewContent",
    );
    expect.eq(
      did(all).join(","),
      "trackCustom:CTAClick",
      "one CTAClick on the pixel",
    );
    // a phone link is its own event (the click is stopped from leaving the page)
    await page.evaluate(() =>
      document.querySelector("[data-cy='tma-team'] a[href^='tel:']")!
        .addEventListener("click", (e) => e.preventDefault())
    );
    await page.locator("[data-cy='tma-team'] a[href^='tel:']").first().click();
    all = await seen(page);
    expect.eq(
      names(all).layer.join(","),
      "cta_click,phone_click",
      "a phone_click, apart",
    );
    expect.eq(all.layer[1].click_location, "team", "from the team section");
    // REQ-1274 — the Contact comes from the site-wide script now (every pixel page's phone links),
    // and the campaign's own phone_click no longer names a Meta event: still exactly one
    expect.eq(
      did(all).join(","),
      "trackCustom:CTAClick,track:Contact",
      "one Contact on the pixel",
    );

    // ---- the form: its start, once, and each step it reaches
    await page.locator("[data-cy='tma-nav'] .l2-brand").click();
    await answerQuestions(page);
    all = await seen(page);
    s = names(all);
    expect.eq(count(s.layer, "form_start"), 1, "one form_start");
    expect.eq(
      all.layer.filter((e) => e.event === "form_step").map((e) =>
        `${e.step}:${e.step_name}`
      ).join(","),
      "2:trade,3:timing,4:contact",
      "a form_step for each step reached",
    );
    expect.eq(count(s.pixel, "FormStart"), 1, "one FormStart on the pixel");
    await expect.see("Quiero mi primera cotización gratis");
    await expect.see(
      "Tu primera cotización o factura es gratis. Sin compromiso.",
    );

    // ---- a failed submission is not a lead: a missing field …
    const send = page.locator("[data-cy='l4-lead-submit']");
    await send.click();
    await page.locator(".l2-error").waitFor({ state: "visible" });
    all = await seen(page);
    s = names(all);
    expect.eq(sent.length, 0, "nothing posted with the fields empty");
    expect.eq(
      all.layer.filter((e) => e.event === "form_error").map((e) =>
        `${e.error_type}:${e.field}`
      ).join(","),
      "validation:name",
      "a form_error that says why",
    );
    expect.eq(
      count(s.layer, "generate_lead") + count(s.ga, "generate_lead") +
        count(s.pixel, "Lead"),
      0,
      "no lead event from a refused form",
    );
    // … and a request the server refuses
    const cell = `512${digits()}`;
    await fillContact(page, cell);
    await page.route(
      "**/api/demo-request",
      (route: { fulfill(o: unknown): Promise<void> }) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: false, reason: "server_error" }),
        }),
      { times: 1 },
    );
    await send.click();
    await page.locator(".l2-error").waitFor({ state: "visible" });
    await until(() => sent.length === 1);
    all = await seen(page);
    s = names(all);
    expect.eq(
      all.layer.filter((e) => e.event === "form_error").map((e) =>
        String(e.error_type)
      ).join(","),
      "validation,server",
      "a second form_error: the server's refusal",
    );
    expect.eq(
      count(s.layer, "generate_lead") + count(s.ga, "generate_lead") +
        count(s.pixel, "Lead"),
      0,
      "no lead event from a failed submission",
    );
    expect.eq(
      await page.locator("[data-cy='l4-lead-done']").count(),
      0,
      "and no thank-you",
    );

    // ---- through a footer page and back: the URL has no tags any more, the campaign is still the visit's
    await page.locator("[data-cy='l3-footer'] nav a[data-legal-link='privacy']")
      .click();
    await page.waitForURL((u: URL) => u.pathname === "/privacy");
    await page.locator("[data-cy='back-to-landing']").click();
    await page.waitForURL((u: URL) => u.pathname === PATH);
    await ready(page);
    expect.eq(
      new URL(page.url()).searchParams.has("utm_source"),
      false,
      "the way back carries no tags on its URL",
    );

    // ---- the successful submission
    await answerQuestions(page);
    await fillContact(page, cell);
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    await expect.see("Gracias por tu interés en Monster Assist");
    await expect.see(
      "Nuestro equipo te contactará para preparar contigo tu primera cotización o factura, gratis y sin compromiso.",
    );
    await until(() => answers.length === 2);
    const body = sent[1];
    const answer = answers[1];
    // the sales workflow: the team's email, the text to the person, the CRM lead
    expect.eq(
      [answer.ok, answer.mode, answer.emailed, answer.texted, answer.lead].join(
        ",",
      ),
      "true,assist,true,true,true",
      "the request reached the team's inbox, the person's phone and the CRM's queue",
    );
    // attribution: the page and the campaign the visit arrived with
    expect.eq(body.page, PATH, "the lead names its page");
    expect.eq(
      JSON.stringify(body.utm),
      JSON.stringify(TAGS),
      "the lead carries the campaign, after the footer round trip",
    );
    expect.eq(
      [body.mode, body.role, body.trade, body.timing].join(","),
      "assist,owner,remodeling,week",
      "the three answers",
    );
    // the conversion: once, everywhere, with the id the server's copy carries
    expect.eq(
      typeof answer.eventId === "string" &&
        /^lead:[0-9a-f]{8}$/.test(String(answer.eventId)),
      true,
      `the server names the event id (${answer.eventId})`,
    );
    expect.eq(
      answer.capi,
      true,
      "the server's copy of the Lead went (kept in memory on the fakes)",
    );
    all = await seen(page);
    s = names(all);
    expect.eq(
      [
        count(s.layer, "generate_lead"),
        count(s.ga, "generate_lead"),
        count(s.pixel, "Lead"),
      ].join(","),
      "1,1,1",
      "one lead for Tag Manager, one for Google Analytics, one on the pixel",
    );
    const lead = all.pixel.find((p) => p.name === "Lead")!;
    expect.eq(
      [lead.method, lead.eventID].join(" "),
      `track ${answer.eventId}`,
      "the pixel's Lead carries the server's event id (Meta counts the two as one)",
    );
    // REQ-1274 — a Monster Assist request with its qualifying answers is also Meta's SubmitApplication
    expect.eq(
      all.pixel.filter((p) => p.name === "SubmitApplication").map((p) =>
        `${p.method} ${p.eventID}`
      ).join(","),
      `track apply:${String(answer.eventId).slice("lead:".length)}`,
      "one SubmitApplication, keyed by the lead — the id the server sends its copy under",
    );
    const ga = all.ga.find((e) => e.name === "generate_lead")!;
    expect.eq(
      [ga.params.event_id, ga.params.page_variant, ga.params.form_id].join(
        " | ",
      ),
      `${answer.eventId} | try-monster-assist | monster-assist`,
      "Google Analytics' lead: the same id, the page, the form",
    );
    expect.eq(
      count(s.layer, "form_error"),
      0,
      "no error on the way to it (this page view)",
    );

    // ---- counted once: the same person sends the form again from a reloaded page
    await page.goto(PATH);
    await ready(page);
    await answerQuestions(page);
    await fillContact(page, cell);
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    await until(() => answers.length === 3);
    expect.eq(
      answers[2].eventId,
      answer.eventId,
      "the same person is the same event id",
    );
    s = names(await seen(page));
    expect.eq(
      [
        count(s.layer, "generate_lead"),
        count(s.ga, "generate_lead"),
        count(s.pixel, "Lead"),
      ].join(","),
      "0,0,0",
      "a second send is counted nowhere a second time",
    );
  }));

Deno.test("REQ-1213 REQ-1210 REQ-1212: the lead journey on a phone, from a link with no UTM parameters — the bar's button is a CTA click, the form is sent, the events fire the same, and the lead's origin is the page alone", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize(PHONE);
    const { sent, answers } = watchRequests(page);
    await page.goto(PATH);
    await page.evaluate(() => {
      sessionStorage.clear();
      localStorage.clear();
    });
    await page.goto(PATH);
    await ready(page);
    const on = await page.evaluate(() => ({
      egg: !!document.querySelector("script[data-crazy-egg]"),
      gtm: document.documentElement.getAttribute("data-gtm-loaded"),
      kept: sessionStorage.getItem("pm:attr"),
      form: (() => {
        const r = document.querySelector<HTMLElement>("[data-cy='tma-lead']")!
          .getBoundingClientRect();
        return r.top < innerHeight && r.bottom > 0;
      })(),
    }));
    expect.eq(
      on.egg,
      true,
      "Crazy Egg is on the page at a phone's width (REQ-1212)",
    );
    expect.eq(on.gtm, "fake", "Tag Manager is on the page");
    expect.eq(on.kept, null, "no campaign to keep");
    expect.eq(on.form, true, "the form is on the first screen");

    // the bar at the bottom: a CTA click from the sticky bar
    await page.evaluate(() => scrollTo(0, 1800));
    await clickUntil(
      page,
      "[data-cy='tma-stickybar'] a[href='#demo']",
      async () => (await seen(page)).layer.length > 0,
    );
    let all = await seen(page);
    expect.eq(
      [all.layer[0].event, all.layer[0].click_location, all.layer[0].click_text]
        .join(" | "),
      "cta_click | sticky_bar | Primera cotización gratis",
      "the bar's button is a cta_click from the sticky bar",
    );

    await answerQuestions(page);
    await fillContact(page, `512${digits()}`, "Luis Ortega");
    // an address that is not one: refused on the page, no lead
    await page.locator("#lead-email").fill("luis@");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator(".l2-error").waitFor({ state: "visible" });
    let s = names(await seen(page));
    expect.eq(sent.length, 0, "nothing posted");
    expect.eq(
      count(s.layer, "generate_lead") + count(s.pixel, "Lead"),
      0,
      "no lead event from a refused form",
    );
    expect.eq(count(s.layer, "form_error"), 1, "a form_error");

    await page.locator("#lead-email").fill("luis@techosortega.example");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    await until(() => answers.length === 1);
    expect.eq(sent[0].page, PATH, "the lead names its page");
    expect.eq("utm" in sent[0], false, "no campaign: none is posted");
    expect.eq(
      [answers[0].ok, answers[0].emailed, answers[0].lead].join(","),
      "true,true,true",
      "a lead like any other",
    );
    all = await seen(page);
    s = names(all);
    expect.eq(
      [
        count(s.layer, "generate_lead"),
        count(s.ga, "generate_lead"),
        count(s.pixel, "Lead"),
      ].join(","),
      "1,1,1",
      "the events fire without UTM parameters: counted once each",
    );
    expect.eq(
      all.pixel.find((p) => p.name === "Lead")!.eventID,
      answers[0].eventId,
      "with the server's event id",
    );
    // the thank-you is on the screen, under the header, not behind it
    const placed = await page.evaluate(() => {
      const done = document.querySelector<HTMLElement>(
        "[data-cy='l4-lead-done']",
      )!.getBoundingClientRect();
      const nav = document.querySelector<HTMLElement>("[data-cy='tma-nav']")!
        .getBoundingClientRect();
      return done.bottom > nav.bottom && done.top < innerHeight;
    });
    expect.eq(placed, true, "the thank-you is on view");
  }));
