/**
 * REQ-1227 — the client's sheet (12/2/2026): "Venmo, Zelle, or Check, they
 * want confirmation if they paid." In a real browser: the customer opens the
 * invoice link, picks Venmo and taps "I sent it"; the owner's alert is in the
 * account's message trail (the email — the story phone is a reserved number,
 * which is never texted); the link in it opens that invoice, where the owner
 * confirms the payment.
 */
import { story } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

Deno.test("REQ-1227: a customer says they paid by Venmo on the invoice link — the owner is emailed who, how much and how, and the link in it opens the invoice to confirm it", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ownerMail = `owner-${Date.now()}@blackhole.postmarkapp.com`;
    await send(http, auth, "PUT", "/api/me", { email: ownerMail });
    await send(http, auth, "PUT", "/api/profile/identity", {
      acceptedPaymentMethods: { venmo: { enabled: true, handle: "@a2z-landscape" } },
    });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Ana Torres",
      email: "ana@blackhole.postmarkapp.com",
    });
    const inv = await send<{ id: string; number: string }>(http, auth, "POST", "/api/invoices", {
      customerId: customer.id,
      status: "sent",
      jobName: "Lawn care REQ-1227",
      amount: 6500,
      dueDate: "2026-12-31",
    });

    // the customer, on their own device: no DocuMonster session
    const cookies = await page.context().cookies();
    await page.context().clearCookies();
    await page.goto(`/i/${inv.id}`);
    const VENMO = "[data-cy='claim-method-venmo']";
    await page.locator(VENMO).waitFor({ timeout: 20_000 });
    await clickUntil(page, VENMO, () => shows(page, "[data-cy='claim-submit']"));
    const claimed = page.waitForResponse((r) =>
      r.url().includes(`/api/invoices/${inv.id}/claim-payment`) && r.request().method() === "POST"
    );
    await page.locator("[data-cy='claim-submit']").click();
    expect.eq((await claimed).status(), 200, "the claim was recorded");
    await page.locator("[data-cy='claim-thanks']").waitFor({ timeout: 10_000 });

    // the owner's alert, as the account's trail keeps it
    const trail = await send<Array<{ channel: string; subject?: string; content: string; toAddress?: string }>>(
      http,
      auth,
      "GET",
      "/api/messages",
    );
    const alert = trail.find((m) => m.channel === "email" && m.toAddress === ownerMail);
    expect(!!alert, `an email to the owner is in the trail: ${JSON.stringify(trail.map((m) => m.subject))}`);
    for (const part of ["Ana Torres", "$65.00", "Venmo", inv.number]) {
      expect((alert!.subject ?? "").includes(part), `the subject names ${part}: ${alert!.subject}`);
    }
    const link = alert!.content.match(/https?:\/\/[^\s]+(\/invoices\?open=[^\s]+)/)?.[1];
    expect.eq(link, `/invoices?open=${inv.id}`, "the alert links to the invoice itself");

    // the owner follows the link and confirms
    await page.context().addCookies(cookies);
    await page.goto(link!);
    const CTA = "[data-cy='invoice-cta-claimed']";
    await page.locator(CTA).first().waitFor({ timeout: 20_000 });
    await clickUntil(page, CTA, () => shows(page, "[data-cy='mark-paid-dialog']"));
    const confirmed = page.waitForResponse((r) => r.url().includes(`/api/invoices/${inv.id}/confirm-payment`));
    await page.locator("[data-cy='mark-paid-confirm']").click();
    expect.eq((await confirmed).status(), 200, "the owner confirmed the payment");
    const after = await send<{ status: string }>(http, auth, "GET", `/api/invoices/${inv.id}`);
    expect.eq(after.status, "paid", "the invoice is paid");
    expect(!(await shows(page, "[data-cy='mark-paid-failed']")), "no failure shown");
  }));
