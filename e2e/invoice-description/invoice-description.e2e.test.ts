/**
 * REQ-1177 — Raphael, 2026-11-30: "in invoices, my clients want the ability to
 * put an optional description … allow me to add a description to any invoice
 * optionally." On the real shell: New invoice opens as service + price with
 * no description box; "+ Add a description" opens one; what is typed is saved
 * on the invoice and shown on the customer's page; Edit invoice changes it
 * and an emptied box removes it. An invoice drawn from a quote takes one too,
 * shown next to the quote's job details.
 */
import { story, type StoryTools } from "#shots";
import { ensureService, fillInvoiceLine } from "../_shared/service-lines.ts";

const JSON_HEADERS = { "content-type": "application/json" };
const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);

async function signIn(
  http: StoryTools["http"],
  page: StoryTools["page"],
  baseUrl: string,
) {
  // 512-2xx: an exchange that never starts with 1 (REQ-1171's note: those are refused)
  const phone = `+15122${digits().slice(1)}`;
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
  const me = await http("/api/me", {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ language: "en", name: "Description Story" }),
  });
  await me.body?.cancel();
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

/** an island may still be hydrating when its button appears: click until the page shows the effect */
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
      // not clickable yet: the polls below say whether the effect landed
    }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

type Invoice = Record<string, unknown> & { id: string };

async function invoicesOf(
  http: StoryTools["http"],
  auth: Record<string, string>,
): Promise<Invoice[]> {
  return await (await http("/api/invoices", { headers: auth })).json();
}

/** the description the customer's page shows (null when it shows none) */
async function shownOnCustomerPage(
  page: StoryTools["page"],
  id: string,
): Promise<string | null> {
  await page.goto(`/i/${id}`);
  await page.locator("[data-cy='invoice-doc']").waitFor({ timeout: 15_000 });
  return await page.evaluate(() =>
    document.querySelector("[data-cy='invoice-note']")?.textContent ?? null
  );
}

/** open the invoice's edit form, set its description box, save, and wait for the server's answer */
async function editDescription(
  page: StoryTools["page"],
  id: string,
  expectShown: string,
  next: string,
): Promise<void> {
  await page.goto(`/invoices?open=${id}`);
  const panel = page.locator("[data-cy='invoice-detail']");
  await clickUntil(
    page,
    "[data-cy='invoice-edit']",
    async () =>
      await panel.locator("[data-cy='invoice-edit-form']").isVisible(),
  );
  const box = panel.locator("[data-cy='invoice-edit-description']");
  await box.waitFor({ timeout: 10_000 });
  const shown = await box.inputValue();
  if (shown !== expectShown) {
    throw new Error(
      `the edit box shows ${JSON.stringify(shown)}, not ${
        JSON.stringify(expectShown)
      }`,
    );
  }
  await box.fill(next);
  const saved = page.waitForResponse((r) =>
    r.request().method() === "PUT" && r.url().includes(`/api/invoices/${id}`)
  );
  await panel.locator("[data-cy='invoice-edit-save']").click();
  const res = await saved;
  if (res.status() !== 200) {
    throw new Error(`the save answered ${res.status()}`);
  }
}

const TYPED = "Back yard only.\nGate code 1234";

