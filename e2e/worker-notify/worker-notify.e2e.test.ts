/**
 * REQ-1224 — "When assigning a task to a worker they are not receiving no tasks and no text"
 * (client issue sheet, 12/7/26). In a real browser: the business's two switches (Settings →
 * "Tell workers about new assignments") persist across a reload; a worker gets an email that saves
 * and shows on their row; a task assigned to a worker shows on the worker's own screen.
 *
 * Every worker cell here is a fictional 555-01XX number and every email a Postmark black-hole
 * address: the dev server's senders refuse or swallow them, so nothing real ever leaves.
 */
import { story, type StoryTools } from "#shots";
import {
  clickUntil,
  send,
  shows,
  signIn,
  typeKeys,
} from "../_shared/story-kit.ts";

type Page = StoryTools["page"];

/** a fictional worker cell (555-01XX — never texted) unique enough per run */
const fictionalCell = () =>
  `${200 + Math.floor(Math.random() * 700)}55501${
    String(Math.floor(Math.random() * 100)).padStart(2, "0")
  }`;

const fieldToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(
    new Date(),
  );

async function checked(page: Page, cy: string): Promise<boolean | null> {
  return await page.evaluate(
    (sel: string) =>
      (document.querySelector(sel) as HTMLInputElement | null)?.checked ?? null,
    `[data-cy='${cy}']`,
  );
}

/** the part of the page under test, at 1280 px and at 390 px wide */
async function both(page: Page, folder: string, name: string, sel: string) {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    await page.locator(sel).first().scrollIntoViewIfNeeded();
    await page.evaluate(() => globalThis.scrollBy(0, -120)); // clear of the sticky top bar
    await page.screenshot({
      path: `${folder}/${name}-${width}.png`,
      fullPage: false,
    });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

Deno.test("REQ-1224: Settings — 'Tell workers about new assignments' by text and by email: both on by default, each switch persists across a reload", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Notify Owner",
    });
    await page.goto("/settings");
    const TEXT = "[data-cy='settings-worker-notices-text']";
    await page.locator(TEXT).waitFor({ timeout: 20_000 });
    expect.eq(
      await checked(page, "settings-worker-notices-text"),
      true,
      "text is on by default",
    );
    expect.eq(
      await checked(page, "settings-worker-notices-email"),
      true,
      "email is on by default",
    );

    // the text switch off: wait on the PUT's answer, not on a toast
    const put = page.waitForResponse((r) =>
      r.url().includes("/api/profile/identity") &&
      r.request().method() === "PUT"
    );
    await clickUntil(
      page,
      TEXT,
      async () =>
        (await checked(page, "settings-worker-notices-text")) === false,
    );
    expect.eq((await put).status(), 200, "the switch saved");

    await page.reload();
    await page.locator(TEXT).waitFor({ timeout: 20_000 });
    const after = await page.evaluate(() => ({
      text:
        (document.querySelector(
          "[data-cy='settings-worker-notices-text']",
        ) as HTMLInputElement).checked,
      email:
        (document.querySelector(
          "[data-cy='settings-worker-notices-email']",
        ) as HTMLInputElement).checked,
    }));
    expect.eq(
      JSON.stringify(after),
      JSON.stringify({ text: false, email: true }),
      "after a reload: text off, email on",
    );
    const stored = await send<{ workerNotices?: unknown }>(
      http,
      auth,
      "GET",
      "/api/profile/identity",
    );
    expect.eq(
      JSON.stringify(stored.workerNotices),
      JSON.stringify({ text: false, email: true }),
      "stored on the business",
    );
    await both(
      page,
      folder,
      "settings-worker-notices",
      "[data-cy='settings-worker-notices']",
    );

    // both off → the card says workers are not told
    await clickUntil(
      page,
      "[data-cy='settings-worker-notices-email']",
      async () =>
        (await checked(page, "settings-worker-notices-email")) === false,
    );
    await page.locator("[data-cy='settings-worker-notices-off']").waitFor({
      timeout: 10_000,
    });
  }));

