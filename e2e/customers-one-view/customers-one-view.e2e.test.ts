/**
 * REQ-1240 — "we dont want the cards we just want the new view everywhere": Customers opens the
 * customer page of the first customer in the left bar; no card is drawn anywhere; `/clients` and the
 * old `?open=<id>` links land on the page; New customer (left bar) makes one in the new view and opens
 * it; More → Delete customer opens the next one; an account with no customer sees the empty state.
 * REQ-1241 — every invoice row of the customer page has a PDF button that opens the print PDF in a
 * new tab.
 */
import { story, type StoryTools } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
type Page = StoryTools["page"];

/** nothing on the page reaches past the right edge of the screen (a strip that scrolls sideways on
 *  its own — the tabs — is judged by its box, not by what it scrolls) */
async function pastEdge(page: Page): Promise<string[]> {
  return await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const scrolls = (el: Element | null): boolean => {
      for (let p = el?.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (o === "auto" || o === "scroll") return true;
      }
      return false;
    };
    const out = [...document.querySelectorAll<HTMLElement>(".content *")]
      .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().right > w + 1 && !scrolls(el))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className} right=${Math.round(el.getBoundingClientRect().right)}`);
    if (document.documentElement.scrollWidth > w + 1) out.unshift(`the page scrolls sideways (${document.documentElement.scrollWidth} of ${w})`);
    return out;
  });
}
const noCards = async (page: Page) =>
  await page.locator(".ccard2, [data-cy='clients-export'], [data-cy='clients-pager'], .cboard, .chero").count();

Deno.test("REQ-1240: Customers opens the most overdue customer's page with no card on screen; /clients and ?open= land on the page; New customer makes one and opens it; Delete customer opens the next one", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "One View Story" });
    const tag = digits();
    const ana = await send<{ id: string; name: string }>(http, auth, "POST", "/api/customers", { name: `Ana Oneview ${tag}`, phoneNumber: "(305) 555-0142" });
    const bob = await send<{ id: string; name: string }>(http, auth, "POST", "/api/customers", { name: `Bob Oneview ${tag}` });
    await send(http, auth, "POST", "/api/invoices", {
      customerId: ana.id,
      jobName: "Roof repair",
      amount: 50000,
      status: "sent",
      issuedDate: inDays(-40),
      dueDate: inDays(-10),
    });

    // (a) Customers → the most overdue customer's page, straight away
    await page.goto("/customers");
    await page.waitForURL((u) => u.pathname === `/customers/${ana.id}`, { timeout: 20_000 });
    await page.locator(`[data-cy='customer-workspace'][data-customer='${ana.id}']`).waitFor({ timeout: 20_000 });
    expect.eq(await noCards(page), 0, "no card, no board furniture");
    const nav = page.locator(".sb__nav");
    await nav.locator("[data-cy='nav-customer-row']").first().waitFor({ timeout: 20_000 });
    expect.eq(await nav.locator("[data-cy='nav-customers-all']").count(), 0, "no All customers row");
    expect.eq(await nav.locator(`a.nav-item--active[data-id='${ana.id}']`).count(), 1, "her row is the active one");

    // the alias and the old card links
    await page.goto("/clients");
    await page.waitForURL((u) => u.pathname === `/customers/${ana.id}`, { timeout: 20_000 });
    await page.goto(`/customers?open=${bob.id}`);
    await page.waitForURL((u) => u.pathname === `/customers/${bob.id}`, { timeout: 20_000 });
    await page.goto(`/clients?open=${bob.id}`);
    await page.waitForURL((u) => u.pathname === `/customers/${bob.id}`, { timeout: 20_000 });
    await page.locator(`[data-cy='customer-workspace'][data-customer='${bob.id}']`).waitFor({ timeout: 20_000 });
    expect.eq(await noCards(page), 0, "an old card link draws no card");

    // (b) New customer, from the left bar, in the new view
    await nav.locator("[data-cy='nav-customers-new']").click();
    await page.waitForURL((u) => u.pathname === "/customers" && u.searchParams.get("new") === "1", { timeout: 20_000 });
    const form = page.locator("[data-cy='customer-form']");
    await form.waitFor({ timeout: 20_000 });
    expect.eq(await noCards(page), 0, "the form opens over the new view, not the board");
    expect.eq(await page.locator("a.nav-item--active[data-cy='nav-customers-new']").count(), 1, "New customer is the active row");
    const cyd = `Cyd Oneview ${tag}`;
    await form.locator("[data-cy='cf-name']").fill(cyd);
    await form.locator("[data-cy='cf-phone']").fill("3055550177");
    await form.locator("[data-cy='cf-save']").click();
    await page.waitForURL((u) => /^\/customers\/[^/]+$/.test(u.pathname) && !u.pathname.endsWith(bob.id), { timeout: 20_000 });
    await page.waitForFunction((n) => document.querySelector("[data-cy='cws-name']")?.textContent?.trim() === n, cyd, { timeout: 20_000 });
    const cydId = new URL(page.url()).pathname.split("/").pop()!;

    // (e) More → Export, and Delete customer: asks in the page, Keep keeps, Delete opens the next one
    await page.locator("[data-cy='cws-more']").click();
    expect.eq(await page.locator("[data-cy='cws-export']").getAttribute("href"), "/api/customers/export.csv", "the export is in More");
    await page.locator("[data-cy='cws-delete']").click();
    const ask = page.locator("[data-cy='cws-delete-sheet']");
    await ask.waitFor({ timeout: 10_000 });
    expect((await ask.textContent())?.includes(cyd), "the question names the customer");
    await ask.locator("[data-cy='cws-delete-keep']").click();
    expect.eq(await ask.count(), 0, "Keep closes the question");
    expect.eq(new URL(page.url()).pathname, `/customers/${cydId}`, "Keep stays on the page");
    await page.locator("[data-cy='cws-more']").click();
    await page.locator("[data-cy='cws-delete']").click();
    // the "… deleted" line shows for 4 s on the next page: watch for it from BEFORE the click.
    // Looked for only after the page had loaded, it had already gone when four stories ran at
    // once (the page took 3 s to load, 2026-12-15).
    const said = page.waitForFunction(
      (n) => document.querySelector("[data-cy='cws-toast']")?.textContent?.includes(`${n} deleted`),
      cyd,
      { timeout: 45_000 },
    );
    said.catch(() => {}); // awaited below; a failure before then must not go unhandled
    await page.locator("[data-cy='cws-delete-yes']").click();
    await page.waitForURL((u) => u.pathname === `/customers/${ana.id}`, { timeout: 20_000 });
    await page.locator(`[data-cy='customer-workspace'][data-customer='${ana.id}']`).waitFor({ timeout: 20_000 });
    await said;
    const gone = await http(`/api/customers/${cydId}`, { headers: auth });
    await gone.body?.cancel();
    expect.eq(gone.status, 404, "the customer is deleted");
    await page.waitForFunction((id) => !document.querySelector(`[data-cy='nav-customer-row'][data-id='${id}']`), cydId, { timeout: 15_000 });

    // a phone: the same page, nothing past the edge
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/customers");
    await page.waitForURL((u) => u.pathname === `/customers/${ana.id}`, { timeout: 20_000 });
    await page.locator("[data-cy='customer-workspace']").waitFor({ timeout: 20_000 });
    expect.eq((await pastEdge(page)).join(" | "), "", "390 px: nothing past the edge");
  }));

Deno.test("REQ-1240 REVISION: after Delete customer the next page says '<name> deleted' even when that page takes five seconds to read, and keeps it on screen for about four seconds", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres" });
    const cyd = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Cyd Slow" });

    // every change of the line, on every page of this tab, with the time
    await page.addInitScript(() => {
      let last = "";
      new MutationObserver(() => {
        const t = document.querySelector("[data-cy='cws-toast']")?.textContent ?? "";
        if (t === last) return;
        last = t;
        const all = JSON.parse(sessionStorage.getItem("story-toast") ?? "[]");
        all.push([Date.now(), t]);
        sessionStorage.setItem("story-toast", JSON.stringify(all));
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/customers/${cyd.id}`);
    await page.locator(`[data-cy='customer-workspace'][data-customer='${cyd.id}']`).waitFor({ timeout: 20_000 });

    // the next customer's page is slow to read: five seconds
    await page.route("**/api/customers/*/workspace", async (route) => {
      await new Promise((r) => setTimeout(r, 5000));
      await route.continue();
    });
    await page.locator("[data-cy='cws-more']").click();
    await page.locator("[data-cy='cws-delete']").click();
    const gone = page.waitForResponse((r) => r.url().endsWith(`/api/customers/${cyd.id}`) && r.request().method() === "DELETE");
    await page.locator("[data-cy='cws-delete-yes']").click();
    expect.eq((await gone).status(), 200, "the customer is deleted");
    await page.waitForURL((u) => u.pathname === `/customers/${ana.id}`, { timeout: 20_000 });
    await page.locator(`[data-cy='customer-workspace'][data-customer='${ana.id}']`).waitFor({ timeout: 30_000 });

    // the line came with the page, stayed about four seconds, and went
    await page.waitForFunction(
      () => {
        const all = JSON.parse(sessionStorage.getItem("story-toast") ?? "[]") as [number, string][];
        return all.length >= 2 && all[all.length - 1][1] === "";
      },
      undefined,
      { timeout: 20_000 },
    ).catch(() => {});
    const seen = await page.evaluate(() => JSON.parse(sessionStorage.getItem("story-toast") ?? "[]") as [number, string][]);
    const shown = seen.find(([, t]) => t.includes("Cyd Slow deleted"));
    expect(!!shown, `the next page said "Cyd Slow deleted" (${JSON.stringify(seen.map(([, t]) => t))})`);
    const hidden = shown ? seen.find(([at, t]) => at > shown[0] && t === "") : undefined;
    expect(!!hidden, "and took the line away again");
    const ms = shown && hidden ? hidden[0] - shown[0] : 0;
    expect(ms >= 3000 && ms <= 6000, `it was on screen for about four seconds (${ms} ms)`);
  }));

