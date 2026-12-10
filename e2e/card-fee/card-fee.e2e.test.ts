/**
 * REQ-1228 — the client's issue sheet, 12/2/2026: "Add the 3% they got charged. charge it to the
 * customer. with CC payments."
 *
 * On the in-process fake Stripe (fake keys; real Stripe is never called): the owner turns the
 * card fee on at 3% in Settings; the public invoice's card button stops promising the invoice
 * amount; on the pay page the customer enters a (fake) CREDIT card, sees the invoice balance,
 * "Card fee (3%)" and the total, pays, and lands paid; the owner's /payments shows the payment
 * with its fee line and the invoice is paid at its own amount; a (fake) DEBIT card shows no fee
 * and is charged the balance. The pay page and the Settings card are looked at 1280 and 390 px.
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

Deno.test("REQ-1228 the owner turns the card fee on at 3%; a credit card pays balance + fee with the breakdown shown first; the owner sees the fee line and the invoice paid; a debit card pays no fee", (t) =>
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
    await send(http, auth, "PUT", "/api/me/stripe", {
      publishableKey: "pk_test_fake_acme",
      secretKey: "sk_test_fake_acme",
    });

    // 1. Settings: the card fee on the Stripe tab — off, then on at 3%
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/settings#card-payments");
    await page.locator("[data-cy='card-tab-stripe']").waitFor({
      timeout: 15_000,
    });
    await clickUntil(
      page,
      "[data-cy='card-tab-stripe']",
      () => shows(page, "[data-cy='card-fee-toggle']"),
    );
    expect.eq(
      await page.locator("[data-cy='card-fee-toggle']").isChecked(),
      false,
      "off by default",
    );
    await expect.see("never to debit or prepaid cards");
    await expect.see("your state's surcharge rules");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/me/stripe/fee") && r.request().method() === "PUT"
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
    // more than 3% is refused, in words
    await page.locator("[data-cy='card-fee-percent']").fill("3.5");
    await page.locator("[data-cy='card-fee-save']").click();
    await page.locator("[data-cy='card-fee-error']").waitFor({
      timeout: 5_000,
    });
    await expect.see("at most 3%");
    await page.locator("[data-cy='card-fee-percent']").fill("3");
    const resaved = page.waitForResponse((r) =>
      r.url().endsWith("/api/me/stripe/fee") && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='card-fee-save']").click();
    expect.eq((await resaved).status(), 200, "3% saved again");
    await page.locator("[data-cy='card-fee-saved']").waitFor({
      timeout: 5_000,
    });
    const fee = await send<{ enabled: boolean; percentTenths: number }>(
      http,
      auth,
      "GET",
      "/api/me/stripe/fee",
    );
    expect.eq(
      JSON.stringify([fee.enabled, fee.percentTenths]),
      "[true,30]",
      "stored: on at 3%",
    );
    await page.locator("[data-cy='card-fee']").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/settings-card-fee-1280.png`,
      fullPage: false,
    });
    expect(
      await noSideways(page),
      "Settings at 1280: nothing runs off the side",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings#card-payments");
    await page.locator("[data-cy='card-tab-stripe']").waitFor({
      timeout: 15_000,
    });
    await clickUntil(
      page,
      "[data-cy='card-tab-stripe']",
      () => shows(page, "[data-cy='card-fee-percent']"),
    );
    await page.locator("[data-cy='card-fee']").scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/settings-card-fee-390.png`,
      fullPage: false,
    });
    expect(
      await noSideways(page),
      "Settings at 390: nothing runs off the side",
    );
    await page.setViewportSize({ width: 1280, height: 900 });

    // 2. the public invoice: the card button does not promise $65.00
    const inv = await mkInvoice(http, auth, 6500);
    await page.context().clearCookies();
    await page.goto(`/i/${inv.id}`);
    const btn = page.locator("[data-cy='pay-by-card']");
    await btn.waitFor({ timeout: 15_000 });
    expect.eq(
      (await btn.textContent())?.trim(),
      "Pay by card",
      "no lower amount promised",
    );
    expect(
      String(await page.locator("[data-cy='pay-by-card-note']").textContent())
        .includes("3% card fee"),
      "the note names the fee",
    );

    // 3. the pay page: the plain note, then a CREDIT card is quoted before it is charged
    await page.goto(`/i/${inv.id}/pay`);
    await page.locator("[data-cy='card-pay']").waitFor({ timeout: 15_000 });
    await page.locator("[data-cy='card-fee-intro']").waitFor({
      timeout: 15_000,
    });
    await expect.see(
      "Credit cards add a 3% card fee. Debit and prepaid cards have no fee.",
    );
    await expect.see("Paying by Check, Venmo or Zelle instead has no fee.");
    expect.eq(
      (await page.locator("[data-cy='card-pay-submit']").textContent())?.trim(),
      "Continue",
      "the button does not promise $65.00 before the card is known",
    );
    await page.locator("[data-cy='card-number']").fill("4242424242424242");
    await page.locator("[data-cy='card-holder']").fill("Ana Torres");
    await page.locator("[data-cy='card-expiry']").fill("1234");
    await page.locator("[data-cy='card-cvc']").fill("123");
    await clickUntil(
      page,
      "[data-cy='card-pay-submit']",
      () => shows(page, "[data-cy='card-fee-breakdown']"),
    );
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
    await page.screenshot({
      path: `${folder}/pay-credit-quote-1280.png`,
      fullPage: true,
    });
    expect(await noSideways(page), "pay page at 1280");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator("[data-cy='card-fee-breakdown']")
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/pay-credit-quote-390.png`,
      fullPage: true,
    });
    expect(
      await noSideways(page),
      "pay page at 390: nothing runs off the side",
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    const charge = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${inv.id}/card`) &&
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
      Array<{ invoiceId: string; amount: number; surchargeCents?: number }>
    >(
      http,
      auth,
      "GET",
      `/api/payments?invoiceId=${inv.id}`,
    );
    expect.eq(
      JSON.stringify(rows.map((r) => [r.amount, r.surchargeCents])),
      "[[6500,195]]",
      "the invoice money and the fee, apart",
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
      path: `${folder}/owner-payments-fee.png`,
      fullPage: false,
    });

    // 5. a DEBIT card: no fee, charged the balance
    const inv2 = await mkInvoice(http, auth, 6500);
    await page.context().clearCookies();
    await page.goto(`/i/${inv2.id}/pay`);
    await page.locator("[data-cy='card-pay']").waitFor({ timeout: 15_000 });
    await page.locator("[data-cy='card-fee-intro']").waitFor({
      timeout: 15_000,
    });
    await page.locator("[data-cy='card-number']").fill("4000056655665556");
    await page.locator("[data-cy='card-holder']").fill("Ana Torres");
    await page.locator("[data-cy='card-expiry']").fill("1234");
    await page.locator("[data-cy='card-cvc']").fill("123");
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
      path: `${folder}/pay-debit-quote-390.png`,
      fullPage: true,
    });
    expect(await noSideways(page), "debit quote at 390");
    await page.locator("[data-cy='card-fee-confirm']").click();
    await page.locator("[data-cy='card-paid']").waitFor({ timeout: 15_000 });
    await expect.see("Your card was charged $65.00.");
    const rows2 = await send<
      Array<{ amount: number; surchargeCents?: number }>
    >(
      http,
      auth,
      "GET",
      `/api/payments?invoiceId=${inv2.id}`,
    );
    expect.eq(
      JSON.stringify(rows2.map((r) => [r.amount, r.surchargeCents ?? 0])),
      "[[6500,0]]",
      "charged the balance, no fee",
    );
  }));
