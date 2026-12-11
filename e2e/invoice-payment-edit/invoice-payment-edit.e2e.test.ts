/**
 * REQ-1263 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a payment listed on an
 * invoice is edited from there. In a real browser: the payment's row in the
 * invoice's activity shows Edit; it opens the payment's edit form filled in;
 * a corrected amount, method and reference show on the same row and the
 * invoice is paid; the payment moves to the customer's other invoice (never
 * another customer's); the customer's page offers the same Edit under the
 * invoice; at 390 px in Spanish the row and the form fit, and the payment is
 * deleted from there.
 */
import { story } from "#shots";
import { layoutProblems, send, signIn } from "../_shared/story-kit.ts";

const ACT = "[data-cy='invoice-activity']";
const PAY_ROW = `${ACT} li[data-kind='payment']`;
const EDIT = "[data-cy='invoice-activity-payment-edit']";
const FORM = "[data-cy='pay-edit-form']";
// deno-lint-ignore no-explicit-any
type Rec = Record<string, any>;
type Http = Parameters<typeof send>[0];
type Auth = Parameters<typeof send>[1];

const invoice = (http: Http, auth: Auth, customerId: string, job: string, cents: number) =>
  send<Rec>(http, auth, "POST", "/api/invoices", {
    customerId,
    status: "sent",
    jobName: job,
    amount: cents,
    lineItems: [{ description: job, quantity: 1, unit: "ea", price: cents }],
    dueDate: "2027-01-31",
  });
const pay = (http: Http, auth: Auth, invoiceId: string, cents: number, method: string, reference: string) =>
  send<Rec>(http, auth, "POST", "/api/payments", { invoiceId, amount: cents, method, receivedAt: new Date().toISOString(), reference });

Deno.test("REQ-1263: a payment's row in the invoice's activity shows Edit — it opens the payment's form filled in; the corrected amount, method and reference show on the row and the invoice is paid; it moves to the customer's other invoice; the customer's page has the same Edit", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ana = await send<Rec>(http, auth, "POST", "/api/customers", { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" });
    const bob = await send<Rec>(http, auth, "POST", "/api/customers", { name: "Bob Reyes", email: "bob@blackhole.postmarkapp.com" });
    const a = await invoice(http, auth, ana.id, "Fence repair REQ-1263", 10000);
    const b = await invoice(http, auth, ana.id, "Gate latch REQ-1263", 3000);
    const c = await invoice(http, auth, bob.id, "Hedges REQ-1263", 5000);
    const made = await pay(http, auth, a.id, 4000, "check", "Check 1042");
    const payId = (made.payment?.id ?? made.id) as string;

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/invoices?open=${a.id}`);
    await page.locator(PAY_ROW).waitFor({ timeout: 20_000 });
    const before = await page.evaluate(({ act, edit }) => ({
      rows: document.querySelectorAll(`${act} li`).length,
      edits: document.querySelectorAll(`${act} ${edit}`).length,
      onPayment: document.querySelectorAll(`${act} li[data-kind='payment'] ${edit}`).length,
      word: document.querySelector(`${act} ${edit}`)?.textContent?.trim() ?? "",
      row: document.querySelector(`${act} li[data-kind='payment']`)?.textContent ?? "",
    }), { act: ACT, edit: EDIT });
    expect.eq(`${before.edits}/${before.onPayment}`, "1/1", "Edit shows on the payment's row and on no other row");
    // REQ-1272: a sent invoice with money on it is not shown as a draft
    const head = await page.evaluate(() => {
      const d = document.querySelector("[data-cy='invoice-detail']") as HTMLElement;
      return { text: d.innerText.split("\n").slice(0, 8).join(" | "), buttons: [...d.querySelectorAll("button")].map((b) => b.textContent?.trim() ?? "") };
    });
    expect(!/\bdraft\b/i.test(head.text), `a part-paid invoice does not read Draft (${head.text})`);
    expect(!head.buttons.includes("Finish + send"), "and offers no Finish + send");
    expect.eq(before.word, "Edit", "the control reads Edit");
    expect(before.row.includes("$40.00"), `the row shows the payment as recorded (${before.row})`);

    await page.locator(`${PAY_ROW} ${EDIT}`).click();
    await page.locator(FORM).waitFor({ timeout: 10_000 });
    const form = await page.evaluate(() => {
      const v = (cy: string) => (document.querySelector(`[data-cy='${cy}']`) as HTMLInputElement | HTMLSelectElement | null)?.value ?? null;
      const sel = document.querySelector("[data-cy='pay-edit-invoice']") as HTMLSelectElement | null;
      return { amount: v("pay-edit-amount"), reference: v("pay-edit-reference"), invoice: v("pay-edit-invoice"), options: [...(sel?.options ?? [])].map((o) => o.value) };
    });
    expect.eq(Number(form.amount), 40, "the form starts on the payment's amount");
    expect.eq(form.reference, "Check 1042", "and its reference");
    expect.eq(form.invoice, a.id, "applied to this invoice");
    expect.eq([...form.options].sort().join(), [a.id, b.id].sort().join(), "it can move to Ana's other invoice — never to Bob's");
    expect(!form.options.includes(c.id), "Bob's invoice is not offered");

    await page.locator("[data-cy='pay-edit-amount']").fill("100");
    await page.locator("[data-cy='pay-edit-method-cash']").click();
    await page.locator("[data-cy='pay-edit-reference']").fill("Envelope");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/payments/${payId}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='pay-edit-save']").click();
    expect.eq((await saved).status(), 200, "the correction saves");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 15_000 });
    await page.waitForFunction((sel) => (document.querySelector(sel)?.textContent ?? "").includes("$100.00"), PAY_ROW, { timeout: 15_000 });
    const paid = await send<Rec>(http, auth, "GET", `/api/invoices/${a.id}`);
    expect.eq(`${paid.status}/${paid.paidCents}`, "paid/10000", "the invoice is paid in full");
    const edited = (await send<Rec[]>(http, auth, "GET", "/api/payments")).find((p) => p.id === payId)!;
    expect.eq(`${edited.amount}/${edited.method}/${edited.reference}`, "10000/cash/Envelope", "the payment holds the correction");

    // the customer's page: the same Edit under the invoice, the same form
    await page.goto(`/customers/${ana.id}?tab=invoices`);
    const act = `[data-cy='cws-invoices'] [data-cy='cws-invoice-activity'][data-id='${a.id}']`;
    await page.locator(`${act} [data-cy='cws-invoice-activity-toggle']`).waitFor({ timeout: 20_000 });
    await page.locator(`${act} [data-cy='cws-invoice-activity-toggle']`).click();
    await page.locator(`${act} li[data-kind='payment'] ${EDIT}`).click();
    await page.locator(FORM).waitFor({ timeout: 10_000 });
    expect.eq(Number(await page.locator("[data-cy='pay-edit-amount']").inputValue()), 100, "the customer's page opens the same payment");
    // move it to her other invoice ($30)
    await page.locator("[data-cy='pay-edit-invoice']").selectOption(b.id);
    await page.locator("[data-cy='pay-edit-amount']").fill("30");
    const moved = page.waitForResponse((r) => r.url().endsWith(`/api/payments/${payId}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='pay-edit-save']").click();
    expect.eq((await moved).status(), 200, "the move saves");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 15_000 });
    const [afterA, afterB] = await Promise.all([
      send<Rec>(http, auth, "GET", `/api/invoices/${a.id}`),
      send<Rec>(http, auth, "GET", `/api/invoices/${b.id}`),
    ]);
    expect.eq(`${afterA.status}/${afterA.paidCents ?? 0}`, "sent/0", "the first invoice is owed in full again");
    expect.eq(`${afterB.status}/${afterB.paidCents}`, "paid/3000", "the other invoice is paid");
    // the first invoice's activity no longer lists a payment; the other one does, with Edit
    await page.goto(`/invoices?open=${b.id}`);
    await page.locator(`${PAY_ROW} ${EDIT}`).waitFor({ timeout: 20_000 });
    await page.goto(`/invoices?open=${a.id}`);
    await page.locator("[data-cy='invoice-detail']").waitFor({ timeout: 20_000 });
    await page.waitForTimeout(1_500);
    expect.eq(await page.locator(PAY_ROW).count(), 0, "no payment is listed on the first invoice any more");
  }));

