/**
 * REQ-1277 — a conversation's given name titles its open header too.
 *
 * REQ-1269 named a conversation in the list; the open conversation's header
 * kept its derived title, so one conversation read two names on one screen.
 * Here: open a conversation, rename it from the list beside it → the header
 * follows at once; a reload still shows the name (the first paint); clearing
 * the name gives the header its old title back.
 */
import { story } from "#shots";
import { clickUntil, send, shows, signIn, typeKeys } from "../_shared/story-kit.ts";

const asstRow = (id: string) => `[data-cy='asst-thread'][data-id='${id}']`;
const HEAD = ".chat__head-title";

Deno.test("REQ-1277: renaming the open conversation from the list changes its header at once, a reload keeps it, and clearing the name restores the old title", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const a = await send<{ id: string }>(http, auth, "POST", "/api/agents/conversations", {});
    await send(http, auth, "POST", `/api/agents/conversations/${a.id}/draft`, {
      note: "Need a quote for a backyard patio",
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/assistant/${a.id}`);
    await page.locator(HEAD).waitFor({ timeout: 20_000 });
    await page.locator(`${asstRow(a.id)} [data-cy='asst-thread-edit']`).waitFor({ timeout: 20_000 });
    const before = (await page.locator(HEAD).innerText()).trim();
    expect(before.length > 0 && before !== "Maria's backyard", `the header starts on its own title (${before})`);

    // rename from the list beside the chat
    await clickUntil(page, `${asstRow(a.id)} [data-cy='asst-thread-edit']`, () => shows(page, "[data-cy='asst-thread-name']"));
    await page.locator("[data-cy='asst-thread-name']").fill("");
    await typeKeys(page, "[data-cy='asst-thread-name']", "Maria's backyard");
    const put = page.waitForResponse((r) =>
      r.url().endsWith(`/api/agents/conversations/${a.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='asst-thread-save']").click();
    expect.eq((await put).status(), 200, "the name is saved");
    await page.locator(`${HEAD}:text-is("Maria's backyard")`).waitFor({ timeout: 10_000 });
    const both = await page.evaluate((sel) => ({
      head: document.querySelector(".chat__head-title")?.textContent?.trim(),
      row: document.querySelector(`${sel} [data-cy='asst-thread-title']`)?.textContent?.trim(),
    }), asstRow(a.id));
    expect.eq(both.head, "Maria's backyard", "the open header shows the name without a reload");
    expect.eq(both.row, "Maria's backyard", "the same name as its row");
    await page.screenshot({ path: `${folder}/header-renamed.png` });

    // the first paint after a reload
    await page.reload();
    await page.locator(`${HEAD}:text-is("Maria's backyard")`).waitFor({ timeout: 20_000 });

    // clearing the name gives the header its own title back
    await page.locator(`${asstRow(a.id)} [data-cy='asst-thread-edit']`).waitFor({ timeout: 20_000 });
    await clickUntil(page, `${asstRow(a.id)} [data-cy='asst-thread-edit']`, () => shows(page, "[data-cy='asst-thread-name']"));
    await page.locator("[data-cy='asst-thread-name']").fill("");
    const cleared = page.waitForResponse((r) =>
      r.url().endsWith(`/api/agents/conversations/${a.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='asst-thread-save']").click();
    expect.eq((await cleared).status(), 200, "the name is cleared");
    await page.locator(`${HEAD}:text-is("${before.replace(/"/g, '\\"')}")`).waitFor({ timeout: 10_000 });
    expect.eq((await page.locator(HEAD).innerText()).trim(), before, "the header is back on its own title");
  }));
