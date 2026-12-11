/**
 * REQ-1247 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a time punch is edited,
 * not voided and added again. In a real browser on Field → Timesheet: every
 * punch row shows "Edit" without opening anything; it opens a form with the
 * punch's time, type, worker and note, plus why it changed; Save keeps the
 * punch (same id) with an edit trail and the row says "edited"; the shift and
 * the week's total follow. A shift row's "Edit" opens its two punches. A voided
 * punch has no Edit. Also at 390 px and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Punch = { id: string; at: string; type: string; workerId: string; reason: string | null; edits?: { reason: string; by: { name?: string }; before: { at: string } }[] };

const FORM = "[data-cy='ts-edit-form']";
const MIN = 60_000;
const punchRow = (id: string) => `[data-cy='ts-punch'][data-id='${id}']`;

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

/** a shift inside this week, ended before now, on whole minutes: [start, end] */
function thisWeekShift(): [Date, Date] {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const end = new Date(Math.floor((now.getTime() - 120 * MIN) / MIN) * MIN);
  let start = new Date(end.getTime() - 180 * MIN);
  if (start <= monday) start = new Date(monday.getTime() + MIN);
  return [start, end.getTime() > start.getTime() + 20 * MIN ? end : new Date(start.getTime() + 20 * MIN)];
}

