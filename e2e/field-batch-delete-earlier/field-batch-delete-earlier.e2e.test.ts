/**
 * REQ-1260 — Raphael, 2026-12-11: "in v2 earlier batches is not deleteable
 * only the current." In a real browser, with two batches: every row of
 * "Earlier batches" has its own Delete batch control. On the EARLIER batch's
 * row it asks first — in the row, with that batch's own counts — Cancel
 * changes nothing, Yes deletes that batch and only that batch: the open
 * (current) batch stays open with its draft ticked. Also at 390 px, and in
 * Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Batch = { id: string; invoices: { id: string; customerId: string; status: string }[] };

/** the company's day — the backend's FIELD_TZ default (America/New_York) */
const dayIso = (shift = 0) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + shift * 86_400_000));

/**
 * Two batches. The EARLIER one (a week ago → today): Ana's visit, then sent,
 * and Cal's, a draft. The CURRENT one (today): Bob's visit, a draft.
 */
async function twoBatches(http: Http, auth: Auth) {
  const today = dayIso(), weekAgo = dayIso(-7);
  const mk = async (name: string, address: string) => {
    const c = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name,
      email: `${name.replace(/\W+/g, ".").toLowerCase()}@blackhole.postmarkapp.com`,
    });
    await send(http, auth, "POST", "/api/field/subscriptions", {
      customerId: c.id,
      address,
      startDate: today,
      items: [{ taskTypeName: "Lawn", priceCents: 6500 }],
    });
    return c;
  };
  const ana = await mk("Ana Torres", "725 Frederick Rd, Rockingham, VA");
  const cal = await mk("Cal Ortiz", "785 Frederick Rd, Rockingham, VA");
  const bob = await mk("Bob Reyes", "845 Frederick Rd, Rockingham, VA");
  // a worker on every zone, so the day's visits exist (a fictional 555-01xx cell; the cell is unique app-wide)
  let worker: { id: string } | null = null;
  for (let i = 0; i < 100 && !worker; i++) {
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        name: "Mario",
        phoneNumber: `84355501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`,
        pin: "2468",
      }),
    });
    if (r.ok) worker = await r.json();
    else await r.body?.cancel();
  }
  if (!worker) throw new Error("no free fictional cell for the worker");
  for (const r of await send<{ id: string }[]>(http, auth, "GET", "/api/field/regions")) {
    await send(http, auth, "PUT", `/api/field/regions/${r.id}/worker`, { workerId: worker.id });
  }
  await send(http, auth, "POST", "/api/field/tasks/generate", { date: today });
  const tasks = await send<{ id: string; customerId: string }[]>(http, auth, "GET", `/api/field/tasks?date=${today}`);
  const done = async (...cs: { id: string }[]) => {
    for (const t of tasks.filter((t) => cs.some((c) => c.id === t.customerId))) {
      await send(http, auth, "PUT", `/api/field/tasks/${t.id}`, { status: "complete" });
    }
  };
  const of = (b: Batch, c: { id: string }) => b.invoices.find((i) => i.customerId === c.id)!;

  await done(ana, cal);
  const earlier = await send<Batch>(http, auth, "POST", "/api/field/batches/pull", { from: weekAgo, to: today });
  if (earlier.invoices?.length !== 2) throw new Error(`setup: the earlier batch has ${JSON.stringify(earlier).slice(0, 300)}`);
  await send(http, auth, "PUT", `/api/invoices/${of(earlier, ana).id}`, { status: "sent" });
  await done(bob);
  const current = await send<Batch>(http, auth, "POST", "/api/field/batches/pull", { from: today, to: today });
  if (current.invoices?.length !== 1) throw new Error(`setup: the current batch has ${JSON.stringify(current).slice(0, 300)}`);
  return { today, cal, bob, earlier, current, anaInv: of(earlier, ana), calInv: of(earlier, cal), bobInv: of(current, bob) };
}

/** `sel` and its buttons sit inside the window, no button's words cut */
const fitsWindow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  const r = el.getBoundingClientRect();
  if (r.left < -1 || r.right > globalThis.innerWidth + 1) return `${sel} spills: ${Math.round(r.left)}..${Math.round(r.right)} of ${globalThis.innerWidth}`;
  for (const b of el.querySelectorAll("button")) {
    const br = b.getBoundingClientRect();
    if (br.width < 1 || br.height < 1) return `a button of ${sel} is not drawn`;
    if (br.left < -1 || br.right > globalThis.innerWidth + 1) return `a button of ${sel} spills`;
    if (b.scrollWidth > b.clientWidth + 1) return `a button of ${sel} is cut: ${b.textContent}`;
  }
  return "";
};

