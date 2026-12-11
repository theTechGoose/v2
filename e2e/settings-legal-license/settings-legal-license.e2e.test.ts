/**
 * REQ-1254 (REQ-1243 "edit any object") — Settings shows the business's legal name and its
 * license number on the Business identity card, and now edits them: two always-open boxes in
 * "Edit details", filled with what was set, that save on blur like the boxes beside them
 * (PUT /api/profile/identity). The new values stay after a reload, the boxes fit at 390 px,
 * and the labels read in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { layoutProblems, send, signIn, typeKeys } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];
const LEGAL = "[data-cy='settings-legal-name']";
const LICENSE = "[data-cy='settings-license']";

async function openSettings(page: Page) {
  await page.goto("/settings");
  await page.locator(LEGAL).waitFor({ timeout: 20_000 });
  await page.waitForLoadState("load");
}

/** type a new value, leave the box, and wait for its PUT to be answered */
async function saveBox(page: Page, sel: string, value: string, field: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await typeKeys(page, sel, value);
    const saved = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/profile/identity") && r.request().method() === "PUT" &&
        (r.request().postData() ?? "").includes(field),
      { timeout: 5_000 },
    ).catch(() => null);
    await page.locator(sel).press("Tab");
    const res = await saved;
    if (res) return res;
  }
  throw new Error(`${sel}: leaving the box never saved it`);
}

Deno.test("REQ-1254: Settings → Edit details — the legal name and license number set at sign-up are in open boxes; editing them saves on blur, survives a reload, fits at 390 px and reads in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Riley Owner" });
    await send(http, auth, "PUT", "/api/profile/identity", {
      businessName: "Riley Roofing",
      legalName: "Riley Roofing LLC",
      businessLicense: "SC-RBC-1042",
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await openSettings(page);
    // the values set at creation are in the boxes, without opening anything
    expect.eq(await page.locator(LEGAL).inputValue(), "Riley Roofing LLC", "the legal name is in its box");
    expect.eq(await page.locator(LICENSE).inputValue(), "SC-RBC-1042", "the license number is in its box");

    const r1 = await saveBox(page, LEGAL, "Riley Roofing & Gutters LLC", "legalName");
    expect.eq(r1.status(), 200, "the legal name saved");
    const r2 = await saveBox(page, LICENSE, "SC-RBC-2077", "businessLicense");
    expect.eq(r2.status(), 200, "the license number saved");
    // the identity card above shows the new values at once
    await page.locator("text=SC-RBC-2077").first().waitFor({ timeout: 5_000 });

    const stored = await (await http("/api/profile/identity", { headers: auth })).json();
    expect.eq(stored.legalName, "Riley Roofing & Gutters LLC", "stored legal name");
    expect.eq(stored.businessLicense, "SC-RBC-2077", "stored license number");
    expect.eq(stored.businessName, "Riley Roofing", "the business name is untouched");

    await openSettings(page);
    expect.eq(await page.locator(LEGAL).inputValue(), "Riley Roofing & Gutters LLC", "after a reload: legal name");
    expect.eq(await page.locator(LICENSE).inputValue(), "SC-RBC-2077", "after a reload: license");

    // on a phone: both boxes inside the Edit details card and the screen, not over each other
    await page.setViewportSize({ width: 390, height: 844 });
    await openSettings(page);
    await page.locator(LEGAL).scrollIntoViewIfNeeded();
    const problems = await layoutProblems(page, "[data-cy='settings-edit-details']", [LEGAL, LICENSE]);
    expect.eq(problems.join(" | "), "", "390 px: the two boxes fit");
    await page.screenshot({ path: `${Deno.env.get("SHOTS_DIR") ?? "."}/req-1254-390.png` }).catch(() => {});

    // in Spanish
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const host = new URL(baseUrl).hostname;
    await page.context().addCookies(
      [...new Set([host, "localhost", "127.0.0.1"])].map((domain) => ({ name: "pm_lang", value: "es", domain, path: "/" })),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await openSettings(page);
    const labels = await page.locator("[data-cy='settings-edit-details'] label > span").allTextContents(); // the labels are upper-cased by CSS
    expect(labels.map((l) => l.trim()).includes("Razón social"), `the legal name's label in Spanish (${labels.join(", ")})`);
    expect(labels.map((l) => l.trim()).includes("Licencia"), `the license's label in Spanish (${labels.join(", ")})`);
  }));
