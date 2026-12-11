/**
 * REQ-1262 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — in a real browser, Edit
 * invoice changes every field the invoice was made with: the customer (the
 * bill-to follows), the service address and dates, a line's quantity, the
 * discount and its reason, the tax, the issue date, the terms and the due
 * date, the payment instructions; a sent invoice's change waits and its
 * publish puts the new due date on the customer's page; a scheduled
 * invoice's send date moves. The form fits a 390 px phone, in Spanish too.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

const FORM = "[data-cy='invoice-edit-form']";
const cy = (name: string) => `[data-cy='${name}']`;
// deno-lint-ignore no-explicit-any
type Inv = Record<string, any>;
type Http = Parameters<typeof send>[0];
type Auth = Parameters<typeof send>[1];

const mk = (http: Http, auth: Auth, customerId: string, job: string, status: string, extra: Record<string, unknown> = {}) =>
  send<Inv>(http, auth, "POST", "/api/invoices", {
    customerId,
    status,
    jobName: job,
    amount: 8000,
    lineItems: [{ description: "Mowing", quantity: 1, unit: "ea", price: 8000 }],
    dueDate: "2027-01-31",
    ...extra,
  });

/** "" when every field of the edit form sits inside the form and the form inside the window */
const formFits = () => {
  const form = document.querySelector("[data-cy='invoice-edit-form']") as HTMLElement | null;
  if (!form) return "no form";
  const fr = form.getBoundingClientRect();
  if (fr.left < -1 || fr.right > globalThis.innerWidth + 1) return `the form spills: ${Math.round(fr.left)}..${Math.round(fr.right)} of ${globalThis.innerWidth}`;
  for (const el of form.querySelectorAll("input, select, textarea, button")) {
    const r = (el as HTMLElement).getBoundingClientRect();
    if (r.width === 0) continue;
    if (r.left < fr.left - 1 || r.right > fr.right + 1) {
      return `${(el as HTMLElement).getAttribute("data-cy") ?? el.tagName} spills: ${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(fr.left)}..${Math.round(fr.right)}`;
    }
  }
  if (document.documentElement.scrollWidth > globalThis.innerWidth + 1) return `the page scrolls sideways: ${document.documentElement.scrollWidth} of ${globalThis.innerWidth}`;
  return "";
};

