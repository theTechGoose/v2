/**
 * REQ-1230 — the client's sheet (12/2/2026): "add invoice activity, they want
 * to know if their customer viewed their email (invoice)". In a real browser:
 * the owner emails an invoice — its Activity says sent, not opened yet; the
 * customer opens the link on their own device; the owner's Activity then says
 * the customer opened it, and the bell names them. Also at 390 px.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

const LIST = "[data-cy='invoice-activity']";
const row = (kind: string) => `${LIST} [data-kind='${kind}']`;

Deno.test("REQ-1230: an emailed invoice shows 'Sent by email' and 'Not opened yet'; after the customer opens the link the owner sees 'Opened by the customer' with the time, and a notification", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Ana Torres",
      email: "ana@blackhole.postmarkapp.com",
    });
    const inv = await send<{ id: string; number: string }>(http, auth, "POST", "/api/invoices", {
      customerId: customer.id,
      status: "sent",
      jobName: "Lawn care REQ-1230",
      amount: 6500,
      dueDate: "2026-12-31",
    });
    await send(http, auth, "POST", `/api/invoices/${inv.id}/email`, {});

    await page.goto(`/invoices?open=${inv.id}`);
    await page.locator(row("sent")).first().waitFor({ timeout: 20_000 });
    expect((await page.locator(row("sent")).first().innerText()).includes("ana@blackhole.postmarkapp.com"), "sent names the address");
    await page.locator(row("not_opened")).waitFor({ timeout: 10_000 });
    expect.eq(await page.locator(row("opened")).count(), 0, "not opened yet");

    // the customer, on their own device: no DocuMonster session
    const cookies = await page.context().cookies();
    await page.context().clearCookies();
    const reported = page.waitForResponse((r) =>
      r.url().includes(`/api/invoices/${inv.id}/opened`) && r.request().method() === "POST"
    );
    await page.goto(`/i/${inv.id}`);
    expect.eq((await reported).status(), 200, "the customer's page reported the open");

    // the owner again
    await page.context().addCookies(cookies);
    await page.goto(`/invoices?open=${inv.id}`);
    await page.locator(row("opened")).waitFor({ timeout: 20_000 });
    expect.eq(await page.locator(row("not_opened")).count(), 0, "no 'not opened yet' any more");
    const text = await page.locator(row("opened")).innerText();
    expect(/Opened by the customer/.test(text), `the row says who: ${text}`);
    expect(/\d{1,2}:\d{2}/.test(text), `and when: ${text}`);
    const bell = await send<Array<{ titleKey?: string; title: string }> | { items: Array<{ titleKey?: string; title: string }> }>(
      http,
      auth,
      "GET",
      "/api/notifications?limit=20",
    );
    const rows = Array.isArray(bell) ? bell : bell.items;
    expect(
      rows.some((n) => n.titleKey === "notify.invoice.opened" && n.title.includes("Ana Torres")),
      "the bell says Ana Torres opened the invoice",
    );

    // a phone: the list fits, nothing clipped
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(LIST).scrollIntoViewIfNeeded();
    const fits = await page.evaluate((sel: string) => {
      const list = document.querySelector(sel) as HTMLElement;
      const r = list.getBoundingClientRect();
      const rowsFit = [...list.querySelectorAll("[data-kind]")].every((el) => {
        const b = el.getBoundingClientRect();
        return b.left >= r.left - 1 && b.right <= r.right + 1 && (el as HTMLElement).scrollWidth <= (el as HTMLElement).clientWidth + 1;
      });
      return r.left >= 0 && r.right <= globalThis.innerWidth + 1 && rowsFit;
    }, LIST);
    expect(fits, "the activity list fits a phone's width");
  }));
