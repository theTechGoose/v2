/**
 * REQ-1268 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a chargeback's fee and
 * reason can be corrected. In a real browser: a charged-back payment's card
 * on /payments shows "Edit" beside "Undo chargeback"; it opens a form filled
 * with the recorded fee and reason; Save changes both on the same payment,
 * which stays charged back; the invoice owes the amount + the NEW fee (the
 * old fee out); the card says the new fee; the form reopens with what was
 * saved. A processor's (Stripe) charged-back payment says on the form what
 * stays locked and why. Then at 390 px in Spanish: "Editar", the form whole.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, layoutProblems, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Payment = { id: string; reversedAt?: string; reversedFeeCents?: number; reversedReason?: string };
type Invoice = { id: string; amount: number; status: string; lineItems?: { description: string; price: number; chargebackFor?: string }[] };

const FORM = "[data-cy='cb-edit-form']";
const TRACK = "[data-cy='payments-reversed-track']";

/** a sent invoice paid by check today, then charged back with a fee */
async function chargedBack(http: Http, auth: Auth, name: string, feeCents: number, reason: string) {
  const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name });
  const job = `Fence stain ${Math.floor(Math.random() * 1e6)}`;
  const inv = await send<Invoice>(http, auth, "POST", "/api/invoices", {
    customerId: customer.id,
    jobName: job,
    status: "sent",
    lineItems: [{ description: job, quantity: 1, unit: "job", price: 25000 }],
    subtotalCents: 25000,
    amount: 25000,
  });
  const pay = await send<Payment>(http, auth, "POST", "/api/payments", {
    invoiceId: inv.id,
    amount: 25000,
    method: "check",
    receivedAt: new Date().toISOString(),
  });
  await send(http, auth, "POST", `/api/payments/${pay.id}/chargeback`, { feeCents, reason });
  return { inv, pay };
}

/** "" when the form and everything in it sit inside the window, no button cut */
const fitsWindow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.top > globalThis.innerHeight - 80) return `form top at ${Math.round(r.top)}`;
  for (const n of [el, ...el.querySelectorAll("input, button, label, div")]) {
    const b = (n as HTMLElement).getBoundingClientRect();
    if (b.width > 0 && (b.left < -1 || b.right > globalThis.innerWidth + 1)) {
      return `${(n as HTMLElement).dataset.cy ?? n.tagName} spills: ${Math.round(b.left)}..${Math.round(b.right)} of ${globalThis.innerWidth}`;
    }
  }
  for (const b of el.querySelectorAll("button")) {
    if (b.scrollWidth > b.clientWidth + 1) return `a button is cut: ${b.textContent}`;
  }
  return "";
};