Deno.test("REQ-1224: a worker gets an optional email — added with the worker, shown on their row, changed from the row, kept across a reload; a bad one is refused under its box", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    await signIn(http, page, baseUrl, { name: "Notify Owner" });
    await page.goto("/field/workers");
    const cell = fictionalCell();
    await typeKeys(page, "[data-cy='wk-name']", "Luis Story");
    await typeKeys(page, "[data-cy='wk-phone']", cell);
    await typeKeys(page, "[data-cy='wk-pin']", "1234");
    await typeKeys(page, "[data-cy='wk-email']", "luis@");
    await clickUntil(
      page,
      "[data-cy='wk-add']",
      () => shows(page, "[data-cy='wk-email-error']"),
    );
    await typeKeys(
      page,
      "[data-cy='wk-email']",
      "luis.story@blackhole.postmarkapp.com",
    );
    const made = page.waitForResponse((r) =>
      r.url().endsWith("/api/field/workers") && r.request().method() === "POST"
    );
    await page.locator("[data-cy='wk-add']").click();
    expect.eq((await made).status(), 201, "the worker was added");
    const row = "[data-cy='wk-row'] [data-cy='wk-row-email-value']";
    await page.locator(row, { hasText: "luis.story@blackhole.postmarkapp.com" })
      .waitFor({ timeout: 10_000 });

    // changed from the row
    await clickUntil(
      page,
      "[data-cy='wk-row-email-edit']",
      () => shows(page, "[data-cy='wk-row-email-input']"),
    );
    await typeKeys(
      page,
      "[data-cy='wk-row-email-input']",
      "luis.new@blackhole.postmarkapp.com",
    );
    const put = page.waitForResponse((r) =>
      r.url().includes("/api/field/workers/") && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='wk-row-email-save']").click();
    expect.eq((await put).status(), 200, "the email saved");
    await page.reload();
    await page.locator(row, { hasText: "luis.new@blackhole.postmarkapp.com" })
      .waitFor({ timeout: 15_000 });
    await both(page, folder, "worker-email-row", "[data-cy='wk-row']");
    await clickUntil(
      page,
      "[data-cy='wk-row-email-edit']",
      () => shows(page, "[data-cy='wk-row-email-input']"),
    );
    await both(page, folder, "worker-email-edit", "[data-cy='wk-row']");
    await page.goto("/field/workers");
    await both(page, folder, "worker-add-form", "[data-cy='wk-form']");
  }));

Deno.test("REQ-1224: a task the office assigns to a worker — today's and tomorrow's — is on that worker's own screen", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Notify Owner",
    });
    const cell = fictionalCell();
    const w = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/field/workers",
      {
        name: "Wanda Story",
        phoneNumber: cell,
        pin: "4321",
        language: "en",
        email: "wanda.story@blackhole.postmarkapp.com",
      },
    );
    const other = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/field/workers",
      {
        name: "Bert Story",
        phoneNumber: fictionalCell(),
        pin: "1111",
        language: "en",
      },
    );
    const carla = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/customers",
      { name: "Carla Fieldstone" },
    );
    const today = fieldToday();
    const tomorrow = new Date(Date.parse(today + "T12:00:00Z") + 86_400_000)
      .toISOString().slice(0, 10);
    // a new task with the worker, and one moved to them from another worker
    const made = await send<{ queued: boolean }>(
      http,
      auth,
      "POST",
      "/api/field/tasks",
      {
        customerId: carla.id,
        date: today,
        taskTypeName: "Hedge trimming",
        priceCents: 4500,
        workerId: w.id,
      },
    );
    expect.eq(
      made.queued,
      true,
      "the assignment is queued for the worker's digest",
    );
    const later = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/field/tasks",
      {
        customerId: carla.id,
        date: tomorrow,
        taskTypeName: "Leaf cleanup",
        priceCents: 3000,
        workerId: other.id,
      },
    );
    await send(http, auth, "PUT", `/api/field/tasks/${later.id}`, {
      workerId: w.id,
    });

    // the worker signs in on their own screen
    await page.context().clearCookies();
    await page.goto("/worker?lang=en");
    // the cell box formats as it is typed ("(788) 555-0185"): filled the way the REQ-494 story does, re-filled until the island holds it
    await clickUntil(page, "[data-cy='w-login']", async () => {
      if (await shows(page, "[data-cy='w-visit']")) return true;
      await page.locator("[data-cy='w-cell']").fill(cell).catch(() => {});
      await page.locator("[data-cy='w-pin']").fill("4321").catch(() => {});
      return false;
    });
    await page.locator("[data-cy='w-visit']", { hasText: "Carla Fieldstone" })
      .waitFor({ timeout: 15_000 });
    expect(
      await page.locator("[data-cy='w-visit']", { hasText: "Hedge trimming" })
        .count() > 0,
      "today's task is on the worker's list",
    );
    await both(page, folder, "worker-today", "[data-cy='w-visit']");
    await page.goto(`/worker?lang=en&date=${tomorrow}`);
    await page.locator("[data-cy='w-visit']", { hasText: "Leaf cleanup" })
      .waitFor({ timeout: 15_000 });
    await both(page, folder, "worker-tomorrow", "[data-cy='w-visit']");
  }));
