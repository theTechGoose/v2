/**
 * REQ-135 — "we need to paginate this information via the api cause customers take a long time to
 * load now and its affecting other pages too."
 * The page: /customers (front-end/routes/clients/index.tsx → islands/ClientsPage.tsx + ClientsBoard.tsx),
 * reading one page at a time from GET /api/clients.
 * REQ-1240: the board's stories were removed with the board (SUPERSEDED).
 */
import { story, type StoryTools } from "#shots";

const JSON_HEADERS = { "content-type": "application/json" };
const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);

async function signIn(http: StoryTools["http"], page: StoryTools["page"], baseUrl: string) {
  const phone = `+1512${digits()}`;
  const r = await http("/api/auth/verify", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ phoneNumber: phone, code: "000000" }) });
  let body = await r.json();
  let cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  if (body.recoverable === true) {
    const f = await http("/api/auth/start-fresh", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ token: body.recoveryToken }) });
    body = await f.json();
    cookie = (f.headers.get("set-cookie") ?? "").split(";")[0];
  }
  if (!cookie) throw new Error(`sign-in: no session cookie (${JSON.stringify(body)})`);
  const auth = { ...JSON_HEADERS, cookie };
  const me = await http("/api/me", { method: "PUT", headers: auth, body: JSON.stringify({ language: "en", name: "Pager Story" }) });
  await me.body?.cancel();
  const [name, value] = cookie.split("=");
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies([...hosts].flatMap((domain) => [{ name, value, domain, path: "/" }, { name: "pm_lang", value: "en", domain, path: "/" }]));
  return { auth };
}

/** an island may still be hydrating when its button appears: click until the page shows the effect */
async function clickUntil(
  page: StoryTools["page"],
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await done()) return;
    try {
      await page.locator(selector).click({ timeout: 2_000 });
    } catch {
      // the button is gone or not clickable yet: the polls below say whether the effect landed
    }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

const GS_INPUT = "[data-cy='global-search-input']";
const gsRow = (name: string) =>
  `[data-cy='global-search-results'][data-state='ready'] [data-cy='global-search-row'][data-type='customer']:has-text("${name}")`;
/** REQ-799: the topbar search is the only search — type, wait for the customer row, open it, and the page names the customer.
 *  REQ-924 AMENDMENT: on /customers the search is scoped to Customers, and a customer result opens her own page
 *  (/customers/<id>, the workspace) instead of the sheet. */
async function openViaTopbar(page: StoryTools["page"], q: string, name: string) {
  await page.locator(GS_INPUT).waitFor({ timeout: 15_000 });
  await page.locator(GS_INPUT).fill(q);
  await page.locator(gsRow(name)).first().waitFor({ timeout: 15_000 });
  // REQ-1240: the search may start on another customer's page — done when HER page is open
  await clickUntil(page, gsRow(name), async () =>
    /^\/customers\/[^/]+$/.test(new URL(page.url()).pathname) &&
    ((await page.locator("[data-cy='cws-name']").textContent().catch(() => "")) ?? "").includes(name));
  await page.locator("[data-cy='cws-name']").waitFor({ timeout: 15_000 });
  const shown = await page.locator("[data-cy='cws-name']").innerText();
  if (!shown.includes(name)) throw new Error(`the page names "${shown}", not "${name}"`);
}

Deno.test("REQ-274: /customers in English — the tab title and the sidebar say Customers (demo i18n-formatting-m12) (REQ-1240: on the customer page)", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    await signIn(http, page, baseUrl);
    await page.goto("/customers");
    // REQ-1240: no customer yet — the empty state of the new view (the board's crumb is gone)
    await page.locator("[data-cy='customers-home']").waitFor({ timeout: 20_000 });
    const title = await page.title();
    expect(title === "Customers · DocuMonster", `the tab title says Customers (${title})`);
    const body = await page.locator("body").innerText();
    expect(!/\bclients?\b/i.test(body), "no client(s) anywhere on the English page");
    expect(body.includes("Customers"), "the sidebar label says Customers");
  }));

Deno.test("REQ-279 (demo M32): the customers search is accent-blind — 'maria' finds María José Peña, 'pena' finds her too (REQ-1240: on the customer page)", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl);
    for (const name of ["María José Peña", "Bob Smith"]) {
      const r = await http("/api/customers", { method: "POST", headers: auth, body: JSON.stringify({ name }) });
      await r.body?.cancel();
    }
    // REQ-1240: Customers opens a customer's page; its topbar search is the way to the others
    await page.goto("/customers");
    await page.locator("[data-cy='customer-workspace']").waitFor({ timeout: 20_000 });
    for (const q of ["maria", "pena"]) {
      await openViaTopbar(page, q, "María José Peña");
      expect((await page.locator("[data-cy='cws-name']").innerText()).includes("María José Peña"), `"${q}" opened her page`);
      await page.goto("/customers");
      await page.locator("[data-cy='customer-workspace']").waitFor({ timeout: 20_000 });
    }
  }));

Deno.test("REQ-519 (demo cycle 3, M33): the customers search matches word by word — 'maria pena' finds María José Peña (middle name skipped) (REQ-1240: on the customer page)", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl);
    for (const name of ["María José Peña", "Bob Smith"]) {
      const r = await http("/api/customers", { method: "POST", headers: auth, body: JSON.stringify({ name }) });
      await r.body?.cancel();
    }
    // REQ-1240: Customers opens a customer's page; its topbar search is the way to the others
    await page.goto("/customers");
    await page.locator("[data-cy='customer-workspace']").waitFor({ timeout: 20_000 });
    await openViaTopbar(page, "maria pena", "María José Peña");
    expect((await page.locator("[data-cy='cws-name']").innerText()).includes("María José Peña"), "'maria pena' opened her page");
  }));

Deno.test("REQ-743 (demo c5 p18-6c, p18-8b): the Field folder and page say Repeat visits, not Subscriptions (REQ-1240: the customer card's repeat-visits panel went with the board)", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl);
    const r = await http("/api/profile/identity", { method: "PUT", headers: auth, body: JSON.stringify({ businessName: "Sparkle Cleaning" }) });
    expect(r.ok, `business name saved (${r.status})`);
    await r.body?.cancel();
    await page.goto("/field/subscriptions");
    await expect.see("Repeat visits");
    await expect.notSee("Subscriptions");
  }));
