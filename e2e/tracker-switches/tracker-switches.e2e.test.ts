/**
 * REQ-1288 — the meeting notes of 2026-12-16: "Set up a separate GTM: to track user engagement
 * metrics independently from the primary landing page conversion tracking." The deploy names a
 * second Tag Manager container (`GTM_ENGAGEMENT_ID`) and every page loads both, on one dataLayer.
 *
 * REQ-1289 — the same notes: "Reduce the total blocking time: on the Try Monster Assist landing
 * page from 700 milliseconds." The deploy's switch `META_PIXEL_LOAD=interaction` loads Meta's
 * pixel library at the visitor's first touch, key or scroll (or 8 s after the page loaded)
 * instead of during the load; what the page told the pixel meanwhile is kept.
 *
 * Both are the deploy's own switches, read when the server starts, so each story reads which way
 * the server it runs against was started and holds it to that way: the lane's server has neither
 * set (one container; the library asked for at once — the page as it always was), and a server
 * started with `GTM_ENGAGEMENT_ID=GTM-ENGAGE01 META_PIXEL_LOAD=interaction` shows the other.
 *
 * On the fakes: `/gtm-fake.js` only marks the document, the pixel's fake records its calls on
 * `window.__pmPixel`; nothing leaves.
 */
import { story, type StoryTools } from "#shots";

const PATH = "/try-monster-assist";
type Page = StoryTools["page"];

/** the pixel's calls so far, as "verb:name" — null while Meta's library (the fake) has not run */
function pixelCalls(page: Page): Promise<string[] | null> {
  return page.evaluate(() => {
    const w = window as unknown as { __pmPixel?: unknown[][] };
    return w.__pmPixel
      ? w.__pmPixel.map((c) =>
        c[0] === "init" ? "init" : `${String(c[0])}:${String(c[1])}`
      )
      : null;
  });
}

Deno.test("REQ-1288: every page loads the production Tag Manager container — and, only when the deploy names one, a second container after it on the same dataLayer", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const path of [PATH, "/contact"]) {
      await page.goto(path);
      await page.waitForLoadState("load");
      const seen = await page.evaluate(() => {
        const first = document.querySelector("script[data-gtm]");
        const second = document.querySelector("script[data-gtm-engagement]");
        const idOf = (el: Element | null) =>
          el?.textContent?.match(/'dataLayer','(GTM-[A-Z0-9]+)'\)/)?.[1] ?? "";
        const layer =
          (window as unknown as { dataLayer?: unknown[] }).dataLayer ?? [];
        return {
          first: idOf(first),
          second: second ? idOf(second) : null,
          order: !!first && !!second &&
            !!(first.compareDocumentPosition(second) &
              Node.DOCUMENT_POSITION_FOLLOWING),
          starts: layer.filter((e) =>
            !!e && typeof e === "object" &&
            (e as { event?: unknown }).event === "gtm.js"
          ).length,
          loaders: Array.from(
            document.querySelectorAll("script[src*='gtm']"),
          ).map((s) => new URL((s as HTMLScriptElement).src).search),
        };
      });
      expect(
        /^GTM-[A-Z0-9]+$/.test(seen.first),
        `${path}: the first container (${seen.first})`,
      );
      if (seen.second === null) {
        // the deploy names no second container: the page is what it always was
        expect.eq(
          seen.starts,
          1,
          `${path}: one container started on the dataLayer`,
        );
        expect.eq(seen.loaders.length, 1, `${path}: one container's loader`);
      } else {
        expect(
          /^GTM-[A-Z0-9]+$/.test(seen.second) && seen.second !== seen.first,
          `${path}: a second container of its own (${seen.second})`,
        );
        expect(
          seen.order,
          `${path}: the second container's snippet is after the first's`,
        );
        expect.eq(
          seen.starts,
          2,
          `${path}: two containers started on the one dataLayer`,
        );
        expect.eq(
          seen.loaders.slice().sort().join(" "),
          [`?id=${seen.first}`, `?id=${seen.second}`].sort().join(" "),
          `${path}: each container's loader was asked for, by its id`,
        );
      }
    }
  }));

Deno.test("REQ-1289: Meta's pixel library loads during the page's load — or, when the deploy's switch says so, only at the visitor's first touch, with the page's PageView kept until then", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(PATH);
    await page.waitForLoadState("load");
    const boot = await page.evaluate(() =>
      document.querySelector("script[data-meta-pixel-boot]")?.textContent ?? ""
    );
    expect(
      boot.includes("fbq('track','PageView')"),
      "the page has the pixel's snippet",
    );
    const waits = boot.includes("pointerdown");
    if (!waits) {
      // the switch is off: the library is asked for as the snippet runs, as it always was
      await page.waitForFunction(
        () =>
          ((window as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
            .some((c) => c[1] === "PageView"),
        undefined,
        { timeout: 15_000 },
      );
      expect.eq(
        ((await pixelCalls(page)) ?? []).slice(0, 2).join(" · "),
        "init · track:PageView",
        "with no touch at all the library ran and took the PageView",
      );
      return;
    }
    // the switch is on: nothing of Meta's has loaded, and what the page said is waiting
    await page.waitForTimeout(1500);
    const before = await page.evaluate(() => {
      const w = window as unknown as {
        fbq?: { queue?: ArrayLike<unknown>[] };
        __pmPixel?: unknown[][];
      };
      return {
        ran: !!w.__pmPixel,
        asked: !!document.querySelector("script[src*='meta-pixel-fake']"),
        queued: (w.fbq?.queue ?? []).map((a) => {
          const c = Array.from(a);
          return c[0] === "init" ? "init" : `${String(c[0])}:${String(c[1])}`;
        }),
      };
    });
    expect.eq(
      [before.ran, before.asked, before.queued.slice(0, 2).join(" · ")].join(
        " | ",
      ),
      "false | false | init · track:PageView",
      "the page has loaded, Meta's library has not been asked for, and init and the PageView wait in the queue",
    );
    // the visitor's first touch
    await page.mouse.wheel(0, 300);
    await page.waitForFunction(
      () =>
        ((window as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
          .some((c) => c[1] === "PageView"),
      undefined,
      { timeout: 15_000 },
    );
    const after = await pixelCalls(page);
    expect.eq(
      (after ?? []).slice(0, 2).join(" · "),
      "init · track:PageView",
      "at the first scroll the library ran and took what was waiting, in order",
    );
    expect.eq(
      (after ?? []).filter((c) => c === "track:PageView").length,
      1,
      "one PageView",
    );
    expect.eq(
      await page.evaluate(() =>
        document.querySelectorAll("script[src*='meta-pixel-fake']").length
      ),
      1,
      "the library was asked for once",
    );
  }));
