/**
 * REQ-1237 — the client's sheet (12/7/26): "On Batches, they need to have an
 * option to delete." In a real browser: a batch with one draft and one
 * invoice already sent; Delete batch asks first and says exactly what goes
 * and what stays; Cancel changes nothing; Yes deletes the batch — the draft
 * is gone and its visits can be billed again, the sent invoice is still in
 * Invoices. Also at 390 px, and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Batch = { id: string; invoices: { id: string; customerId: string; status: string }[] };

/** the company's day — the backend's FIELD_TZ default (America/New_York) */
const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

/** two customers with a completed visit each, pulled into one batch; Ana's invoice is then sent */
async function batchOfTwo(http: Http, auth: Auth) {
  const today = todayIso();
  const mk = (name: string) =>
    send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name,
      email: `${name.replace(/\W+/g, ".").toLowerCase()}@blackhole.postmarkapp.com`,
    });
  const ana = await mk("Ana Torres");
  const bob = await mk("Bob Reyes");
  for (const [c, address] of [[ana, "725 Frederick Rd, Rockingham, VA"], [bob, "845 Frederick Rd, Rockingham, VA"]] as const) {
    await send(http, auth, "POST", "/api/field/subscriptions", {
      customerId: c.id,
      address,
      startDate: today,
      items: [{ taskTypeName: "Lawn", priceCents: 6500 }],
    });
  }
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
  const tasks = await send<{ id: string }[]>(http, auth, "GET", `/api/field/tasks?date=${today}`);
  for (const t of tasks) await send(http, auth, "PUT", `/api/field/tasks/${t.id}`, { status: "complete" });
  const batch = await send<Batch>(http, auth, "POST", "/api/field/batches/pull", { from: today, to: today });
  if (batch.invoices?.length !== 2) throw new Error(`setup: expected 2 drafts, got ${JSON.stringify(batch).slice(0, 300)} from ${tasks.length} task(s)`);
  const of = (c: { id: string }) => batch.invoices.find((i) => i.customerId === c.id)!;
  await send(http, auth, "PUT", `/api/invoices/${of(ana).id}`, { status: "sent" });
  return { today, ana, bob, batch, anaInv: of(ana), bobInv: of(bob) };
}

/** `sel` and its buttons sit inside the window, no button's words cut */
const fitsWindow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  const r = el.getBoundingClientRect();
  if (r.left < -1 || r.right > globalThis.innerWidth + 1) return `${sel} spills: ${Math.round(r.left)}..${Math.round(r.right)} of ${globalThis.innerWidth}`;
  for (const b of el.querySelectorAll("button")) {
    const br = b.getBoundingClientRect();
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

const ASK = "[data-cy='lt-delete-ask']";

Deno.test("REQ-1237: Delete batch asks first and says what goes and what stays; Cancel changes nothing; Yes deletes the batch — the draft is gone, its visit can be billed again, the sent invoice stays in Invoices", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { today, bob, batch, anaInv, bobInv } = await batchOfTwo(http, auth);

    await page.goto("/field/batches");
    await page.locator("[data-cy='lt-count']").waitFor({ timeout: 20_000 });
    await clickUntil(page, "[data-cy='lt-delete']", () => page.locator(ASK).isVisible());
    expect.eq(
      (await page.locator(`${ASK} > span`).first().innerText()).trim(),
      "Delete this batch? Drafts deleted: 1 (their visits can be billed again). Already sent, kept in Invoices: 1.",
      "the question says what goes and what stays",
    );
    // a phone: the question and its two buttons fit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(ASK).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, ASK), "", "the question fits at 390 px");
    await page.setViewportSize({ width: 1280, height: 800 });

    // Cancel: nothing changed
    await page.locator("[data-cy='lt-delete-cancel']").click();
    await page.locator(ASK).waitFor({ state: "detached", timeout: 5_000 });
    expect.eq((await send<Batch[]>(http, auth, "GET", "/api/field/batches")).length, 1, "Cancel keeps the batch");

    // Yes
    await clickUntil(page, "[data-cy='lt-delete']", () => page.locator(ASK).isVisible());
    const deleted = page.waitForResponse((r) =>
      r.url().endsWith(`/api/field/batches/${batch.id}`) && r.request().method() === "DELETE"
    );
    await page.locator("[data-cy='lt-delete-confirm']").click();
    expect.eq((await deleted).status(), 200, "the batch is deleted");
    await page.locator("[data-cy='lt-flash']").waitFor({ timeout: 15_000 });
    expect.eq(
      // textContent: the chip is drawn in capitals by its style
      ((await page.locator("[data-cy='lt-flash']").textContent()) ?? "").trim(),
      "Batch deleted. Sent invoices kept in Invoices: 1.",
      "the page says what happened",
    );
    expect.eq(await page.locator("[data-cy='lt-past']").count(), 0, "no batch is listed any more");
    expect.eq(await page.locator("[data-cy='lt-delete']").count(), 0, "and none is open");

    expect.eq((await send<Batch[]>(http, auth, "GET", "/api/field/batches")).length, 0, "the batch is gone");
    const gone = await http(`/api/invoices/${bobInv.id}`, { headers: auth });
    await gone.body?.cancel();
    expect.eq(gone.status, 404, "the draft invoice is deleted");
    expect.eq((await send<{ status: string }>(http, auth, "GET", `/api/invoices/${anaInv.id}`)).status, "sent", "the sent invoice is still an invoice");
    // the freed visit can be billed again
    const again = await send<Batch>(http, auth, "POST", "/api/field/batches/pull", { from: today, to: today });
    expect.eq(again.invoices.map((i) => i.customerId).join(), bob.id, "a new pull bills Bob's visit again, and only his");
  }));

Deno.test("REQ-1237: in Spanish at 390 px the Delete batch question reads whole", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    await batchOfTwo(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/batches");
    await page.locator("[data-cy='lt-count']").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(pastTheEdge), "", "nothing of the batch reaches past the phone's right edge");
    await clickUntil(page, "[data-cy='lt-delete']", () => page.locator(ASK).isVisible());
    expect.eq(await page.evaluate(pastTheEdge), "", "nor once the question is open");
    expect.eq(
      (await page.locator(`${ASK} > span`).first().innerText()).trim(),
      "¿Eliminar este lote? Borradores eliminados: 1 (sus visitas se pueden facturar de nuevo). Ya enviadas, se quedan en Facturas: 1.",
      "the question in Spanish",
    );
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, ASK), "", "the question fits at 390 px");
  }));