/** everything in the page's panels that reaches past the window's right edge */
const pastTheEdge = () => {
  const out: string[] = [];
  for (const el of document.querySelectorAll(".panel, .panel *")) {
    const h = el as HTMLElement;
    const r = h.getBoundingClientRect();
    if (r.width > 0 && r.right > globalThis.innerWidth + 1) {
      out.push(`${h.tagName.toLowerCase()}.${String(h.className).split(" ")[0]}[${h.dataset.cy ?? ""}] right=${Math.round(r.right)}`);
    }
  }
  return out.slice(0, 10).join(" | ");
};

const ASK = "[data-cy='lt-past-delete-ask']";
const OPEN = "[data-cy='lt-open-batch']";
const row = (id: string) => `[data-cy='lt-past'][data-id='${id}']`;
const rowDelete = (id: string) => `${row(id)} [data-cy='lt-past-delete']`;

Deno.test("REQ-1260: an EARLIER batch is deleted from its own row — the control is on every row, asks first with that batch's counts, Cancel changes nothing, Yes deletes only that batch; the open batch stays open with its draft ticked", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { today, cal, bob, earlier, current, anaInv, calInv, bobInv } = await twoBatches(http, auth);
    const openId = () => page.locator(OPEN).getAttribute("data-id");

    await page.goto("/field/batches");
    await page.locator("[data-cy='lt-count']").waitFor({ timeout: 20_000 });
    expect.eq(await openId(), current.id, "the current batch is the open one");
    expect.eq(await page.locator("[data-cy='lt-past']").count(), 2, "both batches are listed");
    expect.eq(await page.locator("[data-cy='lt-past'] [data-cy='lt-past-delete']").count(), 2, "every row has its own Delete batch");

    // the earlier batch's own control: it asks in the row, and does not open the batch
    await clickUntil(page, rowDelete(earlier.id), () => page.locator(ASK).isVisible());
    expect.eq(
      (await page.locator(`${ASK} > span`).first().innerText()).trim(),
      "Delete this batch? Drafts deleted: 1 (their visits can be billed again). Already sent, kept in Invoices: 1.",
      "the question counts the EARLIER batch's invoices",
    );
    expect.eq(
      await page.locator(ASK).evaluate((el) => (el.closest("tr")?.previousElementSibling as HTMLElement | null)?.dataset.id ?? ""),
      earlier.id,
      "the question sits under the row it is about",
    );
    expect.eq(await openId(), current.id, "pressing Delete batch on a row does not open that batch");
    await page.screenshot({ path: `${folder}/earlier-row-asks-1280.png` });
    // a phone: the list, the question and its two buttons fit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(ASK).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, ASK), "", "the question fits at 390 px");
    expect.eq(await page.evaluate(fitsWindow, row(earlier.id)), "", "the row and its Delete batch fit at 390 px");
    expect.eq(await page.evaluate(pastTheEdge), "", "nothing of the page reaches past the phone's right edge");
    await page.screenshot({ path: `${folder}/earlier-row-asks-390.png` });
    await page.setViewportSize({ width: 1280, height: 800 });

    // Cancel: nothing changed
    await page.locator("[data-cy='lt-past-delete-cancel']").click();
    await page.locator(ASK).waitFor({ state: "detached", timeout: 5_000 });
    expect.eq((await send<Batch[]>(http, auth, "GET", "/api/field/batches")).length, 2, "Cancel keeps both batches");

    // Yes: the earlier batch goes, and only it
    await clickUntil(page, rowDelete(earlier.id), () => page.locator(ASK).isVisible());
    const deleted = page.waitForResponse((r) =>
      r.url().endsWith(`/api/field/batches/${earlier.id}`) && r.request().method() === "DELETE"
    );
    await page.locator("[data-cy='lt-past-delete-confirm']").click();
    expect.eq((await deleted).status(), 200, "the earlier batch is deleted");
    await page.locator("[data-cy='lt-past-flash']").waitFor({ timeout: 15_000 });
    expect.eq(
      // textContent: the chip is drawn in capitals by its style
      ((await page.locator("[data-cy='lt-past-flash']").textContent()) ?? "").trim(),
      "Batch deleted. Sent invoices kept in Invoices: 1.",
      "the list says what happened",
    );
    expect.eq(await page.locator(row(earlier.id)).count(), 0, "its row left the list");
    expect.eq(await page.locator(row(current.id)).count(), 1, "the current batch is still listed");
    expect.eq(await openId(), current.id, "the open batch is still the current one");
    expect.eq(await page.locator(`${OPEN} [data-cy='lt-invoice']`).getAttribute("data-id"), bobInv.id, "with its draft");
    expect.eq(await page.locator(`${OPEN} [data-cy='lt-check']`).isChecked(), true, "still ticked");
    await page.screenshot({ path: `${folder}/earlier-deleted-1280.png` });

    expect.eq((await send<Batch[]>(http, auth, "GET", "/api/field/batches")).map((b) => b.id).join(), current.id, "only the current batch is left");
    const gone = await http(`/api/invoices/${calInv.id}`, { headers: auth });
    await gone.body?.cancel();
    expect.eq(gone.status, 404, "the earlier batch's draft is deleted");
    expect.eq((await send<{ status: string }>(http, auth, "GET", `/api/invoices/${anaInv.id}`)).status, "sent", "its sent invoice is still an invoice");
    expect.eq((await send<{ status: string }>(http, auth, "GET", `/api/invoices/${bobInv.id}`)).status, "draft", "the current batch's draft is untouched");

    // the open batch from its row: the same control, and nothing is left open
    await clickUntil(page, rowDelete(current.id), () => page.locator(ASK).isVisible());
    expect.eq(
      (await page.locator(`${ASK} > span`).first().innerText()).trim(),
      "Delete this batch? Drafts deleted: 1 (their visits can be billed again).",
      "the question counts the current batch's invoices",
    );
    await page.locator("[data-cy='lt-past-delete-confirm']").click();
    await page.locator(row(current.id)).waitFor({ state: "detached", timeout: 15_000 });
    expect.eq(((await page.locator("[data-cy='lt-past-flash']").textContent()) ?? "").trim(), "Batch deleted.", "the list says so");
    expect.eq(await page.locator(OPEN).count(), 0, "no batch is open any more");
    expect.eq((await send<Batch[]>(http, auth, "GET", "/api/field/batches")).length, 0, "no batch is left");
    // the freed visits can be billed again
    const again = await send<Batch>(http, auth, "POST", "/api/field/batches/pull", { from: today, to: today });
    expect.eq(
      again.invoices.map((i) => i.customerId).sort().join(),
      [bob.id, cal.id].sort().join(),
      "a new pull bills the two freed visits again, and only them",
    );
  }));

