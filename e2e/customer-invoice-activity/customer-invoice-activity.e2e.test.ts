/**
 * REQ-1242 — Raphael, 2026-12-11: "i want to be able to see the events in
 * customer view -> invoices". In a real browser: the owner emails an invoice;
 * on the customer's page, Invoices, the invoice's row says "Not opened yet"
 * and "Activity (2)" opens the list (sent, not opened yet); the customer opens
 * the link on their own device; the row then says "Opened by the customer"
 * with the time. A draft shows no line. Also at 390 px.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

Deno.test("REQ-1242: on a customer's page the Invoices list says 'Not opened yet' under an emailed invoice, 'Activity (2)' opens the list; after the customer opens the link it says 'Opened by the customer' with the time; fits a phone", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Ana Torres",
      email: "ana@blackhole.postmarkapp.com",
    });
    const invoice = (status: string, jobName: string) =>
      send<{ id: string; number: string }>(http, auth, "POST", "/api/invoices", {
        customerId: customer.id,
        status,
        jobName,
        amount: 6500,
        dueDate: "2026-12-31",
      });
    const inv = await invoice("sent", "Lawn care REQ-1242");
    const draft = await invoice("draft", "Draft REQ-1242");
    await send(http, auth, "POST", `/api/invoices/${inv.id}/email`, {});

    const TABLE = "[data-cy='cws-invoices']";
    const act = `${TABLE} [data-cy='cws-invoice-activity'][data-id='${inv.id}']`;
    const kind = (k: string) => `${act} [data-kind='${k}']`;
    const toggle = `${act} [data-cy='cws-invoice-activity-toggle']`;

    await page.goto(`/customers/${customer.id}?tab=invoices`);
    await page.locator(`${TABLE} [data-cy='cws-invoice-row'][data-id='${inv.id}']`).waitFor({ timeout: 20_000 });
    await page.locator(act).waitFor({ timeout: 10_000 });

    // closed: the headline only
    expect.eq(await page.locator(`${act} [data-kind]`).count(), 1, "closed, one line: the headline");
    expect.eq((await page.locator(kind("not_opened")).innerText()).split("\n")[0].trim(), "Not opened yet", "the headline");
    expect.eq((await page.locator(toggle).innerText()).trim(), "Activity (2)", "the button counts the events");
    expect.eq(await page.locator(toggle).getAttribute("aria-expanded"), "false", "closed");
    expect.eq(
      await page.locator(`${TABLE} [data-cy='cws-invoice-activity'][data-id='${draft.id}']`).count(),
      0,
      "a draft nothing happened on has no line",
    );

    // open: the whole list, in the invoice screen's words, oldest first
    await page.locator(toggle).click();
    await page.locator(kind("sent")).waitFor({ timeout: 10_000 });
    expect.eq(await page.locator(toggle).getAttribute("aria-expanded"), "true", "open");
    const kinds = await page.locator(`${act} [data-kind]`).evaluateAll((els: Element[]) => els.map((e) => e.getAttribute("data-kind")));
    expect.eq(kinds.join(","), "sent,not_opened", "the whole list, oldest first");
    expect(
      (await page.locator(kind("sent")).innerText()).includes("Sent by email to ana@blackhole.postmarkapp.com"),
      "sent names the address",
    );
    await page.locator(toggle).click();
    expect.eq(await page.locator(`${act} [data-kind]`).count(), 1, "closed again");

    // the customer, on their own device: no DocuMonster session
    const cookies = await page.context().cookies();
    await page.context().clearCookies();
    const reported = page.waitForResponse((r) =>
      r.url().includes(`/api/invoices/${inv.id}/opened`) && r.request().method() === "POST"
    );
    await page.goto(`/i/${inv.id}`);
    expect.eq((await reported).status(), 200, "the customer's page reported the open");

    // the owner again, on her page
    await page.context().addCookies(cookies);
    await page.goto(`/customers/${customer.id}?tab=invoices`);
    await page.locator(kind("opened")).waitFor({ timeout: 20_000 });
    const text = await page.locator(kind("opened")).innerText();
    expect(/Opened by the customer/.test(text), `the headline says who: ${text}`);
    expect(/\d{1,2}:\d{2}/.test(text), `and when: ${text}`);
    expect.eq(await page.locator(kind("not_opened")).count(), 0, "no 'not opened yet' any more");
    expect.eq((await page.locator(toggle).innerText()).trim(), "Activity (2)", "sent and opened");

    // a phone: the invoice is a block — its buttons and its events sit inside the card, nothing cut off
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(toggle).click();
    await page.locator(kind("sent")).waitFor({ timeout: 10_000 });
    await page.locator(act).scrollIntoViewIfNeeded();
    const phone = await page.evaluate(({ sel, id }: { sel: string; id: string }) => {
      const box = document.querySelector(sel) as HTMLElement;
      const card = box.closest(".cws-card") as HTMLElement;
      const c = card.getBoundingClientRect();
      const within = (el: Element) => {
        const b = el.getBoundingClientRect();
        return b.width > 0 && b.left >= c.left - 1 && b.right <= c.right + 1;
      };
      const row = document.querySelector(`[data-cy='cws-invoices'] [data-cy='cws-invoice-row'][data-id='${id}']`) as HTMLElement;
      return {
        card: c.right <= globalThis.innerWidth + 1,
        events: [...box.querySelectorAll("[data-kind], [data-cy='cws-invoice-activity-toggle']")].every(within),
        buttons: [...row.querySelectorAll("button, a")].every(within),
        figures: [...row.querySelectorAll("td")].filter((td) => getComputedStyle(td).display !== "none").every(within),
        labels: ["cws-c-due", "cws-c-total", "cws-c-balance"].map((cls) =>
          getComputedStyle(row.querySelector(`td.${cls}`) as Element, "::before").content.replace(/"/g, "")
        ).join("|"),
      };
    }, { sel: act, id: inv.id });
    expect(phone.card, "the card fits the phone");
    expect(phone.events, "the events fit inside the card");
    expect(phone.buttons, "Remind and Mark paid are inside the card, not cut off");
    expect(phone.figures, "every figure of the invoice is inside the card");
    expect.eq(phone.labels, "Due|Total|Balance", "each figure is named, the table head being gone");
  }));
