/**
 * REQ-1178 / REQ-1179 / REQ-1181 / REQ-1182 — the shared sales demo account, in a browser.
 * Hans, 2026-11-28: "the Marvel demo account … probably the hello@documonster.com with password
 * 1984"; his brief: "a polished account our team can open anytime to demonstrate the platform
 * without preparing data first", "Mark the account clearly as DEMO", "Provide a simple way to
 * restore the original demo after sales presentations."
 *
 * One story, because the account is one per server: the team's sign-in (the email page, then the
 * demo code — four boxes, nothing mailed) lands on the dashboard of Xavier's School; every page
 * says DEMO; the fifteen customers are there; a customer added during a demo is gone after
 * "Reset demo", and the person is still signed in.
 */
import { story, type StoryTools } from "#shots";

const EMAIL = "hello@documonster.com";

/** the app's own API from inside the page: the session cookie is HttpOnly, so the page asks */
function api<T>(
  page: StoryTools["page"],
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  return page.evaluate(async ({ path, method, body }) => {
    const r = await fetch(path, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return await r.json();
  }, { path, method, body }) as Promise<T>;
}

Deno.test("REQ-1181/1182/1178/1179: hello@documonster.com + 1984 opens the filled demo account; every page says DEMO; Reset demo puts the original back", (t) =>
  story(t, async ({ page, expect }) => {
    // ---- the sign-in the team uses: the email page, then the demo code ----
    await page.goto("/login-internal");
    await page.fill("[data-cy=internal-email]", EMAIL);
    await page.click("[data-cy=internal-submit]");
    await page.waitForURL(/\/verify-internal\?.*demo=4/, { timeout: 20_000 });
    const slots = page.locator(".code-input input");
    await slots.first().waitFor({ timeout: 20_000 });
    expect.eq(
      await slots.count(),
      4,
      "the demo code has four boxes, not the emailed code's six",
    );
    expect.eq(
      await page.locator("[data-cy=verify-email]").innerText(),
      EMAIL,
      "the page names the demo address",
    );
    const heading = (await page.locator("h1").first().innerText()).trim();
    expect(
      /demo/i.test(heading),
      `the heading asks for the demo code ("${heading}")`,
    );
    expect.eq(
      await page.getByText(/resend|reenviar/i).count(),
      0,
      "nothing was mailed, so there is nothing to resend",
    );

    // a wrong code is refused and the boxes clear
    for (let i = 0; i < 4; i++) await slots.nth(i).fill("1985"[i]);
    await page.locator(".error[role=alert]").waitFor({ timeout: 20_000 });
    expect(
      page.url().includes("/verify-internal"),
      "a wrong code stays on the code page",
    );

    // the code
    for (let i = 0; i < 4; i++) await slots.nth(i).fill("1984"[i]);
    await page.waitForURL(/\/dashboard/, { timeout: 60_000 });

    // ---- marked DEMO, on every page ----
    const bar = page.locator("[data-cy=demo-account-bar]");
    await bar.waitFor({ timeout: 30_000 });
    expect.eq(
      (await page.locator("[data-cy=demo-account-badge]").innerText()).trim(),
      "DEMO",
      "the DEMO chip",
    );
    const barBox = await bar.boundingBox();
    expect(
      !!barBox && barBox.y === 0 && barBox.height > 0 && barBox.height < 80,
      `the bar sits at the top of the window (${JSON.stringify(barBox)})`,
    );
    // it makes room for itself: nothing of the page is under it
    const pad = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.body).paddingTop)
    );
    expect(
      Math.abs(pad - (barBox?.height ?? 0)) <= 1,
      `the page starts under the bar (padding ${pad}, bar ${barBox?.height})`,
    );

    // ---- the account is the brief's: the business, its customers, its documents ----
    const me = await api<{ email: string; name: string; phoneNumber: string }>(
      page,
      "/api/me",
    );
    expect.eq(
      JSON.stringify([me.email, me.name, me.phoneNumber]),
      JSON.stringify([EMAIL, "Professor X", ""]),
      "Professor X's account, no phone",
    );
    const identity = await api<{ businessName: string; logoFileId?: string }>(
      page,
      "/api/profile/identity",
    );
    expect.eq(
      identity.businessName,
      "Xavier’s School for Gifted Youngsters",
      "the business",
    );
    expect(!!identity.logoFileId, "with its logo");
    const customers = await api<{ name: string }[]>(page, "/api/customers");
    expect.eq(customers.length, 15, "fifteen customers");
    const quotes = await api<{ status: string }[]>(page, "/api/quotes");
    expect.eq(quotes.length, 15, "fifteen quotes");
    expect.eq(
      quotes.filter((q) => q.status === "accepted").length,
      10,
      "ten signed agreements",
    );
    const status = await api<{ demo: boolean; seeds: number }>(
      page,
      "/api/demo-account/status",
    );
    expect.eq(status.demo, true, "the account says it is a demo");
    expect(status.seeds >= 1, "and that it has been seeded");

    await page.goto("/clients");
    await bar.waitFor({ timeout: 30_000 });
    await page.getByText("Wolverine").first().waitFor({ timeout: 30_000 });
    await page.getByText("Doctor Doom").first().waitFor({ timeout: 30_000 });

    // ---- a live demo adds a customer; Reset demo puts the original back ----
    await api(page, "/api/customers", "POST", { name: "Deadpool" });
    expect.eq(
      (await api<unknown[]>(page, "/api/customers")).length,
      16,
      "the customer added in the demo",
    );
    await page.click("[data-cy=demo-account-reset]");
    await page.locator("[data-cy=demo-account-reset-yes]").waitFor({
      timeout: 10_000,
    });
    // it asks first — Cancel leaves everything as it is
    await page.click("[data-cy=demo-account-reset-no]");
    expect.eq(
      (await api<unknown[]>(page, "/api/customers")).length,
      16,
      "Cancel resets nothing",
    );
    await page.click("[data-cy=demo-account-reset]");
    const done = page.waitForResponse(
      (r) =>
        r.url().includes("/api/demo-account/reset") &&
        r.request().method() === "POST",
      { timeout: 60_000 },
    );
    await page.click("[data-cy=demo-account-reset-yes]");
    expect.eq((await done).status(), 200, "the reset answered");
    await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
    await page.locator("[data-cy=demo-account-bar]").waitFor({
      timeout: 30_000,
    });
    const after = await api<{ name: string }[]>(page, "/api/customers");
    expect.eq(
      JSON.stringify([after.length, after.some((c) => c.name === "Deadpool")]),
      JSON.stringify([15, false]),
      "the original fifteen, and no more",
    );
    expect.eq(
      (await api<{ seeds: number }>(page, "/api/demo-account/status")).seeds,
      status.seeds + 1,
      "seeded once more",
    );
    expect.eq(
      (await api<{ email: string }>(page, "/api/me")).email,
      EMAIL,
      "still signed in after the reset",
    );
  }));
