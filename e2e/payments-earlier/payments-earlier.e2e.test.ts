/**
 * REQ-1275 — a payment from an earlier month stays on the Payments page
 * (part of REQ-1243: every payment can be edited).
 *
 * Seen on production 2026-12-11: an account whose 16 payments were all dated
 * before December read "Nothing's landed yet … No payments logged yet" — the
 * page listed only this month's payments, so an older one could not be found
 * or edited there, and the "Last 12 weeks" chart showed nothing.
 *
 * A customer paid $400 by check 40 days ago. On /payments: an "Earlier"
 * section lists it with its day and "Edit"; "Just landed" no longer says no
 * payment was ever logged; the 12-week chart draws it. Edit → the form starts
 * on the payment → $450 → the same row says $450 and the API agrees. At
 * 390 px in Spanish the row's buttons fit and do not cover the amount.
 */
import { story, type StoryTools } from "#shots";

const JSON_HEADERS = { "content-type": "application/json" };
const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
type Page = StoryTools["page"];

async function signIn(
  http: StoryTools["http"],
  page: Page,
  baseUrl: string,
  lang: "en" | "es",
) {
  const r = await http("/api/auth/verify", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ phoneNumber: `+1512${digits()}`, code: "000000" }),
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
  if (!cookie) throw new Error(`sign-in: no cookie (${JSON.stringify(body)})`);
  const auth = { ...JSON_HEADERS, cookie };
  await (await http("/api/me", {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ language: lang, name: "Earlier Payments Story" }),
  })).body?.cancel();
  const [name, value] = cookie.split("=");
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies(
    [...hosts].flatMap((domain) => [
      { name, value, domain, path: "/" },
      { name: "pm_lang", value: lang, domain, path: "/" },
    ]),
  );
  return auth;
}

