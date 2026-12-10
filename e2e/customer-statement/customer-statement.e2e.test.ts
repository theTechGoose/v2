/**
 * REQ-1214 — "Access to print account statements for their clients." On the
 * customer page, Statement (a secondary action in the header) opens a small
 * dialog: period presets, From/To, a live preview of the four totals, and
 * ONE primary "Print statement" that opens the statement's PDF for that
 * period in a new tab. At 390 px nothing is clipped or overlapping; in
 * Spanish it reads "Estado de cuenta". A customer with no invoices gets the
 * empty state.
 */
import { story, type StoryTools } from "#shots";

const JSON_HEADERS = { "content-type": "application/json" };
const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
const pad = (n: number) => String(n).padStart(2, "0");
const now = new Date();
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const Y = now.getFullYear();

async function signIn(
  http: StoryTools["http"],
  page: StoryTools["page"],
  baseUrl: string,
  lang: "en" | "es",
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
  if (!cookie) throw new Error(`sign-in: no session cookie (${JSON.stringify(body)})`);
  const auth = { ...JSON_HEADERS, cookie };
  await (await http("/api/me", {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ language: lang, name: "Statement Story" }),
  })).body?.cancel();
  const [name, value] = cookie.split("=");
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies([...hosts].flatMap((domain) => [
    { name, value, domain, path: "/" },
    { name: "pm_lang", value: lang, domain, path: "/" },
  ]));
  return auth;
}