Deno.test("REQ-1260: in Spanish at 390 px the list's Delete batch and its question read whole", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const { earlier, current } = await twoBatches(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/batches");
    await page.locator("[data-cy='lt-count']").waitFor({ timeout: 20_000 });
    await page.locator(row(earlier.id)).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(pastTheEdge), "", "nothing of the list reaches past the phone's right edge");
    expect.eq(await page.evaluate(fitsWindow, row(earlier.id)), "", "the earlier row and its control fit");
    expect.eq(await page.evaluate(fitsWindow, row(current.id)), "", "the current row and its control fit");
    expect.eq(
      await page.locator(rowDelete(earlier.id)).getAttribute("aria-label"),
      "Eliminar lote",
      "the control is named in Spanish",
    );
    await clickUntil(page, rowDelete(earlier.id), () => page.locator(ASK).isVisible());
    expect.eq(
      (await page.locator(`${ASK} > span`).first().innerText()).trim(),
      "¿Eliminar este lote? Borradores eliminados: 1 (sus visitas se pueden facturar de nuevo). Ya enviadas, se quedan en Facturas: 1.",
      "the question in Spanish",
    );
    await page.locator(ASK).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(pastTheEdge), "", "nor once the question is open");
    expect.eq(await page.evaluate(fitsWindow, ASK), "", "the question fits at 390 px");
    await page.screenshot({ path: `${folder}/lista-pregunta-390.png` });
  }));