async function json(http: StoryTools["http"], url: string, init: RequestInit) {
  const r = await http(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${url} → ${r.status} ${JSON.stringify(body)}`);
  return body;
}

/** a customer with a $1,000 invoice issued 45 days ago and a $400 check
 *  dated 40 days ago */
async function seed(http: StoryTools["http"], auth: Record<string, string>) {
  const tag = digits();
  const customer = await json(http, "/api/customers", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ name: `Olga Earlier ${tag}` }),
  });
  const issued = new Date();
  issued.setDate(issued.getDate() - 45);
  const invoice = await json(http, "/api/invoices", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      customerId: customer.id,
      jobName: `Deck stain ${tag}`,
      status: "sent",
      issuedDate: localDay(issued),
      lineItems: [{
        description: "Deck stain",
        quantity: 1,
        unit: "job",
        price: 100000,
      }],
      subtotalCents: 100000,
      amount: 100000,
    }),
  });
  const day = new Date();
  day.setDate(day.getDate() - 40);
  const payment = await json(http, "/api/payments", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({
      invoiceId: invoice.id,
      amount: 40000,
      method: "check",
      receivedAt: localDay(day),
      reference: "1042",
    }),
  });
  return { customer, invoice, payment, day };
}

/** what the page shows, read in one go */
const read = (page: Page) =>
  page.evaluate(() => {
    const vis = (e: Element | null) =>
      !!e && (e as HTMLElement).getBoundingClientRect().width > 0;
    const track = document.querySelector("[data-cy='payments-earlier-track']");
    const rows = [...(track?.querySelectorAll("[data-cy='payment-row']") ?? [])];
    const row = rows[0] as HTMLElement | undefined;
    const edit = row?.querySelector("[data-cy='pay-card-edit']") as
      | HTMLElement
      | null;
    const amt = row?.querySelector(".qdone__amt") as HTMLElement | null;
    const acts = row?.querySelector(".pcard__row-acts") as HTMLElement | null;
    const box = (e: HTMLElement | null | undefined) => {
      const r = e?.getBoundingClientRect();
      return r
        ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
        : null;
    };
    const a = box(amt), b = box(acts);
    const title = row?.querySelector(".qdone__title") as HTMLElement | null;
    const sub = row?.querySelector(".qdone__sub") as HTMLElement | null;
    const rb = row?.getBoundingClientRect();
    return {
      rowWidth: rb?.width ?? 0,
      rowHeight: rb?.height ?? 0,
      subFont: sub ? parseFloat(getComputedStyle(sub).fontSize) : 0,
      titleCut: !!title && title.scrollWidth > title.clientWidth + 1,
      rows: rows.length,
      rowText: (row?.innerText ?? "").replace(/\s+/g, " ").trim(),
      editShown: vis(edit),
      editText: (edit?.textContent ?? "").trim(),
      editBox: box(edit),
      amount: (amt?.textContent ?? "").trim(),
      overlap: !!a && !!b && a.left < b.right && b.left < a.right &&
        a.top < b.bottom && b.top < a.bottom,
      body: document.body.innerText,
      hero: (document.querySelector("h1.pph__title")?.textContent ?? "").trim(),
      avg: (document.querySelector("[data-cy='payments-kpi-avg']") as
        | HTMLElement
        | null)?.innerText.replace(/\s+/g, " ").trim() ?? "",
      chart: !!document.querySelector(".qside__card svg path"),
      docWidth: document.documentElement.scrollWidth,
    };
  });

Deno.test("REQ-1275: a payment from an earlier month is on /payments under Earlier, with Edit — corrected there, the same row and the API follow", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const auth = await signIn(http, page, baseUrl, "en");
    const { payment } = await seed(http, auth);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/payments");
    const firstRow = page.locator(
      "[data-cy='payments-earlier-track'] [data-cy='payment-row']",
    ).first();
    await firstRow.waitFor({ timeout: 20_000 });
    await firstRow.scrollIntoViewIfNeeded();
    const before = await read(page);
    await page.screenshot({ path: `${folder}/earlier-1280.png` });
    expect.eq(before.rows, 1, "the older payment is listed under Earlier");
    expect(
      before.rowText.includes("Olga Earlier") && before.rowText.includes("$400"),
      `the row names the customer and the amount (${before.rowText})`,
    );
    expect(
      !/\d+d ago/.test(before.rowText) && /[A-Z][a-z]{2} \d{1,2}, \d{4}/.test(before.rowText),
      `the row shows the day it was received, not a day count (${before.rowText})`,
    );
    expect(
      before.rowWidth >= 500 && before.rowHeight <= 96,
      `the row spans its column and stays one compact row (${before.rowWidth}×${before.rowHeight})`,
    );
    expect(
      before.subFont > 0 && before.subFont <= 14,
      `the row's second line is small print (${before.subFont}px)`,
    );
    expect(!before.titleCut, "the customer's name is not cut");
    expect(before.editShown, "Edit shows on the row without opening anything");
    expect.eq(before.editText, "Edit", "the control reads Edit");
    expect(
      !before.body.includes("No payments logged yet"),
      "the page does not say no payment was ever logged",
    );
    expect(
      before.body.includes("earlier payments are below"),
      "Just landed says this month is empty and points to the earlier ones",
    );
    expect(
      /this month/i.test(before.hero),
      `the headline is about this month (${before.hero})`,
    );
    expect(
      before.body.includes("Your earlier payments are listed below"),
      "the headline's line points to the earlier payments",
    );
    expect(
      before.avg.includes("5d") && !/no paid history/i.test(before.avg),
      `average days to pay counts the older payment (${before.avg})`,
    );
    expect(
      !/no paid history/i.test(before.body),
      "nothing on the page says there is no paid history",
    );
    expect(before.chart, "the 12-week chart draws the older payment");
    expect(
      !before.body.includes("Last 12 weeks · nothing yet"),
      "the chart does not read 'nothing yet'",
    );

    // Edit → the form starts on the payment
    const form = page.locator("[data-cy='pay-edit-form']");
    const btn = page.locator(
      "[data-cy='payments-earlier-track'] [data-cy='pay-card-edit']",
    ).first();
    for (let i = 0; i < 25 && !(await form.count()); i++) {
      await btn.click().catch(() => {});
      await page.waitForTimeout(400);
    }
    await form.waitFor({ timeout: 10_000 });
    const start = await page.evaluate(() => ({
      amount: Number(
        (document.querySelector("[data-cy='pay-edit-amount']") as HTMLInputElement)
          .value,
      ),
      check: document.querySelector("[data-cy='pay-edit-method-check']")
        ?.getAttribute("aria-pressed"),
      reference:
        (document.querySelector("[data-cy='pay-edit-reference']") as HTMLInputElement)
          .value,
    }));
    expect.eq(start.amount, 400, "the form starts on the payment's amount");
    expect.eq(start.check, "true", "… and its method");
    expect.eq(start.reference, "1042", "… and its reference");

    await page.locator("[data-cy='pay-edit-amount']").fill("450");
    const answered = page.waitForResponse((r) =>
      /\/api\/payments\/[^/]+$/.test(new URL(r.url()).pathname) &&
      r.request().method() === "PUT"
    );
    await page.locator("[data-cy='pay-edit-save']").click();
    expect.eq((await answered).status(), 200, "the save is accepted");
    await form.waitFor({ state: "detached", timeout: 15_000 });
    await page.waitForFunction(
      () =>
        (document.querySelector(
          "[data-cy='payments-earlier-track'] .qdone__amt",
        )?.textContent ?? "").includes("450"),
      undefined,
      { timeout: 15_000 },
    );
    const after = await read(page);
    await page.screenshot({ path: `${folder}/earlier-edited.png` });
    expect.eq(after.rows, 1, "still one row — the same payment");
    expect(after.amount.includes("$450"), `the row shows $450 (${after.amount})`);
    const stored = (await json(http, "/api/payments", { headers: auth }))
      .filter((p: { id: string }) => p.id === payment.id);
    expect.eq(stored.length, 1, "the same payment record");
    expect.eq(stored[0].amount, 45000, "the API has the corrected amount");
  }));

