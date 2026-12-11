/**
 * REQ-1233 — the client's issue sheet, 12/7/26: "is not taking the dates of the days of services";
 * asked why: "Porque queremos agregar multiples dias de mowing y no nos deja."
 *
 * In a real browser, the office's walk: Field → Tasks → Add task, Mowing for one customer, the
 * first day and two more days a week apart (one added with "Add day", one typed and left in the
 * box). Save makes three tasks in one go: a card on each of the three days, none on the day
 * between. One mowing checked off leaves the other two to do.
 *
 * The worker's cell is a fictional 555-01XX number: the dev server never texts it.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];

/** the company's day — the backend's FIELD_TZ default (America/New_York) */
const fieldToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(
    new Date(),
  );
const plus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString()
    .slice(0, 10);
const fictionalCell = () =>
  `${200 + Math.floor(Math.random() * 700)}55501${
    String(Math.floor(Math.random() * 100)).padStart(2, "0")
  }`;

/** the day list, moved to `iso` and loaded */
async function goToDay(page: Page, iso: string) {
  const loaded = page.waitForResponse((r) =>
    r.url().includes(`/api/field/tasks?date=${iso}`) && r.status() === 200
  );
  await page.locator("[data-cy='tk-date']").fill(iso);
  await loaded;
  await page.waitForFunction(
    (d) =>
      (document.querySelector("[data-cy='tk-date']") as HTMLInputElement | null)
        ?.value === d,
    iso,
    { timeout: 15_000 },
  );
}

/** how many Mowing cards the day on screen has, and their statuses — one read */
async function mowingCards(page: Page): Promise<string[]> {
  return await page.evaluate(() =>
    [...document.querySelectorAll("[data-cy='tk-task']")]
      .filter((c) => (c.textContent ?? "").includes("Mowing"))
      .map((c) => c.getAttribute("data-status") ?? "")
  );
}

/** anything of the form that is wider than the form, and the page's own sideways scroll */
async function outside(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    const form = document.querySelector("[data-cy='tk-add-form']")!;
    const f = form.getBoundingClientRect();
    const found: string[] = [];
    for (const el of form.querySelectorAll("*")) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      const over = Math.max(b.right - f.right, f.left - b.left);
      if (over > 0.5) {
        found.push(
          `${el.getAttribute("data-cy") ?? el.tagName.toLowerCase()} +${
            Math.round(over)
          }px`,
        );
      }
    }
    const root = document.documentElement;
    if (root.scrollWidth > root.clientWidth) {
      found.push(`page +${root.scrollWidth - root.clientWidth}px`);
    }
    return found;
  });
}

