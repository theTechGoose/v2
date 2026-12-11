/**
 * REQ-080 — Raphael, 2026-10-15: "i want to do facebook adverts here, need a tracking pixel to
 * track conversions, what do i need to do?" … "okay can you build this in and how do i e2e test
 * it so i can do it as a customer and make sure i see the result i expect in meta".
 *
 * The pixel: shared/meta-pixel/pixel.ts (which pages, which loader, the three conversions),
 * front-end/components/MetaPixel.tsx (the snippet in the app shell's head, the event a page
 * fires), front-end/static/meta-pixel-fake.js (the fake loader the gate runs on).
 *
 * These stories read the pixel's events two ways, so the same stories answer on the gate AND on
 * the user's own headed run against the real services:
 *  - on fakes (DENO_DEPLOY unset) the fake loader records every `fbq` call on `window.__pmPixel`;
 *  - on the real deploy Meta's loader sends each event to `https://www.facebook.com/tr?…`, and
 *    the story reads the requests the page made (`ev`, `eid`, `cd[value]`…).
 * Either way a conversion is "an event of that name, once, with that id".
 */
import { story } from "#shots";
import { answerQuestions } from "../_shared/onboarding-answers.ts";
import {
  digits,
  english,
  fillStep,
  frame,
  hasPixel,
  JSON_HEADERS,
  named,
  onFakes,
  pickPayAndGoBack,
  pixelIdOf,
  ribbonSays,
  signIn,
  watchPixel,
  watchSent,
} from "./_pixel.ts";

Deno.test("REQ-080: the pixel is on the ad funnel's pages — the landing page inits it and tracks PageView — and not on the app's own pages or the customers' documents", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const drain = watchPixel(page);
    await english(page, baseUrl);
    await page.goto("/");
    await expect.see("DocuMonster");
    await frame(page);
    await ribbonSays(page, expect, "PageView");
    let calls = await drain();
    const id = pixelIdOf(calls);
    expect(/^\d{15}$/.test(id ?? ""), `the pixel booted with an id (${id})`);
    expect.eq(
      named(calls, "PageView").length,
      1,
      "one PageView on the landing page",
    );
    expect(
      named(calls, "Lead").length === 0 &&
        named(calls, "CompleteRegistration").length === 0,
      "no conversion for just looking",
    );
    // the other website too
    await page.goto("/landing");
    await expect.see("DocuMonster");
    calls = await drain();
    expect.eq(named(calls, "PageView").length, 1, "one PageView on /landing");
    // the app's own pages: no pixel at all — no fbq, no event
    const reader = await signIn(http, page, baseUrl, { name: "Pixel Reader" });
    // REQ-091: the dashboard sends an account with an onboarding question open back to the wizard — answer them all
    await answerQuestions(http, reader.auth, { name: "Pixel Reader" });
    // REQ-1274 — the account's FIRST landing past setup is its registration, and that one load
    // carries the pixel (the next story); every load after it is the app as it always was
    await page.goto("/dashboard");
    await page.waitForLoadState("networkidle");
    await drain();
    for (const path of ["/dashboard", "/terms"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const hasFbq = await page.evaluate(() =>
        typeof (globalThis as unknown as { fbq?: unknown }).fbq !== "undefined"
      );
      expect(!hasFbq, `${path}: no pixel loaded`);
      calls = await drain();
      expect.eq(calls.length, 0, `${path}: nothing sent to the pixel`);
    }
  }));

