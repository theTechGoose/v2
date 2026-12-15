/**
 * REQ-1282 — the pay page's card form as it runs with a REAL Square token: Square's script is
 * loaded, `Square.payments(applicationId, locationId).card()` is attached to this page, and
 * the card it tokenizes is what the server authorizes. Real Square is never called from a
 * story, so a fake seller named `sdk…` is served a dev-only stand-in for that script with the
 * same surface (attach / tokenize / destroy); the island runs the very code it runs in
 * production.
 *
 * The card here is one whose authorization Square will not raise — the case a real seller is
 * most likely to meet: it is quoted with its fee, and on "Pay" the server releases the first
 * authorization and asks for the card again; the form's fresh token is sent without the
 * customer typing anything twice, and exactly one charge — balance + fee — is captured.
 */
import { story } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

Deno.test("REQ-1282 Square's own card form on the pay page: the script loads and the form mounts; a credit card Square will not raise is quoted with its fee, and Pay charges balance + fee once without asking for the card twice", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    await send(http, auth, "PUT", "/api/profile/identity", {
      businessName: "A2Z Landscape",
    });
    await send(http, auth, "PUT", "/api/me/square", {
      accessToken: "EAAAfake_sdkshop",
      locationId: "",
    });
    await send(http, auth, "PUT", "/api/me/square/fee", { enabled: true });
    const customer = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/customers",
      { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" },
    );
    const inv = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/invoices",
      {
        customerId: customer.id,
        status: "sent",
        jobName: "Lawn care",
        amount: 6500,
        issuedDate: "2026-12-01",
        dueDate: "2026-12-31",
      },
    );

    await page.context().clearCookies();
    const confirms: number[] = [];
    page.on("response", (r) => {
      if (
        r.url().endsWith(`/api/invoices/${inv.id}/square/card`) &&
        r.request().method() === "POST"
      ) confirms.push(r.status());
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/i/${inv.id}/pay`);
    // Square's form: the script loaded, the card element attached, the button usable
    await page.locator("[data-cy='card-pay'][data-ready='ready']").waitFor({
      timeout: 20_000,
    });
    const mounted = await page.evaluate(() => ({
      script: !!document.querySelector("script[src$='/web-sdk.js']"),
      form: document.querySelectorAll(
        "[data-cy='square-card-form'] [data-cy='fake-sdk-card-number']",
      ).length,
      plainFields: document.querySelectorAll("[data-cy='fake-square-card']")
        .length,
      loading: document.querySelectorAll("[data-cy='square-card-loading']")
        .length,
    }));
    expect.eq(
      JSON.stringify(mounted),
      JSON.stringify({ script: true, form: 1, plainFields: 0, loading: 0 }),
      "the script's own form is on the page; this app's test fields are not",
    );
    await page.screenshot({
      path: `${folder}/pay-square-sdk-form-390.png`,
      fullPage: true,
    });

    // no name → said before anything is sent
    await page.locator("[data-cy='fake-sdk-card-number']").fill(
      "4000000000000085",
    );
    await page.locator("[data-cy='card-pay-submit']").click();
    await page.locator("[data-cy='card-error']").waitFor({ timeout: 5_000 });
    await expect.see("Enter the name on the card.");
    await page.locator("[data-cy='card-holder']").fill("Ana Torres");
    await clickUntil(
      page,
      "[data-cy='card-pay-submit']",
      () => shows(page, "[data-cy='card-fee-breakdown']"),
    );
    const quote = await page.evaluate(() => ({
      card: document.querySelector("[data-cy='card-fee-card']")?.textContent
        ?.trim(),
      total: document.querySelector("[data-cy='card-fee-total']")?.textContent
        ?.trim(),
      formKept: document.querySelectorAll("[data-cy='fake-sdk-card-number']")
        .length,
    }));
    expect.eq(
      JSON.stringify(quote),
      JSON.stringify({
        card: "Credit card ending 0085 — card fee $1.95",
        total: "$66.95",
        formKept: 1,
      }),
      "quoted with its fee; the form is kept (put away) for the charge",
    );
    await page.locator("[data-cy='card-fee-confirm']").click();
    await page.locator("[data-cy='card-paid']").waitFor({ timeout: 15_000 });
    await expect.see(
      "Your card was charged $66.95 ($65.00 invoice + $1.95 card fee)",
    );
    expect.eq(
      JSON.stringify(confirms),
      "[409,200]",
      "Square would not raise the hold: asked for the card again, then charged — the customer typed nothing twice",
    );
    const rows = await send<
      Array<{ amount: number; surchargeCents?: number; processor?: string }>
    >(http, auth, "GET", `/api/payments?invoiceId=${inv.id}`);
    expect.eq(
      JSON.stringify(
        rows.map((r) => [r.amount, r.surchargeCents, r.processor]),
      ),
      '[[6500,195,"square"]]',
      "one payment: the invoice money and the fee, apart",
    );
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
  }));

Deno.test("REQ-1282 Square's card form does not load: the customer is told, and can still pay by card on Square's checkout page — the invoice balance, no fee", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    await send(http, auth, "PUT", "/api/profile/identity", {
      businessName: "A2Z Landscape",
    });
    await send(http, auth, "PUT", "/api/me/square", {
      accessToken: "EAAAfake_sdkshop",
      locationId: "",
    });
    await send(http, auth, "PUT", "/api/me/square/fee", { enabled: true });
    const customer = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/customers",
      { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" },
    );
    const inv = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/invoices",
      {
        customerId: customer.id,
        status: "sent",
        jobName: "Lawn care",
        amount: 6500,
        issuedDate: "2026-12-01",
        dueDate: "2026-12-31",
      },
    );

    await page.context().clearCookies();
    // Square's script never arrives
    await page.route("**/dev/square/web-sdk.js", (r) => r.abort());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/i/${inv.id}/pay`);
    await page.locator("[data-cy='card-pay'][data-ready='failed']").waitFor({
      timeout: 20_000,
    });
    await page.locator("[data-cy='square-card-fallback']").waitFor({
      timeout: 10_000,
    });
    await expect.see("Square's card form didn't load.");
    await expect.see("no card fee is added");
    expect.eq(
      await page.locator("[data-cy='card-pay-submit']").count(),
      0,
      "no Continue button for a form that is not there",
    );
    expect.eq(
      JSON.stringify(
        await page.evaluate(() => ({
          holder: document.querySelectorAll("[data-cy='card-holder']").length,
          cardLabel: document.querySelectorAll("#sq-card-label").length,
          emptyBox: document.querySelectorAll("[data-cy='square-card-form']")
            .length,
          intro: document.querySelectorAll("[data-cy='card-fee-intro']").length,
        })),
      ),
      JSON.stringify({ holder: 0, cardLabel: 0, emptyBox: 0, intro: 0 }),
      "nothing of the form that did not load is left on the page",
    );
    await page.screenshot({
      path: `${folder}/pay-square-form-failed-390.png`,
      fullPage: true,
    });
    expect(
      await page.evaluate(() =>
        document.documentElement.scrollWidth <= globalThis.innerWidth + 1
      ),
      "nothing runs off the side at 390",
    );
    // Square's checkout page (the fake's), for the invoice balance
    await clickUntil(
      page,
      "[data-cy='square-card-fallback'] [data-cy='pay-by-card']",
      () => shows(page, "[data-cy='fake-square-pay']"),
    );
    await expect.see("$65.00");
    await page.locator("[data-cy='fake-square-pay']").click();
    await page.waitForURL((u) => u.pathname === `/i/${inv.id}`, {
      timeout: 20_000,
    });
    const rows = await send<
      Array<{ amount: number; surchargeCents?: number; processor?: string }>
    >(http, auth, "GET", `/api/payments?invoiceId=${inv.id}`);
    expect.eq(
      JSON.stringify(
        rows.map((r) => [r.amount, r.surchargeCents ?? 0, r.processor]),
      ),
      '[[6500,0,"square"]]',
      "paid the invoice balance on Square's checkout, no fee",
    );
  }));
