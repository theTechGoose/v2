/**
 * REQ-1283 — Raphael (2026-12-15): "can you make it so that if a reference number is entered twice
 * for a payment it rejects and shows a pop up that that payment already exists". In a browser on
 * the real shell, the three places a person types a reference:
 *
 *   (1) Payment received (Invoices) — a number already on a payment shows "This payment already
 *       exists" naming that payment, records nothing and keeps what was typed; a new number records
 *   (2) Mark as paid (a Payments claim card) — the same pop-up over the dialog; the claim stays
 *   (3) Edit payment (Payments, in Spanish) — changing a reference to another payment's number
 */
import { story } from "#shots";
import {
  clickUntil,
  JSON_HEADERS,
  send,
  signIn,
} from "../_shared/story-kit.ts";

type Tools = Parameters<Parameters<typeof story>[1]>[0];
type Page = Tools["page"];
type Http = Tools["http"];
type Auth = Record<string, string>;

const digits = () => String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
const popup = "[data-cy='dup-payment-dialog']";
const NOON = () =>
  new Date(new Date().toISOString().slice(0, 10) + "T17:00:00.000Z")
    .toISOString();

async function customerWithInvoices(
  http: Http,
  auth: Auth,
  name: string,
  jobs: Array<[string, number]>,
) {
  const customer = await send<{ id: string }>(
    http,
    auth,
    "POST",
    "/api/customers",
    {
      name,
      email: "dup@blackhole.postmarkapp.com",
    },
  );
  const invoices: Array<{ id: string; number: string }> = [];
  for (const [jobName, amount] of jobs) {
    invoices.push(
      await send<{ id: string; number: string }>(
        http,
        auth,
        "POST",
        "/api/invoices",
        {
          customerId: customer.id,
          status: "sent",
          jobName,
          dueDate: "2026-12-31",
          lineItems: [{
            description: jobName,
            quantity: 1,
            unit: "job",
            price: amount,
          }],
          amount,
        },
      ),
    );
  }
  return { customer, invoices };
}

const record = (
  http: Http,
  auth: Auth,
  invoiceId: string,
  amount: number,
  method: string,
  reference: string,
) =>
  send<{ id: string }>(http, auth, "POST", "/api/payments", {
    invoiceId,
    amount,
    method,
    receivedAt: NOON(),
    reference,
  });

async function stateOf(http: Http, auth: Auth, invoiceId: string) {
  const inv = await send<{ status: string }>(
    http,
    auth,
    "GET",
    `/api/invoices/${invoiceId}`,
  );
  const rows = await send<Array<{ reference?: string }>>(
    http,
    auth,
    "GET",
    `/api/payments?invoiceId=${invoiceId}`,
  );
  return JSON.stringify({
    status: inv.status,
    refs: rows.map((p) => p.reference ?? null),
  });
}

