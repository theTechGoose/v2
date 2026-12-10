/**
 * REQ-1225 — simple search, the person's own choice in Settings, in a real
 * browser. The client's sheet (12/7/26): "They want the search bar to just
 * show the name of the client and get to their history of services".
 */
import { story, type StoryTools } from "#shots";
import { send, signIn, typeKeys } from "../_shared/story-kit.ts";

const INPUT = "[data-cy='global-search-input']";
const PANEL = "[data-cy='global-search-results']";
const ROW = "[data-cy='global-search-row']";
const MODE = "[data-cy='settings-search-mode']";

type Page = StoryTools["page"];

/** type into the top bar and read the rows that answer exactly that query (one read) */
async function rowsFor(page: Page, typed: string) {
  await typeKeys(page, INPUT, typed);
  await page.locator(`${PANEL}[data-state='ready'][data-q='${typed}']`).waitFor({
    timeout: 15_000,
  });
  return await page.evaluate((row: string) =>
    [...document.querySelectorAll(row)].map((e) => ({
      type: e.getAttribute("data-type"),
      url: e.getAttribute("data-url"),
      text: (e.textContent ?? "").replace(/\s+/g, " ").trim(),
    })), ROW);
}

async function seed(http: StoryTools["http"], auth: Record<string, string>) {
  const karen = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
    name: "Karen Davis",
    address: "12 Smith St, Austin, TX 78701",
  });
  const bob = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
    name: "Bob Smith",
  });
  const today = new Date().toISOString().slice(0, 10);
  await send(http, auth, "POST", "/api/invoices", {
    customerId: karen.id,
    status: "sent",
    jobName: "Smith fence repair",
    amount: 6500,
    issuedDate: today,
    dueDate: today,
  });
  return { karen, bob };
}

Deno.test("REQ-1225: Settings → Search → Simple: the top bar then lists client NAMES only, a click opens the client's page, the choice survives a reload; Full brings the old search back", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { karen, bob } = await seed(http, auth);

    // full search first: "smith" finds the invoice and Karen (her street) as well as Bob
    await page.goto("/settings");
    await page.locator(INPUT).waitFor({ timeout: 15_000 });
    const before = await rowsFor(page, "smith");
    expect(before.some((r) => r.type === "invoice"), `full search lists the invoice (${JSON.stringify(before)})`);
    expect.eq(before.filter((r) => r.type === "customer").length, 2, "and both customers");
    await page.keyboard.press("Escape");

    // choose Simple
    await page.locator(MODE).waitFor({ timeout: 15_000 });
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/me") && r.request().method() === "PUT" &&
      (r.request().postData() ?? "").includes("simple")
    );
    await page.locator(MODE).selectOption("simple");
    expect.eq((await saved).status(), 200, "the choice saved");

    // the top bar follows without a reload: names only
    await page.locator(`${INPUT}[data-mode='simple']`).waitFor({ timeout: 10_000 });
    const simple = await rowsFor(page, "smith");
    expect.eq(
      JSON.stringify(simple.map((r) => [r.type, r.text, r.url])),
      JSON.stringify([["customer", "Bob Smith", `/customers/${bob.id}`]]),
      "simple search: Bob Smith by name, nothing else",
    );
    const none = await rowsFor(page, "austin");
    expect.eq(none.length, 0, "an address finds no one in simple search");

    // a click opens the client's page (their history)
    const hit = await rowsFor(page, "davis karen");
    expect.eq(hit.length, 1, `words in any order find her (${JSON.stringify(hit)})`);
    await page.locator(ROW).first().dispatchEvent("mousedown");
    await page.waitForURL(`**/customers/${karen.id}`, { timeout: 15_000 });
    await page.locator("[data-cy='cws-tab-overview']").waitFor({ timeout: 15_000 });

    // the choice is the person's: it is still simple after the navigation and a reload
    await page.reload();
    await page.locator(`${INPUT}[data-mode='simple']`).waitFor({ timeout: 15_000 });
    const placeholder = await page.locator(INPUT).getAttribute("placeholder");
    expect(/client/i.test(placeholder ?? ""), `the box says what it searches (${placeholder})`);
    const again = await rowsFor(page, "smith");
    expect.eq(again.length, 1, "still names only after a reload");

    // back to Full
    await page.goto("/settings");
    await page.locator(MODE).waitFor({ timeout: 15_000 });
    expect.eq(await page.locator(MODE).inputValue(), "simple", "Settings shows the saved choice");
    const back = page.waitForResponse((r) =>
      r.url().endsWith("/api/me") && r.request().method() === "PUT" &&
      (r.request().postData() ?? "").includes("full")
    );
    await page.locator(MODE).selectOption("full");
    expect.eq((await back).status(), 200, "Full saved");
    await page.locator(`${INPUT}[data-mode='full']`).waitFor({ timeout: 10_000 });
    const full = await rowsFor(page, "smith");
    expect(full.some((r) => r.type === "invoice"), "the full search is back");
  }));

Deno.test("REQ-1225: simple search at 390 px and in Spanish — the box, the rows and the way back to the full search fit", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await seed(http, auth);
    await send(http, auth, "PUT", "/api/me", { searchMode: "simple" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/customers");
    await page.locator(`${INPUT}[data-mode='simple']`).waitFor({ timeout: 15_000 });
    const rows = await rowsFor(page, "smith");
    expect.eq(rows.length, 1, `names only (${JSON.stringify(rows)})`);
    const footer = page.locator("[data-cy='global-search-simple-footer']");
    await footer.waitFor({ timeout: 10_000 });
    const fits = await page.evaluate(() => {
      const panel = document.querySelector("[data-cy='global-search-results']") as HTMLElement;
      const r = panel.getBoundingClientRect();
      return r.left >= 0 && r.right <= globalThis.innerWidth + 1 &&
        panel.scrollWidth <= panel.clientWidth + 1;
    });
    expect(fits, "the results panel fits the phone's width");
    expect(
      /cliente/i.test((await page.locator(INPUT).getAttribute("placeholder")) ?? ""),
      "the Spanish box says it searches clients",
    );

    // a full list (the cap) still shows the way back: the footer is never scrolled out of sight
    for (const last of "ABCDEFGHIJKLMN") {
      await send(http, auth, "POST", "/api/customers", { name: `Marta ${last}` });
    }
    const many = await rowsFor(page, "marta");
    expect.eq(many.length, 12, "the simple search shows twelve names at most");
    const seen = await page.evaluate(() => {
      const panel = document.querySelector("[data-cy='global-search-results']")!.getBoundingClientRect();
      const foot = document.querySelector("[data-cy='global-search-simple-footer']")!.getBoundingClientRect();
      return foot.height > 0 && foot.top >= panel.top && foot.bottom <= panel.bottom + 1;
    });
    expect(seen, "the footer stays inside the visible panel with a full list");
  }));
