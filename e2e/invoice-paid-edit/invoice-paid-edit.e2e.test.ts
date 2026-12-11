/**
 * REQ-1236 — the client's sheet (12/7/26): "They want to have access to edit
 * invoices after creating them and paid ones." In a real browser: a paid
 * invoice's detail says Edit still works; the owner raises a line's price,
 * the change waits as unpublished, publishing it shows the new total with
 * the payment untouched and the bill open for the difference. Discount and
 * change order stay off while it is paid. Also at 390 px, and in Spanish.
 */
import { story } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

const NOTE = "[data-cy='invoice-locked']";
const EDIT = "[data-cy='invoice-edit']";
const FORM = "[data-cy='invoice-edit-form']";
const BAR = "[data-cy='invoice-pending-revision']";

type Inv = { id: string; status: string; amount: number; paidCents?: number; version?: number; paidAt?: string };

async function paidInvoice(
  http: Parameters<typeof send>[0],
  auth: Parameters<typeof send>[1],
  job: string,
): Promise<Inv> {
  const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
    name: "Ana Torres",
    email: "ana@blackhole.postmarkapp.com",
  });
  const inv = await send<Inv>(http, auth, "POST", "/api/invoices", {
    customerId: customer.id,
    status: "sent",
    jobName: job,
    amount: 8000,
    lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
    dueDate: "2026-12-31",
  });
  await send(http, auth, "POST", "/api/payments", {
    invoiceId: inv.id,
    amount: 8000,
    method: "zelle",
    receivedAt: "2026-12-01T15:00:00.000Z",
  });
  return inv;
}

/** every box of `sel` sits inside the window and none of its text is cut */
const fitsWindow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  const r = el.getBoundingClientRect();
  if (r.left < -1 || r.right > globalThis.innerWidth + 1) return `${sel} spills: ${Math.round(r.left)}..${Math.round(r.right)} of ${globalThis.innerWidth}`;
  for (const b of el.querySelectorAll("button")) {
    const br = b.getBoundingClientRect();
    if (br.left < r.left - 1 || br.right > r.right + 1) return `a button of ${sel} spills`;
    if (b.scrollWidth > b.clientWidth + 1) return `a button of ${sel} is cut: ${b.textContent}`;
  }
  return "";
};

Deno.test("REQ-1236: a paid invoice is corrected from its detail — Edit is on, the change waits as unpublished, publishing it shows the new total with the payment untouched and the difference due", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const inv = await paidInvoice(http, auth, "Lawn care REQ-1236");
    const before = await send<Inv>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(before.status, "paid", "the invoice is paid");

    await page.goto(`/invoices?open=${inv.id}`);
    await page.locator(NOTE).waitFor({ timeout: 20_000 });
    const note = await page.locator(NOTE).innerText();
    expect(/Edit invoice still works/.test(note), `the paid note says Edit works: ${note}`);
    expect(!/locked/i.test(note), `and no longer says locked: ${note}`);
    expect(await page.locator(EDIT).isEnabled(), "Edit is on for a paid invoice");
    expect(await page.locator("[data-cy='invoice-discount-btn']").isDisabled(), "a discount stays off while it is paid");
    expect(await page.locator("[data-cy='invoice-change-order-btn']").isDisabled(), "a change order stays off while it is paid");

    await clickUntil(page, EDIT, () => page.locator(FORM).isVisible());
    await page.locator("[data-cy='invoice-edit-paid-hint']").waitFor({ timeout: 5_000 });
    const price = page.locator("[data-cy='invoice-edit-line-price-0']");
    await price.fill("100");
    await price.blur();
    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${inv.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='invoice-edit-save']").click();
    expect.eq((await saved).status(), 200, "the correction of a paid invoice is accepted");

    // it waits: still paid, the bar says what publishing will do
    await page.locator(BAR).waitFor({ timeout: 15_000 });
    const bar = await page.locator(BAR).innerText();
    expect(/paid invoice/.test(bar) && /balance due/.test(bar), `the bar explains the money: ${bar}`);
    const waiting = await send<Inv>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(waiting.status, "paid", "nothing changed yet");
    expect.eq(waiting.amount, 8000, "the published total is still $80");

    // a phone: the bar and its two buttons fit
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(BAR).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(fitsWindow, BAR), "", "the unpublished bar fits at 390 px");
    expect.eq(await page.evaluate(fitsWindow, NOTE), "", "the paid note fits at 390 px");
    await page.setViewportSize({ width: 1280, height: 800 });

    const published = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${inv.id}/publish`) && r.request().method() === "POST"
    );
    await page.locator("[data-cy='invoice-publish-quiet']").click();
    expect.eq((await published).status(), 200, "the correction is published");
    await page.locator(BAR).waitFor({ state: "detached", timeout: 15_000 });

    const after = await send<Inv>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(after.amount, 10000, "the new total is $100");
    expect.eq(after.paidCents, 8000, "the $80 received is untouched");
    expect.eq(after.status, "pending", "the bill is open again for the difference");
    expect.eq(after.version, 2, "a new version on the same invoice");
    const pub = await send<{ amount: number; balanceCents: number }>(http, {}, "GET", `/api/invoices/${inv.id}/public`);
    expect.eq(pub.balanceCents, 2000, "the customer's link shows $20 due");
    // the owner's detail follows: no paid note any more, the discount is back on
    await page.locator(NOTE).waitFor({ state: "detached", timeout: 15_000 });
    expect(await page.locator("[data-cy='invoice-discount-btn']").isEnabled(), "an open invoice takes a discount again");
  }));

Deno.test("REQ-1236: in Spanish at 390 px the paid note, the Edit button and the form's hint read whole", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const inv = await paidInvoice(http, auth, "Jardinería REQ-1236");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/invoices?open=${inv.id}`);
    await page.locator(NOTE).waitFor({ timeout: 20_000 });
    const note = await page.locator(NOTE).innerText();
    expect(/Editar factura sigue funcionando/.test(note), `the note is in Spanish: ${note}`);
    expect.eq(await page.evaluate(fitsWindow, NOTE), "", "the paid note fits at 390 px");
    expect(await page.locator(EDIT).isEnabled(), "Editar factura is on");
    await clickUntil(page, EDIT, () => page.locator(FORM).isVisible());
    const hint = page.locator("[data-cy='invoice-edit-paid-hint']");
    await hint.waitFor({ timeout: 5_000 });
    expect(/Esta factura está pagada/.test(await hint.innerText()), "the form says it is paid");
    expect.eq(await page.evaluate(fitsWindow, "[data-cy='invoice-edit-paid-hint']"), "", "the hint fits at 390 px");
  }));
