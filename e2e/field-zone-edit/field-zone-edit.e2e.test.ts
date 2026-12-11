/**
 * REQ-1251 — "need to be able to edit any object in this application" (REQ-1243): a Zone. In a real
 * browser on Field → Assignments: every zone row shows "Edit" without opening anything; it opens a
 * form filled with the zone's name and colour; Save keeps them. The new name shows on the zone,
 * on the day's tasks, on the repeat visits and on the Workers page, and survives "Re-group". A name
 * another zone has is refused in the form. Also at 390 px and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Page = StoryTools["page"];
type Auth = Record<string, string>;
type Region = { id: string; name: string; color: string };

/** the company's day — the backend's FIELD_TZ default (America/New_York) */
const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** two repeat visits 12 km apart (two zones); Luis staffs the first zone */
async function world(http: Http, auth: Auth) {
  const today = todayIso();
  const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres" });
  const west = await send<{ id: string; region: Region }>(http, auth, "POST", "/api/field/subscriptions", {
    customerId: ana.id,
    address: "4601 Dick Pond Rd, Myrtle Beach, SC",
    startDate: today,
    items: [{ taskTypeName: "Lawn cut", priceCents: 6500 }],
  });
  const east = await send<{ id: string; region: Region }>(http, auth, "POST", "/api/field/subscriptions", {
    customerId: ana.id,
    address: "1200 N Ocean Blvd, Myrtle Beach, SC",
    startDate: today,
    items: [{ taskTypeName: "Lawn cut", priceCents: 5000 }],
  });
  if (west.region.id === east.region.id) throw new Error("setup: expected two zones");
  for (let i = 0; i < 100; i++) {
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name: "Luis", phoneNumber: `84355501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`, pin: "2468" }),
    });
    if (r.ok) {
      const w = await r.json();
      await send(http, auth, "PUT", `/api/field/regions/${west.region.id}/worker`, { workerId: w.id });
      break;
    }
    await r.body?.cancel();
  }
  return { today, west: west.region, east: east.region };
}

const zone = (id: string) => `[data-cy='asg-region'][data-region='${id}']`;
const FORM = "[data-cy='asg-zone-form']";

/** `sel` and everything in it sit inside its zone row and the window; no button's words are cut */
const fitsRow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  const box = (el.closest("[data-cy='asg-region']") ?? el) as HTMLElement;
  const c = box.getBoundingClientRect();
  for (const n of [el, ...el.querySelectorAll("input, button, label, span")]) {
    const r = (n as HTMLElement).getBoundingClientRect();
    if (r.width === 0) continue;
    if (r.left < c.left - 1 || r.right > c.right + 1) return `${(n as HTMLElement).tagName.toLowerCase()}[${(n as HTMLElement).dataset.cy ?? ""}] leaves the zone: ${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(c.left)}..${Math.round(c.right)}`;
    if (r.right > globalThis.innerWidth + 1) return `${(n as HTMLElement).dataset.cy ?? n.tagName} past the window`;
  }
  for (const b of el.querySelectorAll("button")) {
    if (b.scrollWidth > b.clientWidth + 1) return `cut: ${b.textContent}`;
  }
  return "";
};

/** every zone row shows its Edit, inside the row, reading `word` */
async function editsShow(page: Page, word: string): Promise<string> {
  return await page.evaluate((w) => {
    const rows = [...document.querySelectorAll("[data-cy='asg-region']")];
    if (!rows.length) return "no zones";
    for (const row of rows) {
      const b = row.querySelector("[data-cy='asg-region-edit']") as HTMLElement | null;
      if (!b) return "a zone without Edit";
      const r = b.getBoundingClientRect(), c = row.getBoundingClientRect();
      if (r.width === 0) return "Edit is hidden";
      if (r.left < c.left - 1 || r.right > c.right + 1) return "Edit leaves the row";
      if (b.textContent?.trim() !== w) return `Edit reads "${b.textContent?.trim()}"`;
    }
    return "";
  }, word);
}