Deno.test("REQ-1263: at 390 px in Spanish the payment's row reads Editar and fits; the form fits; Delete payment from there removes the row and reopens the invoice", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await send<Rec>(http, auth, "POST", "/api/customers", { name: "Ana Torres", email: "ana@blackhole.postmarkapp.com" });
    const a = await invoice(http, auth, ana.id, "Reparación de cerca REQ-1263", 10000);
    const made = await pay(http, auth, a.id, 4000, "check", "Cheque 1042");
    const payId = (made.payment?.id ?? made.id) as string;

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/invoices?open=${a.id}`);
    await page.locator(`${PAY_ROW} ${EDIT}`).waitFor({ timeout: 20_000 });
    await page.locator(`${PAY_ROW} ${EDIT}`).scrollIntoViewIfNeeded();
    expect.eq(await page.locator(`${PAY_ROW} ${EDIT}`).innerText(), "Editar", "the control reads Editar");
    expect.eq((await layoutProblems(page, ACT, [`li[data-kind='payment'] ${EDIT}`])).join("; "), "", "Editar sits inside the activity box, whole, at 390 px");
    const size = await page.locator(`${PAY_ROW} ${EDIT}`).boundingBox();
    expect((size?.height ?? 0) >= 28 && (size?.width ?? 0) >= 44, `Editar is big enough to tap (${Math.round(size?.width ?? 0)}×${Math.round(size?.height ?? 0)})`);

    await page.locator(`${PAY_ROW} ${EDIT}`).click();
    await page.locator(FORM).waitFor({ timeout: 10_000 });
    expect.eq(
      (await layoutProblems(page, FORM, ["[data-cy='pay-edit-amount']", "[data-cy='pay-edit-reference']", "[data-cy='pay-edit-invoice']", "[data-cy='pay-edit-save']", "[data-cy='pay-edit-cancel']", "[data-cy='pay-edit-delete']"])).join("; "),
      "",
      "the payment's form fits a 390 px phone",
    );
    await page.locator("[data-cy='pay-edit-delete']").click();
    const gone = page.waitForResponse((r) => r.url().endsWith(`/api/payments/${payId}`) && r.request().method() === "DELETE");
    await page.locator("[data-cy='pay-edit-delete-yes']").click();
    expect((await gone).status() < 300, "the payment is deleted");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 15_000 });
    await page.locator(PAY_ROW).waitFor({ state: "detached", timeout: 15_000 });
    const after = await send<Rec>(http, auth, "GET", `/api/invoices/${a.id}`);
    expect.eq(`${after.status}/${after.paidCents ?? 0}`, "sent/0", "the invoice is owed in full again");
  }));
