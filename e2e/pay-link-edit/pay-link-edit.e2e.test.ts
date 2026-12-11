/**
 * REQ-1255 (REQ-1243 "edit any object") — Settings → Online payments → Custom button: every
 * "other payment link" row has an Edit (no remove-and-add-again). Edit opens the link's name and
 * URL in place, filled with what was saved; Save checks them by Add link's own rules (an http://
 * link is refused in the row, nothing saved) and saves through the same PUT the list already
 * uses; the edited link keeps its id and place. Fits at 390 px; reads "Editar" in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { layoutProblems, send, signIn, typeKeys } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];
type Link = { id: string; name: string; url: string; enabled: boolean };

async function openCard(page: Page, firstId: string) {
  // a goto that only changes the #hash does not reload the page: leave it first
  await page.goto("about:blank");
  await page.goto("/settings#card-link");
  await page.locator(`[data-cy='pay-link-row-${firstId}']`).waitFor({ timeout: 20_000 });
  await page.waitForLoadState("load");
}

/** click Edit on a row until its name box is open (the island may still be hydrating) */
async function openEdit(page: Page, id: string) {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await page.locator(`[data-cy='pay-link-edit-name-${id}']`).isVisible().catch(() => false)) return;
    await page.locator(`[data-cy='pay-link-edit-${id}']`).click({ timeout: 2_000 }).catch(() => {});
    await page.waitForTimeout(300);
  }
  throw new Error(`pay-link-edit-${id}: the row never opened`);
}

Deno.test("REQ-1255: an other payment link is edited in place — Edit on the row, its name and URL filled, Add link's rules, saved by the same PUT with its id and place kept; fits at 390 px; Editar in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Riley Owner" });
    const made = await send<{ acceptedPaymentMethods: { links: Link[] } }>(http, auth, "PUT", "/api/profile/identity", {
      acceptedPaymentMethods: {
        links: [
          { name: "Extra Pay", url: "https://extrapay.example/riley" },
          { name: "Bank portal", url: "https://bank.example/pay/riley" },
        ],
      },
    });
    const [a, b] = made.acceptedPaymentMethods.links;

    await page.setViewportSize({ width: 1280, height: 900 });
    await openCard(page, a.id);
    // "Edit" is on every row without opening anything
    for (const l of [a, b]) {
      const edit = page.locator(`[data-cy='pay-link-edit-${l.id}']`);
      expect(await edit.isVisible(), `row ${l.name}: Edit is visible`);
      expect.eq((await edit.innerText()).trim(), "Edit", `row ${l.name}: the control reads Edit`);
    }

    await openEdit(page, b.id);
    const nameBox = `[data-cy='pay-link-edit-name-${b.id}']`;
    const urlBox = `[data-cy='pay-link-edit-url-${b.id}']`;
    expect.eq(await page.locator(nameBox).inputValue(), "Bank portal", "the name set at creation");
    expect.eq(await page.locator(urlBox).inputValue(), "https://bank.example/pay/riley", "the URL set at creation");

    // Add link's rules: an http:// link is refused in the row and nothing is sent
    let puts = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/api/profile/identity") && r.method() === "PUT") puts++;
    });
    await typeKeys(page, urlBox, "http://firstbank.example/pay");
    await page.locator(`[data-cy='pay-link-edit-save-${b.id}']`).click();
    await page.locator(`[data-cy='pay-link-edit-err-${b.id}']`).waitFor({ timeout: 5_000 });
    expect.eq(
      (await page.locator(`[data-cy='pay-link-edit-err-${b.id}']`).innerText()).trim(),
      "The link must start with https:// (secure).",
      "the Add-link words for an http link",
    );
    expect.eq(puts, 0, "nothing was saved");

    // a good edit saves through the same PUT
    await typeKeys(page, nameBox, "First Bank portal");
    await typeKeys(page, urlBox, "https://firstbank.example/pay/riley");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/profile/identity") && r.request().method() === "PUT"
    );
    await page.locator(`[data-cy='pay-link-edit-save-${b.id}']`).click();
    expect.eq((await saved).status(), 200, "saved");
    await page.locator(`[data-cy='pay-link-row-${b.id}']:has-text('First Bank portal')`).waitFor({ timeout: 5_000 });
    await page.locator(nameBox).waitFor({ state: "detached", timeout: 5_000 });

    const stored = (await (await http("/api/profile/identity", { headers: auth })).json()).acceptedPaymentMethods.links as Link[];
    expect.eq(stored.map((l) => l.id).join(","), `${a.id},${b.id}`, "same ids, same order");
    expect.eq(stored[1].name, "First Bank portal", "stored name");
    expect.eq(stored[1].url, "https://firstbank.example/pay/riley", "stored URL");
    expect.eq(stored[0].url, a.url, "the other link is untouched");

    // Cancel puts the row back as it was, nothing sent
    await openEdit(page, a.id);
    await typeKeys(page, `[data-cy='pay-link-edit-name-${a.id}']`, "Something else");
    const before = puts;
    await page.locator(`[data-cy='pay-link-edit-cancel-${a.id}']`).click();
    await page.locator(`[data-cy='pay-link-row-${a.id}']:has-text('Extra Pay')`).waitFor({ timeout: 5_000 });
    expect.eq(puts, before, "Cancel sends nothing");

    // on a phone: the row's controls fit, closed and open
    await page.setViewportSize({ width: 390, height: 844 });
    await openCard(page, a.id);
    await page.locator(`[data-cy='pay-link-row-${a.id}']`).scrollIntoViewIfNeeded();
    const closed = await layoutProblems(page, `[data-cy='pay-link-row-${a.id}']`, [
      `[data-cy='pay-link-edit-${a.id}']`,
      `[data-cy='pay-link-remove-${a.id}']`,
    ]);
    expect.eq(closed.join(" | "), "", "390 px: Edit and Remove fit in the row");
    await openEdit(page, a.id);
    const open = await layoutProblems(page, `[data-cy='pay-link-row-${a.id}']`, [
      `[data-cy='pay-link-edit-name-${a.id}']`,
      `[data-cy='pay-link-edit-url-${a.id}']`,
      `[data-cy='pay-link-edit-save-${a.id}']`,
      `[data-cy='pay-link-edit-cancel-${a.id}']`,
    ]);
    expect.eq(open.join(" | "), "", "390 px: the open row fits");
    await page.screenshot({ path: `${Deno.env.get("SHOTS_DIR") ?? "."}/req-1255-390.png` }).catch(() => {});

    // in Spanish
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const host = new URL(baseUrl).hostname;
    await page.context().addCookies(
      [...new Set([host, "localhost", "127.0.0.1"])].map((domain) => ({ name: "pm_lang", value: "es", domain, path: "/" })),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await openCard(page, a.id);
    expect.eq((await page.locator(`[data-cy='pay-link-edit-${a.id}']`).innerText()).trim(), "Editar", "Editar in Spanish");
  }));
