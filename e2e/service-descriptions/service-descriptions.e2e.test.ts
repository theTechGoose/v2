/**
 * REQ-1221 + REQ-1222 — the client's issue sheet, 12/2/2026:
 *   "add description of the service, but when its printed is not showing."
 *   "Add a service and with its own description, add another service and its
 *    own description. Each service should have their own description."
 *   "It takes a lot of of the steps to get to the invoice with the QR code."
 *
 * In a real browser: two services, each with its description in the
 * catalogue; New invoice with both — picking each fills its own description
 * box, one is changed for this invoice; saved. The page offers Print at once.
 * Issued, the owner's detail lists each service with its own description
 * under it, draws the pay QR ("Customer scans to pay") and offers Print, which
 * answers the PDF inline; the card offers Print too; /i/<id> shows each
 * description under its own service. Looked at 1280 and 390 px.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";
import { pickInvoiceClient } from "../_shared/invoice-client.ts";
import { fillInvoiceLine } from "../_shared/service-lines.ts";

type Page = StoryTools["page"];
const MODAL = "[data-cy='new-invoice-modal']";
const MOW = "Front and back yards, mowed to 3 inches, clippings bagged and hauled away.";
const EDGE_CATALOGUE = "Edge the walks and the driveway.";
// 300 characters: wraps in every view, never runs over the price
const EDGE = ("Edge every walk, the driveway and the curb line; blow the clippings " +
  "off the hard surfaces; trim around the mailbox, the fence posts and the " +
  "beds; check the sprinkler heads along the edges and flag any that are " +
  "broken so they can be fixed on the next visit, before the season ends. Thanks again, Rosa!").slice(0, 300);

/** each listed service with the description shown under it, read in one go */
async function linesUnder(page: Page, root: string) {
  return await page.evaluate((sel: string) =>
    [...document.querySelectorAll(`${sel} [data-line]`)].map((row) => ({
      name: (row.querySelector("[data-line-name]")?.textContent ?? "").trim(),
      details: (row.querySelector("[data-line-details]")?.textContent ?? "").trim(),
    })), root);
}

/** nothing in `root` is wider than the window */
async function overflows(page: Page, root: string): Promise<string[]> {
  return await page.evaluate((sel: string) => {
    const w = document.documentElement.clientWidth;
    return [...document.querySelectorAll(`${sel} *`)]
      .filter((el) => el.getBoundingClientRect().right > w + 1)
      .map((el) => `${el.tagName}.${(el as HTMLElement).className}`.slice(0, 60));
  }, root);
}

