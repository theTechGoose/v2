/**
 * REQ-1232 — every button of a worker's card stays inside the card.
 *
 * Found while checking the client issue sheet's worker card (REQ-1224): at 1280 px wide the
 * card's last button, "Remove access", ended 22 px outside the card's right edge, and 3 px
 * outside at 390 px. The card's foot was one unbreakable row of three buttons, wider than a
 * 327 px card. Measured here in English and in Spanish (the longer labels) at four widths.
 *
 * Every worker cell is a fictional 555-01XX number: the dev server never texts it.
 */
import { story, type StoryTools } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];

const fictionalCell = () =>
  `${200 + Math.floor(Math.random() * 700)}55501${
    String(Math.floor(Math.random() * 100)).padStart(2, "0")
  }`;

/** every drawn part of a worker card that starts or ends outside the card, plus the page's own sideways scroll */
async function outside(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    const found: string[] = [];
    for (const row of document.querySelectorAll("[data-cy='wk-row']")) {
      const r = row.getBoundingClientRect();
      for (const el of row.querySelectorAll("*")) {
        const b = el.getBoundingClientRect();
        if (b.width === 0 || b.height === 0) continue;
        const over = Math.max(b.right - r.right, r.left - b.left);
        if (over > 0.5) {
          found.push(
            `${el.getAttribute("data-cy") ?? el.tagName.toLowerCase()} +${
              Math.round(over)
            }px`,
          );
        }
      }
    }
    const page = document.documentElement;
    if (page.scrollWidth > page.clientWidth) {
      found.push(
        `page scrolls sideways +${page.scrollWidth - page.clientWidth}px`,
      );
    }
    return found;
  });
}

Deno.test("REQ-1232: a worker's card keeps Hours, Mark out and Remove access inside the card — 1280, 1024, 768 and 390 px, in English and in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Card Owner" });
    for (
      const w of [
        { name: "Wanda Fit", language: "en" },
        { name: "Bernardo Fit", language: "es" },
      ]
    ) {
      await send(http, auth, "POST", "/api/field/workers", {
        ...w,
        phoneNumber: fictionalCell(),
        pin: "4321",
      });
    }
    const domain = new URL(baseUrl).hostname;
    for (
      const [lang, remove] of [["en", "Remove access"], ["es", "Quitar acceso"]]
    ) {
      // the account's own language decides the office screens; the cookie is its mirror
      await send(http, auth, "PUT", "/api/me", {
        language: lang,
        name: "Card Owner",
      });
      await page.context().addCookies([
        { name: "pm_lang", value: lang, domain, path: "/" },
      ]);
      for (const width of [1280, 1024, 768, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/field/workers");
        await page.locator("[data-cy='wk-delete']", { hasText: remove }).first()
          .waitFor({ timeout: 20_000 });
        expect.eq(
          await page.locator("[data-cy='wk-row']").count(),
          2,
          `${lang} ${width}: both workers have a card`,
        );
        await page.locator("[data-cy='wk-delete']").first()
          .scrollIntoViewIfNeeded();
        await page.screenshot({
          path: `${folder}/workers-${lang}-${width}.png`,
        });
        expect.eq(
          JSON.stringify(await outside(page)),
          "[]",
          `${lang} ${width} px: nothing of a worker's card is outside the card`,
        );
      }
    }
  }));
