/**
 * REQ-1246 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a day off is edited, not
 * removed and marked again. In a real browser: the Away row shows "Edit"
 * without opening anything; it opens the Mark out form filled with the days,
 * what happens to the work, who covers and the note; Save changes them on the
 * same absence. Also at 390 px and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Absence = { id: string; from: string; to: string; disposition: string; coverWorkerId?: string; note?: string };

const FORM = "[data-cy='away-form']";
const rowOf = (id: string) => `[data-cy='away-row'][data-id='${id}']`;
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

/** a worker on a fictional cell (555-01xx) nobody holds */
async function addWorker(http: Http, auth: Auth, name: string): Promise<{ id: string }> {
  for (let i = 0; i < 40; i++) {
    const cell = `51255501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name, phoneNumber: cell, pin: "1234", language: "es" }),
    });
    if (r.status === 201) return await r.json() as { id: string };
    await r.body?.cancel();
  }
  throw new Error("no free fictional cell");
}

/** facts about the row's Edit button: its words, whole, inside the row, clear of Remove */
const editFacts = (id: string) => {
  const row = document.querySelector(`[data-cy='away-row'][data-id='${id}']`) as HTMLElement | null;
  const edit = row?.querySelector("[data-cy='away-edit']") as HTMLElement | null;
  const remove = row?.querySelector("[data-cy='away-remove']") as HTMLElement | null;
  if (!row || !edit) return { found: false, text: "", ok: false, why: "missing" };
  const c = row.getBoundingClientRect(), e = edit.getBoundingClientRect();
  const r = remove?.getBoundingClientRect();
  const inside = e.left >= c.left - 1 && e.right <= c.right + 1 && e.top >= c.top - 1 && e.bottom <= c.bottom + 1;
  const cut = edit.scrollWidth > edit.clientWidth + 1;
  const overlap = !!r && r.left < e.right - 1 && e.left < r.right - 1 && r.top < e.bottom - 1 && e.top < r.bottom - 1;
  return {
    found: true,
    text: edit.textContent?.trim() ?? "",
    ok: e.width > 0 && inside && !cut && !overlap,
    why: JSON.stringify({ inside, cut, overlap, e: [e.left, e.right], c: [c.left, c.right] }),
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

Deno.test("REQ-1246: Workers → Away → Edit on a day off opens the form with its days, what happens to the work, who covers and the note; Save changes them on the same absence", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ana = await addWorker(http, auth, "Ana");
    const sol = await addWorker(http, auth, "Sol");
    const made = await send<Absence>(http, auth, "POST", "/api/field/absences", {
      workerId: ana.id,
      from: day(1),
      to: day(2),
      disposition: "cover",
      coverWorkerId: sol.id,
      note: "Vacation",
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/field/workers");
    await page.locator(`${rowOf(made.id)} [data-cy='away-edit']`).waitFor({ timeout: 20_000 });
    const f = await page.evaluate(editFacts, made.id);
    expect.eq(f.text, "Edit", "the row's button reads Edit");
    expect(f.ok, `Edit is on the row, whole, clear of Remove: ${f.why}`);

    await clickUntil(page, `${rowOf(made.id)} [data-cy='away-edit']`, () => page.locator(FORM).isVisible());
    const title = await page.locator(`${FORM} h2`).innerText();
    expect(title.includes("Edit Ana"), `the form says whose day off: ${title}`);
    expect.eq(await page.locator("[data-cy='away-from']").inputValue(), day(1), "first day");
    expect.eq(await page.locator("[data-cy='away-to']").inputValue(), day(2), "last day");
    expect.eq(await page.locator("[data-cy='away-disp-cover']").isChecked(), true, "covered");
    expect.eq(await page.locator("[data-cy='away-cover']").inputValue(), `worker:${sol.id}`, "by Sol");
    expect.eq(await page.locator("[data-cy='away-note']").inputValue(), "Vacation", "the note");
    expect.eq((await page.locator("[data-cy='away-submit']").innerText()).trim(), "Save", "the button saves, it does not add");

    await page.locator("[data-cy='away-to']").fill(day(3));
    await page.locator("[data-cy='away-disp-defer']").check();
    await page.locator("[data-cy='away-note']").fill("Flu");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/field/absences/${made.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='away-submit']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator(`${rowOf(made.id)} [data-cy='away-row-dates']:text-is("${day(1)} → ${day(3)}")`).waitFor({ timeout: 10_000 });
    expect.eq(await page.locator(FORM).count(), 0, "the form closed");
    // textContent: the chip is upper-cased by CSS, innerText would answer the rendered case
    expect.eq((await page.locator(`${rowOf(made.id)} [data-cy='away-row-disposition']`).textContent())?.trim(), "deferred", "the row says deferred");

    const all = await send<Absence[]>(http, auth, "GET", "/api/field/absences");
    expect.eq(
      JSON.stringify(all.map((a) => [a.id, a.from, a.to, a.disposition, a.coverWorkerId ?? null, a.note ?? null])),
      JSON.stringify([[made.id, day(1), day(3), "defer", null, "Flu"]]),
      "the same absence, with the new values",
    );

    // 390 px: Edit stays on the row; the form fits the phone
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(rowOf(made.id)).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const narrow = await page.evaluate(editFacts, made.id);
    expect(narrow.ok, `at 390 px Edit is whole inside the row: ${narrow.why}`);
    await page.screenshot({ path: `${folder}/away-row-390.png`, fullPage: false });
    await clickUntil(page, `${rowOf(made.id)} [data-cy='away-edit']`, () => page.locator(FORM).isVisible());
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the edit form fits at 390 px");
    await page.screenshot({ path: `${folder}/away-edit-form-390.png`, fullPage: false });
  }));

Deno.test("REQ-1246: in Spanish at 390 px the Away row reads Editar and its form opens filled", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await addWorker(http, auth, "Ana María Gutiérrez");
    const made = await send<Absence>(http, auth, "POST", "/api/field/absences", {
      workerId: ana.id,
      from: day(1),
      to: day(1),
      disposition: "skip",
      note: "Cita médica",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/workers");
    await page.locator(`${rowOf(made.id)} [data-cy='away-edit']`).waitFor({ timeout: 20_000 });
    await page.locator(rowOf(made.id)).scrollIntoViewIfNeeded();
    const f = await page.evaluate(editFacts, made.id);
    expect.eq(f.text, "Editar", "the button reads Editar");
    expect(f.ok, `Editar is whole inside the row: ${f.why}`);
    await clickUntil(page, `${rowOf(made.id)} [data-cy='away-edit']`, () => page.locator(FORM).isVisible());
    const title = await page.locator(`${FORM} h2`).innerText();
    expect(title.includes("Editar la ausencia de Ana María Gutiérrez"), `the title in Spanish: ${title}`);
    expect.eq(await page.locator("[data-cy='away-disp-skip']").isChecked(), true, "skipped");
    expect.eq(await page.locator("[data-cy='away-note']").inputValue(), "Cita médica", "the note");
    expect.eq((await page.locator("[data-cy='away-submit']").innerText()).trim(), "Guardar", "Save in Spanish");
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the form fits at 390 px");
    await page.screenshot({ path: `${folder}/away-edit-form-390-es.png`, fullPage: false });
  }));