Deno.test("REQ-080: Lead fires once when the OTP is sent from the landing page — on the code page, and not again on a reload", (t) =>
  story(t, async ({ page, expect, baseUrl }) => {
    const drain = watchPixel(page);
    await english(page, baseUrl);
    await page.goto("/");
    await drain();
    const phone = `512${digits()}`;
    await page.locator("#f-phone").fill(phone);
    // the submit itself is not a wrapped action: a frame taken mid-navigation hung on the
    // landing's web fonts; the frame after the code page settles (below) shows the Lead
    await page.locator("#contact-form").evaluate((f: HTMLFormElement) =>
      f.requestSubmit()
    );
    await page.waitForURL(
      (u: URL) =>
        u.pathname === "/verify" && u.searchParams.get("px") === "lead",
      { timeout: 60_000 },
    );
    await expect.see("code");
    await frame(page);
    await ribbonSays(page, expect, "Lead");
    let calls = await drain();
    const leads = named(calls, "Lead");
    expect.eq(leads.length, 1, "one Lead on the code page");
    expect(
      /^lead:[0-9a-f]{8}$/.test(leads[0].eventId ?? ""),
      `the Lead carries its id (${leads[0].eventId})`,
    );
    expect(
      !(leads[0].eventId ?? "").includes(phone),
      "the id is not the phone",
    );
    expect.eq(
      named(calls, "PageView").length,
      1,
      "and the code page's PageView",
    );
    // a reload of the code page is not a second lead
    await page.goto(page.url());
    await expect.see("code");
    calls = await drain();
    expect.eq(named(calls, "Lead").length, 0, "no Lead on the reload");
    expect.eq(named(calls, "PageView").length, 1, "the reload is a PageView");
  }));

/**
 * REQ-1274 — Raphael, 2026-12-11: "the biggest thing is register complete that happens when the
 * user lands on the dashboard." REQ-080 counted it at the welcome wizard, before a single question
 * was answered; it is the account's first landing in the app with setup behind it now — here the
 * dashboard, and in standard-events.e2e.test.ts the assistant (where the wizard hands a skipped or
 * finished setup). Once per ACCOUNT: the backend stamps the record, so a reload and a browser
 * that forgot everything count nothing.
 */
Deno.test("REQ-1274: CompleteRegistration fires on the account's first landing on the dashboard — once per account: not on the wizard, not on a reload, not after the browser forgot it — and the dashboard carries no pixel on any other load", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const sent = watchSent(page);
    const { auth, userId } = await signIn(http, page, baseUrl, {});
    // the wizard, where REQ-080 counted it: the pixel is there, the registration is not
    await page.goto("/welcome");
    await page.locator("[data-cy='welcome-continue']").waitFor({
      timeout: 60_000,
    });
    await sent.until("PageView");
    await sent.settle();
    expect.eq(
      named(sent.take(), "CompleteRegistration").length,
      0,
      "not on the wizard",
    );
    // setup done: the dashboard opens (REQ-091), and this landing is the registration
    await answerQuestions(http, auth, { name: "Reg Story" });
    await page.goto("/dashboard");
    const regs = await sent.until("CompleteRegistration");
    expect.eq(new URL(page.url()).pathname, "/dashboard", "on the dashboard");
    await frame(page);
    await ribbonSays(page, expect, "CompleteRegistration");
    await sent.settle();
    const landing = sent.take();
    expect.eq(regs.length, 1, "one CompleteRegistration on the dashboard");
    expect.eq(regs[0].eventId, `reg:${userId}`, "keyed by the account");
    expect.eq(
      regs[0].params.status,
      "true",
      "Meta's own parameter: it completed",
    );
    expect.eq(
      named(landing, "CompleteRegistration").length,
      1,
      "and only the one",
    );
    expect.eq(
      named(landing, "PageView").length,
      1,
      "with the load's PageView",
    );
    if (await onFakes(page)) {
      expect.eq(
        named(landing, "set:autoConfig").map((c) => c.params.value).join(","),
        "false",
        "the pixel boots quietly on a page of the app: Meta's own collection of button clicks and page metadata is off",
      );
    }
    expect.eq(
      await page.locator("script[data-meta-pixel-auto]").count(),
      0,
      "and the site-wide events script is not on the dashboard",
    );
    const me = await (await http("/api/me", { headers: auth })).json();
    expect(
      typeof me.registrationReportedAt === "string",
      `the account's record keeps when (${me.registrationReportedAt})`,
    );
    // a reload: the dashboard as it always was — no pixel at all
    await page.goto("/dashboard");
    await page.waitForLoadState("domcontentloaded");
    expect(!(await hasPixel(page)), "no pixel on the reload");
    // a browser that forgot everything (the once-per-browser key too): still nothing — it is the account's
    await page.evaluate(() => localStorage.clear());
    await page.goto("/dashboard");
    await page.waitForLoadState("domcontentloaded");
    expect(!(await hasPixel(page)), "no pixel after the browser forgot");
    await page.goto("/assistant");
    await page.waitForLoadState("domcontentloaded");
    expect(!(await hasPixel(page)), "nor on the assistant");
    await sent.settle();
    expect.eq(sent.take().length, 0, "nothing more was sent to the pixel");
  }));