Deno.test("REQ-1221 + REQ-1222: two services, each with its own description, through the real form; each shows under its own service on the detail and on /i; the detail shows the pay QR and Print opens the PDF inline", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth, cookie } = await signIn(http, page, baseUrl, { name: "Dana Reyes" });
    const rosa = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Rosa Diaz",
    });
    const mow = await send<{ id: string; name: string }>(http, auth, "POST", "/api/field/task-types", {
      name: "Lawn mowing",
      description: MOW,
    });
    const edge = await send<{ id: string; name: string }>(http, auth, "POST", "/api/field/task-types", {
      name: "Edging",
      description: EDGE_CATALOGUE,
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/invoices");
    await clickUntil(page, "[data-cy='invoice-new']", () => shows(page, MODAL));
    await pickInvoiceClient(page, "Rosa Diaz", rosa.id);
    await fillInvoiceLine(page, 0, mow, "60");
    const box0 = page.locator("[data-cy='new-invoice-line-details-0']");
    await box0.waitFor({ timeout: 5_000 });
    expect.eq(await box0.inputValue(), MOW, "picking Lawn mowing filled its own description");
    await page.locator("[data-cy='new-invoice-line-add']").click();
    await fillInvoiceLine(page, 1, edge, "30");
    const box1 = page.locator("[data-cy='new-invoice-line-details-1']");
    expect.eq(await box1.inputValue(), EDGE_CATALOGUE, "picking Edging filled its own description");
    expect.eq(await box0.inputValue(), MOW, "the first line's description is still its own");
    // changed for this invoice only
    await box1.fill(EDGE);
    await page.screenshot({ path: `${folder}/form-1280.png` });

    const created = page.waitForResponse((r) =>
      r.url().endsWith("/api/invoices") && r.request().method() === "POST"
    );
    await page.locator("[data-cy='new-invoice-draft']").click();
    expect.eq((await created).status(), 200, "the invoice was made");
    // the page reloads at once: read what was saved back through the API
    const all = await send<Array<{ id: string; number: string; lineItems: Array<{ details?: string }> }>>(
      http,
      auth,
      "GET",
      "/api/invoices",
    );
    expect.eq(all.length, 1, "one invoice");
    const inv = all[0];
    expect.eq(JSON.stringify(inv.lineItems.map((l) => l.details)), JSON.stringify([MOW, EDGE]), "each line saved with its own description");

    // REQ-1222: the page the owner lands on offers Print for the invoice just made
    const offer = page.locator("[data-cy='invoice-print-offer']");
    await offer.waitFor({ timeout: 15_000 });
    expect.eq(
      await offer.locator("a").getAttribute("href"),
      `/api/invoices/${inv.id}/print`,
      "the offer prints this invoice",
    );
    // the catalogue kept its own text
    const types = await send<Array<{ id: string; description?: string }>>(http, auth, "GET", "/api/field/task-types");
    expect.eq(types.find((s) => s.id === edge.id)?.description, EDGE_CATALOGUE, "the catalogue is untouched");

    // issued (a bookkeeping edit — nothing is sent anywhere)
    await send(http, auth, "PUT", `/api/invoices/${inv.id}`, { status: "sent" });

    await page.goto(`/invoices?open=${inv.id}`);
    const detail = "[data-cy='invoice-detail']";
    await page.locator(`${detail} [data-cy='invoice-detail-lines']`).waitFor({ timeout: 15_000 });
    expect.eq(JSON.stringify(await linesUnder(page, detail)), JSON.stringify([
      { name: "Lawn mowing", details: MOW },
      { name: "Edging", details: EDGE },
    ]), "each service with its own description under it, on the owner's detail");
    // the pay QR, drawn in the page
    const qr = page.locator("[data-cy='invoice-pay-qr'] svg");
    await qr.waitFor({ timeout: 10_000 });
    const qrFacts = await page.evaluate(() => {
      const panel = document.querySelector("[data-cy='invoice-pay-qr']");
      const svg = panel?.querySelector("svg");
      const r = svg?.getBoundingClientRect();
      return {
        caption: (panel?.textContent ?? "").trim(),
        path: (svg?.querySelector("path")?.getAttribute("d") ?? "").length,
        w: r?.width ?? 0,
        h: r?.height ?? 0,
        url: panel?.getAttribute("data-url") ?? "",
      };
    });
    expect.eq(qrFacts.caption.includes("Customer scans to pay"), true, "the QR says what it is for");
    expect.eq(qrFacts.path > 100, true, "the QR is drawn");
    expect.eq(qrFacts.w >= 120 && qrFacts.w === qrFacts.h, true, `a square QR big enough to scan (${qrFacts.w}×${qrFacts.h})`);
    expect.eq(qrFacts.url.endsWith(`/i/${inv.id}`), true, "the QR points at the customer's pay page");
    // Print: an outlined link to the inline PDF, in a new tab
    const print = page.locator("[data-cy='invoice-detail-print']");
    expect.eq(await print.getAttribute("href"), `/api/invoices/${inv.id}/print`, "Print on the detail prints this invoice");
    expect.eq(await print.getAttribute("target"), "_blank", "in a new tab");
    const pdf = await http(`/api/invoices/${inv.id}/print`, { headers: { cookie } });
    expect.eq(pdf.status, 200, "Print answers");
    expect.eq(pdf.headers.get("content-type"), "application/pdf", "a PDF");
    expect.eq((pdf.headers.get("content-disposition") ?? "").startsWith("inline;"), true, "shown inline, not downloaded");
    await pdf.body?.cancel();
    await page.screenshot({ path: `${folder}/detail-1280.png`, fullPage: true });

    // the card in the list offers Print too
    const card = page.locator(`article.qcard:has-text("${inv.number}") [data-cy='invoice-card-print']`);
    expect.eq(await card.first().getAttribute("href"), `/api/invoices/${inv.id}/print`, "Print on the card");

    // the customer's page: each description under its own service
    await page.goto(`/i/${inv.id}`);
    await page.locator("[data-cy='invoice-doc']").waitFor({ timeout: 15_000 });
    expect.eq(JSON.stringify(await linesUnder(page, "[data-cy='invoice-doc']")), JSON.stringify([
      { name: "Lawn mowing", details: MOW },
      { name: "Edging", details: EDGE },
    ]), "each service with its own description under it, on /i");
    await page.screenshot({ path: `${folder}/public-1280.png`, fullPage: true });

    // 390 px: nothing wider than the phone
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.locator("[data-cy='invoice-doc']").waitFor({ timeout: 15_000 });
    expect.eq(JSON.stringify(await overflows(page, "[data-cy='invoice-doc']")), "[]", "/i at 390 px: nothing past the edge");
    await page.screenshot({ path: `${folder}/public-390.png`, fullPage: true });
    await page.goto(`/invoices?open=${inv.id}`);
    await page.locator("[data-cy='invoice-pay-qr'] svg").waitFor({ timeout: 15_000 });
    expect.eq(JSON.stringify(await overflows(page, "[data-cy='invoice-detail']")), "[]", "the detail at 390 px: nothing past the edge");
    await page.screenshot({ path: `${folder}/detail-390.png`, fullPage: true });
    await page.goto("/invoices");
    await page.locator("[data-cy='invoice-card-print']").first().waitFor({ timeout: 15_000 });
    await page.screenshot({ path: `${folder}/list-390.png` });
  }));
