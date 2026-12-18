/**
 * REQ-1286 — the DocuMonster / Nobel meeting notes of 2026-12-16: "The tracking pixel captures
 * internal backend dashboard activity, skewing analytics data with administrative noise. GA4 and
 * GTM configurations lack granular differentiation between specific landing pages and backend
 * admin traffic." Raphael's own action: "Remove the tracking pixel: from the backend dashboard
 * pages and non-target website sections to avoid capturing internal demo noise in the analytics
 * data."
 *
 * A browser the team uses is marked (`?internal=1` here; a staff or demo-account session marks it
 * by itself): from then on no page gives it the Meta Pixel or Crazy Egg, Google's tags are told
 * `traffic_type: internal`, and a lead it sends is a lead whose conversion is not reported. A
 * visitor's page is what it was, plus the part of the site it is. `?internal=0` takes the mark off.
 *
 * REQ-1287 rides the same pages: the browser's persistent id (its own story, e2e/visitor-id).
 *
 * The stories run on the fakes: the pixel's fake records every call on `window.__pmPixel`,
 * Google's tags only fill `dataLayer`, the server's copy stays in memory; nothing leaves.
 */
import { story, type StoryTools } from "#shots";

const PATH = "/try-monster-assist";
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

interface Seen {
  /** the pixel's calls, by verb and name ("init", "track:PageView" …); null when there is no fbq */
  pixel: string[] | null;
  egg: boolean;
  area: string;
  /** every traffic_type the dataLayer carries: plain values and gtag's own commands */
  traffic: string[];
  gaConfig: unknown;
  marked: boolean;
}

/** what the trackers on this page were given, in one read */
function seen(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    const w = window as unknown as {
      fbq?: unknown;
      __pmPixel?: unknown[][];
      dataLayer?: unknown[];
    };
    const layer = w.dataLayer ?? [];
    const isArgs = (e: unknown) =>
      Object.prototype.toString.call(e) === "[object Arguments]";
    const plain = layer.filter((e) =>
      e && typeof e === "object" && !isArgs(e)
    ) as Record<string, unknown>[];
    const args = layer.filter(isArgs).map((e) =>
      Array.from(e as ArrayLike<unknown>)
    );
    const traffic: string[] = [];
    for (const e of plain) {
      if (typeof e.traffic_type === "string") {
        traffic.push(`layer:${e.traffic_type}`);
      }
    }
    for (const a of args) {
      const params = a[a.length - 1] as Record<string, unknown> | undefined;
      if (
        params && typeof params === "object" &&
        typeof params.traffic_type === "string"
      ) {
        traffic.push(`${String(a[0])}:${params.traffic_type}`);
      }
    }
    const config = args.find((a) => a[0] === "config");
    return {
      pixel: typeof w.fbq === "function"
        ? (w.__pmPixel ?? []).map((c) =>
          c[0] === "init" ? "init" : `${String(c[0])}:${String(c[1])}`
        )
        : null,
      egg: !!document.querySelector("script[data-crazy-egg]"),
      area: String(plain.find((e) => "page_area" in e)?.page_area ?? ""),
      traffic,
      gaConfig: config ? config[2] ?? null : undefined,
      marked: /(?:^|;\s*)pm_internal=1(?:;|$)/.test(document.cookie),
    };
  });
}

