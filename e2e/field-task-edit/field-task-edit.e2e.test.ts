/**
 * REQ-1248 — "need to be able to edit any object in this application" (REQ-1243): a Task. In a real
 * browser on Field → Tasks: every task card shows "Edit" without opening anything; it opens ONE form
 * filled with everything the task was made with (customer, service, address, day, price, worker,
 * crew, office note); Save keeps it. A repeat visit's task is edited for that one visit: moved to
 * another day it is not made again on its old day. A task already on an invoice says why it is
 * locked and links to "Edit the invoice" (/invoices?open=<id>&edit=1). Also at 390 px and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Page = StoryTools["page"];
type Auth = Record<string, string>;
type Task = {
  id: string;
  customerId: string;
  customerName: string;
  taskTypeName: string;
  address?: string;
  date: string;
  priceCents: number;
  workerId: string;
  adminNote?: string;
  subscriptionId: string;
  oneOff?: true;
  invoiceId?: string;
};

/** the company's day — the backend's FIELD_TZ default (America/New_York) */
const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const shift = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** a worker on a fictional 555-01xx cell nobody holds (the cell is unique app-wide) */
async function worker(http: Http, auth: Auth, name: string): Promise<{ id: string; name: string }> {
  for (let i = 0; i < 100; i++) {
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name, phoneNumber: `84355501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`, pin: "2468" }),
    });
    if (r.ok) return await r.json();
    await r.body?.cancel();
  }
  throw new Error("no free fictional cell");
}

/** Ana's repeat visit today (staffed by Luis) and a one-off for her; Bob is another customer; Mia another worker */
async function world(http: Http, auth: Auth) {
  const today = todayIso();
  const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres", address: "725 Frederick Rd, Rockingham, VA" });
  const bob = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Bob Reyes", address: "845 Frederick Rd, Rockingham, VA" });
  const luis = await worker(http, auth, "Luis");
  const mia = await worker(http, auth, "Mia");
  const sub = await send<{ id: string; region: { id: string } }>(http, auth, "POST", "/api/field/subscriptions", {
    customerId: ana.id,
    address: "725 Frederick Rd, Rockingham, VA",
    startDate: today,
    items: [{ taskTypeName: "Lawn cut", priceCents: 6500 }],
  });
  await send(http, auth, "PUT", `/api/field/regions/${sub.region.id}/worker`, { workerId: luis.id });
  const oneOff = await send<Task>(http, auth, "POST", "/api/field/tasks", {
    customerId: ana.id,
    taskTypeName: "Gutter clean",
    priceCents: 9000,
    workerId: luis.id,
    date: today,
    address: "725 Frederick Rd, Rockingham, VA",
  });
  const tasks = await send<Task[]>(http, auth, "GET", `/api/field/tasks?date=${today}`);
  const visit = tasks.find((t) => t.subscriptionId === sub.id);
  if (!visit) throw new Error(`setup: no repeat-visit task today (${JSON.stringify(tasks).slice(0, 200)})`);
  return { today, ana, bob, luis, mia, sub, oneOff, visit };
}

const card = (id: string) => `[data-cy='tk-task'][data-id='${id}']`;
const FORM = "[data-cy='tk-edit-form']";

/** `sel` and everything in it sit inside its card and the window; no button's words are cut */
const fitsCard = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  const box = (el.closest("[data-cy='tk-task'], [data-cy='lt-invoice'], [data-cy='asg-region'], .modal") ?? el) as HTMLElement;
  const c = box.getBoundingClientRect();
  for (const n of [el, ...el.querySelectorAll("input, select, button, label, a, span")]) {
    const r = (n as HTMLElement).getBoundingClientRect();
    if (r.width === 0) continue;
    if (r.left < c.left - 1 || r.right > c.right + 1) return `${(n as HTMLElement).tagName.toLowerCase()}[${(n as HTMLElement).dataset.cy ?? ""}] leaves its card: ${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(c.left)}..${Math.round(c.right)}`;
    if (r.right > globalThis.innerWidth + 1) return `${(n as HTMLElement).dataset.cy ?? n.tagName} past the window`;
  }
  for (const b of el.querySelectorAll("button, a")) {
    if ((b as HTMLElement).scrollWidth > (b as HTMLElement).clientWidth + 1) return `cut: ${b.textContent}`;
  }
  return "";
};