async function post(http: StoryTools["http"], auth: Record<string, string>, url: string, body: unknown) {
  const r = await http(url, { method: "POST", headers: auth, body: JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${url} → ${r.status} ${JSON.stringify(json)}`);
  return json;
}

/** Three invoices and two payments: one bill from last year, part paid, still open; two this year. */
async function seed(http: StoryTools["http"], auth: Record<string, string>, name: string, language?: "es") {
  const c = await post(http, auth, "/api/customers", {
    name,
    address: "725 Frederick Rd, Myrtle Beach, SC 29577",
    ...(language ? { language } : {}),
  });
  const inv = (amount: number, jobName: string, issuedDate: string, dueDate: string) =>
    post(http, auth, "/api/invoices", { customerId: c.id, amount, jobName, status: "sent", issuedDate, dueDate });
  const old = await inv(300_00, "Fence repair", `${Y - 1}-03-10`, `${Y - 1}-04-09`);
  const deck = await inv(450_25, "Deck stain", `${Y}-01-01`, `${Y}-01-31`);
  await inv(125_00, "Gutter clean", `${Y}-01-01`, `${Y}-01-31`);
  await post(http, auth, "/api/payments", { invoiceId: old.id, amount: 100_00, method: "check", receivedAt: `${Y - 1}-03-20`, reference: "1042" });
  await post(http, auth, "/api/payments", { invoiceId: deck.id, amount: 200_00, method: "zelle", receivedAt: `${Y}-01-01` });
  return c;
}

/** An island may still be hydrating when its button appears: click until the page shows the effect. */
async function clickUntil(page: StoryTools["page"], selector: string, done: () => Promise<boolean>) {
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

const DIALOG = "[data-cy='cws-statement-dialog']";

/** expect.eq compares with ===: arrays are compared as JSON. */
const same = (expect: StoryTools["expect"], a: unknown, b: unknown, msg: string) =>
  expect.eq(JSON.stringify(a), JSON.stringify(b), msg);

async function openStatement(page: StoryTools["page"], customerId: string) {
  await page.goto(`/customers/${customerId}`);
  await page.locator(`[data-cy='customer-workspace'][data-customer='${customerId}']`).waitFor({ timeout: 20_000 });
  await clickUntil(page, "[data-cy='cws-statement']", async () => (await page.locator(DIALOG).count()) > 0);
}

/** The four totals and the period, read in one go once the dialog shows `period`. */
async function totals(page: StoryTools["page"], period: string) {
  await page.waitForFunction(
    ([sel, p]) => {
      const d = document.querySelector(sel);
      return d?.getAttribute("data-state") === "ready" && d.getAttribute("data-period") === p;
    },
    [DIALOG, period] as const,
    { timeout: 15_000 },
  );
  return await page.evaluate((sel) => {
    const d = document.querySelector(sel)!;
    const v = (k: string) => d.querySelector(`[data-cy='stmt-${k}']`)?.textContent?.trim() ?? "";
    return {
      opening: v("opening"),
      charges: v("charges"),
      payments: v("payments"),
      due: v("due"),
      pressed: [...d.querySelectorAll("[aria-pressed='true']")].map((b) => b.getAttribute("data-cy")),
      from: (d.querySelector("[data-cy='stmt-from']") as HTMLInputElement).value,
      to: (d.querySelector("[data-cy='stmt-to']") as HTMLInputElement).value,
      title: d.querySelector("h2")?.textContent?.trim(),
      print: d.querySelector("[data-cy='stmt-print']")?.textContent?.trim(),
      href: d.querySelector("[data-cy='stmt-print']")?.getAttribute("href"),
    };
  }, DIALOG);
}

/** Print statement: the new tab's request for the PDF of `period`, answered 200 application/pdf. */
async function printsPdf(page: StoryTools["page"], customerId: string, query: string) {
  const want = `/api/customers/${customerId}/statement/pdf?${query}`;
  const response = page.context().waitForEvent("response", {
    predicate: (r) => r.url().endsWith(want),
    timeout: 20_000,
  });
  const popup = page.waitForEvent("popup", { timeout: 20_000 });
  await page.locator(`${DIALOG} [data-cy='stmt-print']`).click();
  const res = await response;
  const headers = await res.allHeaders();
  await (await popup).close().catch(() => {});
  return { status: res.status(), type: headers["content-type"], disposition: headers["content-disposition"] };
}

Deno.test("REQ-1214: Statement on the customer page — the dialog opens on All time (an open bill from last year), the four totals change with the period, Print statement opens that period's PDF", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const auth = await signIn(http, page, baseUrl, "en");
    const c = await seed(http, auth, `Rosa Statement ${digits()}`);

    await openStatement(page, c.id);
    const header = await page.evaluate(() =>
      [...document.querySelectorAll(".cws-actions > .cws-btn")].map((b) => ({
        cy: b.getAttribute("data-cy"),
        primary: b.classList.contains("cws-btn--primary"),
      }))
    );
    expect.eq(header.filter((b) => b.primary).length, 1, "one solid primary in the header");
    expect.eq(header.find((b) => b.cy === "cws-statement")?.primary, false, "Statement is a secondary action");

    const all = await totals(page, `${Y - 1}-03-10..${TODAY}`);
    expect.eq(all.title, "Account statement", "the dialog's title");
    same(expect, all.pressed, ["stmt-preset-allTime"], "All time: something open was billed last year");
    same(expect, [all.opening, all.charges, all.payments, all.due], ["$0.00", "$875.25", "$300.00", "$575.25"], "all-time totals");
    same(expect, [all.from, all.to], [`${Y - 1}-03-10`, TODAY], "the period's dates");
    expect.eq(all.print, "Print statement", "the primary button");
    expect.eq(
      await page.locator(`${DIALOG} .cws-btn--primary`).count(),
      1,
      "ONE solid primary in the dialog",
    );

    await page.locator(`${DIALOG} [data-cy='stmt-preset-thisYear']`).click();
    const year = await totals(page, `${Y}-01-01..${TODAY}`);
    same(expect, year.pressed, ["stmt-preset-thisYear"], "This year is picked");
    same(expect, [year.opening, year.charges, year.payments, year.due], ["$200.00", "$575.25", "$200.00", "$575.25"], "this year's totals");

    // a custom period: last year alone
    await page.locator(`${DIALOG} [data-cy='stmt-to']`).fill(`${Y - 1}-12-31`);
    await page.locator(`${DIALOG} [data-cy='stmt-from']`).fill(`${Y - 1}-01-01`);
    const last = await totals(page, `${Y - 1}-01-01..${Y - 1}-12-31`);
    same(expect, last.pressed, [], "no preset once the dates are your own");
    same(expect, [last.opening, last.charges, last.payments, last.due], ["$0.00", "$300.00", "$100.00", "$200.00"], "last year's totals");

    const pdf = await printsPdf(page, c.id, `from=${Y - 1}-01-01&to=${Y - 1}-12-31`);
    expect.eq(pdf.status, 200, "the PDF answers 200");
    expect.eq(pdf.type, "application/pdf", "a PDF");
    expect.eq(pdf.disposition, `inline; filename="statement-${c.number}-${Y - 1}-12-31.pdf"`, "shown inline, named");
    expect.eq(await page.locator(DIALOG).count(), 1, "the dialog stays open behind the new tab");

    await page.locator(`${DIALOG} [data-cy='stmt-cancel']`).click();
    await page.locator(DIALOG).waitFor({ state: "detached", timeout: 10_000 });

    // a customer with no invoices: the empty state, nothing to print
    const empty = await post(http, auth, "/api/customers", { name: `Nadie ${digits()}` });
    await openStatement(page, empty.id);
    await page.locator(`${DIALOG}[data-state='empty'] [data-cy='stmt-empty']`).waitFor({ timeout: 15_000 });
    expect.eq(await page.locator(`${DIALOG} [data-cy='stmt-print']`).count(), 0, "no Print button when there is nothing to print");
  }));

Deno.test("REQ-1214: the Statement dialog at 390 px wide — nothing clipped, overflowing or overlapping; Print statement still opens the PDF", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const auth = await signIn(http, page, baseUrl, "en");
    const c = await seed(http, auth, `Rosa Phone ${digits()}`);
    await openStatement(page, c.id);
    await totals(page, `${Y - 1}-03-10..${TODAY}`);
    const layout = await page.evaluate((sel) => {
      const d = document.querySelector(sel) as HTMLElement;
      const r = (e: Element) => e.getBoundingClientRect();
      const boxes = (q: string) => [...d.querySelectorAll(q)].map(r);
      const overlaps = (list: DOMRect[]) =>
        list.some((a, i) =>
          list.some((b, j) =>
            j > i && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
          )
        );
      const clipped = [...d.querySelectorAll(".cws-stmt__val, .cws-stmt__lbl, .cws-stmt__chip, .cws-btn, input, h2")]
        .filter((e) => (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 1)
        .map((e) => e.textContent?.trim() || e.getAttribute("data-cy"));
      const header = [...document.querySelectorAll(".cws-actions > *")].map(r);
      return {
        dialog: { left: r(d).left, right: r(d).right },
        docOverflow: document.documentElement.scrollWidth > window.innerWidth,
        dialogOverflow: d.scrollWidth > d.clientWidth + 1,
        clipped,
        totalsOverlap: overlaps(boxes(".cws-stmt__total")),
        chipsOverlap: overlaps(boxes(".cws-stmt__chip")),
        datesOverlap: overlaps(boxes(".cws-stmt__dates .cws-field")),
        actionsOverlap: overlaps(boxes(".cws-stmt__actions .cws-btn")),
        headerOverlap: overlaps(header),
        headerOut: header.some((b) => b.right > window.innerWidth || b.left < 0),
      };
    }, DIALOG);
    expect(layout.dialog.left >= 0 && layout.dialog.right <= 390, `the dialog fits the screen (${JSON.stringify(layout.dialog)})`);
    expect.eq(layout.docOverflow, false, "no sideways scroll");
    expect.eq(layout.dialogOverflow, false, "nothing wider than the dialog");
    same(expect, layout.clipped, [], "no clipped label, value, chip or button");
    same(
      expect,
      [layout.totalsOverlap, layout.chipsOverlap, layout.datesOverlap, layout.actionsOverlap],
      [false, false, false, false],
      "nothing overlaps",
    );
    same(expect, [layout.headerOverlap, layout.headerOut], [false, false], "the header's actions, Statement among them, fit and do not overlap");
    const pdf = await printsPdf(page, c.id, `from=${Y - 1}-03-10&to=${TODAY}`);
    same(expect, [pdf.status, pdf.type], [200, "application/pdf"], "All time's PDF, from the first bill");
  }));

Deno.test("REQ-1214: in Spanish — Estado de cuenta, the presets and totals in Spanish, and a Spanish-reading customer's PDF", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const auth = await signIn(http, page, baseUrl, "es");
    const c = await seed(http, auth, `Rosa Español ${digits()}`, "es");
    await openStatement(page, c.id);
    await page.waitForFunction(
      () => document.querySelector("[data-cy='cws-statement']")?.textContent?.trim() === "Estado de cuenta",
      undefined,
      { timeout: 15_000 },
    );
    const all = await totals(page, `${Y - 1}-03-10..${TODAY}`);
    expect.eq(all.title, "Estado de cuenta", "the title in Spanish");
    expect.eq(all.print, "Imprimir estado de cuenta", "the button in Spanish");
    const words = await page.evaluate((sel) => {
      const d = document.querySelector(sel)!;
      return {
        chips: [...d.querySelectorAll(".cws-stmt__chip")].map((b) => b.textContent?.trim()),
        labels: [...d.querySelectorAll(".cws-stmt__lbl")].map((b) => b.textContent?.trim()),
        note: d.querySelector(".cws-stmt__note")?.textContent?.trim(),
      };
    }, DIALOG);
    same(expect, words.chips, ["Este mes", "Mes pasado", "Este año", "Todo"], "the presets in Spanish");
    same(expect, words.labels, ["Saldo anterior", "Cargos", "Pagos", "Monto a pagar"], "the totals in Spanish");
    expect.eq(words.note, "El estado de cuenta se imprime en español.", "her language");
    expect(all.due.includes("575.25") || all.due.includes("575,25"), `the amount due (${all.due})`);
    await page.locator(`${DIALOG} [data-cy='stmt-preset-thisYear']`).click();
    const year = await totals(page, `${Y}-01-01..${TODAY}`);
    expect(year.opening.includes("200"), `this year's opening balance (${year.opening})`);
    const pdf = await printsPdf(page, c.id, `from=${Y}-01-01&to=${TODAY}`);
    same(expect, [pdf.status, pdf.type], [200, "application/pdf"], "the PDF answers");
  }));