/** the pop-up's words, and whether it sits whole on the screen above everything else */
async function readPopup(page: Page) {
  await page.locator(popup).waitFor({ timeout: 15_000 });
  return await page.evaluate((sel) => {
    const box = document.querySelector(sel) as HTMLElement;
    const r = box.getBoundingClientRect();
    const text = (q: string) =>
      (box.querySelector(q)?.textContent ?? "").replace(/\s+/g, " ").trim();
    const ok = box.querySelector("[data-cy='dup-payment-ok']") as HTMLElement;
    const o = ok.getBoundingClientRect();
    const top = document.elementFromPoint(
      o.left + o.width / 2,
      o.top + o.height / 2,
    );
    return {
      role: box.getAttribute("role"),
      title: text("[data-cy='dup-payment-title']"),
      ref: text("[data-cy='dup-payment-ref']"),
      detail: text("[data-cy='dup-payment-detail']"),
      whole: r.left >= 0 && r.right <= globalThis.innerWidth + 1 &&
        r.top >= 0 && r.bottom <= globalThis.innerHeight + 1,
      cut: [...box.querySelectorAll("*")].some((el) =>
        (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1
      ),
      okOnTop: !!top && (top === ok || ok.contains(top)),
      okFocused: document.activeElement === ok,
      buttons: box.querySelectorAll("button").length,
    };
  }, popup);
}

async function openPayForm(page: Page, invoiceId: string) {
  await page.goto(`/invoices?open=${invoiceId}`);
  await clickUntil(
    page,
    "[data-cy='invoice-payment-received']",
    async () =>
      (await page.locator("[data-cy='pay-received-form']").count()) === 1,
  );
  await page.locator("[data-cy='pay-method-zelle']").click();
}

Deno.test("REQ-1283: Payment received under a reference number already recorded shows 'This payment already exists' naming that payment, records nothing and keeps what was typed; a new number records; fits a phone", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const tag = digits();
    const { invoices: [a, b] } = await customerWithInvoices(
      http,
      auth,
      `Ana Torres ${tag}`,
      [
        [`Lawn care ${tag}`, 6500],
        [`Hedge trim ${tag}`, 8000],
      ],
    );
    await record(http, auth, a.id, 6500, "zelle", "ZL-88213");

    await page.setViewportSize({ width: 1280, height: 900 });
    await openPayForm(page, b.id);
    const posts: number[] = [];
    page.on("response", (r) => {
      if (
        r.request().method() === "POST" &&
        /\/api\/payments$/.test(new URL(r.url()).pathname)
      ) posts.push(r.status());
    });
    // typed another way: lower case, a space for the dash
    await page.locator("[data-cy='pay-received-reference']").fill("zl 88213");
    await page.locator("[data-cy='pay-received-submit']").click();

    const seen = await readPopup(page);
    expect.eq(seen.role, "alertdialog", "a modal alert");
    expect.eq(seen.title, "This payment already exists", "its title");
    expect.eq(
      seen.ref,
      "ZL-88213",
      "it names the reference as the first payment has it",
    );
    for (const part of ["$65.00", "Zelle", a.number, `Ana Torres ${tag}`]) {
      expect(
        seen.detail.includes(part),
        `the details name ${part} (${seen.detail})`,
      );
    }
    expect.eq(seen.buttons, 1, "one button: OK — no 'record anyway'");
    expect(
      seen.whole && !seen.cut,
      "the pop-up sits whole on the screen, no words cut",
    );
    expect(seen.okOnTop, "OK is on top of everything and can be clicked");
    expect(seen.okFocused, "OK has the keyboard");
    expect.eq(
      JSON.stringify(posts),
      "[409]",
      "the server refused the one request",
    );
    expect.eq(
      await stateOf(http, auth, b.id),
      JSON.stringify({ status: "sent", refs: [] }),
      "nothing was recorded",
    );

    // a phone: the same pop-up, whole
    await page.setViewportSize({ width: 390, height: 844 });
    const phone = await readPopup(page);
    expect(
      phone.whole && !phone.cut && phone.okOnTop,
      "at 390 px the pop-up sits whole on the screen, OK reachable",
    );
    await page.setViewportSize({ width: 1280, height: 900 });

    // OK: back on the form, what was typed still there
    await page.locator("[data-cy='dup-payment-ok']").click();
    await page.locator(popup).waitFor({ state: "detached", timeout: 10_000 });
    const kept = await page.evaluate(() => ({
      form: !!document.querySelector("[data-cy='pay-received-form']"),
      reference:
        (document.querySelector("[data-cy='pay-received-reference']") as
          | HTMLInputElement
          | null)?.value,
      amount:
        (document.querySelector("[data-cy='pay-received-amount']") as
          | HTMLInputElement
          | null)?.value,
      zelle: document.querySelector("[data-cy='pay-method-zelle']")
        ?.getAttribute("aria-pressed"),
    }));
    expect.eq(
      JSON.stringify(kept),
      JSON.stringify({
        form: true,
        reference: "zl 88213",
        amount: "80",
        zelle: "true",
      }),
      "the form is still open with the method, amount and reference as typed",
    );

    // corrected: it records
    await page.locator("[data-cy='pay-received-reference']").fill("ZL-88214");
    await page.locator("[data-cy='pay-received-submit']").click();
    await page.locator("[data-cy='payment-recorded']").waitFor({
      timeout: 15_000,
    });
    expect.eq(
      await page.locator(popup).count(),
      0,
      "no pop-up for a new number",
    );
    expect.eq(
      await stateOf(http, auth, b.id),
      JSON.stringify({ status: "paid", refs: ["ZL-88214"] }),
      "the corrected reference is recorded and the invoice is paid",
    );
  }));