/** the card's Edit button: visible, inside its card, reading `word` */
async function editShows(page: Page, id: string, word: string): Promise<string> {
  return await page.evaluate(([sel, w]) => {
    const c = document.querySelector(sel) as HTMLElement | null;
    const b = c?.querySelector("[data-cy='tk-edit']") as HTMLElement | null;
    if (!c || !b) return `no Edit on ${sel}`;
    const r = b.getBoundingClientRect(), cr = c.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return "Edit is hidden";
    if (r.left < cr.left - 1 || r.right > cr.right + 1) return "Edit leaves the card";
    if (b.textContent?.trim() !== w) return `Edit reads "${b.textContent?.trim()}"`;
    return "";
  }, [card(id), word] as const);
}

async function pickCustomer(page: Page, name: string) {
  const box = page.locator(`${FORM} [data-cy='tk-edit-customer'] [data-cy='search-select-input']`);
  await box.fill(name.split(" ")[0]);
  await page.locator(`${FORM} [data-cy='tk-edit-customer'] [data-cy='search-select-option']`).filter({ hasText: name }).first().click();
}

Deno.test("REQ-1248: every task card shows Edit; it opens one form filled with everything the task was made with; Save keeps the new customer, service, address, day, price, worker and note — a repeat visit's task for that one visit, never made again on its old day", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { today, bob, mia, luis, oneOff, visit } = await world(http, auth);

    await page.goto("/field/tasks");
    await page.locator(card(oneOff.id)).waitFor({ timeout: 20_000 });
    for (const id of [oneOff.id, visit.id]) expect.eq(await editShows(page, id, "Edit"), "", `the card ${id} shows Edit`);

    // the one-off: the form opens filled with everything it was made with
    await clickUntil(page, `${card(oneOff.id)} [data-cy='tk-edit']`, () => page.locator(FORM).isVisible());
    const val = (cy: string) => page.locator(`${FORM} [data-cy='${cy}']`).inputValue();
    expect.eq(
      [
        await page.locator(`${FORM} [data-cy='tk-edit-customer'] [data-cy='search-select-input']`).inputValue(),
        await val("tk-edit-type"),
        await val("tk-edit-address"),
        await val("tk-edit-date"),
        await val("tk-edit-price"),
        await val("tk-edit-worker"),
        await val("tk-edit-note"),
      ].join(" | "),
      ["Ana Torres", "Gutter clean", "725 Frederick Rd, Rockingham, VA", today, "90.00", luis.id, ""].join(" | "),
      "the form is filled with the task as it was made",
    );

    await pickCustomer(page, "Bob Reyes");
    await page.locator(`${FORM} [data-cy='tk-edit-type']`).fill("Pressure wash");
    await page.locator(`${FORM} [data-cy='tk-edit-address']`).fill("845 Frederick Rd, Rockingham, VA");
    await page.locator(`${FORM} [data-cy='tk-edit-price']`).fill("125");
    await page.locator(`${FORM} [data-cy='tk-edit-worker']`).selectOption(mia.id);
    await page.locator(`${FORM} [data-cy='tk-edit-note']`).fill("Gate code 2468");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/field/tasks/${oneOff.id}`) && r.request().method() === "PUT");
    await page.locator(`${FORM} [data-cy='tk-edit-save']`).click();
    expect.eq((await saved).status(), 200, "the task is saved");
    await page.locator(`${card(oneOff.id)} .task__client`).filter({ hasText: "Bob Reyes" }).waitFor({ timeout: 15_000 });
    expect.eq(await page.locator(FORM).count(), 0, "the form closed");
    const after = (await send<Task[]>(http, auth, "GET", `/api/field/tasks?date=${today}`)).find((x) => x.id === oneOff.id)!;
    expect.eq(
      [after.customerId, after.taskTypeName, after.address, after.priceCents, after.workerId, after.adminNote].join(" | "),
      [bob.id, "Pressure wash", "845 Frederick Rd, Rockingham, VA", 12500, mia.id, "Gate code 2468"].join(" | "),
      "every field is kept",
    );

    // the repeat visit's task: this one visit moves to tomorrow at a new price
    await clickUntil(page, `${card(visit.id)} [data-cy='tk-edit']`, () => page.locator(FORM).isVisible());
    expect(await page.locator(`${FORM} [data-cy='tk-edit-occurrence']`).isVisible(), "the form says it changes this one visit");
    expect.eq(await page.locator(`${FORM} [data-cy='tk-edit-end']`).count(), 0, "a repeat visit's task is one day: no last day");
    const tomorrow = shift(today, 1);
    await page.locator(`${FORM} [data-cy='tk-edit-date']`).fill(tomorrow);
    await page.locator(`${FORM} [data-cy='tk-edit-price']`).fill("70");
    const moved = page.waitForResponse((r) => r.url().endsWith(`/api/field/tasks/${visit.id}`) && r.request().method() === "PUT");
    await page.locator(`${FORM} [data-cy='tk-edit-save']`).click();
    expect.eq((await moved).status(), 200, "the visit is saved");
    await page.locator(card(visit.id)).waitFor({ state: "detached", timeout: 15_000 });
    const todayNow = await send<Task[]>(http, auth, "GET", `/api/field/tasks?date=${today}`);
    expect.eq(todayNow.filter((x) => x.subscriptionId === visit.subscriptionId).length, 0, "the moved visit is not made again on its old day");
    const then = (await send<Task[]>(http, auth, "GET", `/api/field/tasks?date=${tomorrow}`)).filter((x) => x.id === visit.id);
    expect.eq(then.map((x) => `${x.date}:${x.priceCents}`).join(), `${tomorrow}:7000`, "it is on its new day at its new price");
    const repeat = (await send<{ id: string; items: { priceCents: number }[] }[]>(http, auth, "GET", "/api/field/subscriptions"))[0];
    expect.eq(repeat.items.map((i) => i.priceCents).join(), "6500", "the repeat visit itself is unchanged");

    // a phone: the card's Edit and the open form stay inside the card
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    expect.eq(await editShows(page, oneOff.id, "Edit"), "", "Edit shows on the card at 390 px");
    await clickUntil(page, `${card(oneOff.id)} [data-cy='tk-edit']`, () => page.locator(FORM).isVisible());
    await page.locator(FORM).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsCard, FORM), "", "the form fits its card at 390 px");
  }));

Deno.test("REQ-1248: a task already on an invoice says why it is locked and links to Edit the invoice, which opens that invoice's edit form", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { today, visit } = await world(http, auth);
    await send(http, auth, "PUT", `/api/field/tasks/${visit.id}`, { status: "complete" });
    const batch = await send<{ invoices: { id: string }[] }>(http, auth, "POST", "/api/field/batches/pull", { from: today, to: today });
    const invoiceId = batch.invoices[0].id;

    await page.goto("/field/tasks");
    await page.locator(card(visit.id)).waitFor({ timeout: 20_000 });
    const why = page.locator(`${card(visit.id)} [data-cy='tk-locked-why']`);
    await why.waitFor({ timeout: 10_000 });
    expect((await why.innerText()).includes("On an invoice"), `the card says why: ${await why.innerText()}`);
    expect.eq(await page.locator(`${card(visit.id)} [data-cy='tk-edit']`).count(), 0, "no Edit on a locked task");
    const link = page.locator(`${card(visit.id)} [data-cy='tk-edit-invoice']`);
    expect.eq((await link.innerText()).trim(), "Edit the invoice", "the link reads Edit the invoice");
    expect.eq(await link.getAttribute("href"), `/invoices?open=${invoiceId}&edit=1`, "it opens that invoice in its edit form");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsCard, `${card(visit.id)} [data-cy='tk-locked']`), "", "the locked line fits its card at 390 px");
    await page.setViewportSize({ width: 1280, height: 900 });
    await link.click();
    await page.locator("[data-cy='invoice-edit-form']").waitFor({ timeout: 20_000 });
    expect(page.url().includes(`open=${invoiceId}`), `the invoice opened: ${page.url()}`);
  }));

Deno.test("REQ-1248: in Spanish at 390 px the card's Edit reads Editar and the form fits its card", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const { oneOff } = await world(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/tasks");
    await page.locator(card(oneOff.id)).waitFor({ timeout: 20_000 });
    expect.eq(await editShows(page, oneOff.id, "Editar"), "", "Editar on the card");
    await clickUntil(page, `${card(oneOff.id)} [data-cy='tk-edit']`, () => page.locator(FORM).isVisible());
    expect.eq((await page.locator(`${FORM} [data-cy='tk-edit-save']`).innerText()).trim(), "Guardar", "Save in Spanish");
    await page.locator(FORM).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsCard, FORM), "", "the form fits its card at 390 px in Spanish");
  }));
