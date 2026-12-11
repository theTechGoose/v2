/**
 * REQ-1245 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a worker is edited, not
 * removed and added again. In a real browser: the worker card shows "Edit"
 * without opening anything; it opens a form filled with everything the worker
 * was added with (the PIN box blank — blank keeps it); Save stores name, cell,
 * PIN, language, email, crew and foreman at once, and the new cell + PIN are
 * what sign in on /worker. Also at 390 px and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Worker = {
  id: string;
  name: string;
  phoneNumber: string;
  role?: string;
  language?: string;
  email?: string;
  crewId?: string;
};

const FORM = "[data-cy='wk-edit-form']";
const rowOf = (id: string) => `[data-cy='wk-row'][data-id='${id}']`;

/** a fictional cell (555-01xx) nobody holds: a throwaway worker proves it free, then frees it again */
async function freeCell(http: Http, auth: Auth): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const cell = `51255501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name: "Probe", phoneNumber: cell, pin: "1234" }),
    });
    const body = await r.json().catch(() => null) as { id?: string } | null;
    if (r.status === 201 && body?.id) {
      await send(http, auth, "DELETE", `/api/field/workers/${body.id}`);
      return cell;
    }
  }
  throw new Error("no free fictional cell");
}

/** a worker of the account, added through the API */
async function addWorker(http: Http, auth: Auth, name: string, language: "en" | "es"): Promise<Worker & { cell: string }> {
  const cell = await freeCell(http, auth);
  const w = await send<Worker>(http, auth, "POST", "/api/field/workers", { name, phoneNumber: cell, pin: "1111", language });
  return { ...w, cell };
}

/** facts about the card's Edit button: there, its words, whole, inside its card, clear of the other buttons */
const editFacts = (id: string) => {
  const card = document.querySelector(`[data-cy='wk-row'][data-id='${id}']`) as HTMLElement | null;
  const edit = card?.querySelector("[data-cy='wk-edit']") as HTMLElement | null;
  if (!card || !edit) return { found: false, text: "", inside: false, cut: true, overlap: true, visible: false };
  const c = card.getBoundingClientRect(), e = edit.getBoundingClientRect();
  const others = [...card.querySelectorAll(".sub__foot .btn")].filter((b) => b !== edit).map((b) => b.getBoundingClientRect());
  return {
    found: true,
    text: edit.textContent?.trim() ?? "",
    visible: e.width > 0 && e.height > 0,
    inside: e.left >= c.left - 1 && e.right <= c.right + 1 && e.top >= c.top - 1 && e.bottom <= c.bottom + 1,
    cut: edit.scrollWidth > edit.clientWidth + 1,
    overlap: others.some((o) => o.left < e.right - 1 && e.left < o.right - 1 && o.top < e.bottom - 1 && e.top < o.bottom - 1),
  };
};

/** "" when the form and everything in it sit inside the window, no button cut */
const fitsWindow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  for (const n of [el, ...el.querySelectorAll("input, select, button, label, p, h2")]) {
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

Deno.test("REQ-1245: Workers → Edit on the worker card opens a form with everything the worker was added with; Save changes name, cell, PIN, language, email, crew and foreman at once, the worker keeps their id, and the new cell + PIN sign in", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const crew = await send<{ id: string }>(http, auth, "POST", "/api/field/crews", { name: "Grass crew" });
    const luis = await addWorker(http, auth, "Luis", "es");
    const newCell = await freeCell(http, auth);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/field/workers");
    await page.locator(`${rowOf(luis.id)} [data-cy='wk-edit']`).waitFor({ timeout: 20_000 });
    const f = await page.evaluate(editFacts, luis.id);
    expect.eq(f.text, "Edit", "the card's button reads Edit");
    expect(f.visible && f.inside && !f.cut && !f.overlap, `Edit is on the card, whole, clear of the other buttons: ${JSON.stringify(f)}`);

    await clickUntil(page, `${rowOf(luis.id)} [data-cy='wk-edit']`, () => page.locator(FORM).isVisible());
    // filled with what Luis was added with; the PIN blank
    expect.eq(await page.locator("[data-cy='wk-edit-name']").inputValue(), "Luis", "name");
    expect.eq(await page.locator("[data-cy='wk-edit-phone']").inputValue(), luis.cell, "cell");
    expect.eq(await page.locator("[data-cy='wk-edit-pin']").inputValue(), "", "the PIN box is blank (blank keeps it)");
    expect.eq(await page.locator("[data-cy='wk-edit-language']").inputValue(), "es", "language");
    expect.eq(await page.locator("[data-cy='wk-edit-email']").inputValue(), "", "email");
    expect.eq(await page.locator("[data-cy='wk-edit-crew']").inputValue(), "", "crew");
    expect.eq(await page.locator("[data-cy='wk-edit-foreman']").isChecked(), false, "foreman");

    await page.locator("[data-cy='wk-edit-name']").fill("Luis Ortega");
    await page.locator("[data-cy='wk-edit-phone']").fill(newCell);
    await page.locator("[data-cy='wk-edit-pin']").fill("4821");
    await page.locator("[data-cy='wk-edit-language']").selectOption("en");
    await page.locator("[data-cy='wk-edit-email']").fill("luis@blackhole.postmarkapp.com");
    await page.locator("[data-cy='wk-edit-crew']").selectOption(crew.id);
    await page.locator("[data-cy='wk-edit-foreman']").check();
    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/field/workers/${luis.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='wk-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator(`${rowOf(luis.id)} [data-cy='wk-row-name']:text-is("Luis Ortega")`).waitFor({ timeout: 10_000 });
    expect.eq(await page.locator(FORM).count(), 0, "the form closed");
    const phoneShown = (await page.locator(`${rowOf(luis.id)} [data-cy='wk-row-phone']`).innerText()).replace(/\D/g, "");
    expect.eq(phoneShown, newCell, "the card shows the new cell");

    const all = await send<Worker[]>(http, auth, "GET", "/api/field/workers");
    expect.eq(all.length, 1, "one worker — nobody was removed and added");
    const w = all[0];
    expect.eq(
      JSON.stringify([w.id, w.name, w.phoneNumber, w.role, w.language, w.email, w.crewId]),
      JSON.stringify([luis.id, "Luis Ortega", newCell, "foreman", "en", "luis@blackhole.postmarkapp.com", crew.id]),
      "every field stored, on the same worker",
    );
    const login = (phoneNumber: string, pin: string) =>
      http("/api/field/worker/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phoneNumber, pin }) });
    expect.eq((await login(newCell, "4821")).status, 200, "the new cell + PIN sign in");
    expect.eq((await login(luis.cell, "1111")).status, 401, "the old cell + PIN do not");

    // 390 px: Edit stays on the card, the form fits the phone
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(rowOf(luis.id)).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const narrow = await page.evaluate(editFacts, luis.id);
    expect(narrow.visible && narrow.inside && !narrow.cut && !narrow.overlap, `at 390 px Edit is whole inside the card: ${JSON.stringify(narrow)}`);
    await clickUntil(page, `${rowOf(luis.id)} [data-cy='wk-edit']`, () => page.locator(FORM).isVisible());
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the edit form fits at 390 px");
    await page.screenshot({ path: `${folder}/worker-edit-form-390.png`, fullPage: false });
    await page.locator("[data-cy='wk-edit-cancel']").click();
    await page.locator(FORM).waitFor({ state: "detached", timeout: 5_000 });
    await page.locator(rowOf(luis.id)).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${folder}/worker-card-390.png`, fullPage: false });
  }));