Deno.test("REQ-080: Subscribe fires with the plan's price when the receipt brings the person back with the plan active — from onboarding and from settings", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const drain = watchPixel(page);
    // onboarding: the paid pick, the pay page, the receipt back to the wizard — the name and the
    // email are on file, so the wizard asks the business name, then the plan (REQ-121)
    const first = await signIn(http, page, baseUrl, {
      name: "Sub Story",
      email: `sub-${digits()}@blackhole.postmarkapp.com`,
    });
    await page.goto("/welcome");
    await fillStep(page, "input.welcome__input", "Sub Story Builders");
    await page.locator("[data-cy='welcome-continue']").click();
    await expect.see("Pick your plan");
    await drain();
    await pickPayAndGoBack(page, expect, "plan-pick-monster");
    await page.waitForURL(
      (u: URL) =>
        u.pathname === "/welcome" &&
        (u.searchParams.get("px") ?? "").startsWith("sub:monster:"),
      { timeout: 60_000 },
    );
    await expect.see("Which state");
    await frame(page);
    await ribbonSays(page, expect, "Subscribe $99");
    let calls = await drain();
    let subs = named(calls, "Subscribe");
    expect.eq(subs.length, 1, "one Subscribe when the receipt lands");
    expect.eq(subs[0].params.value, "99", "Monster's price");
    expect.eq(subs[0].params.currency, "USD", "in dollars");
    const plan = await (await http("/api/me/plan", { headers: first.auth }))
      .json();
    expect.eq(
      subs[0].eventId,
      `sub:monster:${plan.dueId}`,
      "keyed by the due that was paid",
    );
    await page.goto(page.url());
    await expect.see("Which state");
    calls = await drain();
    expect.eq(named(calls, "Subscribe").length, 0, "not again on a reload");
    expect.eq(
      named(calls, "CompleteRegistration").length,
      0,
      "and the registration was counted on the first visit, not here",
    );

    // settings: free in onboarding, the upgrade later, the receipt back to settings
    await signIn(http, page, baseUrl, {
      name: "Upgrade Story",
      email: `up-${digits()}@blackhole.postmarkapp.com`,
    });
    await page.goto("/welcome");
    await page.locator("[data-cy='welcome-skip']").waitFor({ timeout: 60_000 });
    await page.locator("[data-cy='welcome-skip']").click();
    await expect.see("Pick your plan");
    await page.locator("[data-cy='plan-pick-free']").click();
    await expect.see("Which state");
    calls = await drain();
    expect.eq(
      named(calls, "Subscribe").length,
      0,
      "free is not a subscription",
    );
    await page.goto("/settings?tab=billing"); // REQ-127 — the plan lives on the Billing tab
    await page.locator("[data-cy='billing']").waitFor({ timeout: 60_000 });
    await drain();
    await pickPayAndGoBack(page, expect, "plan-pick-assist");
    await page.waitForURL(
      (u: URL) =>
        u.pathname === "/settings" &&
        (u.searchParams.get("px") ?? "").startsWith("sub:assist:"),
      { timeout: 60_000 },
    );
    await page.locator("[data-cy='billing']").waitFor({ timeout: 60_000 });
    await expect.see("Monster Assist is active");
    await frame(page);
    await ribbonSays(page, expect, "Subscribe $199");
    calls = await drain();
    subs = named(calls, "Subscribe");
    expect.eq(subs.length, 1, "one Subscribe on settings");
    expect.eq(subs[0].params.value, "199", "Monster Assist's price");
  }));

