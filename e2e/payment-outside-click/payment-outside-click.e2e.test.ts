/**
 * REQ-1218 AMENDMENT — the payment dialogs keep what was typed. In a real
 * browser: a reference typed into Record a payment (on /payments and on a
 * customer's page) and a change typed into Edit payment survive a click on
 * the dim area; an untouched dialog still closes on it; Cancel closes.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];

/** a deliberate single click on the dim area, well after the dialog opened */
async function clickOutside(page: Page) {
  await page.waitForTimeout(450); // past the 300 ms open grace (REQ-354)
  await page.mouse.click(4, 4);
  await page.waitForTimeout(250);
}
const value = (page: Page, sel: string) =>
  page.evaluate((s: string) => (document.querySelector(s) as HTMLInputElement | null)?.value ?? null, sel);

Deno.test("REQ-1218 AMENDMENT: Record a payment on /payments and on a customer's page — an untouched form closes on a click outside; a typed reference stays, with the 'still here' line; Cancel closes", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres" });
    const inv = await send<{ id: string }>(http, auth, "POST", "/api/invoices", {
      customerId: customer.id,
      status: "sent",
      jobName: "Lawn care 1218",
      amount: 6500,
      dueDate: "2026-12-31",
    });
    const MODAL = "[data-cy='payments-record-modal']";
    const REF = "[data-cy='pay-received-reference']";
    const KEPT = "[data-cy='pay-received-kept']";

    await page.goto(`/payments?record=${inv.id}`);
    await page.locator(REF).waitFor({ timeout: 20_000 });
    await clickOutside(page);
    expect.eq(await shows(page, MODAL), false, "untouched: a click outside closes it, as before");

    await page.goto(`/payments?record=${inv.id}`);
    await page.locator(REF).waitFor({ timeout: 20_000 });
    await page.locator(REF).fill("Check 1042");
    await clickOutside(page);
    expect.eq(await value(page, REF), "Check 1042", "the reference is still there after a click outside");
    expect(await shows(page, KEPT), "and the form says nothing was lost");
    await page.locator("[data-cy='pay-received-cancel']").click();
    await page.waitForTimeout(200);
    expect.eq(await shows(page, MODAL), false, "Cancel closes it");

    // the customer's page
    const SHEET = "[data-cy='cws-payment-sheet']";
    await page.goto(`/customers/${customer.id}`);
    await page.locator("[data-cy='cws-record-payment']").first().waitFor({ timeout: 20_000 });
    await clickUntil(page, "[data-cy='cws-record-payment']", () => shows(page, SHEET));
    await page.locator(`${SHEET} ${REF}`).fill("Zelle 8841");
    await clickOutside(page);
    expect.eq(await value(page, `${SHEET} ${REF}`), "Zelle 8841", "the sheet kept the reference");
    expect(await shows(page, `${SHEET} ${KEPT}`), "and says so");
  }));

Deno.test("REQ-1218 AMENDMENT: Edit payment — an unchanged dialog closes on a click outside; a changed reference stays, with the 'still here' line", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Rosa Diaz" });
    const inv = await send<{ id: string }>(http, auth, "POST", "/api/invoices", {
      customerId: customer.id,
      status: "sent",
      jobName: "Fence repair 1218",
      amount: 100000,
      dueDate: "2026-12-31",
    });
    await send(http, auth, "POST", "/api/payments", {
      invoiceId: inv.id,
      amount: 100000,
      method: "cash",
      receivedAt: new Date().toISOString(),
      reference: "wrong",
    });
    const FORM = "[data-cy='pay-edit-form']";
    const REF = "[data-cy='pay-edit-reference']";
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/payments");
    await page.locator("[data-cy='pay-card-edit']").first().waitFor({ state: "attached", timeout: 20_000 });
    const open = () =>
      clickUntil(page, "[data-cy='payment-card']", async () => {
        if (await shows(page, FORM)) return true;
        await page.locator("[data-cy='pay-card-edit']").first().click({ timeout: 1_000 }).catch(() => {});
        return await shows(page, FORM);
      });
    await open();
    await clickOutside(page);
    expect.eq(await shows(page, FORM), false, "unchanged: a click outside closes it");

    await open();
    await page.locator(REF).fill("Check 1042");
    await clickOutside(page);
    expect.eq(await value(page, REF), "Check 1042", "the change is still there after a click outside");
    expect(await shows(page, "[data-cy='pay-edit-kept']"), "and the dialog says nothing was lost");
  }));
