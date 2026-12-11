/**
 * REQ-1259 — Raphael, 2026-12-11, on production (the A2Z account): "my friend
 * paid 30 on venmo with reference number 56 and the payment reciept i got via
 * email says nothing about the payment method or reference number".
 *
 * The check, the way he did it: the owner opens the invoice on "Payment
 * received" (/invoices?open=<id>&pay=1), picks Venmo, types the reference 56
 * and saves. The Outbox then shows the email the customer was sent — and that
 * email says Payment method Venmo, Reference number 56, the amount and the day.
 * Looked at as sent, at 1280 and at a phone's 390.
 */
import { story } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type OutboxRow = { id: string; kind: string; channel: string; status: string };

Deno.test("REQ-1259 the owner records $30 by Venmo, reference 56, on Payment received; the email the customer got (opened in the Outbox) says the payment method and the reference number", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Alexander Zamora",
      businessName: "A2Z Landscape",
    });
    const customer = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/customers",
      {
        name: "Frank Friend",
        email: "frank.friend@blackhole.postmarkapp.com",
      },
    );
    const invoice = await send<{ id: string }>(
      http,
      auth,
      "POST",
      "/api/invoices",
      {
        customerId: customer.id,
        status: "sent",
        jobName: "Mowing",
        dueDate: new Date(Date.now() + 5 * 86_400_000).toISOString().slice(
          0,
          10,
        ),
        lineItems: [{
          description: "Mowing",
          quantity: 1,
          unit: "job",
          price: 3000,
        }],
        amount: 3000,
      },
    );

    // 1 — the link he opened: the invoice on "Payment received"
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/invoices?open=${invoice.id}&pay=1`);
    await page.locator("[data-cy='pay-received-form']").waitFor({
      timeout: 20_000,
    });
    await clickUntil(
      page,
      "[data-cy='pay-method-venmo']",
      async () =>
        (await page.locator("[data-cy='pay-method-venmo']").getAttribute(
          "aria-pressed",
        )) ===
          "true",
    );
    expect.eq(
      await page.locator("[data-cy='pay-received-amount']").inputValue(),
      "30",
      "the amount is the $30 owed",
    );
    await page.locator("[data-cy='pay-received-reference']").fill("56");
    const recorded = page.waitForResponse((r) =>
      r.request().method() === "POST" && /\/api\/payments$/.test(r.url())
    );
    await page.locator("[data-cy='pay-received-submit']").click();
    const saved = await (await recorded).json() as {
      method: string;
      reference: string;
      amount: number;
    };
    expect.eq(
      JSON.stringify([saved.method, saved.reference, saved.amount]),
      JSON.stringify(["venmo", "56", 3000]),
      "the payment as recorded: Venmo, reference 56, $30",
    );

    // 2 — the email the customer was sent is in the Outbox
    let paidMail: OutboxRow | undefined;
    for (let i = 0; i < 40 && !paidMail; i++) {
      const rows = await send<OutboxRow[]>(http, auth, "GET", "/api/outbox");
      paidMail = rows.find((r) =>
        r.kind === "invoicePaid" && r.channel === "email"
      );
      if (!paidMail) await page.waitForTimeout(250);
    }
    expect(!!paidMail, "the paid invoice's email is in the Outbox");
    await page.goto("/messages");
    const frame = page.locator("iframe[data-cy='outbox-email-frame']");
    await clickUntil(
      page,
      `[data-cy='outbox-row'][data-id='${
        paidMail!.id
      }'] [data-cy='outbox-open']`,
      async () => (await frame.count()) > 0,
    );
    const mail = page.frameLocator("iframe[data-cy='outbox-email-frame']");
    const details = mail.locator("[data-payment-details]");
    await details.waitFor({ timeout: 15_000 });
    const said = (await details.innerText()).replace(/\s+/g, " ").trim();
    expect(
      said.toLowerCase().startsWith("payment details"),
      `the block's heading (${said})`,
    );
    expect.eq(
      (await mail.locator("[data-payment-method]").innerText()).trim(),
      "Venmo",
      "the payment method",
    );
    expect.eq(
      (await mail.locator("[data-payment-reference]").innerText()).trim(),
      "56",
      "the reference number",
    );
    expect.eq(
      (await mail.locator("[data-payment-amount]").innerText()).trim(),
      "$30.00",
      "the amount",
    );
    expect(
      /Payment method\s*Venmo/i.test(said),
      `"Payment method Venmo" (${said})`,
    );
    expect(
      /Reference number\s*56/i.test(said),
      `"Reference number 56" (${said})`,
    );
    expect(
      /Date received\s*\w+ \d{1,2}, \d{4}/i.test(said),
      `the day received (${said})`,
    );
    await details.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${folder}/paid-email-details-1280.png`,
      fullPage: false,
    });

    // 3 — the same email on a phone: the block sits inside the Outbox's
    // frame. (The frame is 296 wide at 390 and the email's own shell is a
    // little wider than that with or without this block — measured with the
    // block hidden, 2026-12-11 — so the check is on the block, not the shell.)
    await page.setViewportSize({ width: 390, height: 844 });
    await details.scrollIntoViewIfNeeded();
    const m = await details.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        left: Math.round(r.left),
        right: Math.round(r.right),
        frame: el.ownerDocument.documentElement.clientWidth,
      };
    });
    expect(
      m.left >= 0 && m.right <= m.frame + 1,
      `at 390 the Payment details block sits inside the email's frame (${
        JSON.stringify(m)
      })`,
    );
    expect.eq(
      (await mail.locator("[data-payment-reference]").innerText()).trim(),
      "56",
      "at 390 the reference number is still there to read",
    );
    await page.screenshot({
      path: `${folder}/paid-email-details-390.png`,
      fullPage: false,
    });
  }));