Deno.test("REQ-1245: in Spanish at 390 px the worker card reads Editar and its form opens filled, whole on the phone", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await addWorker(http, auth, "Ana María Gutiérrez", "es");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/workers");
    await page.locator(`${rowOf(ana.id)} [data-cy='wk-edit']`).waitFor({ timeout: 20_000 });
    await page.locator(rowOf(ana.id)).scrollIntoViewIfNeeded();
    const f = await page.evaluate(editFacts, ana.id);
    expect.eq(f.text, "Editar", "the button reads Editar");
    expect(f.visible && f.inside && !f.cut && !f.overlap, `Editar is whole inside the card: ${JSON.stringify(f)}`);
    await clickUntil(page, `${rowOf(ana.id)} [data-cy='wk-edit']`, () => page.locator(FORM).isVisible());
    expect.eq(await page.locator("[data-cy='wk-edit-name']").inputValue(), "Ana María Gutiérrez", "filled");
    const title = await page.locator(`${FORM} h2`).innerText();
    expect(title.includes("Editar a Ana María Gutiérrez"), `the title in Spanish: ${title}`);
    expect.eq((await page.locator("[data-cy='wk-edit-save']").innerText()).trim(), "Guardar", "Save in Spanish");
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the form fits at 390 px");
    await page.screenshot({ path: `${folder}/worker-edit-form-390-es.png`, fullPage: false });
  }));
