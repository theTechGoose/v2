/**
 * REQ-1249 — "need to be able to edit any object in this application" (REQ-1243): a draft batch's
 * invoice line. In a real browser on Field → Batches: every line of a DRAFT shows "Edit" without
 * opening anything; it opens a form filled with the line's description and price; Save keeps them
 * and the invoice's and the batch's totals follow. A sent invoice's lines stay read-only, and its
 * "Open invoice" leads to the owner's editable invoice (/invoices?open=<id>&edit=1), not the
 * customer's public page. Also at 390 px and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Page = StoryTools["page"];
type Auth = Record<string, string>;
type Line = { description: string; price: number; service?: string; taskId?: string };
type Invoice = { id: string; customerId: string; status: string; amount: number; lineItems: Line[] };
type Batch = { id: string; invoices: Invoice[] };

/** the company's day — the backend's FIELD_TZ default (America/New_York) */
const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Ana's visit (two services) and Bob's (one), done today and pulled into one batch; Bob's invoice is then sent */
async function batchOfTwo(http: Http, auth: Auth) {
  const today = todayIso();
  const mk = (name: string) =>
    send<{ id: string }>(http, auth, "POST", "/api/customers", { name, email: `${name.replace(/\W+/g, ".").toLowerCase()}@blackhole.postmarkapp.com` });
  const ana = await mk("Ana Torres");
  const bob = await mk("Bob Reyes");
  const plan: [{ id: string }, string, { taskTypeName: string; priceCents: number }[]][] = [
    [ana, "725 Frederick Rd, Rockingham, VA", [{ taskTypeName: "Lawn", priceCents: 6500 }, { taskTypeName: "Hedges", priceCents: 4000 }]],
    [bob, "845 Frederick Rd, Rockingham, VA", [{ taskTypeName: "Lawn", priceCents: 5000 }]],
  ];
  for (const [c, address, items] of plan) {
    await send(http, auth, "POST", "/api/field/subscriptions", { customerId: c.id, address, startDate: today, items });
  }
  let worker: { id: string } | null = null;
  for (let i = 0; i < 100 && !worker; i++) {
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name: "Mario", phoneNumber: `84355501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`, pin: "2468" }),
    });
    if (r.ok) worker = await r.json();
    else await r.body?.cancel();
  }
  if (!worker) throw new Error("no free fictional cell for the worker");
  for (const r of await send<{ id: string }[]>(http, auth, "GET", "/api/field/regions")) {
    await send(http, auth, "PUT", `/api/field/regions/${r.id}/worker`, { workerId: worker.id });
  }
  const tasks = await send<{ id: string }[]>(http, auth, "GET", `/api/field/tasks?date=${today}`);
  for (const t of tasks) await send(http, auth, "PUT", `/api/field/tasks/${t.id}`, { status: "complete" });
  const batch = await send<Batch>(http, auth, "POST", "/api/field/batches/pull", { from: today, to: today });
  if (batch.invoices?.length !== 2) throw new Error(`setup: expected 2 drafts, got ${JSON.stringify(batch).slice(0, 300)}`);
  const of = (c: { id: string }) => batch.invoices.find((i) => i.customerId === c.id)!;
  await send(http, auth, "PUT", `/api/invoices/${of(bob).id}`, { status: "sent" });
  return { batch, anaInv: of(ana), bobInv: of(bob) };
}

const inv = (id: string) => `[data-cy='lt-invoice'][data-id='${id}']`;
const FORM = "[data-cy='lt-line-form']";

/** `sel` and everything in it sit inside its invoice card and the window; no button's words are cut */
const fitsCard = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  const box = (el.closest("[data-cy='lt-invoice']") ?? el) as HTMLElement;
  const c = box.getBoundingClientRect();
  for (const n of [el, ...el.querySelectorAll("input, button, label, span")]) {
    const r = (n as HTMLElement).getBoundingClientRect();
    if (r.width === 0) continue;
    if (r.left < c.left - 1 || r.right > c.right + 1) return `${(n as HTMLElement).tagName.toLowerCase()}[${(n as HTMLElement).dataset.cy ?? ""}] leaves its card: ${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(c.left)}..${Math.round(c.right)}`;
    if (r.right > globalThis.innerWidth + 1) return `${(n as HTMLElement).dataset.cy ?? n.tagName} past the window`;
  }
  for (const b of el.querySelectorAll("button")) {
    if (b.scrollWidth > b.clientWidth + 1) return `cut: ${b.textContent}`;
  }
  return "";
};

/** every line of the draft shows its Edit, inside the card, reading `word`; none on the sent invoice */
async function editsShow(page: Page, draft: string, sent: string, word: string): Promise<string> {
  return await page.evaluate(([d, s, w]) => {
    const card = document.querySelector(d) as HTMLElement | null;
    if (!card) return "no draft card";
    const c = card.getBoundingClientRect();
    const rows = [...card.querySelectorAll("[data-cy='lt-line']")];
    if (!rows.length) return "no lines";
    for (const row of rows) {
      const b = row.querySelector("[data-cy='lt-line-edit']") as HTMLElement | null;
      if (!b) return "a line without Edit";
      const r = b.getBoundingClientRect();
      if (r.width === 0) return "Edit is hidden";
      if (r.left < c.left - 1 || r.right > c.right + 1) return "Edit leaves the card";
      if (b.textContent?.trim() !== w) return `Edit reads "${b.textContent?.trim()}"`;
    }
    if (document.querySelector(`${s} [data-cy='lt-line-edit']`)) return "a sent invoice's line has Edit";
    return "";
  }, [draft, sent, word] as const);
}