/** a datetime-local value */
const local = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** facts about a row's Edit button: its words, whole, inside the log panel's box, clear of Void */
const editFacts = (sel: string) => {
  const row = document.querySelector(sel) as HTMLElement | null;
  const edit = row?.querySelector("[data-cy='ts-edit'], [data-cy='ts-shift-edit']") as HTMLElement | null;
  if (!row || !edit) return { text: "", ok: false, why: "missing" };
  const panel = row.closest(".panel") as HTMLElement;
  const p = panel.getBoundingClientRect(), e = edit.getBoundingClientRect();
  const voidBtn = row.querySelector("[data-cy='ts-void']") as HTMLElement | null;
  const v = voidBtn?.getBoundingClientRect();
  const inside = e.left >= p.left - 1 && e.right <= p.right + 1 && e.right <= globalThis.innerWidth + 1;
  const cut = edit.scrollWidth > edit.clientWidth + 1;
  const overlap = !!v && v.left < e.right - 1 && e.left < v.right - 1 && v.top < e.bottom - 1 && e.top < v.bottom - 1;
  return { text: edit.textContent?.trim() ?? "", ok: e.width > 0 && inside && !cut && !overlap, why: JSON.stringify({ inside, cut, overlap, e: [e.left, e.right], p: [p.left, p.right] }) };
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

Deno.test("REQ-1247: Timesheet → Edit on a punch opens its time, type, worker and note; Save keeps the punch with an edit trail, the row says edited and the total follows; a shift row's Edit opens its two punches; a voided punch has no Edit", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const luis = await addWorker(http, auth, "Luis");
    const [start, end] = thisWeekShift();
    const shift = await send<{ in: Punch; out: Punch }>(http, auth, "POST", "/api/timeclock/shifts", {
      workerId: luis.id,
      start: start.toISOString(),
      end: end.toISOString(),
      reason: "forgot to clock",
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/field/timesheet");
    await page.locator(`${punchRow(shift.out.id)} [data-cy='ts-edit']`).waitFor({ timeout: 20_000 });
    const f = await page.evaluate(editFacts, punchRow(shift.out.id));
    expect.eq(f.text, "Edit", "the punch row's button reads Edit");
    expect(f.ok, `Edit is on the row, whole, clear of Void: ${f.why}`);

    // the out punch: filled from it
    await clickUntil(page, `${punchRow(shift.out.id)} [data-cy='ts-edit']`, () => page.locator(FORM).isVisible());
    const one = `${FORM} [data-cy='ts-edit-punch'][data-id='${shift.out.id}']`;
    expect.eq(await page.locator(`${one} [data-cy='ts-edit-at']`).inputValue(), local(end), "time");
    expect.eq(await page.locator(`${one} [data-cy='ts-edit-type']`).inputValue(), "out", "type");
    expect.eq(await page.locator(`${one} [data-cy='ts-edit-worker']`).inputValue(), luis.id, "worker");
    expect.eq(await page.locator(`${one} [data-cy='ts-edit-note']`).inputValue(), "forgot to clock", "note");
    const later = new Date(end.getTime() + 30 * MIN);
    await page.locator(`${one} [data-cy='ts-edit-at']`).fill(local(later));
    await page.locator("[data-cy='ts-edit-reason']").fill("stayed late");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/timeclock/punches/${shift.out.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='ts-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator(`${punchRow(shift.out.id)} [data-cy='ts-punch-edited']`).waitFor({ timeout: 10_000 });
    expect.eq(await page.locator(FORM).count(), 0, "the form closed");
    const trail = await page.locator(`${punchRow(shift.out.id)} [data-cy='ts-punch-edited']`).getAttribute("title") ?? "";
    expect(trail.includes("Alex Owner") && trail.includes("stayed late"), `the row names who and why: ${trail}`);
    const minutes = (end.getTime() - start.getTime()) / MIN + 30;
    const total = `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
    await page.locator(`[data-cy='ts-worker'][data-worker='${luis.id}'] [data-cy='ts-worker-total']:has-text("${total}")`).waitFor({ timeout: 10_000 });

    const weekOf = async () =>
      await send<Punch[]>(http, auth, "GET", `/api/timeclock/punches?from=${encodeURIComponent(new Date(start.getTime() - 86_400_000).toISOString())}&to=${encodeURIComponent(new Date().toISOString())}`);
    const out = (await weekOf()).find((p) => p.id === shift.out.id)!;
    expect.eq(JSON.stringify([out.at, out.edits?.length, out.edits?.[0].before.at, out.edits?.[0].reason]), JSON.stringify([later.toISOString(), 1, end.toISOString(), "stayed late"]), "the same punch, with its trail");

    // a shift row's Edit: both punches; the start moves 15 minutes earlier
    const shiftRow = `[data-cy='ts-worker'][data-worker='${luis.id}'] [data-cy='ts-shift']`;
    expect.eq((await page.locator(`${shiftRow} [data-cy='ts-shift-edit']`).innerText()).trim(), "Edit", "the shift row reads Edit");
    await clickUntil(page, `${shiftRow} [data-cy='ts-shift-edit']`, () => page.locator(FORM).isVisible());
    expect.eq(await page.locator(`${FORM} [data-cy='ts-edit-punch']`).count(), 2, "the shift's in and out");
    const inBox = `${FORM} [data-cy='ts-edit-punch'][data-id='${shift.in.id}'] [data-cy='ts-edit-at']`;
    expect.eq(await page.locator(inBox).inputValue(), local(start), "the in's time");
    const earlier = new Date(start.getTime() - 15 * MIN);
    await page.locator(inBox).fill(local(earlier));
    await page.locator("[data-cy='ts-edit-reason']").fill("started early");
    const savedIn = page.waitForResponse((r) =>
      r.url().endsWith(`/api/timeclock/punches/${shift.in.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='ts-edit-save']").click();
    expect.eq((await savedIn).status(), 200, "the shift's start saves");
    await page.locator(`${punchRow(shift.in.id)} [data-cy='ts-punch-edited']`).waitFor({ timeout: 10_000 });
    const m2 = minutes + 15;
    await page.locator(`[data-cy='ts-worker'][data-worker='${luis.id}'] [data-cy='ts-worker-total']:has-text("${Math.floor(m2 / 60)}h ${String(m2 % 60).padStart(2, "0")}m")`).waitFor({ timeout: 10_000 });
    expect.eq((await weekOf()).find((p) => p.id === shift.in.id)!.at, earlier.toISOString(), "the in moved");

    // 390 px: the row's Edit stays whole in the log, the form fits
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(punchRow(shift.out.id)).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    const narrow = await page.evaluate(editFacts, punchRow(shift.out.id));
    expect(narrow.ok, `at 390 px Edit is whole inside the log: ${narrow.why}`);
    const narrowShift = await page.evaluate(editFacts, shiftRow);
    expect(narrowShift.ok, `at 390 px the shift's Edit is whole inside its panel: ${narrowShift.why}`);
    await page.screenshot({ path: `${folder}/timesheet-log-390.png`, fullPage: false });
    await clickUntil(page, `${punchRow(shift.out.id)} [data-cy='ts-edit']`, () => page.locator(FORM).isVisible());
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the edit form fits at 390 px");
    await page.screenshot({ path: `${folder}/timesheet-edit-form-390.png`, fullPage: false });
    await page.locator("[data-cy='ts-edit-cancel']").click();
    await page.locator(FORM).waitFor({ state: "detached", timeout: 5_000 });

    // a voided punch: no Edit
    await send(http, auth, "POST", `/api/timeclock/punches/${shift.in.id}/void`, { reason: "duplicate" });
    await page.reload();
    await page.locator(`${punchRow(shift.in.id)}[data-voided='1']`).waitFor({ timeout: 20_000 });
    expect.eq(await page.locator(`${punchRow(shift.in.id)} [data-cy='ts-edit']`).count(), 0, "a voided punch has no Edit");
  }));

Deno.test("REQ-1247: in Spanish at 390 px the punch row reads Editar and its form opens filled, whole on the phone", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await addWorker(http, auth, "Ana María Gutiérrez");
    const [start, end] = thisWeekShift();
    const shift = await send<{ in: Punch; out: Punch }>(http, auth, "POST", "/api/timeclock/shifts", {
      workerId: ana.id,
      start: start.toISOString(),
      end: end.toISOString(),
      reason: "olvidó marcar",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/timesheet");
    await page.locator(`${punchRow(shift.in.id)} [data-cy='ts-edit']`).waitFor({ timeout: 20_000 });
    await page.locator(punchRow(shift.in.id)).scrollIntoViewIfNeeded();
    const f = await page.evaluate(editFacts, punchRow(shift.in.id));
    expect.eq(f.text, "Editar", "the button reads Editar");
    expect(f.ok, `Editar is whole inside the log: ${f.why}`);
    const shiftRow = `[data-cy='ts-worker'][data-worker='${ana.id}'] [data-cy='ts-shift']`;
    const fs = await page.evaluate(editFacts, shiftRow);
    expect.eq(fs.text, "Editar", "the shift row reads Editar");
    expect(fs.ok, `the shift's Editar is whole inside its panel: ${fs.why}`);
    await page.screenshot({ path: `${folder}/timesheet-log-390-es.png`, fullPage: true });
    await clickUntil(page, `${punchRow(shift.in.id)} [data-cy='ts-edit']`, () => page.locator(FORM).isVisible());
    expect.eq((await page.locator(`${FORM} h2`).innerText()).trim(), "Editar marca", "the title in Spanish");
    expect.eq(await page.locator(`${FORM} [data-cy='ts-edit-note']`).inputValue(), "olvidó marcar", "filled");
    expect.eq((await page.locator("[data-cy='ts-edit-save']").innerText()).trim(), "Guardar", "Save in Spanish");
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the form fits at 390 px");
    await page.screenshot({ path: `${folder}/timesheet-edit-form-390-es.png`, fullPage: false });
  }));
