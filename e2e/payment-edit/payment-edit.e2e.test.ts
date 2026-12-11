/**
 * REQ-1215 — a client's issue sheet, 12/2/2026: "Ability to edit all
 * information on payments because if mistake is made there is no way to
 * correct it."
 *
 * A customer with two invoices (A $1,000, B $300) and a payment recorded with
 * the wrong amount and method ($1,000 cash on A, really a $450 check). On
 * /payments: Edit → the form starts on the payment → $450, Check, another
 * day, a reference → the card says so and A reopens part-paid; Edit → move it
 * to B ($300) → A owes it all, B is paid; Edit → Delete payment → "Keep it",
 * then "Yes, delete" → gone, B open again. The same Edit from the customer
 * page's Payments tab; at 390 px nothing clipped or overlapping; Spanish.
 */
import { story, type StoryTools } from "#shots";

const JSON_HEADERS = { "content-type": "application/json" };
const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function signIn(
  http: StoryTools["http"],
  page: StoryTools["page"],
  baseUrl: string,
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
    body: JSON.stringify({ language: "en", name: "Payment Edit Story" }),
  })).body?.cancel();
  const [name, value] = cookie.split("=");
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies(
    [...hosts].flatMap((domain) => [
      { name, value, domain, path: "/" },
      { name: "pm_lang", value: "en", domain, path: "/" },
    ]),
  );
  return { auth, hosts: [...hosts] };
}

