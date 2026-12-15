/**
 * REQ-1282 — Raphael, 2026-12-15: "square still does not have the config for the adding of the
 * merchant credit card charge."
 *
 * On the in-process fake Square (a fake token; real Square is never called): the owner connects
 * Square and turns the card fee on at 3% on the Square tab; the public invoice's card button
 * stops promising the invoice amount and opens the pay page; there the customer enters a (fake)
 * CREDIT card, sees the invoice balance, "Card fee (3%)" and the total before anything is
 * charged, pays, and lands paid; the owner's /payments shows the payment with its fee line and
 * the invoice is paid at its own amount; a (fake) DEBIT card shows no fee and is charged the
 * balance. The Settings card and the pay page are looked at 1280 and 390 px.
 */
import { story } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

async function mkInvoice(
  http: Parameters<typeof send>[0],
  auth: Record<string, string>,
  amount: number,
) {
  const customer = await send<{ id: string }>(
    http,
    auth,
    "POST",
    "/api/customers",
    {
      name: "Ana Torres",
      email: "ana@blackhole.postmarkapp.com",
    },
  );
  return await send<{ id: string; number: string }>(
    http,
    auth,
    "POST",
    "/api/invoices",
    {
      customerId: customer.id,
      status: "sent",
      jobName: "Lawn care",
      amount,
      issuedDate: "2026-12-01",
      dueDate: "2026-12-31",
    },
  );
}

/** no element of the page overflows the viewport sideways */
async function noSideways(page: Parameters<typeof shows>[0]) {
  return await page.evaluate(() =>
    document.documentElement.scrollWidth <= globalThis.innerWidth + 1
  );
}

/** the fake Square card form: holder, number, expiry, CVC */
async function fillCard(page: Parameters<typeof shows>[0], number: string) {
  await page.locator("[data-cy='card-holder']").fill("Ana Torres");
  await page.locator("[data-cy='card-number']").fill(number);
  await page.locator("[data-cy='card-expiry']").fill("1234");
  await page.locator("[data-cy='card-cvc']").fill("123");
}