/**
 * REQ-229 — demo issues test-setup-claims-pixel-staff-registration and demo-lifecycle-m4: a staff
 * login, and a staff member impersonating a new account (the session the demo stage's frame runs
 * on), are not that account's CompleteRegistration. REQ-1274 moved the registration to the first
 * landing past setup, so the rule is read there: neither session gets the pixel on the dashboard
 * at all, neither spends the account's one registration, and the person's own landing afterwards
 * still counts. Run with SUPERADMIN_BOOTSTRAP_TOKEN set (shots' serve is stamped DENO_DEPLOY=true,
 * REQ-181's note).
 */
Deno.test("REQ-229: no CompleteRegistration on the dashboard for a staff login, nor for a staff member impersonating a new account — and the account's own landing afterwards still counts", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const sent = watchSent(page);
    const { auth, phone } = await signIn(
      http,
      page,
      baseUrl,
      { name: "Staff Story" },
    );
    const token = Deno.env.get("SUPERADMIN_BOOTSTRAP_TOKEN") ?? "";
    const boot = await http("/api/admin/bootstrap", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ phoneNumber: phone, token }),
    });
    expect.eq(boot.status, 200, `bootstrap super admin (${await boot.text()})`);

    // Case A: the staff member's own landing — staff are never held at the wizard (REQ-227)
    await page.goto("/dashboard");
    await page.waitForLoadState("domcontentloaded");
    expect.eq(new URL(page.url()).pathname, "/dashboard", "staff land on it");
    await frame(page);
    expect(!(await hasPixel(page)), "a staff login: no pixel on the dashboard");
    await sent.settle();
    expect.eq(sent.take().length, 0, "and nothing sent: not a registration");
    const staff = await (await http("/api/me", { headers: auth })).json();
    expect.eq(
      staff.registrationReportedAt ?? null,
      null,
      "nothing was stamped on the staff account",
    );

    // Case B: the staff member impersonates a brand-new account that finished setup
    const other = `+1512${digits()}`;
    const made = await http("/api/auth/verify", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ phoneNumber: other, code: "000000" }),
    });
    const theirCookie = (made.headers.get("set-cookie") ?? "").split(";")[0];
    const otherId = ((await made.json()) as { userId: string }).userId;
    const theirs = { ...JSON_HEADERS, cookie: theirCookie };
    await answerQuestions(http, theirs, { name: "New Owner" });
    const status = await page.evaluate(
      async (id: string) =>
        (await fetch(`/api/admin/impersonate/${id}`, { method: "POST" }))
          .status,
      otherId,
    );
    expect.eq(status, 200, "impersonation started");
    await page.goto("/dashboard");
    await page.waitForLoadState("domcontentloaded");
    expect.eq(
      new URL(page.url()).pathname,
      "/dashboard",
      "the account's dashboard, as the staff member",
    );
    await frame(page);
    expect(
      !(await hasPixel(page)),
      "the staff impersonating a new account: no pixel on its dashboard",
    );
    await sent.settle();
    expect.eq(
      sent.take().length,
      0,
      "and nothing sent: not that account's registration",
    );
    let owner = await (await http("/api/me", { headers: theirs })).json();
    expect.eq(
      owner.registrationReportedAt ?? null,
      null,
      "the account's one registration was not spent by the staff",
    );

    // the person themselves, afterwards: their landing is the registration
    await page.context().clearCookies();
    const [name, value] = theirCookie.split("=");
    const hosts = new Set([
      new URL(baseUrl).hostname,
      "localhost",
      "127.0.0.1",
    ]);
    await page.context().addCookies([...hosts].flatMap((domain) => [
      { name, value, domain, path: "/" },
      { name: "pm_lang", value: "en", domain, path: "/" },
    ]));
    await page.goto("/dashboard");
    const regs = await sent.until("CompleteRegistration");
    await frame(page);
    await ribbonSays(page, expect, "CompleteRegistration");
    expect.eq(
      regs.map((r) => r.eventId).join(","),
      `reg:${otherId}`,
      "the account's own landing counts, once",
    );
    owner = await (await http("/api/me", { headers: theirs })).json();
    expect(
      typeof owner.registrationReportedAt === "string",
      "and now the record keeps it",
    );
  }));