/** the fake pixel loads a moment after the snippet: wait until it has taken the PageView */
async function pixelUp(page: Page) {
  await page.waitForFunction(
    () =>
      ((window as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
        .some((c) => c[1] === "PageView"),
    undefined,
    { timeout: 15_000 },
  );
}

Deno.test("REQ-1286: a visitor's landing page has the pixel, Crazy Egg and its part of the site; the same browser marked internal has neither on any page, Google's tags are told it is internal, and taking the mark off brings the visitor's page back", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    // a visitor
    await page.goto(PATH);
    await pixelUp(page);
    const visitor = await seen(page);
    expect.eq(
      (visitor.pixel ?? []).slice(0, 2).join(" · "),
      "init · track:PageView",
      "a visitor's page starts the pixel and counts the page",
    );
    expect(visitor.egg, "a visitor's landing page has Crazy Egg");
    expect.eq(visitor.area, "landing", "the page says it is a landing page");
    // REVISION: Analytics reads the area from its config call (a `set` reached no hit)
    expect.eq(
      String(
        (visitor.gaConfig as { content_group?: unknown } | null)
          ?.content_group ?? "",
      ),
      "landing",
      "Google's config call names the page's part of the site",
    );
    expect.eq(visitor.traffic.join(","), "", "a visitor is not internal");
    expect(!visitor.marked, "a visitor's browser is not marked");

    // the team's browser: the address marks it
    await page.goto(`${PATH}?internal=1`);
    await page.locator("[data-cy='l4-lead-q'][data-q='role']").waitFor({
      state: "visible",
    });
    const team = await seen(page);
    expect.eq(team.pixel, null, "no Meta Pixel on an internal visit");
    expect(!team.egg, "no Crazy Egg on an internal visit");
    expect.eq(
      team.traffic.join(","),
      "layer:internal,config:internal",
      "Tag Manager's dataLayer and Google's config both say internal",
    );
    expect.eq(team.area, "landing", "it is still a landing page");
    expect(team.marked, "the browser is marked");
    await expect.see("Ayuda con tus cotizaciones,");

    // …and stays the team's on every page, with nothing on the address
    for (
      const [path, area] of [["/landing4", "landing"], ["/contact", "site"], [
        "/login",
        "auth",
      ]]
    ) {
      await page.goto(path);
      await page.waitForLoadState("domcontentloaded");
      const s = await seen(page);
      expect.eq(
        [s.pixel, s.egg, s.area, s.traffic[0], s.marked].join(" | "),
        ["", false, area, "layer:internal", true].join(" | "),
        `${path}: no pixel, no Crazy Egg, its own part of the site, internal`,
      );
    }

    // the mark comes off by the address: this very load is a visitor's again
    await page.goto(`${PATH}?internal=0`);
    await pixelUp(page);
    const back = await seen(page);
    expect.eq(
      [
        (back.pixel ?? []).slice(0, 2).join(" · "),
        back.egg,
        back.traffic.join(","),
        back.marked,
      ]
        .join(" | "),
      "init · track:PageView | true |  | false",
      "the pixel and Crazy Egg are back and nothing says internal",
    );
    await page.goto("/landing4");
    await pixelUp(page);
    expect(
      !(await seen(page)).marked,
      "the next page is a visitor's too",
    );
  }));

Deno.test("REQ-1286: a lead sent from the team's own browser is a lead — the form finishes and the server takes it — but no conversion is reported: the server's copy is not sent and the browser has no pixel to fire", (t) =>
  story(t, async ({ page, expect }) => {
    const answers: Record<string, unknown>[] = [];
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
          res.request().method() === "POST" &&
          res.url().includes("/demo-request")
        ) {
          try {
            answers.push(await res.json() as Record<string, unknown>);
          } catch {
            answers.push({});
          }
        }
      },
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${PATH}?internal=1`);
    const q = (id: string) =>
      page.locator(`[data-cy='l4-lead-q'][data-q='${id}']`);
    await clickUntil(
      page,
      "[data-cy='l4-lead-q'][data-q='role'] label:has(input[value='owner'])",
      () => q("trade").isVisible(),
    );
    await q("trade").locator("label:has(input[value='remodeling'])").click();
    await q("timing").waitFor({ state: "visible" });
    await q("timing").locator("label:has(input[value='week'])").click();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    await page.locator("#lead-name").fill("Equipo DocuMonster");
    await page.locator("#lead-business").fill("Prueba interna");
    await page.locator("#lead-phone").fill(`512${digits()}`);
    await page.locator("#lead-email").fill("equipo@prueba.example");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    expect.eq(answers.length, 1, "one POST /demo-request");
    expect.eq(
      [answers[0].ok, answers[0].lead, answers[0].emailed, answers[0].capi]
        .join(" | "),
      "true | true | true | false",
      "the lead was taken and the team told; the server's copy of the conversion was not sent",
    );
    const after = await seen(page);
    expect.eq(
      after.pixel,
      null,
      "the browser has no pixel to fire a Lead with",
    );
    // Google's tags still hear of it — as internal traffic
    const lead = await page.evaluate(() =>
      ((window as unknown as { dataLayer?: unknown[] }).dataLayer ?? []).some(
        (e) =>
          !!e && typeof e === "object" &&
          (e as { event?: unknown }).event === "generate_lead",
      )
    );
    expect(lead, "the lead event is on the dataLayer (reported as internal)");
  }));
