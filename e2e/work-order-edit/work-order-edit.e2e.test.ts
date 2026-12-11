/**
 * REQ-1266 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a work order can be
 * edited, every field, from its row. In a real browser: every row of
 * /work-orders shows "Edit" without opening the work order; one click opens
 * its form, on screen, filled with everything it was created with; Save
 * changes customer, quote, invoice, description, address, dates, assignee,
 * notes and status at once on the same record (same id, same number); the
 * form reopens with what was saved; the work order page edits the same
 * fields. Then at 390 px in Spanish: "Editar" on the row, the form whole on
 * the phone.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, layoutProblems, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Doc = { id: string; number?: string };
type WorkOrder = Doc & Record<string, unknown>;

const FORM = "[data-cy='wo-edit-form']";
const rowOf = (id: string) => `[data-cy='wo-row'][data-id='${id}']`;

/** a customer with a quote and an invoice of its own */
async function customerWithDocs(http: Http, auth: Auth, name: string) {
  const customer = await send<Doc>(http, auth, "POST", "/api/customers", { name, address: `${name.split(" ")[0]} Ln 4` });
  const quote = await send<Doc>(http, auth, "POST", "/api/quotes", {
    customerId: customer.id,
    summary: `${name} gutters`,
    jobName: `${name} gutters`,
    lineItems: [{ description: "Gutters", quantity: 1, unit: "job", price: 90000 }],
    estimatedTotal: 90000,
  });
  const invoice = await send<Doc>(http, auth, "POST", "/api/invoices", {
    customerId: customer.id,
    quoteId: quote.id,
    jobName: `${name} gutters`,
    amount: 90000,
  });
  return { customer, quote, invoice };
}

/** every value of the edit form, read at once */
const formValues = () => {
  const v = (cy: string) => (document.querySelector(`[data-cy='${cy}']`) as HTMLInputElement | null)?.value ?? null;
  return {
    description: v("wo-edit-description"),
    customerId: v("wo-edit-customer"),
    quoteId: v("wo-edit-quote"),
    invoiceId: v("wo-edit-invoice"),
    serviceAddress: v("wo-edit-address"),
    scheduledFor: v("wo-edit-scheduled"),
    completedOn: v("wo-edit-completed"),
    assignee: v("wo-edit-assignee"),
    notes: v("wo-edit-notes"),
    status: v("wo-edit-status"),
  };
};

/** "" when the form, its fields and buttons sit inside the window (and below the sticky top bar), none cut */
const formOnScreen = () => {
  const el = document.querySelector("[data-cy='wo-edit-form']") as HTMLElement | null;
  if (!el) return "no form";
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.top > globalThis.innerHeight - 80) return `form top at ${Math.round(r.top)} of ${globalThis.innerHeight}`;
  const bar = document.querySelector("header.topbar") as HTMLElement | null;
  const barBottom = bar ? bar.getBoundingClientRect().bottom : 0;
  const first = el.querySelector("input") as HTMLElement;
  const fr = first.getBoundingClientRect();
  // the modal sits above the bar (its z-index), so the first field must be visible to a tap
  const hit = document.elementFromPoint(fr.left + 10, fr.top + fr.height / 2);
  if (hit !== first && !first.contains(hit)) return `the first field is covered (bar bottom ${Math.round(barBottom)})`;
  for (const n of el.querySelectorAll("input, select, textarea, button, label, h2")) {
    const b = (n as HTMLElement).getBoundingClientRect();
    if (b.width > 0 && (b.left < -1 || b.right > globalThis.innerWidth + 1)) {
      return `${(n as HTMLElement).dataset.cy ?? n.tagName} spills: ${Math.round(b.left)}..${Math.round(b.right)} of ${globalThis.innerWidth}`;
    }
  }
  for (const b of el.querySelectorAll("button")) {
    if (b.scrollWidth > b.clientWidth + 1) return `a button is cut: ${b.textContent}`;
  }
  return "";
};