Deno.test("REQ-1275: at 390 px in Spanish the Earlier row's Editar fits, is big enough to tap and does not cover the amount", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const auth = await signIn(http, page, baseUrl, "es");
    await seed(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/payments");
    const row = page.locator(
      "[data-cy='payments-earlier-track'] [data-cy='payment-row']",
    ).first();
    await row.waitFor({ timeout: 20_000 });
    await row.scrollIntoViewIfNeeded();
    const got = await read(page);
    await page.screenshot({ path: `${folder}/earlier-390-es.png` });
    expect.eq(got.rows, 1, "the older payment is listed");
    expect(got.body.includes("Anteriores"), "the section is titled in Spanish");
    expect(
      /este mes/i.test(got.hero) && !/historial de pagos/i.test(got.body),
      `the headline is about this month and nothing says there is no history (${got.hero})`,
    );
    expect.eq(got.editText, "Editar", "the control reads Editar");
    expect(
      !!got.editBox && got.editBox.left >= 0 && got.editBox.right <= 390,
      `Editar is inside the screen (${JSON.stringify(got.editBox)})`,
    );
    expect(
      !!got.editBox && got.editBox.bottom - got.editBox.top >= 32,
      `Editar is tall enough to tap (${JSON.stringify(got.editBox)})`,
    );
    expect(!got.overlap, "the buttons do not cover the amount");
    expect(!got.titleCut, "the customer's name is not cut");
    expect(
      got.subFont > 0 && got.subFont <= 14,
      `the row's second line is small print (${got.subFont}px)`,
    );
    expect(got.docWidth <= 390, `no sideways scroll (${got.docWidth})`);
    expect(
      /\d{1,2} [a-z]{3} \d{4}/.test(got.rowText),
      `the day reads in Spanish (${got.rowText})`,
    );
  }));