Deno.test("REQ-1249: every line of a draft shows Edit; the form opens with its description and price; Save keeps them and the totals follow; a sent invoice stays read-only and Open invoice leads to the owner's editable invoice", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { batch, anaInv, bobInv } = await batchOfTwo(http, auth);

    await page.goto("/field/batches");
    await page.locator(inv(anaInv.id)).waitFor({ timeout: 20_000 });
    expect.eq(await editsShow(page, inv(anaInv.id), inv(bobInv.id), "Edit"), "", "Edit on every draft line, none on the sent one");

    const i = anaInv.lineItems.findIndex((l) => l.service === "Lawn");
    const row = page.locator(`${inv(anaInv.id)} [data-cy='lt-line']`).nth(i);
    await clickUntil(page, `${inv(anaInv.id)} [data-cy='lt-line']:nth-child(${i + 1}) [data-cy='lt-line-edit']`, () => page.locator(FORM).isVisible());
    expect.eq(
      [await page.locator(`${FORM} [data-cy='lt-line-text']`).inputValue(), await page.locator(`${FORM} [data-cy='lt-line-price']`).inputValue()].join(" | "),
      "Lawn | 65.00",
      "the form is filled with the line",
    );
    await page.locator(`${FORM} [data-cy='lt-line-text']`).fill("Lawn + edging");
    await page.locator(`${FORM} [data-cy='lt-line-price']`).fill("72.50");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/field/batches/${batch.id}/invoices/${anaInv.id}/lines/${i}`) && r.request().method() === "PUT");
    await page.locator(`${FORM} [data-cy='lt-line-save']`).click();
    expect.eq((await saved).status(), 200, "the line is saved");
    await row.filter({ hasText: "Lawn + edging" }).waitFor({ timeout: 15_000 });
    expect((await row.innerText()).includes("$72.50"), `the line shows its new price: ${await row.innerText()}`);
    expect.eq((await page.locator(`${inv(anaInv.id)} [data-cy='lt-inv-total']`).innerText()).trim(), "$112.50", "the invoice's total follows");
    expect((await page.locator("[data-cy='lt-batch-total']").innerText()).includes("$162.50"), "the batch's total follows");
    const stored = await send<Invoice>(http, auth, "GET", `/api/invoices/${anaInv.id}`);
    expect.eq([stored.amount, stored.lineItems[i].price, stored.lineItems[i].service].join(" | "), "11250 | 7250 | Lawn + edging", "the invoice itself is changed");

    // the sent invoice: read-only, and its Open invoice is the owner's editable one
    expect((await page.locator(`${inv(bobInv.id)} [data-cy='lt-sent-readonly']`).innerText()).includes("Sent"), "the sent card says it is changed in Invoices");
    const open = page.locator(`${inv(bobInv.id)} [data-cy='lt-open']`);
    expect.eq(await open.getAttribute("href"), `/invoices?open=${bobInv.id}&edit=1`, "Open invoice leads to the owner's editable invoice");

    // a phone: Edit and the open form stay inside the card
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    expect.eq(await editsShow(page, inv(anaInv.id), inv(bobInv.id), "Edit"), "", "Edit on every draft line at 390 px");
    await clickUntil(page, `${inv(anaInv.id)} [data-cy='lt-line-edit']`, () => page.locator(FORM).isVisible());
    await page.locator(FORM).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsCard, FORM), "", "the line's form fits its card at 390 px");
    await page.locator(`${FORM} [data-cy='lt-line-cancel']`).click();
    await page.setViewportSize({ width: 1280, height: 900 });

    await open.click();
    await page.locator("[data-cy='invoice-edit-form']").waitFor({ timeout: 20_000 });
    expect(page.url().includes(`open=${bobInv.id}`), `the owner's invoice opened: ${page.url()}`);
  }));

Deno.test("REQ-1249: in Spanish at 390 px a draft line's Edit reads Editar and its form fits the card", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const { anaInv, bobInv } = await batchOfTwo(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/batches");
    await page.locator(inv(anaInv.id)).waitFor({ timeout: 20_000 });
    expect.eq(await editsShow(page, inv(anaInv.id), inv(bobInv.id), "Editar"), "", "Editar on every draft line");
    await clickUntil(page, `${inv(anaInv.id)} [data-cy='lt-line-edit']`, () => page.locator(FORM).isVisible());
    expect.eq((await page.locator(`${FORM} [data-cy='lt-line-save']`).innerText()).trim(), "Guardar", "Save in Spanish");
    await page.locator(FORM).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsCard, FORM), "", "the form fits its card at 390 px in Spanish");
  }));