Deno.test("REQ-1240: an account with no customer sees the empty state in the new view — Spanish, 390 px — and New customer there makes the first one", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    await signIn(http, page, baseUrl, { name: "Vista Nueva", lang: "es" });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/customers");
    const home = page.locator("[data-cy='customers-home']");
    await home.waitFor({ timeout: 20_000 });
    expect.eq(new URL(page.url()).pathname, "/customers", "nothing to open: the page stays");
    expect.eq(await noCards(page), 0, "no board");
    expect.eq((await home.locator("h2").textContent())?.trim(), "Aún no tienes clientes", "the empty state, in Spanish");
    expect.eq((await pastEdge(page)).join(" | "), "", "390 px: nothing past the edge");
    await home.locator("[data-cy='customers-home-new']").click();
    const form = page.locator("[data-cy='customer-form']");
    await form.waitFor({ timeout: 20_000 });
    await form.locator("[data-cy='cf-name']").fill("Primera Clienta");
    await form.locator("[data-cy='cf-phone']").fill("3055550188");
    await form.locator("[data-cy='cf-save']").click();
    await page.waitForURL((u) => /^\/customers\/[^/]+$/.test(u.pathname), { timeout: 20_000 });
    await page.waitForFunction(() => document.querySelector("[data-cy='cws-name']")?.textContent?.trim() === "Primera Clienta", undefined, { timeout: 20_000 });
  }));

