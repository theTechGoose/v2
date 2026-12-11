/**
 * REQ-1216 — client issue sheet, 2026-12-02: "Reports, Alex wants to know how
 * much he sold on November, automatically in total."
 *
 * /reports opens with "Sales by month": a highlighted month (Sold, the
 * invoices issued, Collected) over the year's twelve-row table. Seeded
 * through the app's own API: two invoices issued in November 2026 (plus a
 * draft that must not count), one in December 2026, a partial payment
 * received in November and one in December.
 */
import { story, type StoryTools } from "#shots";
import { answerQuestions } from "../_shared/onboarding-answers.ts";

const JSON_HEADERS = { "content-type": "application/json" };
const phone = () =>
  `+1512${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`;

async function signIn(
  http: StoryTools["http"],
  page: StoryTools["page"],
  baseUrl: string,
) {
  const r = await http("/api/auth/verify", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ phoneNumber: phone(), code: "000000" }),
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
  await answerQuestions(http, auth, {
    name: "Alex Sales",
    businessName: "Alex Roofing",
  });
  await (await http("/api/me", {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ language: "en" }),
  })).body?.cancel();
  const [name, value] = cookie.split("=");
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies([...hosts].flatMap((domain) => [
    { name, value, domain, path: "/" },
    { name: "pm_lang", value: "en", domain, path: "/" },
  ]));
  return auth;
}

async function post(
  http: StoryTools["http"],
  auth: Record<string, string>,
  path: string,
  payload: unknown,
) {
  const res = await http(path, {
    method: "POST",
    headers: auth,
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(`${path} ${res.status}: ${JSON.stringify(body)}`);
  }
  return body;
}

async function clickUntil(
  page: StoryTools["page"],
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await done()) return;
    try {
      await page.locator(selector).first().click({ timeout: 2_000 });
    } catch { /* not clickable yet */ }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

/** the highlighted month's figures, read in one go */
function readHero(page: StoryTools["page"]) {
  return page.evaluate(() => {
    const q = (s: string) =>
      (document.querySelector(`[data-cy='${s}']`)?.textContent ?? "").trim();
    return {
      month: q("sales-month-name"),
      sold: q("sales-sold"),
      count: q("sales-count"),
      collected: q("sales-collected"),
      dataMonth: document.querySelector("[data-cy='sales-by-month']")
        ?.getAttribute("data-month") ?? "",
      url: location.search,
    };
  });
}

/** nothing wider than the window, no cell or figure cut, no overlap in the hero */
function layoutProblems(page: StoryTools["page"]) {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) {
      out.push(`page ${document.documentElement.scrollWidth} > ${vw}`);
    }
    const sec = document.querySelector("[data-cy='sales-by-month']")!;
    const scroll = sec.querySelector(".rs__scroll") as HTMLElement;
    if (scroll.scrollWidth > scroll.clientWidth + 1) {
      out.push(`table ${scroll.scrollWidth} > ${scroll.clientWidth}`);
    }
    const box = sec.getBoundingClientRect();
    for (
      const el of sec.querySelectorAll<HTMLElement>(
        ".rs__month, .rs__fig-val, .rs__fig-sub, .rs__fig-lbl, th, td, .rp__chip",
      )
    ) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      if (el.scrollWidth > el.clientWidth + 1) {
        out.push(`clipped: ${el.className || el.tagName} "${el.textContent}"`);
      }
      if (r.left < box.left - 1 || r.right > box.right + 1) {
        out.push(`outside: ${el.className || el.tagName} "${el.textContent}"`);
      }
    }
    const figs = [...sec.querySelectorAll(".rs__fig")].map((f) =>
      f.getBoundingClientRect()
    );
    if (
      figs.length === 2 &&
      !(figs[0].bottom <= figs[1].top + 1 || figs[0].right <= figs[1].left + 1)
    ) out.push("the Sold and Collected cards overlap");
    return out;
  });
}

