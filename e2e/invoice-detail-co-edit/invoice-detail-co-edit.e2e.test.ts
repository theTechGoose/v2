/**
 * REQ-1264 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a change order listed in
 * the invoice detail is edited there. In a real browser: a pending change
 * order's row shows Edit; the form starts on its words and amount; an empty
 * amount is stopped in words; Save changes the same change order and it is
 * back with the customer for approval; an untouched Save sends nothing; a
 * change order the customer approved shows no Edit and says why; at 390 px
 * in Spanish the row and the form fit.
 */
import { story } from "#shots";
import { JSON_HEADERS, layoutProblems, send, signIn } from "../_shared/story-kit.ts";

const LIST = "[data-cy='invoice-detail-change-orders']";
const rowOf = (id: string) => `${LIST} [data-cy='invoice-detail-co-row'][data-id='${id}']`;
// deno-lint-ignore no-explicit-any
type Rec = Record<string, any>;
type Http = Parameters<typeof send>[0];
type Auth = Parameters<typeof send>[1];

const invoice = (http: Http, auth: Auth, customerId: string, job: string) =>
  send<Rec>(http, auth, "POST", "/api/invoices", {
    customerId,
    status: "sent",
    jobName: job,
    amount: 100000,
    issuedDate: "2026-12-01",
    lineItems: [{ description: job, quantity: 1, unit: "ea", price: 100000 }],
    dueDate: "2027-01-31",
  });
const changeOrder = (http: Http, auth: Auth, invoiceId: string, description: string, cents: number) =>
  send<Rec>(http, auth, "POST", `/api/invoices/${invoiceId}/change-orders`, { description, deltaAmountCents: cents });