async function json(
  http: StoryTools["http"],
  url: string,
  init: RequestInit,
) {
  const r = await http(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${url} → ${r.status} ${JSON.stringify(body)}`);
  return body;
}

type Page = StoryTools["page"];

/** expect.eq compares by identity: arrays are compared as JSON */
function same(
  expect: { eq: (a: unknown, b: unknown, msg: string) => unknown },
  got: unknown,
  want: unknown,
  msg: string,
) {
  expect.eq(JSON.stringify(got), JSON.stringify(want), msg);
}

/** click an island's button until its dialog shows (it may not be hydrated yet) */
async function openEdit(page: Page, opener: string) {
  const form = page.locator("[data-cy='pay-edit-form']");
  const btn = page.locator(opener).first();
  await btn.waitFor({ timeout: 20_000 });
  for (let i = 0; i < 25 && !(await form.count()); i++) {
    await btn.click().catch(() => {});
    await page.waitForTimeout(400);
  }
  await form.waitFor({ timeout: 10_000 });
  return form;
}

/** Save (or Yes, delete) and wait for the request's answer + the dialog gone */
async function submit(page: Page, button: string, method: "PUT" | "DELETE") {
  const answered = page.waitForResponse((r) =>
    /\/api\/payments\/[^/]+$/.test(new URL(r.url()).pathname) &&
    r.request().method() === method
  );
  await page.locator(button).click();
  const res = await answered;
  await page.locator("[data-cy='pay-edit-form']").waitFor({
    state: "detached",
    timeout: 15_000,
  });
  return res.status();
}

Deno.test("REQ-1215: correct a payment on /payments — amount, method, date, reference; move it to the customer's other invoice; delete it through the inline confirm; the same from the customer page; 390 px; Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth, hosts } = await signIn(http, page, baseUrl);
    const tag = digits();
    const rosa = await json(http, "/api/customers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name: `Rosa Edit ${tag}` }),
    });
    const invoice = (job: string, cents: number) =>
      json(http, "/api/invoices", {
        method: "POST",
        headers: auth,
        body: JSON.stringify({
          customerId: rosa.id,
          jobName: job,
          status: "sent",
          lineItems: [{
            description: job,
            quantity: 1,
            unit: "job",
            price: cents,
          }],
          subtotalCents: cents,
          amount: cents,
        }),
      });
    const a = await invoice(`Fence repair ${tag}`, 100000);
    const b = await invoice(`Gate latch ${tag}`, 30000);
    const pay = await json(http, "/api/payments", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        invoiceId: a.id,
        amount: 100000,
        method: "cash",
        receivedAt: new Date().toISOString(),
        reference: "wrong",
      }),
    });
    const inv = (id: string) =>
      json(http, `/api/invoices/${id}`, { headers: auth });
    expect.eq(
      (await inv(a.id)).status,
      "paid",
      "seeded: the wrong payment paid A",
    );

    // (1) /payments → Edit: the form starts on the payment
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/payments");
    let form = await openEdit(page, "[data-cy='pay-card-edit']");
    const start = await page.evaluate(() => ({
      amount:
        (document.querySelector(
          "[data-cy='pay-edit-amount']",
        ) as HTMLInputElement).value,
      cash: document.querySelector("[data-cy='pay-edit-method-cash']")
        ?.getAttribute("aria-pressed"),
      reference:
        (document.querySelector(
          "[data-cy='pay-edit-reference']",
        ) as HTMLInputElement).value,
      invoice:
        (document.querySelector(
          "[data-cy='pay-edit-invoice']",
        ) as HTMLSelectElement).value,
      options: [
        ...(document.querySelector(
          "[data-cy='pay-edit-invoice']",
        ) as HTMLSelectElement).options,
      ].map((o) => o.value),
      del: !!document.querySelector("[data-cy='pay-edit-delete']"),
    }));
    same(expect, [start.amount, start.cash, start.reference, start.invoice], [
      "1000",
      "true",
      "wrong",
      a.id,
    ], "pre-filled with the payment");
    same(
      expect,
      start.options.sort(),
      [a.id, b.id].sort(),
      "the picker offers this customer's invoices only",
    );
    expect(start.del, "Delete payment is offered");
    await page.screenshot({ path: `${folder}/edit-1280.png` });

    // correct amount, method, date, reference
    const firstOfMonth = new Date();
    firstOfMonth.setDate(1);
    const newDay = localDay(firstOfMonth);
    await form.locator("[data-cy='pay-edit-amount']").fill("450");
    await form.locator("[data-cy='pay-edit-method-check']").click();
    await form.locator("[data-cy='pay-edit-date']").fill(newDay);
    await form.locator("[data-cy='pay-edit-reference']").fill("Check 1042");
    expect.eq(
      await submit(page, "[data-cy='pay-edit-save']", "PUT"),
      200,
      "PUT /payments/:id",
    );
    const edited = await json(http, `/api/payments/${pay.id}`, {
      headers: auth,
    });
    same(
      expect,
      [
        edited.amount,
        edited.method,
        edited.reference,
        localDay(new Date(edited.receivedAt)),
      ],
      [45000, "check", "Check 1042", newDay],
      "stored corrected",
    );
    await page.locator("[data-cy='pay-edited']").first().waitFor({
      timeout: 15_000,
    });
    const row = await page.evaluate(() => ({
      text: document.querySelector(".qlay")?.textContent ?? "",
      hero: document.querySelector(".pph__title-amount")?.textContent ?? "",
    }));
    expect(row.text.includes("$450"), "the row shows $450");
    expect(/Edited /.test(row.text), "the row says Edited");
    expect(
      row.hero.replace(/\s/g, "").includes("450"),
      `the month total follows (${row.hero})`,
    );
    const a1 = await inv(a.id);
    same(
      expect,
      [a1.status, a1.paidCents],
      ["pending", 45000],
      "A reopened, part-paid",
    );

    // (2) move it to B — with the amount B owes
    form = await openEdit(page, "[data-cy='pay-card-edit']");
    await form.locator("[data-cy='pay-edit-invoice']").selectOption(b.id);
    await form.locator("[data-cy='pay-edit-amount']").fill("300");
    expect.eq(
      await submit(page, "[data-cy='pay-edit-save']", "PUT"),
      200,
      "moved",
    );
    const [a2, b2] = [await inv(a.id), await inv(b.id)];
    same(
      expect,
      [a2.status, a2.paidCents ?? 0],
      ["sent", 0],
      "A owes it all again",
    );
    same(expect, [b2.status, b2.paidCents], ["paid", 30000], "B is paid by it");
    await page.waitForFunction(
      (num) =>
        document.querySelector(".qlay")?.textContent?.includes(num) ?? false,
      b2.number ?? "",
      { timeout: 15_000 },
    ).catch(() => {});
    if (b2.number) {
      expect(
        (await page.locator(".qlay").innerText()).includes(b2.number),
        `the row names ${b2.number}`,
      );
    }

    // (3) delete: Keep it first, then Yes, delete
    form = await openEdit(page, "[data-cy='pay-card-edit']");
    await form.locator("[data-cy='pay-edit-delete']").click();
    await form.locator("[data-cy='pay-edit-delete-ask']").waitFor();
    await expect.see("Delete this payment?");
    await form.locator("[data-cy='pay-edit-delete-keep']").click();
    expect.eq(
      await form.locator("[data-cy='pay-edit-delete-ask']").count(),
      0,
      "Keep it closes the question",
    );
    await form.locator("[data-cy='pay-edit-delete']").click();
    expect.eq(
      await submit(page, "[data-cy='pay-edit-delete-yes']", "DELETE"),
      200,
      "DELETE /payments/:id",
    );
    await page.locator("[data-cy='pay-card-edit']").waitFor({
      state: "detached",
      timeout: 15_000,
    });
    const b3 = await inv(b.id);
    same(
      expect,
      [b3.status, b3.paidCents ?? 0],
      ["sent", 0],
      "B is open again",
    );
    expect.eq(
      (await json(http, "/api/payments", { headers: auth })).length,
      0,
      "the payment is gone",
    );

    // (4) the customer page's Payments tab — the same Edit
    await json(http, "/api/payments", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        invoiceId: a.id,
        amount: 20000,
        method: "cash",
        // the 1st of the month: an older payment, a compact row on /payments
        receivedAt: new Date(`${newDay}T12:00:00`).toISOString(),
      }),
    });
    await page.goto(`/customers/${rosa.id}?tab=payments`);
    form = await openEdit(page, "[data-cy='cws-payment-edit']");
    await form.locator("[data-cy='pay-edit-amount']").fill("250");
    expect.eq(
      await submit(page, "[data-cy='pay-edit-save']", "PUT"),
      200,
      "saved from the customer page",
    );
    await page.locator("[data-cy='cws-payments'] [data-cy='pay-edited']")
      .waitFor({ timeout: 15_000 });
    const ws = await page.locator("[data-cy='cws-payments']").innerText();
    expect(ws.includes("$250.00"), `the customer's row shows $250.00 (${ws})`);
    expect.eq((await inv(a.id)).paidCents, 25000, "A's paid follows");

    // (5) 390 px: the dialog and the rows fit, nothing clipped or overlapping
    await page.setViewportSize({ width: 390, height: 844 });
    form = await openEdit(page, "[data-cy='cws-payment-edit']");
    const fit = await page.evaluate(() => {
      const f = document.querySelector("[data-cy='pay-edit-form']")!;
      const r = f.getBoundingClientRect();
      const clipped = [...f.querySelectorAll("button, label, select, input")]
        .filter((el) =>
          (el as HTMLElement).scrollWidth >
            (el as HTMLElement).clientWidth + 1 &&
          el.tagName !== "INPUT" && el.tagName !== "SELECT"
        )
        .map((el) => (el as HTMLElement).innerText.slice(0, 30));
      const outside = [...f.querySelectorAll("button, select, input")]
        .filter((el) => {
          const b = el.getBoundingClientRect();
          return b.left < r.left - 1 || b.right > r.right + 1;
        })
        .map((el) => el.getAttribute("data-cy"));
      return {
        left: r.left,
        right: r.right,
        docWidth: document.documentElement.scrollWidth,
        clipped,
        outside,
      };
    });
    await page.screenshot({ path: `${folder}/edit-390.png` });
    expect(
      fit.left >= 0 && fit.right <= 390,
      `the dialog is inside the screen (${fit.left}–${fit.right})`,
    );
    same(expect, fit.clipped, [], "no clipped label or button");
    same(expect, fit.outside, [], "no control outside the dialog");
    await page.locator("[data-cy='pay-edit-cancel']").click();
    await form.waitFor({ state: "detached" });
    // the table's Edit is inside the screen and does not sit on the amount
    const cells = await page.evaluate(() => {
      const row = document.querySelector("[data-cy='cws-payment-row']")!;
      const btn = row.querySelector("[data-cy='cws-payment-edit']")!
        .getBoundingClientRect();
      const amt = row.querySelector("td.num b")!.getBoundingClientRect();
      return {
        btnRight: btn.right,
        btnLeft: btn.left,
        amtRight: amt.right,
        docWidth: document.documentElement.scrollWidth,
      };
    });
    await page.screenshot({ path: `${folder}/customer-390.png` });
    expect(
      cells.btnRight <= 390 && cells.btnLeft >= cells.amtRight,
      `Edit beside the amount, on screen (${JSON.stringify(cells)})`,
    );
    // /payments at 390: the row's Edit and Chargeback do not overlap its amount
    await page.goto("/payments");
    await page.locator("[data-cy='pay-card-edit']").first().waitFor({
      timeout: 20_000,
    });
    await page.locator("[data-cy='pay-card-edit']").first()
      .scrollIntoViewIfNeeded();
    const card = await page.evaluate(() => {
      const box = (el: Element | null | undefined) =>
        el?.getBoundingClientRect();
      const hit = (a?: DOMRect, b?: DOMRect) =>
        !!a && !!b &&
        !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top ||
          b.bottom <= a.top);
      const edit = document.querySelector("[data-cy='pay-card-edit']")!;
      const holder = edit.closest(
        "[data-cy='payment-row'], [data-cy='payment-card']",
      )!;
      const btn = box(edit)!;
      const cb = box(holder.querySelector("[data-cy='pay-card-chargeback']"))!;
      const amt = box(holder.querySelector(".qdone__amt, .pcard__amount"));
      return {
        kind: holder.getAttribute("data-cy"),
        overlap: hit(btn, cb) || hit(btn, amt) || hit(cb, amt),
        right: Math.max(btn.right, cb.right),
        docWidth: document.documentElement.scrollWidth,
      };
    });
    await page.screenshot({ path: `${folder}/payments-390.png` });
    expect(
      !card.overlap && card.right <= 390,
      `Edit, Chargeback and the amount apart, on screen (${
        JSON.stringify(card)
      })`,
    );

    // (6) Spanish
    await (await http("/api/me", {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ language: "es" }),
    })).body?.cancel();
    await page.context().addCookies(
      hosts.map((domain) => ({
        name: "pm_lang",
        value: "es",
        domain,
        path: "/",
      })),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/customers/${rosa.id}?tab=payments`);
    form = await openEdit(page, "[data-cy='cws-payment-edit']");
    await page.waitForFunction(
      () =>
        document.querySelector("[data-cy='pay-edit-form']")?.textContent
          ?.includes("Editar pago") ?? false,
      undefined,
      { timeout: 10_000 },
    ).catch(() => {});
    const es = await form.innerText();
    for (
      const s of [
        "Editar pago",
        "Aplicado a la factura",
        "Guardar cambios",
        "Cancelar",
        "Eliminar pago",
        "Las correcciones no se le envían al cliente.",
      ]
    ) {
      expect(es.includes(s), `Spanish: ${s}`);
    }
    await page.screenshot({ path: `${folder}/edit-es.png` });
  }));