Deno.test("REQ-1233: Add task with two more days makes three Mowing tasks — one on each picked day, none between — and one checked off leaves the others to do", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Lawn Owner" });
    await send(http, auth, "POST", "/api/customers", {
      name: "Carla Fieldstone",
      address: "4601 Dick Pond Rd, Myrtle Beach, SC",
    });
    const luis = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/field/workers",
      {
        name: "Luis",
        phoneNumber: fictionalCell(),
        pin: "1234",
        language: "es",
      },
    );
    const today = fieldToday();
    const [d7, d14] = [plus(today, 7), plus(today, 14)];

    await page.goto("/field/tasks");
    const form = page.locator("[data-cy='tk-add-form']");
    await clickUntil(page, "[data-cy='tk-add']", () => form.isVisible());
    await form.locator(
      "[data-cy='tk-customer'] [data-cy='search-select-input']",
    ).fill("Carla");
    await form.locator(
      "[data-cy='tk-customer'] [data-cy='search-select-option']",
    ).filter({ hasText: "Carla Fieldstone" }).first().click();
    await form.locator("[data-cy='tk-add-type']").fill("Mowing");
    await form.locator("[data-cy='tk-add-price']").fill("65");
    await form.locator("[data-cy='tk-add-worker']").selectOption(luis.id);
    expect.eq(
      await form.locator("[data-cy='tk-add-date']").inputValue(),
      today,
      "the first day is the day on screen",
    );

    // a second day, added with the button: it becomes a chip and the box empties
    await form.locator("[data-cy='tk-add-more-date']").fill(d14);
    await form.locator("[data-cy='tk-add-more']").click();
    await form.locator(`[data-cy='tk-add-day'][data-day='${d14}']`).waitFor({
      timeout: 10_000,
    });
    expect.eq(
      await form.locator("[data-cy='tk-add-more-date']").inputValue(),
      "",
      "the box is ready for the next day",
    );
    // a day added by mistake comes off again
    await form.locator("[data-cy='tk-add-more-date']").fill(plus(today, 3));
    await form.locator("[data-cy='tk-add-more']").click();
    await form.locator(
      `[data-cy='tk-add-day'][data-day='${
        plus(today, 3)
      }'] [data-cy='tk-add-day-remove']`,
    ).click();
    await form.locator(`[data-cy='tk-add-day'][data-day='${plus(today, 3)}']`)
      .waitFor({ state: "detached", timeout: 10_000 });
    // a third day typed and left in the box: Save counts it
    await form.locator("[data-cy='tk-add-more-date']").fill(d7);
    await form.locator("[data-cy='tk-add-days-count']", { hasText: "3 tasks" })
      .waitFor({ timeout: 10_000 });
    expect.eq(
      await form.locator("[data-cy='tk-add-end']").isDisabled(),
      true,
      "separate days have no last day",
    );
    // 1280 px here; the phone width is the Spanish story below, loaded at 390 px
    await form.locator("[data-cy='tk-add-days-count']")
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${folder}/add-task-days-1280.png` });
    expect.eq(
      JSON.stringify(await outside(page)),
      "[]",
      "1280 px: the form keeps everything inside",
    );

    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/field/tasks/days") &&
      r.request().method() === "POST"
    );
    await form.locator("[data-cy='tk-add-save']").click();
    const answer = await saved;
    expect.eq(answer.status(), 201, "the days were saved in one request");
    expect.eq(
      ((await answer.json()) as { tasks: { date: string }[] }).tasks
        .map((x) => x.date).join(","),
      [today, d7, d14].join(","),
      "three tasks, one per day",
    );
    await form.waitFor({ state: "detached", timeout: 15_000 });

    // a card on each of the three days, none on the day between
    await page.locator("[data-cy='tk-task']", { hasText: "Mowing" }).first()
      .waitFor({ timeout: 15_000 });
    expect.eq((await mowingCards(page)).length, 1, "one Mowing card today");
    await page.screenshot({ path: `${folder}/day-1.png` });
    await goToDay(page, plus(today, 1));
    expect.eq((await mowingCards(page)).length, 0, "none the day after");
    await goToDay(page, d7);
    await page.locator("[data-cy='tk-task']", { hasText: "Mowing" }).first()
      .waitFor({ timeout: 15_000 });
    expect.eq((await mowingCards(page)).length, 1, "one a week later");
    await goToDay(page, d14);
    await page.locator("[data-cy='tk-task']", { hasText: "Mowing" }).first()
      .waitFor({ timeout: 15_000 });
    expect.eq((await mowingCards(page)).length, 1, "one two weeks later");

    // today's mowing done: the other two are still to do
    const rows = async (iso: string) =>
      (await (await http(`/api/field/tasks?date=${iso}`, { headers: auth }))
        .json()) as { id: string; status: string }[];
    const first = (await rows(today))[0];
    await send(http, auth, "PUT", `/api/field/tasks/${first.id}`, {
      status: "complete",
    });
    expect.eq(
      [
        (await rows(today))[0].status,
        (await rows(d7))[0].status,
        (await rows(d14))[0].status,
      ].join(","),
      "complete,assigned,assigned",
      "each day is checked off on its own",
    );
  }));

Deno.test("REQ-1233: the More days picker in Spanish at 390 px — the words fit and nothing leaves the form", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    await signIn(http, page, baseUrl, { name: "Dueña", lang: "es" });
    const today = fieldToday();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/tasks");
    const form = page.locator("[data-cy='tk-add-form']");
    await clickUntil(page, "[data-cy='tk-add']", () => form.isVisible());
    for (const n of [7, 14, 21]) {
      await form.locator("[data-cy='tk-add-more-date']").fill(plus(today, n));
      await form.locator("[data-cy='tk-add-more']").click();
      await form.locator(
        `[data-cy='tk-add-day'][data-day='${plus(today, n)}']`,
      ).waitFor({ timeout: 10_000 });
    }
    await form.locator("[data-cy='tk-add-days-count']", { hasText: "4 tareas" })
      .waitFor({ timeout: 10_000 });
    await form.locator("[data-cy='tk-add-days-count']")
      .scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${folder}/add-task-days-es-390.png` });
    expect.eq(
      JSON.stringify(await outside(page)),
      "[]",
      "390 px, Spanish: the form keeps everything inside",
    );
    await expect.see("Más días");
  }));