Deno.test("REQ-1266: /work-orders → Edit on the row opens the work order's form filled with every field; Save changes customer, quote, invoice, description, address, dates, assignee, notes and status on the same record; it reopens with them; the work order page edits the same fields", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const a = await customerWithDocs(http, auth, "Ana Ruiz");
    const b = await customerWithDocs(http, auth, "Ben Cole");
    const wo = await send<WorkOrder>(http, auth, "POST", "/api/work-orders", {
      customerId: a.customer.id,
      quoteId: a.quote.id,
      invoiceId: a.invoice.id,
      description: "Replace gutters",
      serviceAddress: "1 Elm St",
      scheduledFor: "2026-12-20",
      assignee: "Crew A",
      notes: "Gate code 1234",
    });
    const second = await send<WorkOrder>(http, auth, "POST", "/api/work-orders", { description: "Mulch beds", status: "done" });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/work-orders");
    await page.locator(`${rowOf(wo.id)} [data-cy='wo-row-edit']`).waitFor({ timeout: 20_000 });
    // every row carries Edit, whole, inside its row — a done one too
    for (const id of [wo.id, second.id]) {
      expect.eq((await page.locator(`${rowOf(id)} [data-cy='wo-row-edit']`).innerText()).trim(), "Edit", "the row's button reads Edit");
      expect.eq(JSON.stringify(await layoutProblems(page, rowOf(id), ["[data-cy='wo-row-number']", "[data-cy='wo-row-edit']"])), "[]", "Edit fits its row");
    }

    await clickUntil(page, `${rowOf(wo.id)} [data-cy='wo-row-edit']`, () => page.locator(FORM).isVisible());
    expect.eq(await page.evaluate(formOnScreen), "", "the form is on screen");
    expect.eq(
      JSON.stringify(await page.evaluate(formValues)),
      JSON.stringify({
        description: "Replace gutters",
        customerId: a.customer.id,
        quoteId: a.quote.id,
        invoiceId: a.invoice.id,
        serviceAddress: "1 Elm St",
        scheduledFor: "2026-12-20",
        completedOn: "",
        assignee: "Crew A",
        notes: "Gate code 1234",
        status: "open",
      }),
      "the form is filled with everything the work order was created with",
    );
    await page.screenshot({ path: `${folder}/wo-edit-form-1280.png`, fullPage: false });

    // change every field
    await page.locator("[data-cy='wo-edit-description']").fill("Replace gutters and downspouts");
    await page.locator("[data-cy='wo-edit-customer']").selectOption(b.customer.id);
    expect.eq(await page.locator("[data-cy='wo-edit-quote']").inputValue(), "", "the old customer's quote dropped off");
    await page.locator("[data-cy='wo-edit-quote']").selectOption(b.quote.id);
    await page.locator("[data-cy='wo-edit-invoice']").selectOption(b.invoice.id);
    await page.locator("[data-cy='wo-edit-address']").fill("9 Oak Ave");
    await page.locator("[data-cy='wo-edit-scheduled']").fill("2026-12-22");
    await page.locator("[data-cy='wo-edit-completed']").fill("2026-12-23");
    await page.locator("[data-cy='wo-edit-assignee']").fill("Crew B");
    await page.locator("[data-cy='wo-edit-notes']").fill("Back gate");
    await page.locator("[data-cy='wo-edit-status']").selectOption("done");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/work-orders/${wo.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='wo-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 10_000 });
    await page.locator(`${rowOf(wo.id)} [data-cy='wo-row-description']:text-is("Replace gutters and downspouts")`).waitFor({ timeout: 10_000 });

    const all = await send<WorkOrder[]>(http, auth, "GET", "/api/work-orders");
    expect.eq(all.length, 2, "nothing was added — the same two work orders");
    const got = all.find((w) => w.id === wo.id)!;
    expect.eq(
      JSON.stringify([got.number, got.customerId, got.quoteId, got.invoiceId, got.description, got.serviceAddress, got.scheduledFor, got.completedOn, got.assignee, got.notes, got.status]),
      JSON.stringify([wo.number, b.customer.id, b.quote.id, b.invoice.id, "Replace gutters and downspouts", "9 Oak Ave", "2026-12-22", "2026-12-23", "Crew B", "Back gate", "done"]),
      "every field stored, on the same work order and number",
    );

    // reopen: kept
    await clickUntil(page, `${rowOf(wo.id)} [data-cy='wo-row-edit']`, () => page.locator(FORM).isVisible());
    const again = await page.evaluate(formValues);
    expect.eq(
      JSON.stringify([again.customerId, again.quoteId, again.invoiceId, again.description, again.completedOn, again.status]),
      JSON.stringify([b.customer.id, b.quote.id, b.invoice.id, "Replace gutters and downspouts", "2026-12-23", "done"]),
      "it reopens with what was saved",
    );
    await page.locator("[data-cy='wo-edit-cancel']").click();
    await page.locator(FORM).waitFor({ state: "detached", timeout: 5_000 });

    // the work order page edits the same fields with the same form
    await page.goto(`/wo/${wo.id}`);
    await clickUntil(page, "[data-cy='wo-edit']", () => page.locator(FORM).isVisible());
    await page.locator(`[data-cy='wo-edit-customer'] option[value='${b.customer.id}']`).waitFor({ state: "attached", timeout: 10_000 });
    expect.eq((await page.evaluate(formValues)).invoiceId, b.invoice.id, "the page's form holds the invoice link too");
    await page.locator("[data-cy='wo-edit-invoice']").selectOption("");
    await page.locator("[data-cy='wo-edit-status']").selectOption("in_progress");
    const put2 = page.waitForResponse((r) => r.url().endsWith(`/api/work-orders/${wo.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='wo-edit-save']").click();
    expect.eq((await put2).status(), 200, "the page's edit saves");
    const after = await send<WorkOrder>(http, auth, "GET", `/api/work-orders/${wo.id}`);
    expect.eq(JSON.stringify([after.invoiceId ?? null, after.status, after.quoteId]), JSON.stringify([null, "in_progress", b.quote.id]), "the invoice unlinked, the status changed, the rest kept");
  }));

Deno.test("REQ-1266: in Spanish at 390 px every work order row reads Editar and its form opens filled, on screen, whole on the phone", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    const a = await customerWithDocs(http, auth, "Ana María Gutiérrez");
    const wo = await send<WorkOrder>(http, auth, "POST", "/api/work-orders", {
      customerId: a.customer.id,
      quoteId: a.quote.id,
      invoiceId: a.invoice.id,
      description: "Cambiar canaletas y bajantes del garaje",
      serviceAddress: "1200 Calle Larga",
      scheduledFor: "2026-12-20",
      assignee: "Cuadrilla de Ana María",
      notes: "Portón trasero",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/work-orders");
    await page.locator(`${rowOf(wo.id)} [data-cy='wo-row-edit']`).waitFor({ timeout: 20_000 });
    await page.waitForTimeout(400);
    expect.eq((await page.locator(`${rowOf(wo.id)} [data-cy='wo-row-edit']`).innerText()).trim(), "Editar", "the row reads Editar");
    // the button shows on the phone without scrolling the table sideways
    const onPhone = await page.locator(`${rowOf(wo.id)} [data-cy='wo-row-edit']`).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= globalThis.innerWidth && r.width > 0;
    });
    expect(onPhone, "Editar is inside the phone's width");
    expect.eq(JSON.stringify(await layoutProblems(page, rowOf(wo.id), ["[data-cy='wo-row-number']", "[data-cy='wo-row-edit']"])), "[]", "Editar fits its row");
    await page.screenshot({ path: `${folder}/wo-list-390-es.png`, fullPage: false });

    await clickUntil(page, `${rowOf(wo.id)} [data-cy='wo-row-edit']`, () => page.locator(FORM).isVisible());
    await page.waitForTimeout(400);
    expect.eq((await page.evaluate(formValues)).description, "Cambiar canaletas y bajantes del garaje", "filled");
    const title = await page.locator(`${FORM} h2`).innerText();
    expect(title.startsWith("Editar"), `the title in Spanish: ${title}`);
    expect.eq((await page.locator("[data-cy='wo-edit-save']").innerText()).trim(), "Guardar cambios", "Save in Spanish");
    expect.eq(await page.evaluate(formOnScreen), "", "the form is on screen and whole at 390 px");
    await page.screenshot({ path: `${folder}/wo-edit-form-390-es.png`, fullPage: false });
  }));