Deno.test("REQ-1283: Mark as paid under a number already recorded shows the pop-up over the dialog; the claim stays; a new number marks it paid", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const tag = digits();
    const { invoices: [a, b] } = await customerWithInvoices(
      http,
      auth,
      `Bo Reyes ${tag}`,
      [
        [`Mowing ${tag}`, 6500],
        [`Leaf cleanup ${tag}`, 8000],
      ],
    );
    await record(http, auth, a.id, 6500, "zelle", "ZL-930");
    // the customer says they paid the second invoice, quoting the same transfer
    const claim = await http(`/api/invoices/${b.id}/claim-payment`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ method: "zelle", reference: "ZL-930" }),
    });
    if (claim.status !== 200) throw new Error(`claim: ${claim.status}`);
    await claim.body?.cancel();

    await page.goto("/payments");
    await page.locator("[data-cy='payment-claim']").first().waitFor({
      timeout: 15_000,
    });
    await clickUntil(
      page,
      "[data-cy='payment-claim-confirm']",
      async () =>
        (await page.locator("[data-cy='mark-paid-dialog']").count()) === 1,
    );
    const field = page.locator("[data-cy='mark-paid-reference']");
    expect.eq(
      await field.inputValue(),
      "ZL-930",
      "prefilled with the claim's reference",
    );
    await page.locator("[data-cy='mark-paid-confirm']").click();

    const seen = await readPopup(page);
    expect.eq(seen.title, "This payment already exists", "the pop-up");
    expect.eq(seen.ref, "ZL-930", "it names the reference");
    expect(
      seen.detail.includes(a.number) && seen.detail.includes("$65.00"),
      `it names the first payment (${seen.detail})`,
    );
    expect(seen.okOnTop, "it is above the Mark as paid dialog");
    expect.eq(
      await page.locator("[data-cy='mark-paid-failed']").count(),
      0,
      "not the generic 'Couldn't mark it paid' line",
    );
    expect.eq(
      await stateOf(http, auth, b.id),
      JSON.stringify({ status: "claimed", refs: [] }),
      "the claim is still waiting",
    );

    await page.locator("[data-cy='dup-payment-ok']").click();
    await page.locator(popup).waitFor({ state: "detached", timeout: 10_000 });
    expect.eq(
      await page.locator("[data-cy='mark-paid-dialog']").count(),
      1,
      "Mark as paid is still open",
    );
    await field.fill("ZL-931");
    await page.locator("[data-cy='mark-paid-confirm']").click();
    await page.locator("[data-cy='payment-claim']").first().waitFor({
      state: "detached",
      timeout: 15_000,
    });
    expect.eq(
      await stateOf(http, auth, b.id),
      JSON.stringify({ status: "paid", refs: ["ZL-931"] }),
      "the new number is recorded and the invoice is paid",
    );
  }));

Deno.test("REQ-1283: Edit payment, in Spanish — changing a reference to another payment's number shows 'Este pago ya existe' and saves nothing", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Alex Owner",
      lang: "es",
    });
    const tag = digits();
    const { customer, invoices: [a] } = await customerWithInvoices(
      http,
      auth,
      `Rosa Lima ${tag}`,
      [[`Poda ${tag}`, 50_000]],
    );
    await record(http, auth, a.id, 20_000, "check", "1042");
    const second = await record(http, auth, a.id, 10_000, "check", "1043");

    await page.goto(`/customers/${customer.id}?tab=payments`);
    // the row of the payment with reference 1043: its Edit
    const opener =
      "[data-cy='cws-payment-row']:has-text('1043') [data-cy='cws-payment-edit']";
    await clickUntil(
      page,
      opener,
      async () =>
        (await page.locator("[data-cy='pay-edit-form']").count()) === 1,
    );
    await page.locator("[data-cy='pay-edit-reference']").fill("#1042");
    const answered = page.waitForResponse((r) =>
      /\/api\/payments\/[^/]+$/.test(new URL(r.url()).pathname) &&
      r.request().method() === "PUT"
    );
    await page.locator("[data-cy='pay-edit-save']").click();
    expect.eq((await answered).status(), 409, "the server refused the change");

    const seen = await readPopup(page);
    expect.eq(seen.title, "Este pago ya existe", "the pop-up, in Spanish");
    expect.eq(seen.ref, "1042", "it names the reference");
    expect(
      seen.detail.includes("$200.00") && seen.detail.includes("Cheque"),
      `it names the first payment (${seen.detail})`,
    );
    expect(
      seen.whole && !seen.cut && seen.okOnTop,
      "whole on the screen, above the Edit dialog",
    );

    await page.locator("[data-cy='dup-payment-ok']").click();
    await page.locator(popup).waitFor({ state: "detached", timeout: 10_000 });
    expect.eq(
      await page.locator("[data-cy='pay-edit-reference']").inputValue(),
      "#1042",
      "the Edit dialog is still open with what was typed",
    );
    const rows = await send<Array<{ id: string; reference?: string }>>(
      http,
      auth,
      "GET",
      `/api/payments?invoiceId=${a.id}`,
    );
    expect.eq(
      rows.find((p) => p.id === second.id)?.reference,
      "1043",
      "the payment keeps its own reference",
    );
  }));