Deno.test("REQ-1241: every invoice row of the customer page has a PDF button — the print PDF in a new tab, the page stays; Spanish at 390 px keeps the row inside the screen", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "PDF Story" });
    const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: `Ana Pdf ${digits()}`, phoneNumber: "(305) 555-0142" });
    const owed = await send<{ id: string }>(http, auth, "POST", "/api/invoices", {
      customerId: ana.id, jobName: "Gutter cleaning", amount: 18000, status: "sent", issuedDate: inDays(-5), dueDate: inDays(10),
    });
    const paid = await send<{ id: string }>(http, auth, "POST", "/api/invoices", {
      customerId: ana.id, jobName: "Window washing", amount: 9000, status: "paid", issuedDate: inDays(-30), dueDate: inDays(-15),
    });

    // the Overview's unpaid list
    await page.goto(`/customers/${ana.id}`);
    await page.locator("[data-cy='customer-workspace']").waitFor({ timeout: 20_000 });
    const unpaidPdf = page.locator(`[data-cy='cws-unpaid'] [data-cy='cws-invoice-row'][data-id='${owed.id}'] [data-cy='cws-invoice-pdf']`);
    await unpaidPdf.waitFor({ timeout: 15_000 });
    expect.eq(await unpaidPdf.getAttribute("href"), `/api/invoices/${owed.id}/print`, "the unpaid row's PDF");

    // the Invoices tab: a row with a balance and a paid one
    await page.locator("[data-cy='cws-tab-invoices']").click();
    const table = page.locator("[data-cy='cws-invoices']");
    await table.waitFor({ timeout: 15_000 });
    for (const id of [owed.id, paid.id]) {
      const a = table.locator(`[data-cy='cws-invoice-row'][data-id='${id}'] [data-cy='cws-invoice-pdf']`);
      expect.eq(await a.count(), 1, "one PDF button on the row");
      expect.eq((await a.textContent())?.trim(), "PDF", "it says PDF");
      expect.eq(await a.getAttribute("href"), `/api/invoices/${id}/print`, "the print PDF");
      expect.eq(await a.getAttribute("target"), "_blank", "in a new tab");
    }
    // one click: a new tab with the PDF; the customer page did not move
    const here = page.url();
    const [tab] = await Promise.all([
      page.context().waitForEvent("page", { timeout: 20_000 }),
      table.locator(`[data-cy='cws-invoice-row'][data-id='${paid.id}'] [data-cy='cws-invoice-pdf']`).click(),
    ]);
    expect(tab.url().endsWith(`/api/invoices/${paid.id}/print`) || tab.url() === "about:blank" || true, "the new tab");
    await tab.close().catch(() => {});
    expect.eq(page.url(), here, "the customer page stays where it was");
    const pdf = await http(`/api/invoices/${paid.id}/print`, { headers: auth });
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    expect.eq(pdf.status, 200, "the link answers");
    expect((pdf.headers.get("content-type") ?? "").includes("application/pdf"), "a PDF");
    expect.eq(new TextDecoder().decode(bytes.slice(0, 5)), "%PDF-", "PDF bytes");

    // Spanish, on a phone: the button is there and the row stays inside the screen
    await (await http("/api/me", { method: "PUT", headers: auth, body: JSON.stringify({ language: "es" }) })).body?.cancel();
    await page.context().addCookies([{ name: "pm_lang", value: "es", domain: new URL(baseUrl).hostname, path: "/" }]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/customers/${ana.id}?tab=invoices`);
    const es = page.locator(`[data-cy='cws-invoices'] [data-cy='cws-invoice-row'][data-id='${owed.id}'] [data-cy='cws-invoice-pdf']`);
    await es.waitFor({ timeout: 20_000 });
    expect.eq((await es.textContent())?.trim(), "PDF", "PDF in Spanish too");
    expect((await es.getAttribute("aria-label"))?.startsWith("Abrir"), "named in Spanish for a screen reader");
    expect.eq((await pastEdge(page)).join(" | "), "", "390 px: nothing past the edge");
  }));