Deno.test("REQ-1177: New invoice has no description box until '+ Add a description'; the typed one is saved, shown to the owner and on the customer's page; Edit changes it and an emptied box removes it", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl);
    const mow = await ensureService(http, auth, "Mowing");

    await page.goto("/invoices");
    await clickUntil(
      page,
      "[data-cy='invoice-new']",
      async () =>
        await page.locator("[data-cy='new-invoice-modal']").isVisible(),
    );
    const modal = page.locator("[data-cy='new-invoice-modal']");
    await modal.locator(
      "[data-cy='new-invoice-line-service-0'] [data-cy='search-select-input']",
    ).waitFor({ timeout: 15_000 });
    expect.eq(
      await modal.locator("[data-cy='new-invoice-description']").count(),
      0,
      "the form opens with no description box",
    );
    expect.eq(
      (await modal.locator("[data-cy='new-invoice-description-add']")
        .innerText()).trim(),
      "Add a description",
      "the add button's label",
    );

    await fillInvoiceLine(page, 0, mow, "80");
    await clickUntil(
      page,
      "[data-cy='new-invoice-description-add']",
      async () =>
        await modal.locator("[data-cy='new-invoice-description']").isVisible(),
    );
    expect.eq(
      await modal.locator("[data-cy='new-invoice-description-add']").count(),
      0,
      "the add button made way for the box",
    );
    expect.eq(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("data-cy") ?? null
      ),
      "new-invoice-description",
      "the box is ready to type in",
    );
    const box = modal.locator("[data-cy='new-invoice-description']");
    expect.eq(await box.getAttribute("maxlength"), "2000", "its limit");
    await box.fill(TYPED);
    // the description is not a line: the total is still the one service
    expect(
      (await modal.locator("[data-cy='new-invoice-total']").innerText())
        .includes("$80.00"),
      "the total is the service's price",
    );

    await modal.locator("[data-cy='new-invoice-draft']").click();
    await modal.waitFor({ state: "detached", timeout: 15_000 });
    const made = await invoicesOf(http, auth);
    expect.eq(made.length, 1, "one invoice was saved");
    const inv = made[0];
    expect.eq(inv.note, TYPED, "the invoice carries the typed description");
    expect.eq(
      JSON.stringify(
        ((inv.lineItems ?? []) as Array<Record<string, unknown>>).map((l) =>
          l.description
        ),
      ),
      JSON.stringify(["Mowing"]),
      "its line is still just the service",
    );

    // the owner's detail panel shows it
    await page.goto(`/invoices?open=${inv.id}`);
    const detailNote = page.locator(
      "[data-cy='invoice-detail'] [data-cy='invoice-detail-note']",
    );
    await detailNote.waitFor({ timeout: 15_000 });
    expect(
      (await detailNote.innerText()).includes("Gate code 1234"),
      "the detail panel shows the description",
    );

    // the customer's page shows it, line break kept
    expect.eq(
      await shownOnCustomerPage(page, inv.id),
      TYPED,
      "the customer's page shows the description",
    );

    // Edit: the box holds it; a change is saved and shown
    await editDescription(page, inv.id, TYPED, "Front and back yard");
    expect.eq(
      (await invoicesOf(http, auth))[0].note,
      "Front and back yard",
      "the edit was saved",
    );
    expect.eq(
      await shownOnCustomerPage(page, inv.id),
      "Front and back yard",
      "the customer's page shows the new description",
    );

    // an emptied box removes it
    await editDescription(page, inv.id, "Front and back yard", "");
    expect.eq(
      "note" in (await invoicesOf(http, auth))[0],
      false,
      "the description was removed",
    );
    expect.eq(
      await shownOnCustomerPage(page, inv.id),
      null,
      "the customer's page shows no description",
    );
  }));

Deno.test("REQ-1177: an invoice drawn from a quote takes a description too — saved on the invoice and shown on the customer's page next to the quote's job details", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl);
    const customer = await (await http("/api/customers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name: "Rosa Diaz", email: "rosa@example.com" }),
    })).json();
    const quote = await (await http("/api/quotes", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        summary: "Window replacement",
        jobName: "Window replacement",
        description: "Replace 3 windows",
        customerId: customer.id,
        lineItems: [{
          description: "Windows",
          quantity: 3,
          unit: "each",
          price: 20000,
        }],
        estimatedTotal: 60000,
        status: "sent",
      }),
    })).json();
    expect(typeof quote.id === "string", `the quote exists (${quote.id})`);

    await page.goto(`/invoices?new=1&quoteId=${quote.id}`);
    const modal = page.locator("[data-cy='new-invoice-modal']");
    await modal.locator("[data-cy='new-invoice-ledger']").waitFor({
      timeout: 15_000,
    });
    expect.eq(
      await modal.locator("[data-cy='new-invoice-description']").count(),
      0,
      "no description box until it is asked for",
    );
    await clickUntil(
      page,
      "[data-cy='new-invoice-description-add']",
      async () =>
        await modal.locator("[data-cy='new-invoice-description']").isVisible(),
    );
    expect.eq(
      await modal.locator("[data-cy='new-invoice-description']").inputValue(),
      "",
      "the box starts empty — the quote's details are not the invoice's description",
    );
    await modal.locator("[data-cy='new-invoice-description']").fill(
      "Final payment. Thank you!",
    );
    await page.waitForFunction(() =>
      (document.querySelector("[data-cy='new-invoice-amount']") as
        | HTMLInputElement
        | null)?.value === "600.00"
    );
    await modal.locator("[data-cy='new-invoice-draft']").click();
    await modal.waitFor({ state: "detached", timeout: 15_000 });

    const made = await invoicesOf(http, auth);
    expect.eq(made.length, 1, "one invoice was saved");
    expect.eq(made[0].quoteId, quote.id, "it bills the quote");
    expect.eq(made[0].note, "Final payment. Thank you!", "its description");

    expect.eq(
      await shownOnCustomerPage(page, made[0].id),
      "Final payment. Thank you!",
      "the customer's page shows the description",
    );
    const doc = await page.locator("[data-cy='invoice-doc']").innerText();
    expect(
      doc.includes("Replace 3 windows"),
      "the quote's job details are still on the page",
    );
  }));