Deno.test("REQ-1268: Payments → a charged-back card's Edit opens the chargeback's fee and reason, filled; Save corrects both on the same payment, still charged back; the invoice owes the new fee, not the old; it reopens with them", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { inv, pay } = await chargedBack(http, auth, "Walter Pruitt", 3500, "Check bounced");

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/payments");
    const edit = `${TRACK} [data-cy='pay-card-chargeback-edit']`;
    await page.locator(edit).waitFor({ timeout: 20_000 });
    expect.eq((await page.locator(edit).innerText()).trim(), "Edit", "the charged-back card reads Edit");
    expect.eq(
      JSON.stringify(await layoutProblems(page, `${TRACK} [data-cy='payment-card']`, ["[data-cy='pay-card-chargeback-fee']", "[data-cy='pay-card-chargeback-edit']", "[data-cy='pay-card-chargeback-undo']"])),
      "[]",
      "Edit, Undo and the fee line fit the card, clear of each other",
    );

    await clickUntil(page, edit, () => page.locator(FORM).isVisible());
    const filled = await page.evaluate(() => [
      (document.querySelector("[data-cy='cb-edit-fee']") as HTMLInputElement).value,
      (document.querySelector("[data-cy='cb-edit-reason']") as HTMLInputElement).value,
    ]);
    expect.eq(JSON.stringify(filled), JSON.stringify(["35.00", "Check bounced"]), "filled with the recorded fee and reason");
    expect.eq(await page.locator("[data-cy='cb-edit-locked']").count(), 0, "a hand-recorded payment has no lock note");
    await page.screenshot({ path: `${folder}/cb-edit-form-1280.png`, fullPage: false });

    await page.locator("[data-cy='cb-edit-fee']").fill("50");
    await page.locator("[data-cy='cb-edit-reason']").fill("Insufficient funds");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/payments/${pay.id}/chargeback`) && r.request().method() === "PUT");
    await page.locator("[data-cy='cb-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 10_000 });
    await page.locator(`${TRACK} [data-cy='pay-card-chargeback-fee']:text-is("+$50.00 fee on the invoice")`).waitFor({ timeout: 10_000 });

    const [p, i] = await Promise.all([
      send<Payment>(http, auth, "GET", `/api/payments/${pay.id}`),
      send<Invoice>(http, auth, "GET", `/api/invoices/${inv.id}`),
    ]);
    expect(!!p.reversedAt, "the payment stays charged back");
    expect.eq(JSON.stringify([p.reversedFeeCents, p.reversedReason]), JSON.stringify([5000, "Insufficient funds"]), "the new fee and reason, on the same payment");
    expect.eq(i.amount, 30000, "the invoice owes $250 + the new $50 fee (the old $35 out)");
    expect.eq(JSON.stringify((i.lineItems ?? []).filter((l) => l.chargebackFor).map((l) => l.price)), JSON.stringify([5000]), "one fee line, at the new fee");
    expect(i.status !== "paid", `still owed (${i.status})`);

    // reopen: kept
    await clickUntil(page, edit, () => page.locator(FORM).isVisible());
    expect.eq(await page.locator("[data-cy='cb-edit-fee']").inputValue(), "50.00", "reopens with the new fee");
    expect.eq(await page.locator("[data-cy='cb-edit-reason']").inputValue(), "Insufficient funds", "reopens with the new reason");
    await page.locator("[data-cy='cb-edit-cancel']").click();
    await page.locator(FORM).waitFor({ state: "detached", timeout: 5_000 });
  }));

Deno.test("REQ-1268: in Spanish at 390 px the charged-back card reads Editar, the form opens filled and whole on the phone", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await chargedBack(http, auth, "Ana María Gutiérrez", 3500, "Cheque rebotado por fondos insuficientes");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/payments");
    const edit = `${TRACK} [data-cy='pay-card-chargeback-edit']`;
    await page.locator(edit).waitFor({ timeout: 20_000 });
    await page.locator(edit).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq((await page.locator(edit).innerText()).trim(), "Editar", "the card reads Editar");
    expect.eq(
      JSON.stringify(await layoutProblems(page, `${TRACK} [data-cy='payment-card']`, ["[data-cy='pay-card-chargeback-fee']", "[data-cy='pay-card-chargeback-edit']", "[data-cy='pay-card-chargeback-undo']"])),
      "[]",
      "Editar, Deshacer and the fee line fit the card at 390 px",
    );
    await page.screenshot({ path: `${folder}/cb-card-390-es.png`, fullPage: false });
    await clickUntil(page, edit, () => page.locator(FORM).isVisible());
    await page.waitForTimeout(400);
    expect.eq(await page.locator("[data-cy='cb-edit-reason']").inputValue(), "Cheque rebotado por fondos insuficientes", "filled");
    expect.eq((await page.locator("#cb-edit-title").innerText()).trim(), "Editar contracargo", "the title in Spanish");
    expect.eq((await page.locator("[data-cy='cb-edit-save']").innerText()).trim(), "Guardar cambios", "Save in Spanish");
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the form fits at 390 px");
    await page.screenshot({ path: `${folder}/cb-edit-form-390-es.png`, fullPage: false });
  }));

Deno.test("REQ-1268: a Stripe card payment's chargeback form says the payment keeps what the card paid — only the fee and reason change", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Card Customer" });
    const inv = await send<Invoice>(http, auth, "POST", "/api/invoices", { customerId: customer.id, jobName: "Deck wash", status: "sent", amount: 12000 });
    // a Stripe charge as RecordCardPayment wrote it before the processor stamp: card + a PaymentIntent id
    const pay = await send<Payment>(http, auth, "POST", "/api/payments", {
      invoiceId: inv.id,
      amount: 12000,
      method: "card",
      reference: "pi_3StoryCardCharge",
      receivedAt: new Date().toISOString(),
    });
    await send(http, auth, "POST", `/api/payments/${pay.id}/chargeback`, { feeCents: 1500, reason: "Disputed" });
    await page.goto("/payments");
    const edit = `${TRACK} [data-cy='pay-card-chargeback-edit']`;
    await page.locator(edit).waitFor({ timeout: 20_000 });
    await clickUntil(page, edit, () => page.locator(FORM).isVisible());
    const note = (await page.locator("[data-cy='cb-edit-locked']").innerText()).trim();
    expect(note.startsWith("Charged through Stripe"), `the lock is said: ${note}`);
    await page.locator("[data-cy='cb-edit-fee']").fill("20");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/payments/${pay.id}/chargeback`) && r.request().method() === "PUT");
    await page.locator("[data-cy='cb-edit-save']").click();
    expect.eq((await saved).status(), 200, "the fee still changes");
    const i = await send<Invoice>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(i.amount, 14000, "the invoice owes $120 + the new $20 fee");
  }));