Deno.test("REQ-1264: a pending change order in the invoice detail shows Edit — the form starts on its words and amount, an empty amount is stopped, Save changes the same change order and it waits for the customer again; an approved one has no Edit and says why", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ana = await send<Rec>(http, auth, "POST", "/api/customers", { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" });
    const inv = await invoice(http, auth, ana.id, "Fence REQ-1264");
    const signed = await changeOrder(http, auth, inv.id, "Taller posts", 20000);
    // Ana approves that one at her own link (no session)
    await send<Rec>(http, JSON_HEADERS, "POST", `/api/change-orders/${signed.id}/approve`, { name: "Ana Torres" });
    const open = await changeOrder(http, auth, inv.id, "Extra gate", 15000);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/invoices?open=${inv.id}`);
    await page.locator(rowOf(open.id)).waitFor({ timeout: 20_000 });
    const facts = await page.evaluate(({ a, b }) => {
      const q = (sel: string) => document.querySelector(sel);
      return {
        openEdit: q(`${a} [data-cy='invoice-detail-co-edit']`)?.textContent?.trim() ?? null,
        openLocked: !!q(`${a} [data-cy='invoice-detail-co-locked']`),
        signedEdit: !!q(`${b} [data-cy='invoice-detail-co-edit']`),
        signedLocked: q(`${b} [data-cy='invoice-detail-co-locked']`)?.textContent?.trim() ?? null,
      };
    }, { a: rowOf(open.id), b: rowOf(signed.id) });
    // REQ-1273: the panel offers "View as customer" once, not twice
    const views = await page.evaluate(() =>
      [...document.querySelectorAll("[data-cy='invoice-detail'] a, [data-cy='invoice-detail'] button")].filter((e) => {
        const r = (e as HTMLElement).getBoundingClientRect();
        return r.width > 0 && (e.textContent ?? "").trim() === "View as customer";
      }).length
    );
    expect.eq(views, 1, "REQ-1273: one View as customer in the invoice detail");
    expect.eq(facts.openEdit, "Edit", "the pending change order's row reads Edit");
    expect(!facts.openLocked, "and is not marked locked");
    expect(!facts.signedEdit, "the approved change order has no Edit");
    expect.eq(facts.signedLocked, "Approved by the customer — it can't be changed", "and says why");

    await page.locator(`${rowOf(open.id)} [data-cy='invoice-detail-co-edit']`).click();
    const form = `${rowOf(open.id)} [data-cy='invoice-detail-co-form']`;
    await page.locator(form).waitFor({ timeout: 5_000 });
    expect.eq(await page.locator("[data-cy='invoice-detail-co-desc']").inputValue(), "Extra gate", "the form starts on its words");
    expect.eq(Number(await page.locator("[data-cy='invoice-detail-co-amount']").inputValue()), 150, "and its amount");

    // an untouched Save closes the form and sends nothing
    let puts = 0;
    const count = (r: { url(): string; method(): string }) => {
      if (r.method() === "PUT" && r.url().includes("/change-orders/")) puts++;
    };
    page.on("request", count);
    await page.locator("[data-cy='invoice-detail-co-save']").click();
    await page.locator(form).waitFor({ state: "detached", timeout: 5_000 });
    expect.eq(puts, 0, "nothing changed: nothing was sent");
    page.off("request", count);

    await page.locator(`${rowOf(open.id)} [data-cy='invoice-detail-co-edit']`).click();
    await page.locator("[data-cy='invoice-detail-co-amount']").fill("");
    await page.locator("[data-cy='invoice-detail-co-save']").click();
    await page.locator("[data-cy='invoice-detail-co-error']").waitFor({ timeout: 5_000 });
    expect.eq(await page.locator("[data-cy='invoice-detail-co-error']").innerText(), "Add a description and amount.", "an empty amount is stopped in words");

    await page.locator("[data-cy='invoice-detail-co-desc']").fill("Extra gate and latch");
    await page.locator("[data-cy='invoice-detail-co-amount']").fill("1175.5");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/invoices/${inv.id}/change-orders/${open.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='invoice-detail-co-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator(form).waitFor({ state: "detached", timeout: 10_000 });
    await page.waitForFunction(
      (sel) => (document.querySelector(`${sel} [data-cy='invoice-detail-co-text']`)?.textContent ?? "").includes("latch"),
      rowOf(open.id),
      { timeout: 10_000 },
    );
    const after = await page.evaluate((sel) => ({
      text: document.querySelector(`${sel} [data-cy='invoice-detail-co-text']`)?.textContent?.trim(),
      delta: document.querySelector(`${sel} [data-cy='invoice-detail-co-delta']`)?.textContent?.trim(),
      status: (document.querySelector(sel) as HTMLElement | null)?.dataset.status,
      said: document.querySelector(`${sel} [data-cy='invoice-detail-co-saved']`)?.textContent?.trim() ?? "",
    }), rowOf(open.id));
    expect.eq(`${after.text} / ${after.delta} / ${after.status}`, "Extra gate and latch / +$1,175.50 / pending", "the row shows the edit, pending");
    expect(/pending/i.test(after.said), `the row says it is back with the customer (${after.said})`);
    const list = await send<Rec[]>(http, auth, "GET", `/api/invoices/${inv.id}/change-orders`);
    const rec = list.find((c) => c.id === open.id)!;
    expect.eq(`${rec.description}/${rec.deltaAmountCents}/${rec.status}`, "Extra gate and latch/117550/pending", "the same change order holds the edit");
    expect.eq(list.length, 2, "no change order was added");
    const live = await send<Rec>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(live.amount, 120000, "the invoice's total is the approved one only — a pending change order does not move it");
  }));

Deno.test("REQ-1264: at 390 px in Spanish the change order's row reads Editar and fits, and so does its form", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await send<Rec>(http, auth, "POST", "/api/customers", { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" });
    const inv = await invoice(http, auth, ana.id, "Cerca REQ-1264");
    const open = await changeOrder(http, auth, inv.id, "Portón adicional con herrajes galvanizados y pintura", 115000);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/invoices?open=${inv.id}`);
    const edit = `${rowOf(open.id)} [data-cy='invoice-detail-co-edit']`;
    await page.locator(edit).waitFor({ timeout: 20_000 });
    await page.locator(edit).scrollIntoViewIfNeeded();
    expect.eq(await page.locator(edit).innerText(), "Editar", "the control reads Editar");
    expect.eq(
      (await layoutProblems(page, rowOf(open.id), ["[data-cy='invoice-detail-co-text']", "[data-cy='invoice-detail-co-delta']", "[data-cy='invoice-detail-co-edit']"])).join("; "),
      "",
      "the row's words, amount and Editar fit at 390 px",
    );
    await page.locator(edit).click();
    await page.locator("[data-cy='invoice-detail-co-form']").waitFor({ timeout: 5_000 });
    expect.eq(
      (await layoutProblems(page, "[data-cy='invoice-detail-co-form']", ["[data-cy='invoice-detail-co-desc']", "[data-cy='invoice-detail-co-amount']", "[data-cy='invoice-detail-co-save']", "[data-cy='invoice-detail-co-cancel']"])).join("; "),
      "",
      "the form fits at 390 px",
    );
    const words = await page.locator("[data-cy='invoice-detail-co-form']").innerText();
    for (const w of ["Qué cambió", "Monto ($, con menos para un crédito)", "Al guardar vuelve al cliente para su aprobación.", "Guardar", "Cancelar"]) {
      expect(words.includes(w), `the form says "${w}"`);
    }
  }));