Deno.test("REQ-1282 the owner turns the card fee on at 3% on the Square tab; a credit card pays balance + fee on the business's Square with the breakdown shown first; the owner sees the fee line and the invoice paid; a debit card pays no fee", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth, cookie } = await signIn(http, page, baseUrl, {
      name: "Alex Owner",
    });
    await send(http, auth, "PUT", "/api/profile/identity", {
      businessName: "A2Z Landscape",
      acceptedPaymentMethods: {
        venmo: { enabled: true, handle: "@a2z-landscape" },
        zelle: { enabled: true, handle: "pay@a2z.test" },
        check: { enabled: true },
      },
    });
    await send(http, auth, "PUT", "/api/me/square", {
      accessToken: "EAAAfake_acme",
      locationId: "",
    });

    // 1. Settings: the card fee on the Square tab — off, then on at 3%
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/settings#card-payments");
    await page.locator("[data-cy='card-tab-square']").waitFor({
      timeout: 15_000,
    });
    await clickUntil(
      page,
      "[data-cy='card-tab-square']",
      () => shows(page, "[data-cy='card-fee-toggle']"),
    );
    expect.eq(
      await page.locator("[data-cy='card-fee']").getAttribute("data-provider"),
      "square",
      "the Square tab's own card-fee section",
    );
    expect.eq(
      await page.locator("[data-cy='card-fee-toggle']").isChecked(),
      false,
      "off by default",
    );
    await expect.see("never to debit or prepaid cards");
    await expect.see("your state's surcharge rules");
    await expect.see("Applies to card payments taken with Square.");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/me/square/fee") && r.request().method() === "PUT"
    );
    await clickUntil(
      page,
      "[data-cy='card-fee-toggle']",
      () => shows(page, "[data-cy='card-fee-percent']"),
    );
    expect.eq((await saved).status(), 200, "the setting is saved");
    expect.eq(
      await page.locator("[data-cy='card-fee-percent']").inputValue(),
      "3",
      "turned on, it starts at 3%",
    );
    await expect.see("a credit card pays $103.00");
    expect.eq(
      await page.locator("[data-cy='card-fee-app-id']").count(),
      0,
      "the token said which application it belongs to: nothing more to enter",
    );
    // more than 3% is refused, in words
    await page.locator("[data-cy='card-fee-percent']").fill("3.5");
    await page.locator("[data-cy='card-fee-save']").click();
    await page.locator("[data-cy='card-fee-error']").waitFor({
      timeout: 5_000,
    });
    await expect.see("at most 3%");
    await page.locator("[data-cy='card-fee-percent']").fill("3");
    const resaved = page.waitForResponse((r) =>
      r.url().endsWith("/api/me/square/fee") && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='card-fee-save']").click();
    expect.eq((await resaved).status(), 200, "3% saved again");
    await page.locator("[data-cy='card-fee-saved']").waitFor({
      timeout: 5_000,
    });
    const fee = await send<
      { enabled: boolean; percentTenths: number; applicationId: string | null }
    >(http, auth, "GET", "/api/me/square/fee");
    expect.eq(
      JSON.stringify([fee.enabled, fee.percentTenths, !!fee.applicationId]),
      "[true,30,true]",
      "stored: on at 3%, with the application id read from the token",
    );
    await page.locator("[data-cy='card-fee']").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/settings-square-fee-1280.png`,
      fullPage: false,
    });
    expect(
      await noSideways(page),
      "Settings at 1280: nothing runs off the side",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings#card-payments");
    await page.locator("[data-cy='card-tab-square']").waitFor({
      timeout: 15_000,
    });
    await clickUntil(
      page,
      "[data-cy='card-tab-square']",
      () => shows(page, "[data-cy='card-fee-percent']"),
    );
    await page.locator("[data-cy='card-fee']").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/settings-square-fee-390.png`,
      fullPage: false,
    });
    expect(
      await noSideways(page),
      "Settings at 390: nothing runs off the side",
    );
    await page.setViewportSize({ width: 1280, height: 900 });

    // 2. the public invoice: the card button does not promise $65.00, and opens the pay page
    const inv = await mkInvoice(http, auth, 6500);
    await page.context().clearCookies();
    await page.goto(`/i/${inv.id}`);
    const btn = page.locator("[data-cy='pay-by-card']");
    await btn.waitFor({ timeout: 15_000 });
    const button = await page.evaluate(() => {
      const b = document.querySelector("[data-cy='pay-by-card']");
      return {
        text: b?.textContent?.trim(),
        tag: b?.tagName,
        href: b?.getAttribute("href"),
        note: document.querySelector("[data-cy='pay-by-card-note']")
          ?.textContent?.includes("3% card fee"),
      };
    });
    expect.eq(
      JSON.stringify(button),
      JSON.stringify({
        text: "Pay by card",
        tag: "A",
        href: `/i/${inv.id}/pay`,
        note: true,
      }),
      "no lower amount promised; the link to the pay page; the note names the fee",
    );

    // 3. the pay page: the plain note, then a CREDIT card is quoted before it is charged
    await page.goto(`/i/${inv.id}/pay`);
    await page.locator("[data-cy='card-pay'][data-provider='square']").waitFor({
      timeout: 15_000,
    });
    await page.locator("[data-cy='card-fee-intro']").waitFor({
      timeout: 15_000,
    });
    await expect.see(
      "Credit cards add a 3% card fee. Debit and prepaid cards have no fee.",
    );
    await expect.see("Paying by Check, Venmo or Zelle instead has no fee.");
    await expect.see("Nothing is charged until you confirm the total.");
    await expect.see("Secured by Square.");
    expect.eq(
      (await page.locator("[data-cy='card-pay-submit']").textContent())?.trim(),
      "Continue",
      "the button does not promise $65.00 before the card is known",
    );
    await page.screenshot({
      path: `${folder}/pay-square-form-1280.png`,
      fullPage: true,
    });
    await fillCard(page, "4242424242424242");
    const quoted = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${inv.id}/square/card/quote`) &&
      r.request().method() === "POST"
    );
    await clickUntil(
      page,
      "[data-cy='card-pay-submit']",
      () => shows(page, "[data-cy='card-fee-breakdown']"),
    );
    expect.eq((await quoted).status(), 200, "the card was checked");
    const credit = await page.evaluate(() => ({
      card: document.querySelector("[data-cy='card-fee-card']")?.textContent
        ?.trim(),
      balance: document.querySelector("[data-cy='card-fee-balance']")
        ?.textContent?.trim(),
      line: document.querySelector("[data-cy='card-fee-line']")?.textContent
        ?.trim(),
      total: document.querySelector("[data-cy='card-fee-total']")?.textContent
        ?.trim(),
      confirm: document.querySelector("[data-cy='card-fee-confirm']")
        ?.textContent?.trim(),
      funding: document.querySelector("[data-cy='card-fee-breakdown']")
        ?.getAttribute("data-funding"),
    }));
    expect.eq(
      JSON.stringify(credit),
      JSON.stringify({
        card: "Credit card ending 4242 — card fee $1.95",
        balance: "$65.00",
        line: "Card fee (3%)$1.95",
        total: "$66.95",
        confirm: "Pay $66.95",
        funding: "credit",
      }),
      "balance, fee and total for THIS card",
    );
    // quoted, not charged: the invoice is still open and no payment is recorded
    const open = await send<{ status: string; paidCents: number }>(
      http,
      auth,
      "GET",
      `/api/invoices/${inv.id}`,
    );
    expect.eq(
      JSON.stringify([open.status, open.paidCents ?? 0]),
      '["sent",0]',
      "nothing is charged before the customer confirms",
    );
    await page.screenshot({
      path: `${folder}/pay-square-credit-quote-1280.png`,
      fullPage: true,
    });
    expect(await noSideways(page), "pay page at 1280");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("[data-cy='card-fee-breakdown']")
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/pay-square-credit-quote-390.png`,
      fullPage: true,
    });
    expect(
      await noSideways(page),
      "pay page at 390: nothing runs off the side",
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    const charge = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${inv.id}/square/card`) &&
      r.request().method() === "POST"
    );
    await page.locator("[data-cy='card-fee-confirm']").click();
    expect.eq((await charge).status(), 200, "the charge went through");
    await page.locator("[data-cy='card-paid']").waitFor({ timeout: 15_000 });
    await expect.see(
      "Your card was charged $66.95 ($65.00 invoice + $1.95 card fee)",
    );

    // 4. the owner: the invoice is paid at its own amount; the payment carries the fee apart
    const office = await send<{ status: string; paidCents: number }>(
      http,
      auth,
      "GET",
      `/api/invoices/${inv.id}`,
    );
    expect.eq(
      JSON.stringify([office.status, office.paidCents]),
      '["paid",6500]',
      "paid in full, not over",
    );
    const rows = await send<
      Array<
        { amount: number; surchargeCents?: number; processor?: string }
      >
    >(http, auth, "GET", `/api/payments?invoiceId=${inv.id}`);
    expect.eq(
      JSON.stringify(
        rows.map((r) => [r.amount, r.surchargeCents, r.processor]),
      ),
      '[[6500,195,"square"]]',
      "the invoice money and the fee, apart, on Square",
    );
    const [name, value] = cookie.split("=");
    await page.context().addCookies([{ name, value, url: baseUrl }]);
    await page.goto("/payments");
    await page.locator("[data-cy='pay-card-fee']").first().waitFor({
      timeout: 15_000,
    });
    await expect.see("+ $1.95 card fee (3%) · $66.95 charged");
    await page.locator("[data-cy='pay-card-fee']").first()
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/owner-payments-square-fee.png`,
      fullPage: false,
    });

    // 5. a DEBIT card: no fee, charged the balance
    const inv2 = await mkInvoice(http, auth, 6500);
    await page.context().clearCookies();
    await page.goto(`/i/${inv2.id}/pay`);
    await page.locator("[data-cy='card-pay'][data-provider='square']").waitFor({
      timeout: 15_000,
    });
    await page.locator("[data-cy='card-fee-intro']").waitFor({
      timeout: 15_000,
    });
    await fillCard(page, "4000056655665556");
    await clickUntil(
      page,
      "[data-cy='card-pay-submit']",
      () => shows(page, "[data-cy='card-fee-breakdown']"),
    );
    const debit = await page.evaluate(() => ({
      card: document.querySelector("[data-cy='card-fee-card']")?.textContent
        ?.trim(),
      line: document.querySelectorAll("[data-cy='card-fee-line']").length,
      total: document.querySelector("[data-cy='card-fee-total']")?.textContent
        ?.trim(),
      confirm: document.querySelector("[data-cy='card-fee-confirm']")
        ?.textContent?.trim(),
    }));
    expect.eq(
      JSON.stringify(debit),
      JSON.stringify({
        card: "Debit card ending 5556 — no card fee",
        line: 0,
        total: "$65.00",
        confirm: "Pay $65.00",
      }),
      "a debit card carries no fee",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: `${folder}/pay-square-debit-quote-390.png`,
      fullPage: true,
    });
    expect(await noSideways(page), "debit quote at 390");
    const charge2 = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${inv2.id}/square/card`) &&
      r.request().method() === "POST"
    );
    await page.locator("[data-cy='card-fee-confirm']").click();
    expect.eq((await charge2).status(), 200, "the debit charge went through");
    await page.locator("[data-cy='card-paid']").waitFor({ timeout: 15_000 });
    await expect.see("Your card was charged $65.00.");
    const rows2 = await send<
      Array<{ amount: number; surchargeCents?: number }>
    >(http, auth, "GET", `/api/payments?invoiceId=${inv2.id}`);
    expect.eq(
      JSON.stringify(rows2.map((r) => [r.amount, r.surchargeCents ?? 0])),
      "[[6500,0]]",
      "charged the balance, no fee",
    );
  }));
