/**
 * REQ-1257 (REQ-1243 "edit any object") — /tools/satellite: a saved measurement has a name, its
 * card's control reads "Edit", and Edit opens EVERYTHING it was saved with (name, address, note,
 * waste, sections). Changing the address while editing and saving updates THAT measurement — one
 * card, same id, a PUT and never a POST; starting another one is its own "New measurement"
 * button. Fits at 390 px; "Editar" in Spanish. Runs on the gate's FAKE roof sources.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, layoutProblems, send, signIn, typeKeys } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];
const ADDRESS = "4505 Socastee Blvd, Myrtle Beach, SC 29588";
const NEW_ADDRESS = "4601 Dick Pond Rd, Myrtle Beach, SC 29588";

const facet = (lat: number, lng: number) => ({
  pitch: 6,
  points: [
    { lat, lng },
    { lat, lng: lng + 0.000108 },
    { lat: lat + 0.00018, lng: lng + 0.000108 },
    { lat: lat + 0.00018, lng },
  ],
});

async function openTool(page: Page) {
  await page.goto("/tools/satellite");
  await page.locator("[data-cy='roof-saved-card']").first().waitFor({ timeout: 20_000 });
  await page.waitForLoadState("load");
}

const shows = (page: Page, sel: string) => page.locator(sel).first().isVisible().catch(() => false);

Deno.test("REQ-1257: a saved satellite measurement — Edit on its card opens everything it was saved with; a new name and a new address save onto THAT measurement (PUT, one card); New measurement is its own choice; fits at 390 px; Editar in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Roof Owner" });
    const loc = await send<{ lat: number; lng: number }>(http, auth, "GET", `/api/roof/locate?q=${encodeURIComponent(ADDRESS)}`);
    const made = await send<{ id: string; createdAt: string }>(http, auth, "POST", "/api/roof/measurements", {
      name: "Johnson house",
      address: ADDRESS,
      lat: loc.lat,
      lng: loc.lng,
      facets: [facet(loc.lat, loc.lng)],
      wastePct: 12,
      note: "Back porch too",
    });

    await page.setViewportSize({ width: 1280, height: 1150 });
    await openTool(page);
    const card = page.locator("[data-cy='roof-saved-card']").first();
    expect.eq((await card.locator("[data-cy='roof-saved-title']").innerText()).trim(), "Johnson house", "the card reads the name");
    const edit = card.locator("[data-cy='roof-saved-edit']");
    expect(await edit.isVisible(), "Edit is on the card");
    expect.eq((await edit.innerText()).trim(), "Edit", "the card's control reads Edit");

    await clickUntil(page, "[data-cy='roof-saved-edit']", () => shows(page, "[data-cy='roof-editing']"));
    expect.eq(await page.locator("[data-cy='roof-name']").inputValue(), "Johnson house", "name");
    expect.eq(await page.locator("[data-cy='roof-address']").inputValue(), ADDRESS, "address");
    expect.eq(await page.locator("[data-cy='roof-note']").inputValue(), "Back porch too", "note");
    expect.eq(await page.locator("[data-cy='roof-waste']").inputValue(), "12", "waste");
    expect.eq(await page.locator("[data-cy='roof-facet-row']").count(), 1, "its section");

    // a new name and a new address, while editing
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/roof/measurements")) posts.push(r.url());
    });
    await typeKeys(page, "[data-cy='roof-name']", "Johnson garage");
    await clickUntil(page, "[data-cy='roof-locate']", async () => {
      const found = await page.locator("[data-cy='roof-located']").innerText().catch(() => "");
      if (found.includes(NEW_ADDRESS)) return true;
      await page.locator("[data-cy='roof-address']").fill(NEW_ADDRESS);
      return false;
    });
    expect(await shows(page, "[data-cy='roof-editing']"), "still editing the same measurement after Locate");
    expect(await shows(page, "[data-cy='roof-relocate-hint']"), "the page says a new address moves this measurement");
    // the old sections were on the other roof: take the outline at the new point
    await page.locator("[data-cy='roof-canvas'][data-ready='1']").waitFor({ timeout: 60_000 });
    await clickUntil(
      page,
      "[data-cy='roof-outline']",
      () => page.locator("[data-cy='roof-facet-row']").count().then((n) => n === 1),
    );

    const put = page.waitForResponse((r) =>
      r.url().endsWith(`/api/roof/measurements/${made.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='roof-save']").click();
    expect.eq((await put).status(), 200, "saved onto the same measurement");
    await page.locator("[data-cy='roof-saved-title']:has-text('Johnson garage')").waitFor({ timeout: 10_000 });
    expect.eq(posts.length, 0, "no new measurement was made");
    expect.eq(await page.locator("[data-cy='roof-saved-card']").count(), 1, "one card");
    expect(
      (await page.locator("[data-cy='roof-saved-card']").first().innerText()).includes(NEW_ADDRESS),
      "the card shows the new address under the name",
    );
    const list = await send<Array<{ id: string; address: string; name: string; createdAt: string }>>(
      http, auth, "GET", "/api/roof/measurements",
    );
    expect.eq(list.length, 1, "stored: one measurement");
    expect.eq(list[0].id, made.id, "stored: same id");
    expect.eq(list[0].address, NEW_ADDRESS, "stored: new address");
    expect.eq(list[0].name, "Johnson garage", "stored: new name");
    expect.eq(list[0].createdAt, made.createdAt, "stored: first date kept");

    // starting another measurement is its own button
    await clickUntil(page, "[data-cy='roof-new']", async () => !(await shows(page, "[data-cy='roof-editing']")));
    expect.eq(await page.locator("[data-cy='roof-name']").inputValue(), "", "a new one starts with no name");
    expect.eq(await page.locator("[data-cy='roof-facet-row']").count(), 0, "and no sections");

    // on a phone: the card's controls fit
    await page.setViewportSize({ width: 390, height: 844 });
    await openTool(page);
    await page.locator("[data-cy='roof-saved-card']").first().scrollIntoViewIfNeeded();
    const problems = await layoutProblems(page, "[data-cy='roof-saved-card']", [
      "[data-cy='roof-saved-title']",
      "[data-cy='roof-saved-edit']",
      "[data-cy='roof-saved-delete']",
    ]);
    expect.eq(problems.join(" | "), "", "390 px: the card fits");
    await clickUntil(page, "[data-cy='roof-saved-edit']", () => shows(page, "[data-cy='roof-editing']"));
    await page.locator("[data-cy='roof-editing']").scrollIntoViewIfNeeded();
    const bar = await layoutProblems(page, "[data-cy='roof-editing']", ["[data-cy='roof-new']"]);
    expect.eq(bar.join(" | "), "", "390 px: the editing bar fits");
    await page.screenshot({ path: `${Deno.env.get("SHOTS_DIR") ?? "."}/req-1257-390.png`, fullPage: true }).catch(() => {});

    // in Spanish
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const host = new URL(baseUrl).hostname;
    await page.context().addCookies(
      [...new Set([host, "localhost", "127.0.0.1"])].map((domain) => ({ name: "pm_lang", value: "es", domain, path: "/" })),
    );
    await page.setViewportSize({ width: 1280, height: 1150 });
    await openTool(page);
    expect.eq(
      (await page.locator("[data-cy='roof-saved-edit']").first().innerText()).trim(),
      "Editar",
      "Editar in Spanish",
    );
  }));
