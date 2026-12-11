/**
 * REQ-1226 — auto log-out that really logs out, in a real browser. The
 * client's sheet (12/2/2026): "Fix Log Out, Auto Log out, Alex initially
 * wants 30 mins to 1 hour and automatically get logged out". Before the fix,
 * with 30 minutes chosen, the app reopened after two idle hours was still
 * signed in. The two hours pass through the dev-only seam
 * POST /api/auth/dev/idle-age (the server's view of the session) plus the
 * browser's own stamp.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

const OWN = "[data-cy='settings-idle-logout']";
const ACCOUNT = "[data-cy='settings-idle-account']";

Deno.test("REQ-1226: 30 minutes chosen in Settings; the app is left for two hours and opened again — the login page, with the signed-out-for-inactivity notice, and the old session is dead", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    await page.goto("/settings");
    await page.locator(OWN).waitFor({ timeout: 20_000 });
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/me") && r.request().method() === "PUT"
    );
    await page.locator(OWN).selectOption("30");
    expect.eq((await saved).status(), 200, "30 minutes saved");

    // two hours away: the tab was closed, nothing reached the server
    await page.evaluate(() =>
      localStorage.setItem("pm:idle-last", String(Date.now() - 2 * 60 * 60 * 1000))
    );
    await send(http, auth, "POST", "/api/auth/dev/idle-age", { minutes: 120 });

    await page.goto("/dashboard");
    await page.waitForURL("**/login?idle=1", { timeout: 15_000 });
    await page.locator("[data-cy='login-idle-notice']").waitFor({ timeout: 10_000 });
    const me = await http("/api/me", { headers: auth });
    await me.body?.cancel();
    expect.eq(me.status, 401, "the old session is dead on the server");
  }));

Deno.test("REQ-1226: the owner sets the rule for everyone on the account — 'Sign out everyone on this account' saves, survives a reload, leaves his own choice alone, and signs him out after it; Log out in the phone menu still works", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    await page.goto("/settings");
    await page.locator(ACCOUNT).waitFor({ timeout: 20_000 });
    expect.eq(await page.locator(ACCOUNT).inputValue(), "0", "no rule yet: each person decides");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith("/api/me") && r.request().method() === "PUT" &&
      (r.request().postData() ?? "").includes("accountIdleLogoutMinutes")
    );
    await page.locator(ACCOUNT).selectOption("60");
    expect.eq((await saved).status(), 200, "the account rule saved");
    await page.reload();
    await page.locator(ACCOUNT).waitFor({ timeout: 20_000 });
    expect.eq(await page.locator(ACCOUNT).inputValue(), "60", "the rule survives a reload");
    expect.eq(await page.locator(OWN).inputValue(), "0", "his own choice is untouched");

    // 390 px: nothing in the card is clipped, and the menu's Log out signs out
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(ACCOUNT).scrollIntoViewIfNeeded();
    const fits = await page.evaluate((sel: string) => {
      const el = document.querySelector(sel) as HTMLElement;
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.right <= globalThis.innerWidth + 1;
    }, ACCOUNT);
    expect(fits, "the account rule fits a phone's width");

    // an hour and a bit away → the account's rule signs the owner out
    await send(http, auth, "POST", "/api/auth/dev/idle-age", { minutes: 61 });
    await page.goto("/invoices");
    await page.waitForURL("**/login?idle=1", { timeout: 15_000 });

    // sign in again and use Log out from the phone menu
    const again = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    await page.goto("/dashboard");
    const LOGOUT = ".nav-item--logout";
    // on a phone the menu is a drawer parked off-screen: "on screen" is the test, not "visible"
    const onScreen = () =>
      page.evaluate((sel: string) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= globalThis.innerWidth && r.bottom <= globalThis.innerHeight;
      }, LOGOUT);
    await page.locator("[data-cy='mobile-menu']").waitFor({ timeout: 15_000 });
    for (let i = 0; i < 20 && !(await onScreen()); i++) {
      await page.locator("[data-cy='mobile-menu']").click({ timeout: 2_000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
    expect(await onScreen(), "the phone menu shows Log out");
    await page.locator(LOGOUT).click();
    await page.waitForURL((u) => new URL(String(u)).pathname === "/", { timeout: 15_000 });
    const me = await http("/api/me", { headers: again.auth });
    await me.body?.cancel();
    expect.eq(me.status, 401, "Log out killed the session");
  }));
