/**
 * REQ-1287 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action:
 * "Implement a persistent ID using the Facebook tracking pixel: stored in local storage with an
 * expiration policy and hash session data to track cross-page user journeys and conversions in
 * GA4."
 *
 * One id per browser — 64 hex characters, in localStorage with the day it lapses (90 days after
 * the last visit) and in a first-party cookie — the same on every page and after a reload, told
 * to Tag Manager's dataLayer, to Google Analytics and to the Meta Pixel (`external_id`), and sent
 * with a form's request so the server's copy of the conversion carries it. Past its lapse it is
 * replaced.
 *
 * The story runs on the fakes: the pixel's fake records every call on `window.__pmPixel`.
 */
import { story, type StoryTools } from "#shots";

type Page = StoryTools["page"];
const DAY = 86_400_000;

interface Seen {
  id: string;
  stored: { id?: string; exp?: number } | null;
  cookie: string;
  layer: string[];
  config: string[];
  init: unknown;
  now: number;
}

function seen(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __pmVid?: string;
      __pmPixel?: unknown[][];
      dataLayer?: unknown[];
    };
    const isArgs = (e: unknown) =>
      Object.prototype.toString.call(e) === "[object Arguments]";
    const layer = w.dataLayer ?? [];
    let stored = null;
    try {
      stored = JSON.parse(localStorage.getItem("pm:vid") ?? "null");
    } catch {
      // not JSON
    }
    const init = (w.__pmPixel ?? []).find((c) => c[0] === "init");
    return {
      id: w.__pmVid ?? "",
      stored,
      cookie: document.cookie.match(/(?:^|;\s*)pm_vid=([^;]*)/)?.[1] ?? "",
      layer: layer.filter((e) =>
        !!e && typeof e === "object" && !isArgs(e) && "visitor_id" in e
      ).map((e) => String((e as { visitor_id: unknown }).visitor_id)),
      // REVISION: Google Analytics is told in its config call (a `set` reached no hit)
      config: layer.filter(isArgs).map((e) =>
        Array.from(e as ArrayLike<unknown>)
      )
        .filter((a) =>
          a[0] === "config" && !!a[2] && typeof a[2] === "object" &&
          "visitor_id" in (a[2] as object)
        ).map((a) => String((a[2] as { visitor_id: unknown }).visitor_id)),
      init: init ? init[2] ?? null : undefined,
      now: Date.now(),
    };
  });
}

async function pixelUp(page: Page) {
  await page.waitForFunction(
    () =>
      ((window as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
        .some((c) => c[1] === "PageView"),
    undefined,
    { timeout: 15_000 },
  );
}

Deno.test("REQ-1287: a browser gets one persistent id — kept for 90 days from its last visit, the same across pages and reloads, told to Tag Manager, Google Analytics and the Meta Pixel, sent with a form's request — and a lapsed one is replaced", (t) =>
  story(t, async ({ page, expect }) => {
    const cookiesSent: string[] = [];
    page.on(
      "request",
      async (
        req: {
          url(): string;
          method(): string;
          allHeaders(): Promise<Record<string, string>>;
        },
      ) => {
        if (req.method() === "POST" && req.url().includes("/lead-draft")) {
          cookiesSent.push((await req.allHeaders()).cookie ?? "");
        }
      },
    );
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/try-monster-assist");
    await pixelUp(page);
    const first = await seen(page);
    expect(
      /^[a-f0-9]{64}$/.test(first.id),
      `the id is 64 hex characters (${first.id})`,
    );
    expect.eq(first.stored?.id, first.id, "localStorage keeps the id");
    const life = (first.stored?.exp ?? 0) - first.now;
    expect(
      life > 90 * DAY - 60_000 && life <= 90 * DAY,
      `it lapses 90 days from this visit (${Math.round(life / DAY)} days)`,
    );
    expect.eq(first.cookie, first.id, "the cookie carries the same id");
    expect.eq(
      first.layer.join(","),
      first.id,
      "Tag Manager's dataLayer has it",
    );
    expect.eq(
      first.config.join(","),
      first.id,
      "Google Analytics is given it in its config call",
    );
    // REVISION 2 (REQ-1290): the pixel starts with nothing about the visitor — it is given the
    // id with the person's details when a form is accepted (e2e/pixel-match)
    expect.eq(
      JSON.stringify(first.init),
      "null",
      "the Meta Pixel starts with no person data",
    );

    // another page, then a reload: the same browser, the same id
    await page.goto("/landing4");
    await pixelUp(page);
    const second = await seen(page);
    expect.eq(second.id, first.id, "another page: the same id");
    expect.eq(
      JSON.stringify(second.init),
      "null",
      "…and the pixel there starts the same way",
    );
    await page.goto("/contact");
    await page.waitForLoadState("domcontentloaded");
    expect.eq(
      (await seen(page)).id,
      first.id,
      "a page of the site: the same id",
    );
    await page.reload();
    await page.waitForLoadState("domcontentloaded");
    expect.eq((await seen(page)).id, first.id, "a reload: the same id");

    // a form's request carries it to the server (the cookie rides every same-site request)
    await page.goto("/try-monster-assist");
    const role =
      "[data-cy='l4-lead-q'][data-q='role'] label:has(input[value='owner'])";
    for (let i = 0; i < 20 && cookiesSent.length === 0; i++) {
      try {
        await page.locator(role).click({ timeout: 2_000 });
      } catch {
        // not clickable yet
      }
      await page.waitForTimeout(500);
    }
    expect(
      cookiesSent.some((c) => c.includes(`pm_vid=${first.id}`)),
      "the draft's request was sent with the id's cookie",
    );

    // past its lapse: dropped, and a new one made — whatever the cookie still says
    await page.evaluate((id: string) => {
      localStorage.setItem(
        "pm:vid",
        JSON.stringify({ id, exp: Date.now() - 1000 }),
      );
    }, first.id);
    await page.reload();
    await pixelUp(page);
    const renewed = await seen(page);
    expect(
      /^[a-f0-9]{64}$/.test(renewed.id) && renewed.id !== first.id,
      "a lapsed id is replaced by a new one",
    );
    expect.eq(renewed.cookie, renewed.id, "the cookie follows the new id");
    expect.eq(
      JSON.stringify(renewed.init),
      "null",
      "the pixel starts with no person data there too",
    );
  }));
