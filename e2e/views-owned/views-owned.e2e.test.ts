/**
 * REQ-1229 — the views API is the account's own. Found 2026-12-10: anyone,
 * signed in or not, could read every account's document views at /api/views
 * (and add, change or delete them). In a real browser: a customer with no
 * DocuMonster session opens a quote link — from that same browser /api/views
 * is refused; the owner still sees that the quote was opened.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

Deno.test("REQ-1229: a visitor with no session cannot read or write document views; the owner still sees the quote was opened", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres" });
    const quote = await send<{ id: string }>(http, auth, "POST", "/api/quotes", {
      customerId: customer.id,
      summary: "Mulch beds REQ-1229",
      jobName: "Mulch beds REQ-1229",
      lineItems: [{ description: "Mulch", quantity: 1, unit: "ea", price: 12000 }],
      status: "sent",
    });

    // the customer: their own device, no session
    const cookies = await page.context().cookies();
    await page.context().clearCookies();
    await page.goto(`/q/${quote.id}`);
    await page.locator("body").waitFor();
    const asVisitor = await page.evaluate(async (quoteId: string) => {
      const J = { "content-type": "application/json" };
      const list = await fetch("/api/views");
      const forDoc = await fetch(`/api/views?paperworkType=quote&paperworkId=${quoteId}`);
      const summary = await fetch(`/api/views/summary/quote/${quoteId}`);
      const add = await fetch("/api/views", {
        method: "POST",
        headers: J,
        body: JSON.stringify({ paperworkType: "quote", paperworkId: quoteId, viewedAt: new Date().toISOString() }),
      });
      return [list.status, forDoc.status, summary.status, add.status];
    }, quote.id);
    expect.eq(JSON.stringify(asVisitor), "[401,401,401,401]", "every views route refuses a visitor");

    // the owner: the open was recorded, and only they can read it
    await page.context().addCookies(cookies);
    const mine = await send<Array<{ paperworkId: string }>>(http, auth, "GET", "/api/views");
    expect.eq(mine.filter((v) => v.paperworkId === quote.id).length, 1, "the customer's one open, and no forged one");
    const opens = await send<{ opens: unknown[] }>(http, auth, "GET", `/api/quotes/${quote.id}/opens`);
    expect.eq(opens.opens.length, 1, "the quote's opens still count it");
  }));
