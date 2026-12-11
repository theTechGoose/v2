/**
 * REQ-1234 — the client's issue sheet, 12/7/26: "is not taking the dates of the days of services."
 *
 * In a real browser, on /field/subscriptions → New repeat visit: the office moves "First visit"
 * three days out. The ticked weekday moves with it, the visit saves with that weekday, and — once
 * a worker covers the zone — the first task is on the picked date. Days ticked by hand stay when
 * the date moves, and the form names the day the first visit really falls on.
 *
 * The worker's cell is a fictional 555-01XX number: the dev server never texts it.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];

const plus = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString()
    .slice(0, 10);
const weekdayOf = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const longDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
const fictionalCell = () =>
  `${200 + Math.floor(Math.random() * 700)}55501${
    String(Math.floor(Math.random() * 100)).padStart(2, "0")
  }`;

/** the ticked weekdays (0 = Sunday), in one read */
async function ticked(page: Page): Promise<string> {
  return await page.evaluate(() =>
    [...document.querySelectorAll("[data-cy='subs-day']")]
      .filter((l) => (l.querySelector("input") as HTMLInputElement).checked)
      .map((l) => l.getAttribute("data-day")).sort().join(",")
  );
}

async function openForm(page: Page) {
  await page.goto("/field/subscriptions");
  const form = page.locator("[data-cy='subs-form']");
  await clickUntil(page, "[data-cy='subs-new']", () => form.isVisible());
  return form;
}

Deno.test("REQ-1234: a new repeat visit takes the First visit date — the weekday moves with it, it saves that way, and the first task is on that date", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Lawn Owner" });
    await send(http, auth, "POST", "/api/customers", {
      name: "Carla Fieldstone",
      address: "4601 Dick Pond Rd, Myrtle Beach, SC",
    });
    await send(http, auth, "POST", "/api/field/task-types", { name: "Mowing" });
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

    const form = await openForm(page);
    const opened = await form.locator("[data-cy='subs-start']").inputValue();
    expect.eq(
      await ticked(page),
      String(weekdayOf(opened)),
      "the form opens on today's weekday",
    );
    const first = plus(opened, 3);
    await form.locator("[data-cy='subs-start']").fill(first);
    await page.waitForFunction(
      (d) =>
        [...document.querySelectorAll("[data-cy='subs-day']")]
          .filter((l) => (l.querySelector("input") as HTMLInputElement).checked)
          .map((l) => l.getAttribute("data-day")).join(",") === d,
      String(weekdayOf(first)),
      { timeout: 10_000 },
    ).catch(() => {});
    expect.eq(
      await ticked(page),
      String(weekdayOf(first)),
      "the ticked weekday is the picked date's",
    );
    expect.eq(
      await form.locator("[data-cy='subs-first-visit']").count(),
      0,
      "nothing to explain: the first visit is the picked date",
    );
    await page.screenshot({ path: `${folder}/first-visit-moved.png` });

    // the rest of the form, then Add
    await form.locator(
      "[data-cy='subs-customer'] [data-cy='search-select-input']",
    ).fill("Carla");
    await form.locator(
      "[data-cy='subs-customer'] [data-cy='search-select-option']",
    ).filter({ hasText: "Carla Fieldstone" }).first().click();
    await form.locator(
      "[data-cy='subs-service'] [data-cy='search-select-input']",
    ).fill("Mowing");
    await form.locator(
      "[data-cy='subs-service'] [data-cy='search-select-option']",
    ).filter({ hasText: "Mowing" }).first().click();
    await form.locator("[data-cy='subs-price']").fill("65");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/field/subscriptions") &&
      r.request().method() === "POST"
    );
    await form.locator("[data-cy='subs-submit']").click();
    const answer = await saved;
    expect.eq(answer.status(), 201, "the repeat visit saved");
    const sub = await answer.json() as {
      startDate: string;
      days: number[];
      region: { id: string };
    };
    expect.eq(
      JSON.stringify([sub.startDate, sub.days]),
      JSON.stringify([first, [weekdayOf(first)]]),
      "saved with the picked date and its weekday",
    );

    // a worker covers the zone: the first task is on the picked date, not a week after today
    await send(
      http,
      auth,
      "PUT",
      `/api/field/regions/${sub.region.id}/worker`,
      {
        workerId: luis.id,
      },
    );
    const on = async (iso: string) =>
      ((await (await http(`/api/field/tasks?date=${iso}`, { headers: auth }))
        .json()) as unknown[]).length;
    expect.eq(await on(first), 1, "a task on the picked first visit");
    expect.eq(await on(plus(opened, 7)), 0, "none on the old weekday");
  }));

Deno.test("REQ-1234: weekdays ticked by hand stay when the First visit date moves, and the form names the day the first visit really is", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    await signIn(http, page, baseUrl, { name: "Lawn Owner" });
    const form = await openForm(page);
    const opened = await form.locator("[data-cy='subs-start']").inputValue();
    const [a, b] = [weekdayOf(opened), weekdayOf(plus(opened, 1))];
    // tomorrow's weekday, ticked by hand: two days a week
    await form.locator(`[data-cy='subs-day'][data-day='${b}']`).click();
    const both = [a, b].map(String).sort().join(",");
    expect.eq(await ticked(page), both, "two weekdays ticked");

    const first = plus(opened, 3);
    await form.locator("[data-cy='subs-start']").fill(first);
    const note = form.locator("[data-cy='subs-first-visit']");
    await note.waitFor({ timeout: 10_000 });
    expect.eq(await ticked(page), both, "the hand-picked weekdays are kept");
    // the first of the two picked weekdays on or after the date: a week after the day it opened on
    expect(
      ((await note.textContent()) ?? "").includes(longDay(plus(opened, 7))),
      `the form names ${longDay(plus(opened, 7))} (got "${await note
        .textContent()}")`,
    );
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(400); // the sidebar's slide, so the picture is the settled page
      await note.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${folder}/first-visit-note-${width}.png`,
      });
      expect.eq(
        await page.evaluate(() => {
          const f = document.querySelector("[data-cy='subs-form']")!
            .getBoundingClientRect();
          const n = document.querySelector("[data-cy='subs-first-visit']")!
            .getBoundingClientRect();
          return n.left >= f.left - 0.5 && n.right <= f.right + 0.5;
        }),
        true,
        `${width} px: the note is inside the form`,
      );
    }
  }));