Deno.test("REQ-1216: /reports opens on the latest month with sales; picking November 2026 shows its Sold total, invoice count and Collected without a download; the year table and its total; the year switcher; ?month= opens it directly at 390 px and in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const auth = await signIn(http, page, baseUrl);
    const cust = await post(http, auth, "/api/customers", {
      name: "Ana Torres",
    });
    const inv = (amount: number, issuedDate: string, status = "sent") =>
      post(http, auth, "/api/invoices", {
        customerId: cust.id,
        amount,
        status,
        issuedDate,
        dueDate: issuedDate,
      });
    const nov1 = await inv(120000, "2026-11-04");
    await inv(35050, "2026-11-21");
    await inv(99900, "2026-11-25", "draft"); // not sold
    const dec = await inv(90000, "2026-12-02");
    await inv(30000, "2025-06-15"); // a second year for the year switcher
    // a partial payment received in November, one in December
    await post(http, auth, "/api/payments", {
      invoiceId: nov1.id,
      amount: 40000,
      method: "check",
      receivedAt: "2026-11-28",
    });
    await post(http, auth, "/api/payments", {
      invoiceId: dec.id,
      amount: 10000,
      method: "zelle",
      receivedAt: "2026-12-05",
    });

    // 1. /reports: the latest month with sales (December 2026) is highlighted
    await page.setViewportSize({ width: 1280, height: 900 });
    const loaded = page.waitForResponse(
      (r) => r.url().includes("/analytics/sales-by-month") && r.ok(),
      { timeout: 30_000 },
    );
    await page.goto("/reports");
    await loaded;
    await page.locator("[data-cy='sales-row-2026-11']").waitFor({
      timeout: 20_000,
    });
    const first = await readHero(page);
    expect.eq(first.month, "December 2026", "the default month");
    expect.eq(first.sold, "$900.00", "December's Sold");
    expect.eq(first.url, "?month=2026-12", "the month rides in the URL");
    // the sales section sits above the CSV steps
    const order = await page.evaluate(() => {
      const s = document.querySelector("[data-cy='sales-by-month']")!;
      const csv = document.querySelector("[data-cy='report-slice-invoices']")!;
      return !!(s.compareDocumentPosition(csv) &
        Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(order, "Sales by month comes before the CSV downloads");

    // 2. pick November 2026 in the table (one click)
    await clickUntil(
      page,
      "[data-cy='sales-row-2026-11'] button",
      async () => (await readHero(page)).dataMonth === "2026-11",
    );
    const nov = await readHero(page);
    expect.eq(nov.month, "November 2026", "the picked month");
    expect.eq(nov.sold, "$1,550.50", "November's Sold (the draft not in it)");
    expect.eq(nov.count, "2 invoices issued", "November's invoice count");
    expect.eq(nov.collected, "$400.00", "November's Collected");
    expect.eq(nov.url, "?month=2026-11", "the URL follows the pick");
    const table = await page.evaluate(() => {
      const row = (cy: string) =>
        [...document.querySelectorAll(
          `[data-cy='${cy}'] th, [data-cy='${cy}'] td`,
        )]
          .map((c) => (c as HTMLElement).innerText.trim()); // rendered text
      return {
        rows: document.querySelectorAll("[data-cy^='sales-row-']").length,
        nov: row("sales-row-2026-11"),
        total: row("sales-total-row"),
        on: document.querySelector(".rs__row--on")?.getAttribute("data-cy"),
        years: [...document.querySelectorAll("[data-cy^='sales-year-']")]
          .map((b) => (b.textContent ?? "").trim()),
      };
    });
    expect.eq(table.rows, 12, "twelve months");
    expect.eq(
      table.nov.join(" | "),
      "November | 2 | $1,550.50 | $400.00",
      "the November row",
    );
    expect.eq(
      table.total.join(" | "),
      "2026 total | 3 | $2,450.50 | $500.00",
      "the year total row",
    );
    expect.eq(table.on, "sales-row-2026-11", "the picked row is marked");
    expect.eq(table.years.join(","), "2026,2025", "only years with data");
    const wide = await layoutProblems(page);
    expect(wide.length === 0, `1280 px layout: ${wide.join("; ")}`);
    await page.locator("[data-cy='sales-by-month']").screenshot({
      path: `${folder}/sales-nov-1280.png`,
    });

    // the year switcher: 2025 shows its own month and total
    const y2025 = page.waitForResponse(
      (r) => r.url().includes("/analytics/sales-by-month?year=2025") && r.ok(),
      { timeout: 20_000 },
    );
    await page.locator("[data-cy='sales-year-2025']").click();
    await y2025;
    await page.waitForFunction(
      () =>
        document.querySelector("[data-cy='sales-by-month']")
          ?.getAttribute("data-month") === "2025-06",
      undefined,
      { timeout: 20_000 },
    );
    const june = await readHero(page);
    expect.eq(june.month, "June 2025", "2025's month with sales");
    expect.eq(june.sold, "$300.00", "June 2025's Sold");
    expect.eq(june.url, "?month=2025-06", "the URL follows the year");

    // 3. ?month=2026-11 opens November directly — on a 390 px phone
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/reports?month=2026-11");
    await page.locator("[data-cy='sales-row-2026-11']").waitFor({
      timeout: 20_000,
    });
    const phoneHero = await readHero(page);
    expect.eq(phoneHero.month, "November 2026", "?month= on a phone");
    expect.eq(phoneHero.sold, "$1,550.50", "Sold on a phone");
    expect.eq(phoneHero.collected, "$400.00", "Collected on a phone");
    const narrow = await layoutProblems(page);
    expect(narrow.length === 0, `390 px layout: ${narrow.join("; ")}`);
    await page.locator("[data-cy='sales-by-month']").screenshot({
      path: `${folder}/sales-nov-390.png`,
    });

    // 4. in Spanish
    await page.goto("/reports?month=2026-11&lang=es");
    await page.locator("[data-cy='sales-row-2026-11']").waitFor({
      timeout: 20_000,
    });
    await page.waitForFunction(
      () =>
        (document.querySelector("[data-cy='sales-month-name']")?.textContent ??
          "").includes("noviembre") ||
        (document.querySelector("[data-cy='sales-month-name']")?.textContent ??
          "").includes("Noviembre"),
      undefined,
      { timeout: 20_000 },
    );
    const es = await page.evaluate(() => {
      const q = (s: string) =>
        (document.querySelector(s)?.textContent ?? "").trim();
      return {
        title: q("[data-cy='sales-by-month'] .rp__title"),
        month: q("[data-cy='sales-month-name']"),
        sold: q("[data-cy='sales-sold']"),
        soldLbl: q(".rs__fig--sold .rs__fig-lbl"),
        count: q("[data-cy='sales-count']"),
        collLbl: q(".rs__fig--coll .rs__fig-lbl"),
        total: q("[data-cy='sales-total-row'] th"),
      };
    });
    expect.eq(es.title, "Ventas por mes", "Spanish title");
    expect.eq(es.month, "Noviembre de 2026", "Spanish month");
    expect.eq(es.sold, "$1,550.50", "Sold in Spanish");
    expect.eq(es.soldLbl, "Vendido", "Spanish Sold label");
    expect.eq(es.count, "2 facturas emitidas", "Spanish invoice count");
    expect.eq(es.collLbl, "Cobrado", "Spanish Collected label");
    expect.eq(es.total, "Total 2026", "Spanish year total");
    const esNarrow = await layoutProblems(page);
    expect(esNarrow.length === 0, `390 px Spanish: ${esNarrow.join("; ")}`);
    await page.locator("[data-cy='sales-by-month']").screenshot({
      path: `${folder}/sales-nov-390-es.png`,
    });
  }));

Deno.test("REQ-1216: an account with no invoices sees an honest empty state, not a table of zeros", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    await signIn(http, page, baseUrl);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/reports");
    await page.locator("[data-cy='sales-empty']").waitFor({ timeout: 30_000 });
    const s = await page.evaluate(() => ({
      text: (document.querySelector("[data-cy='sales-empty']")?.textContent ??
        "").trim(),
      table: document.querySelectorAll("[data-cy='sales-table']").length,
    }));
    expect(
      s.text.startsWith("No invoices issued yet"),
      `the empty state (${s.text})`,
    );
    expect.eq(s.table, 0, "no table");
    await page.locator("[data-cy='sales-by-month']").screenshot({
      path: `${folder}/sales-empty.png`,
    });
  }));
