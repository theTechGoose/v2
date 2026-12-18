/**
 * REQ-1285 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action: "Fix the
 * missing input box: for the other option on the website's qualifying questions so visitors can
 * type in a description of their business."
 *
 * On the campaign's page the trade question ends in "Otro". Tapping it opens a box under the
 * buttons and the form waits there — the one option that does not move on by itself; the person
 * types what the business is, presses Continuar, and the request carries their words beside
 * `other`, as the draft does while it is typed. A trade of its own closes the box and moves on as
 * ever, and what was typed is not sent with it. The box may stay empty: Continuar goes on.
 * /landing4, an ad-tested page, has no box — Otro moves on there (e2e/landing4, REQ-1183).
 */
import { story, type StoryTools } from "#shots";

const PATH = "/try-monster-assist";
const PHONE = { width: 390, height: 844 };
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

/** every POST whose url holds `part`: what was sent */
function watchPosts(page: Page, part: string) {
  const sent: Record<string, unknown>[] = [];
  page.on(
    "request",
    (req: { url(): string; method(): string; postData(): string | null }) => {
      if (req.method() === "POST" && req.url().includes(part)) {
        try {
          sent.push(JSON.parse(req.postData() ?? "{}"));
        } catch {
          sent.push({});
        }
      }
    },
  );
  return sent;
}
async function until(cond: () => boolean, ms = 15_000) {
  const t0 = Date.now();
  while (!cond() && Date.now() - t0 < ms) {
    await new Promise((r) => setTimeout(r, 100));
  }
}

const q = (page: Page, id: string) =>
  page.locator(`[data-cy='l4-lead-q'][data-q='${id}']`);
const BOX = "[data-cy='l4-lead-trade-other-box']";
const FIELD = "#lead-trade-other";

/** the role answered: the trade question is on view */
async function toTrade(page: Page) {
  await clickUntil(
    page,
    "[data-cy='l4-lead-q'][data-q='role'] label:has(input[value='owner'])",
    () => q(page, "trade").isVisible(),
  );
}

Deno.test("REQ-1285: on a phone, tapping Otro on the trade question opens a labelled box and the form waits there; what the person types rides with the draft and with the request beside other, and the team's request is taken", (t) =>
  story(t, async ({ page, expect }) => {
    const demo = watchPosts(page, "/demo-request");
    const drafts = watchPosts(page, "/lead-draft");
    await page.setViewportSize(PHONE);
    await page.goto(`${PATH}?lang=es`);
    await toTrade(page);
    expect(
      !(await page.locator(BOX).isVisible()),
      "before Otro is tapped there is no box on view",
    );
    await q(page, "trade").locator("label:has(input[value='other'])").click();
    await page.locator(FIELD).waitFor({ state: "visible" });
    await expect.see("Describe tu negocio");
    // the one option that does not move on by itself: well past the moment a trade would have
    await page.waitForTimeout(900);
    expect(
      await q(page, "trade").isVisible() &&
        !(await q(page, "timing").isVisible()),
      "the form is still on the trade question",
    );
    const state = await page.evaluate(() => {
      const el = document.querySelector<HTMLInputElement>("#lead-trade-other");
      const next = document.querySelector<HTMLElement>(
        "[data-cy='l4-lead-next']",
      );
      const r = el?.getBoundingClientRect();
      const n = next?.getBoundingClientRect();
      return {
        focused: document.activeElement === el,
        placeholder: el?.placeholder ?? "",
        max: el?.maxLength ?? 0,
        label: document.querySelector("label[for='lead-trade-other']")
          ?.textContent ?? "",
        inWindow: !!r && r.top >= 0 && r.bottom <= innerHeight &&
          r.left >= 0 && r.right <= innerWidth,
        under: !!r && !!n && n.top >= r.bottom,
        wide: document.documentElement.scrollWidth,
      };
    });
    expect(state.focused, "the box has the focus: the next thing is to type");
    expect.eq(
      [state.label, state.placeholder, state.max].join(" | "),
      "Describe tu negocio | Ej.: impuestos y notaría | 80",
      "the box's label, its hint and its length",
    );
    expect(
      state.inWindow && state.under,
      `the box is inside the window with Continuar under it (${
        JSON.stringify(state)
      })`,
    );
    expect(
      state.wide <= PHONE.width,
      `nothing wider than the phone (${state.wide})`,
    );
    await page.locator(FIELD).fill("Impuestos y notaría");
    // the draft a moment later says what was typed (REQ-1188)
    await until(() =>
      drafts.some((d) => d.tradeOther === "Impuestos y notaría")
    );
    const draft = drafts.findLast((d) => d.tradeOther !== undefined);
    expect.eq(
      [draft?.trade, draft?.tradeOther].join(" | "),
      "other | Impuestos y notaría",
      "the draft carries the words beside other",
    );
    await page.locator("[data-cy='l4-lead-next']").click();
    await q(page, "timing").waitFor({ state: "visible" });
    await q(page, "timing").locator("label:has(input[value='week'])").click();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    await page.locator("#lead-name").fill("Rosa Méndez");
    await page.locator("#lead-business").fill("Méndez Tax Services");
    await page.locator("#lead-phone").fill(`512${digits()}`);
    await page.locator("#lead-email").fill("rosa@mendeztax.example");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    expect.eq(demo.length, 1, "one POST /demo-request");
    expect.eq(
      [
        demo[0].mode,
        demo[0].role,
        demo[0].trade,
        demo[0].tradeOther,
        demo[0].timing,
      ]
        .join(" | "),
      "assist | owner | other | Impuestos y notaría | week",
      "the request says what the business is, in the person's words",
    );
  }));

Deno.test("REQ-1285: the box never holds a lead back and never rides a trade of its own — Continuar goes on with it empty; back at the question, a trade closes the box, moves on by itself, and the request is posted without the words", (t) =>
  story(t, async ({ page, expect }) => {
    const demo = watchPosts(page, "/demo-request");
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`${PATH}?lang=en`);
    await toTrade(page);
    await q(page, "trade").locator("label:has(input[value='other'])").click();
    await page.locator(FIELD).waitFor({ state: "visible" });
    await expect.see("Describe your business");
    // empty: Continue goes on
    await page.locator("[data-cy='l4-lead-next']").click();
    await q(page, "timing").waitFor({ state: "visible" });
    // back to the question: the box is still there, with Other still the answer
    await page.locator("[data-cy='l4-lead-back']").click();
    await page.locator(FIELD).waitFor({ state: "visible" });
    await page.locator(FIELD).fill("Notary");
    // the person finds their trade after all: the box closes and the form moves on by itself
    await q(page, "trade").locator("label:has(input[value='plumbing'])")
      .click();
    await q(page, "timing").waitFor({ state: "visible" });
    await q(page, "timing").locator("label:has(input[value='month'])").click();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    await page.locator("#lead-name").fill("Luis Ortega");
    await page.locator("#lead-business").fill("Ortega Plumbing");
    await page.locator("#lead-phone").fill(`512${digits()}`);
    await page.locator("#lead-email").fill("luis@ortegaplumbing.example");
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
    });
    expect.eq(demo.length, 1, "one POST /demo-request");
    expect.eq(
      [demo[0].trade, "tradeOther" in demo[0]].join(" | "),
      "plumbing | false",
      "a trade of its own carries no words",
    );
    expect(
      !(await page.locator(BOX).isVisible()),
      "the box is not on view",
    );
  }));
