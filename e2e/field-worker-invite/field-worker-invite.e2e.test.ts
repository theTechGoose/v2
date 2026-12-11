/**
 * REQ-1238 — the client's sheet (12/7/26): "How to invite a worker to assign
 * them tasks". In a real browser: on Tasks → Add task, "Invite a worker"
 * opens a small box (name, cell, PIN); an empty box says what is missing;
 * Invite adds the worker, texts them (or hands over the words when the text
 * does not go out), and picks them for the task — Save then assigns it to
 * them. On Workers, "Send invite again" re-sends it. Also at 390 px and in
 * Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Worker = { id: string; name: string; phoneNumber: string };
type Task = { id: string; workerId?: string; taskTypeName?: string };

const FORM = "[data-cy='tk-add-form']";
const BOX = "[data-cy='tk-invite-form']";
const DONE = "[data-cy='tk-invite-done']";

/** a cell nobody holds yet (the cell is a worker's login, unique app-wide; fictional 555-01xx) */
async function freeCell(http: Http, auth: Record<string, string>): Promise<string> {
  const taken = new Set((await send<Worker[]>(http, auth, "GET", "/api/field/workers")).map((w) => w.phoneNumber));
  for (let i = 0; i < 200; i++) {
    const cell = `84355501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;
    if (!taken.has(cell)) return cell;
  }
  throw new Error("no free fictional cell");
}

/** `sel` and everything it holds sit inside the window; no button's words are cut */
const fitsWindow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  for (const n of [el, ...el.querySelectorAll("input, button, label, p, textarea")]) {
    const r = (n as HTMLElement).getBoundingClientRect();
    if (r.width > 0 && (r.left < -1 || r.right > globalThis.innerWidth + 1)) {
      return `${(n as HTMLElement).tagName.toLowerCase()}[${(n as HTMLElement).dataset.cy ?? ""}] spills: ${Math.round(r.left)}..${Math.round(r.right)} of ${globalThis.innerWidth}`;
    }
  }
  for (const b of el.querySelectorAll("button")) {
    if (b.scrollWidth > b.clientWidth + 1) return `a button is cut: ${b.textContent}`;
  }
  return "";
};

Deno.test("REQ-1238: Tasks → Add task → Invite a worker — an empty box names what is missing; Invite adds the worker, says they were texted (or hands over the words), picks them for the task, and Save assigns it to them; Workers → Send invite again re-sends it", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Carla Fieldstone",
      address: "4601 Dick Pond Rd, Myrtle Beach, SC",
    });
    const cell = await freeCell(http, auth);

    await page.goto("/field/tasks");
    const form = page.locator(FORM);
    await clickUntil(page, "[data-cy='tk-add']", () => form.isVisible());
    await clickUntil(page, "[data-cy='tk-invite-open']", () => page.locator(BOX).isVisible());
    expect(/^[1-9]\d{3}$/.test(await page.locator("[data-cy='tk-invite-pin']").inputValue()), "the box starts with a PIN");

    // nothing typed: the box says what is missing, nothing is posted
    await page.locator("[data-cy='tk-invite-send']").click();
    await page.locator(`${BOX} .field-error`).first().waitFor({ timeout: 5_000 });
    expect.eq(await page.locator(`${BOX} .field-error`).count(), 2, "name and cell are asked for");
    expect.eq((await send<Worker[]>(http, auth, "GET", "/api/field/workers")).length, 0, "no worker was made");

    await page.locator("[data-cy='tk-invite-name']").fill("Luis Ortega");
    await page.locator("[data-cy='tk-invite-phone']").fill(`(${cell.slice(0, 3)}) ${cell.slice(3, 6)}-${cell.slice(6)}`);
    await page.locator("[data-cy='tk-invite-pin']").fill("4821");
    // a phone: the box fits
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(BOX).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, BOX), "", "the invite box fits at 390 px");
    await page.setViewportSize({ width: 1280, height: 900 });

    const made = page.waitForResponse((r) =>
      r.url().endsWith("/api/field/workers") && r.request().method() === "POST"
    );
    await page.locator("[data-cy='tk-invite-send']").click();
    expect.eq((await made).status(), 201, "the worker is added");
    await page.locator(DONE).waitFor({ timeout: 15_000 });
    const done = await page.locator(DONE).innerText();
    expect(done.includes("Luis Ortega"), `the note names them: ${done}`);
    const texted = await page.locator(DONE).getAttribute("data-texted");
    if (texted === "true") expect(/texted the sign-in link and PIN/.test(done), `it says they were texted: ${done}`);
    else expect((await page.locator("[data-cy='tk-invite-share']").inputValue()).includes("4821"), "the words to hand over carry the PIN");
    expect.eq(await page.locator(BOX).count(), 0, "the box closed");

    const workers = await send<Worker[]>(http, auth, "GET", "/api/field/workers");
    expect.eq(workers.map((w) => `${w.name}:${w.phoneNumber}`).join(), `Luis Ortega:${cell}`, "one worker, with the cell's ten digits");
    expect.eq(await page.locator("[data-cy='tk-add-worker']").inputValue(), workers[0].id, "the new worker is picked for the task");

    // the task itself: saved to them
    const box = form.locator("[data-cy='tk-customer'] [data-cy='search-select-input']");
    await box.fill("Carla");
    await form.locator("[data-cy='tk-customer'] [data-cy='search-select-option']").filter({ hasText: "Carla Fieldstone" }).first().click();
    await form.locator("[data-cy='tk-add-type']").fill("Mowing");
    await form.locator("[data-cy='tk-add-price']").fill("65");
    const saved = page.waitForResponse((r) => /\/api\/field\/tasks(\/days)?$/.test(new URL(r.url()).pathname) && r.request().method() === "POST");
    await form.locator("[data-cy='tk-add-save']").click();
    expect.eq((await saved).status(), 201, "the task is saved");
    const date = await page.locator("[data-cy='tk-date']").inputValue().catch(() => "");
    const tasks = await send<Task[]>(http, auth, "GET", `/api/field/tasks${date ? `?date=${date}` : ""}`);
    expect(tasks.some((t) => t.workerId === workers[0].id), `the task is assigned to the invited worker: ${JSON.stringify(tasks).slice(0, 200)}`);
    expect(customer.id.length > 0, "the customer exists");

    // Workers: the invitation again
    await page.goto("/field/workers");
    await page.locator("[data-cy='wk-reinvite']").first().waitFor({ timeout: 20_000 });
    const again = page.waitForResponse((r) => r.url().endsWith(`/api/field/workers/${workers[0].id}/invite`) && r.request().method() === "POST");
    await clickUntil(page, "[data-cy='wk-reinvite']", async () => (await page.locator("[data-cy='wk-reinvited']").count()) > 0);
    expect.eq((await again).status(), 200, "the invitation is sent again");
    const note = await page.locator("[data-cy='wk-reinvited']").innerText();
    expect(note.includes("Luis Ortega"), `the card says who: ${note}`);
    // the card's buttons still sit inside the card (REQ-1232), at 1280 and 390
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(400);
      const out = await page.evaluate(() => {
        const bad: string[] = [];
        for (const foot of document.querySelectorAll(".sub__foot--wrap")) {
          const card = (foot.closest("[data-cy='wk-row']") ?? foot.parentElement) as HTMLElement;
          const c = card.getBoundingClientRect();
          for (const b of foot.querySelectorAll(".btn")) {
            const r = b.getBoundingClientRect();
            if (r.right > c.right + 1 || r.left < c.left - 1) bad.push(`${(b as HTMLElement).dataset.cy} +${Math.round(r.right - c.right)}px`);
          }
        }
        return bad.join();
      });
      expect.eq(out, "", `every button of the worker card stays inside it at ${width} px`);
    }
  }));

Deno.test("REQ-1238: in Spanish at 390 px the invite link, the box and its buttons read whole", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/tasks");
    await clickUntil(page, "[data-cy='tk-add']", () => page.locator(FORM).isVisible());
    const open = page.locator("[data-cy='tk-invite-open']");
    await open.waitFor({ timeout: 10_000 });
    expect.eq((await open.innerText()).trim(), "Invitar a un trabajador", "the link in Spanish");
    await clickUntil(page, "[data-cy='tk-invite-open']", () => page.locator(BOX).isVisible());
    await page.locator(BOX).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq((await page.locator("[data-cy='tk-invite-send']").innerText()).trim(), "Invitar", "the button in Spanish");
    expect.eq(await page.evaluate(fitsWindow, BOX), "", "the box fits at 390 px");
  }));