Deno.test("REQ-1262: Edit invoice changes every field of a draft — customer and bill-to, service address and dates, quantity, discount, tax, issue date, terms, due date, payment instructions — and the total follows", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" });
    const luis = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Luis Vega",
      email: "luis@blackhole.postmarkapp.com",
      address: "4 Ash Ave, Austin, TX 78701",
    });
    const inv = await mk(http, auth, ana.id, "Lawn care REQ-1262", "draft");

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/invoices?open=${inv.id}&edit=1`);
    await page.locator(FORM).waitFor({ timeout: 20_000 });
    // the form starts from the invoice
    expect.eq(await page.locator(cy("invoice-edit-client")).getAttribute("data-value"), ana.id, "the customer shown is the invoice's");
    expect.eq(await page.locator(cy("invoice-edit-bill-name")).inputValue(), "Ana Torres", "bill-to starts as Ana");
    expect.eq(await page.locator(cy("invoice-edit-due")).inputValue(), "2027-01-31", "the due date on file");
    expect.eq(await page.locator(cy("invoice-edit-line-qty-0")).inputValue(), "1", "the quantity is a field");

    // move it to Luis: bill-to follows his card
    const box = page.locator(`${cy("invoice-edit-client")} ${cy("search-select-input")}`);
    await box.click();
    await box.fill("Luis");
    await page.locator(`${cy("invoice-edit-client")} ${cy("search-select-option")}`).filter({ hasText: "Luis Vega" }).first().click();
    await page.waitForFunction(
      (id) => document.querySelector("[data-cy='invoice-edit-client']")?.getAttribute("data-value") === id,
      luis.id,
      { timeout: 5_000 },
    );
    expect.eq(await page.locator(cy("invoice-edit-bill-name")).inputValue(), "Luis Vega", "bill-to follows the picked customer");
    expect.eq(await page.locator(cy("invoice-edit-bill-address")).inputValue(), "4 Ash Ave, Austin, TX 78701", "with his address");
    await page.locator(cy("invoice-edit-bill-business")).fill("Vega LLC");

    await page.locator(cy("invoice-edit-service-address")).fill("12 Pine Rd");
    await page.locator(cy("invoice-edit-service-from")).fill("2026-12-02");
    await page.locator(cy("invoice-edit-service-to")).fill("2026-12-04");
    await page.locator(cy("invoice-edit-line-qty-0")).fill("3");
    await page.locator(cy("invoice-edit-line-price-0")).fill("40");
    await page.locator(cy("invoice-edit-discount")).fill("20");
    await page.locator(cy("invoice-edit-discount-reason")).fill("Loyal customer");
    await page.locator(cy("invoice-edit-tax")).fill("10");
    // 3 × $40 = $120, − $20 = $100, + 10 % = $110
    expect.eq(await page.locator(cy("invoice-edit-subtotal")).innerText(), "$120.00", "the subtotal follows quantity × price");
    expect.eq(await page.locator(cy("invoice-edit-tax-cents")).innerText(), "$10.00", "the tax follows the rate");
    expect.eq(await page.locator(cy("invoice-edit-total")).innerText(), "$110.00", "the total follows the discount and the tax");
    expect.eq(await page.locator(cy("invoice-edit-amount")).inputValue(), "110.00", "and so does the amount");

    await page.locator(cy("invoice-edit-issued")).fill("2026-12-06");
    await page.locator(cy("invoice-edit-terms")).selectOption("30");
    expect.eq(await page.locator(cy("invoice-edit-due")).inputValue(), "2027-01-05", "Net 30 counts the due date from the issue date");
    await page.locator(cy("invoice-edit-payment-instructions")).fill("Check to Alex Owner");

    // a wrong value is stopped with its own words, nothing is sent
    await page.locator(cy("invoice-edit-due")).fill("2026-12-01");
    await page.locator(cy("invoice-edit-save")).click();
    await page.locator(cy("invoice-edit-error")).waitFor({ timeout: 5_000 });
    expect(/before the issue date/.test(await page.locator(cy("invoice-edit-error")).innerText()), "a due date before the issue date is refused in words");
    await page.locator(cy("invoice-edit-terms")).selectOption("30");

    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/invoices/${inv.id}`) && r.request().method() === "PUT");
    await page.locator(cy("invoice-edit-save")).click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 15_000 });

    const after = await send<Inv>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(after.customerId, luis.id, "the invoice now bills Luis");
    expect.eq(after.billTo?.name, "Luis Vega", "bill-to name");
    expect.eq(after.billTo?.businessName, "Vega LLC", "bill-to business");
    expect.eq(after.serviceAddress, "12 Pine Rd", "service address");
    expect.eq(`${after.serviceDateFrom}..${after.serviceDateTo}`, "2026-12-02..2026-12-04", "service dates");
    expect.eq(after.lineItems?.[0]?.quantity, 3, "the line's quantity");
    expect.eq(after.lineItems?.[0]?.price, 4000, "the line's price");
    expect.eq(`${after.subtotalCents}/${after.discountCents}/${after.taxRateBp}/${after.taxCents}/${after.amount}`, "12000/2000/1000/1000/11000", "subtotal / discount / tax rate / tax / total");
    expect.eq(after.discountReason, "Loyal customer", "the discount's reason");
    expect.eq(`${after.issuedDate} ${after.netDays} ${after.dueDate}`, "2026-12-06 30 2027-01-05", "issue date, terms, due date");
    expect.eq(after.paymentInstructions, "Check to Alex Owner", "payment instructions");

    // open Edit again: the form shows what was saved (nothing snaps back)
    await page.goto(`/invoices?open=${inv.id}&edit=1`);
    await page.locator(FORM).waitFor({ timeout: 20_000 });
    expect.eq(await page.locator(cy("invoice-edit-client")).getAttribute("data-value"), luis.id, "reopened: the customer is Luis");
    expect.eq(await page.locator(cy("invoice-edit-discount")).inputValue(), "20.00", "reopened: the discount");
    expect.eq(await page.locator(cy("invoice-edit-tax")).inputValue(), "10", "reopened: the tax rate");
    expect.eq(await page.locator(cy("invoice-edit-terms")).inputValue(), "30", "reopened: the terms");
    // the discount can be taken off again
    await page.locator(cy("invoice-edit-discount")).fill("");
    expect.eq(await page.locator(cy("invoice-edit-total")).innerText(), "$132.00", "no discount: $120 + 10 %");
    const saved2 = page.waitForResponse((r) => r.url().endsWith(`/api/invoices/${inv.id}`) && r.request().method() === "PUT");
    await page.locator(cy("invoice-edit-save")).click();
    expect.eq((await saved2).status(), 200, "removing the discount saves");
    const noDisc = await send<Inv>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(`${noDisc.discountCents}/${noDisc.amount}`, "0/13200", "the discount is gone and the total is $132");
  }));