Deno.test("REQ-1251: every zone row shows Edit; the form opens with its name and colour; Save renames it everywhere the name shows, and Re-group keeps the name; a name another zone has is refused", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { today, west, east } = await world(http, auth);

    await page.goto("/field/assignments");
    await page.locator(zone(west.id)).waitFor({ timeout: 20_000 });
    expect.eq(await editsShow(page, "Edit"), "", "Edit on every zone row");

    await clickUntil(page, `${zone(west.id)} [data-cy='asg-region-edit']`, () => page.locator(FORM).isVisible());
    expect.eq(await page.locator(`${FORM} [data-cy='asg-zone-name']`).inputValue(), west.name, "the form opens with the zone's name");
    expect.eq(
      await page.locator(`${FORM} [data-cy='asg-zone-color'][aria-checked='true']`).getAttribute("data-color"),
      west.color,
      "and its colour picked",
    );

    // another zone's name (any case) is refused in the form
    await page.locator(`${FORM} [data-cy='asg-zone-name']`).fill(east.name.toUpperCase());
    await page.locator(`${FORM} [data-cy='asg-zone-save']`).click();
    await page.locator(`${FORM} [data-cy='asg-zone-error']`).waitFor({ timeout: 5_000 });
    expect((await page.locator(`${FORM} [data-cy='asg-zone-error']`).innerText()).includes("Another zone"), "the form says the name is taken");

    await page.locator(`${FORM} [data-cy='asg-zone-name']`).fill("Socastee South");
    await page.locator(`${FORM} [data-cy='asg-zone-color'][data-color='#8b7dbf']`).click();
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/field/regions/${west.id}`) && r.request().method() === "PUT");
    await page.locator(`${FORM} [data-cy='asg-zone-save']`).click();
    expect.eq((await saved).status(), 200, "the zone is saved");
    await page.locator(`${zone(west.id)} .region__name`).filter({ hasText: "Socastee South" }).waitFor({ timeout: 15_000 });
    expect.eq(await page.locator(FORM).count(), 0, "the form closed");
    const stored = (await send<Region[]>(http, auth, "GET", "/api/field/regions")).find((r) => r.id === west.id)!;
    expect.eq(`${stored.name}|${stored.color}`, "Socastee South|#8b7dbf", "the zone keeps its new name and colour");

    // Re-group keeps it
    const regrouped = page.waitForResponse((r) => r.url().endsWith("/api/field/regions/regroup") && r.request().method() === "POST");
    const reloaded = page.waitForResponse((r) => r.url().endsWith("/api/field/regions") && r.request().method() === "GET");
    await page.locator("[data-cy='asg-regroup']").click();
    expect.eq((await regrouped).status(), 200, "re-grouped");
    expect.eq((await reloaded).status(), 200, "the zones are read again");
    await page.locator("[data-cy='asg-regroup']:not([disabled])").waitFor({ timeout: 15_000 });
    await page.locator(`${zone(west.id)} .region__name`).filter({ hasText: "Socastee South" }).waitFor({ timeout: 15_000 });

    // a phone: Edit and the open form stay inside the row
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    expect.eq(await editsShow(page, "Edit"), "", "Edit on every zone row at 390 px");
    await clickUntil(page, `${zone(east.id)} [data-cy='asg-region-edit']`, () => page.locator(FORM).isVisible());
    await page.locator(FORM).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsRow, FORM), "", "the zone form fits its row at 390 px");
    await page.locator(`${FORM} [data-cy='asg-zone-cancel']`).click();
    await page.setViewportSize({ width: 1280, height: 900 });

    // the name everywhere it shows: the day's tasks, the repeat visits, the Workers page
    await page.goto(`/field/tasks`);
    await page.locator("[data-cy='tk-group']").filter({ hasText: "Socastee South" }).first().waitFor({ timeout: 20_000 });
    await page.goto("/field/subscriptions");
    await page.locator("[data-cy='subs-card']").filter({ hasText: "Socastee South" }).first().waitFor({ timeout: 20_000 });
    await page.goto("/field/workers");
    await page.getByText("Socastee South").first().waitFor({ timeout: 20_000 });
    expect(today.length === 10, "today is a day");
  }));

Deno.test("REQ-1251: in Spanish at 390 px a zone's Edit reads Editar and its form fits the row", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const { west } = await world(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/assignments");
    await page.locator(zone(west.id)).waitFor({ timeout: 20_000 });
    expect.eq(await editsShow(page, "Editar"), "", "Editar on every zone row");
    await clickUntil(page, `${zone(west.id)} [data-cy='asg-region-edit']`, () => page.locator(FORM).isVisible());
    expect.eq((await page.locator(`${FORM} [data-cy='asg-zone-save']`).innerText()).trim(), "Guardar", "Save in Spanish");
    await page.locator(FORM).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsRow, FORM), "", "the form fits its row at 390 px in Spanish");
  }));
