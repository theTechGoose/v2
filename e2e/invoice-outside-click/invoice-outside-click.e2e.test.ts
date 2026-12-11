/**
 * REQ-1218 — an invoice being written does not vanish on a click outside its
 * box. The client's sheet (12/2/2026): "When working on an invoice, if they
 * click outside of the box, the invoice disappears and they have start all
 * over again." In a real browser: with a client picked and a line priced, a
 * click on the dim area leaves the form up with everything in it and says so;
 * Cancel still discards; an untouched form still closes on that click
 * (REQ-354/732). The same on the customer's page, and for a reference typed
 * into Mark as paid.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, JSON_HEADERS, send, shows, signIn } from "../_shared/story-kit.ts";
import { pickInvoiceClient } from "../_shared/invoice-client.ts";
import { ensureService, fillInvoiceLine } from "../_shared/service-lines.ts";

type Page = StoryTools["page"];
const MODAL = "[data-cy='new-invoice-modal']";
const KEPT = "[data-cy='new-invoice-kept']";
const PRICE = "[data-cy='new-invoice-line-price-0']";

/** a deliberate single click on the dim area, well after the dialog opened */
async function clickOutside(page: Page) {
  await page.waitForTimeout(450); // past the 300 ms open grace (REQ-354)
  await page.mouse.click(4, 4);
}

/** what the form holds, read in one go */
async function formState(page: Page) {
  return await page.evaluate(
    ({ modal, price }: { modal: string; price: string }) => {
      const form = document.querySelector(modal);
      return {
        up: !!form,
        client: (form?.querySelector("input[name='customerId']") as HTMLInputElement | null)?.value ?? "",
        price: (document.querySelector(price) as HTMLInputElement | null)?.value ?? "",
      };
    },
    { modal: MODAL, price: PRICE },
  );
}

Deno.test("REQ-1218: New invoice with a client and a priced line stays up through a click outside, with nothing lost; Cancel discards; an untouched form still closes", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Outside Click" });
    const karen = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Karen Davis",
      email: "karen.davis@blackhole.postmarkapp.com",
    });
    const service = await ensureService(http, auth, "Gutter cleaning");

    await page.goto("/invoices");
    await clickUntil(page, "[data-cy='invoice-new']", () => shows(page, MODAL));

    // an untouched form: one outside click closes it, as before
    await clickOutside(page);
    await page.locator(MODAL).waitFor({ state: "detached", timeout: 5_000 });

    // written on: a client, a service, a price
    await clickUntil(page, "[data-cy='invoice-new']", () => shows(page, MODAL));
    await pickInvoiceClient(page, "Karen Davis", karen.id);
    await fillInvoiceLine(page, 0, service, "185");
    expect.eq(await shows(page, KEPT), false, "no 'still here' line before any outside click");

    await clickOutside(page);
    await page.locator(KEPT).waitFor({ timeout: 5_000 });
    const after = await formState(page);
    expect.eq(after.up, true, "the form is still up after a click outside");
    expect.eq(after.client, karen.id, "the picked client is still picked");
    expect.eq(after.price, "185", "the typed price is still there");

    // a second stray click changes nothing either
    await clickOutside(page);
    expect.eq((await formState(page)).price, "185", "still there after another click outside");

    // Cancel is the deliberate way out
    await page.locator(`${MODAL} button`, { hasText: "Cancel" }).first().click();
    await page.locator(MODAL).waitFor({ state: "detached", timeout: 5_000 });
    const list = await send<unknown[]>(http, auth, "GET", "/api/invoices");
    expect.eq(list.length, 0, "Cancel made no invoice");
  }));

Deno.test("REQ-1218: from a customer's page, with her already chosen — a typed price survives a click outside; Escape discards", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Outside Click" });
    const karen = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Karen Davis",
    });
    const service = await ensureService(http, auth, "Gutter cleaning");

    await page.goto(`/customers/${karen.id}`);
    await clickUntil(page, "[data-cy='cws-send-invoice']", () => shows(page, MODAL));
    // the page chose her: that alone is not writing
    await clickOutside(page);
    await page.locator(MODAL).waitFor({ state: "detached", timeout: 5_000 });

    await clickUntil(page, "[data-cy='cws-send-invoice']", () => shows(page, MODAL));
    await fillInvoiceLine(page, 0, service, "240");
    await clickOutside(page);
    await page.locator(KEPT).waitFor({ timeout: 5_000 });
    expect.eq((await formState(page)).price, "240", "the typed price is still there");

    await page.keyboard.press("Escape");
    await page.locator(MODAL).waitFor({ state: "detached", timeout: 5_000 });
  }));

Deno.test("REQ-1218: a reference typed into Mark as paid survives a click outside; Cancel closes", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Outside Click" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Rita Reference",
      email: "rita.reference@blackhole.postmarkapp.com",
    });
    const today = new Date().toISOString().slice(0, 10);
    const job = "Hedge trim 1218";
    const inv = await send<{ id: string }>(http, auth, "POST", "/api/invoices", {
      customerId: customer.id,
      jobName: job,
      lineItems: [{ description: job, quantity: 1, unit: "job", price: 30000 }],
      amount: 30000,
      status: "sent",
      issuedDate: today,
      dueDate: today,
    });
    const claim = await http(`/api/invoices/${inv.id}/claim-payment`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ method: "zelle", reference: "ZL-930" }),
    });
    expect.eq(claim.status, 200, "the customer's claim is in");
    await claim.body?.cancel();

    await page.goto("/invoices");
    const dialog = "[data-cy='mark-paid-dialog']";
    await clickUntil(
      page,
      `article.qcard:has-text("${job}") [data-cy='invoice-cta-claimed']`,
      () => shows(page, dialog),
    );
    const field = page.locator("[data-cy='mark-paid-reference']");
    await field.fill("CHK-1042");
    await clickOutside(page);
    await page.waitForTimeout(400);
    expect.eq(await shows(page, dialog), true, "the dialog is still up after a click outside");
    expect.eq(await field.inputValue(), "CHK-1042", "the typed reference is still there");

    await page.locator("[data-cy='mark-paid-cancel']").click();
    await page.locator(dialog).waitFor({ state: "detached", timeout: 5_000 });
  }));
