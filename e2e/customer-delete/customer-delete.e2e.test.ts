/**
 * REQ-802 — "the customers tab has no delete customer tab on the customer
 * cards." In a browser: the customer page's More carries Delete customer; the
 * question's Delete removes the customer (soft delete — GET /api/customers/:id
 * is 404), the next customer opens and the page says "{name} deleted"; Keep
 * leaves the customer in place.
 * REQ-1240: the board's stories were removed with the board (SUPERSEDED) — the
 * card panel and client sheet are gone; the delete runs on the customer page.
 */
import { story, type StoryTools } from "#shots";
import { moreMenu, openCustomerPage } from "../_shared/customer-page.ts";

const JSON_HEADERS = { "content-type": "application/json" };
const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);

async function signIn(
  http: StoryTools["http"],
  page: StoryTools["page"],
  baseUrl: string,
) {
  const phone = `+1512${digits()}`;
  const r = await http("/api/auth/verify", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ phoneNumber: phone, code: "000000" }),
  });
  let body = await r.json();
  let cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  if (body.recoverable === true) {
    const f = await http("/api/auth/start-fresh", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ token: body.recoveryToken }),
    });
    body = await f.json();
    cookie = (f.headers.get("set-cookie") ?? "").split(";")[0];
  }
  if (!cookie) {
    throw new Error(`sign-in: no session cookie (${JSON.stringify(body)})`);
  }
  const auth = { ...JSON_HEADERS, cookie };
  await (await http("/api/me", {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ language: "en", name: "Delete Story" }),
  })).body?.cancel();
  const [name, value] = cookie.split("=");
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies(
    [...hosts].flatMap((domain) => [
      { name, value, domain, path: "/" },
      { name: "pm_lang", value: "en", domain, path: "/" },
    ]),
  );
  return { auth };
}

/** an island may still be hydrating when its button appears: click until the effect lands */
async function clickUntil(
  page: StoryTools["page"],
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await done()) return;
    try {
      await page.locator(selector).first().click({ timeout: 2_000 });
    } catch {
      // not clickable yet — the polls below say whether the effect landed
    }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

/** REQ802_SHOTS=<dir>: two extra stills (the menu, the question) for the evidence write-up */
async function still(page: StoryTools["page"], name: string) {
  const dir = Deno.env.get("REQ802_SHOTS");
  if (!dir) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

const visible = (page: StoryTools["page"], sel: string) => async () =>
  (await page.locator(sel).count()) > 0 &&
  await page.locator(sel).first().isVisible();

Deno.test("REQ-802: More has Delete customer; Delete removes the customer (soft delete, 404 afterwards), the next customer opens and the page says so; Keep leaves the customer (REQ-1240: on the customer page)", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl);
    const goneName = `Gone Customer ${digits()}`;
    const keptName = `Kept Customer ${digits()}`;
    const mk = async (name: string) =>
      (await http("/api/customers", {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ name, phoneNumber: `+1512${digits()}` }),
      })).json();
    const gone = await mk(goneName);
    const kept = await mk(keptName);

    await openCustomerPage(page, gone.id);
    // More: the Delete customer action is there
    await clickUntil(page, "[data-cy='cws-more']", visible(page, "[data-cy='cws-menu']"));
    const del = page.locator("[data-cy='cws-delete']");
    await still(page, "menu-delete-action");
    expect(
      (await del.innerText()).trim().endsWith("Delete customer"),
      "the action reads Delete customer",
    );
    // the question, then Delete
    await del.click();
    const ask = page.locator("[data-cy='cws-delete-sheet']");
    await ask.waitFor({ timeout: 10_000 });
    expect(
      (await ask.innerText()).includes(goneName),
      "the question names the customer",
    );
    const yes = ask.locator("[data-cy='cws-delete-yes']");
    expect(await yes.isVisible(), "Delete is on screen");
    expect(await ask.locator("[data-cy='cws-delete-keep']").isVisible(), "Keep is on screen");
    await still(page, "delete-ask");
    await yes.click();
    // Customers opens the next one (the kept customer) and says who was deleted
    await page.waitForURL((u) => u.pathname === `/customers/${kept.id}`, {
      timeout: 20_000,
    });
    await page.locator(`[data-cy='customer-workspace'][data-customer='${kept.id}']`)
      .waitFor({ timeout: 20_000 });
    await expect.see(`${goneName} deleted`);
    await page.waitForFunction(
      (id) => !document.querySelector(`[data-cy='nav-customer-row'][data-id='${id}']`),
      gone.id,
      { timeout: 15_000 },
    );
    const r = await http(`/api/customers/${gone.id}`, { headers: auth });
    await r.body?.cancel();
    expect.eq(r.status, 404, "the customer reads as not-found afterwards");

    // Keep on the other customer leaves her in place
    await moreMenu(page, "cws-delete");
    await ask.waitFor({ timeout: 10_000 });
    await ask.locator("[data-cy='cws-delete-keep']").click();
    await ask.waitFor({ state: "detached", timeout: 5_000 });
    expect.eq(
      new URL(page.url()).pathname,
      `/customers/${kept.id}`,
      "Keep stays on her page",
    );
    const k = await http(`/api/customers/${kept.id}`, { headers: auth });
    await k.body?.cancel();
    expect.eq(k.status, 200, "the kept customer still reads");
  }));