Deno.test("REQ-1262: a sent invoice's new due date waits and its publish puts it on the customer's page; a scheduled invoice's send date moves; the whole form fits a 390 px phone in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" });
    const sent = await mk(http, auth, ana.id, "Jardinería REQ-1262", "sent");
    const sched = await mk(http, auth, ana.id, "Programada REQ-1262", "scheduled", {
      scheduledFor: "2027-01-10",
      amount: 359000,
      lineItems: [{ description: "Techo", quantity: 1, unit: "ea", price: 359000 }],
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/invoices?open=${sent.id}&edit=1`);
    await page.locator(FORM).waitFor({ timeout: 20_000 });
    expect.eq(await page.evaluate(formFits), "", "every field of the form fits a 390 px phone");
    // (section titles are upper-cased by their style: compare without case)
    const labels = (await page.locator(FORM).innerText()).toLowerCase();
    for (const word of ["Cliente", "Facturar a", "Dirección del servicio", "Descuento", "Impuesto", "Fecha de emisión", "Instrucciones de pago"]) {
      expect(labels.includes(word.toLowerCase()), `the form says "${word}"`);
    }
    expect(await page.locator(cy("invoice-edit-send-on")).count() === 0, "a sent invoice has no send date to move");

    await page.locator(cy("invoice-edit-terms")).selectOption("custom");
    await page.locator(cy("invoice-edit-due")).fill("2027-02-15");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/invoices/${sent.id}`) && r.request().method() === "PUT");
    await page.locator(cy("invoice-edit-save")).click();
    expect.eq((await saved).status(), 200, "the new due date is accepted");
    await page.locator("[data-cy='invoice-pending-revision']").waitFor({ timeout: 15_000 });
    const waiting = await send<Inv>(http, {}, "GET", `/api/invoices/${sent.id}/public`);
    expect.eq(waiting.dueDate, "2027-01-31", "the customer's page still shows the published due date");
    const published = page.waitForResponse((r) => r.url().endsWith(`/api/invoices/${sent.id}/publish`) && r.request().method() === "POST");
    await page.locator("[data-cy='invoice-publish-quiet']").click();
    expect.eq((await published).status(), 200, "the change is published");
    await page.locator("[data-cy='invoice-pending-revision']").waitFor({ state: "detached", timeout: 15_000 });
    const pub = await send<Inv>(http, {}, "GET", `/api/invoices/${sent.id}/public`);
    expect.eq(pub.dueDate, "2027-02-15", "the customer's page shows the new due date");

    // a scheduled invoice: the send date is in the form and moves
    await page.goto(`/invoices?open=${sched.id}&edit=1`);
    await page.locator(cy("invoice-edit-send-on")).waitFor({ timeout: 20_000 });
    expect.eq(await page.locator(cy("invoice-edit-send-on")).inputValue(), "2027-01-10", "the send date on file");
    // REQ-1262 REVISION: amounts in the form's totals carry their thousands separator
    expect.eq(await page.locator(cy("invoice-edit-total")).innerText(), "$3,590.00", "the total reads $3,590.00");
    expect.eq(await page.locator(cy("invoice-edit-subtotal")).innerText(), "$3,590.00", "and so does the subtotal");
    await page.locator(cy("invoice-edit-send-on")).fill("2027-01-17");
    const savedSched = page.waitForResponse((r) => r.url().endsWith(`/api/invoices/${sched.id}`) && r.request().method() === "PUT");
    await page.locator(cy("invoice-edit-save")).click();
    expect.eq((await savedSched).status(), 200, "the send date saves");
    const moved = await send<Inv>(http, auth, "GET", `/api/invoices/${sched.id}`);
    expect.eq(String(moved.scheduledFor).slice(0, 10), "2027-01-17", "the invoice is now scheduled for the new day");
  }));
