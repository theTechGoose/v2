/**
 * REQ-1231 — nothing from the page behind paints on top of "Record a
 * payment". Found 2026-12-10 on a phone-width /payments: the dialog was
 * mounted inside the hero's raised layer (`.pph__main`, z-index 2), so a
 * payment card's status pill ("Confirm it", z-index 2, later in the page)
 * was drawn over the dialog — on top of its Record payment button, taking
 * the tap. In a real browser, at 390 px with a claimed invoice's card on
 * the page: every point inside the dialog belongs to the dialog.
 */
import { story } from "#shots";
import { type StoryTools } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

/**
 * What is drawn over a dialog that is not part of it: the dialog is sampled every 12 px, at
 * every scroll position of the page behind. One read — the facts belong to one layout.
 */
function drawnOver(page: StoryTools["page"], modalSel: string, dialogSel: string) {
  return page.evaluate(async ({ modalSel, dialogSel }: { modalSel: string; dialogSel: string }) => {
    const modal = document.querySelector(modalSel)!;
    const dialog = modal.matches(dialogSel) ? modal : modal.querySelector(dialogSel)!;
    const seen = new Set<string>();
    const scroller = document.scrollingElement!;
    const max = Math.max(0, scroller.scrollHeight - innerHeight);
    for (let top = 0; top <= max; top += 120) {
      scroller.scrollTop = top;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const r = dialog.getBoundingClientRect();
      for (let x = r.left + 4; x < r.right - 4; x += 12) {
        for (let y = Math.max(0, r.top) + 4; y < Math.min(innerHeight, r.bottom) - 4; y += 12) {
          const at = document.elementFromPoint(x, y);
          if (at && !modal.contains(at)) {
            seen.add(`${at.tagName.toLowerCase()}.${String(at.getAttribute("class") ?? "").split(" ")[0]}`);
          }
        }
      }
    }
    scroller.scrollTop = 0;
    return [...seen].sort();
  }, { modalSel, dialogSel });
}

Deno.test("REQ-1231: at 390 px, with a 'Confirm it' card on /payments, nothing from the page behind is drawn over the Record a payment dialog", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres" });
    const invoice = (jobName: string, amount: number) =>
      send<{ id: string }>(http, auth, "POST", "/api/invoices", {
        customerId: customer.id,
        status: "sent",
        jobName,
        amount,
        dueDate: "2026-12-31",
      });
    // several claimed invoices: their cards (each with a status pill) fill the page behind
    for (const n of [1, 2, 3, 4]) {
      const claimed = await invoice(`Claimed ${n} REQ-1231`, 4000 + n);
      const res = await http(`${baseUrl}/api/invoices/${claimed.id}/claim-payment`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ method: "zelle" }),
      });
      expect.eq(res.status, 200, "seeded: the customer says they paid");
      await res.body?.cancel();
    }
    const open = await invoice("Open REQ-1231", 6500);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/payments?record=${open.id}`);
    await page.locator("[data-cy='pay-received-reference']").waitFor({ timeout: 20_000 });
    await page.locator(".qcard__status").first().waitFor({ state: "attached", timeout: 20_000 });

    expect.eq(
      JSON.stringify(await drawnOver(page, "[data-cy='payments-record-modal']", "[role='dialog']")),
      "[]",
      "Record a payment: nothing from the page behind is on top of the dialog",
    );
    await page.locator("[data-cy='pay-received-cancel']").click();

    // Edit payment, opened from a card on the same page
    await send(http, auth, "POST", "/api/payments", {
      invoiceId: open.id,
      amount: 6500,
      method: "cash",
      receivedAt: new Date().toISOString(),
    });
    await page.goto("/payments");
    await page.locator("[data-cy='pay-card-edit']").first().waitFor({ state: "attached", timeout: 20_000 });
    await clickUntil(page, "[data-cy='pay-card-edit']", () => shows(page, "[data-cy='pay-edit-form']"));
    expect.eq(
      JSON.stringify(await drawnOver(page, "[data-cy='pay-edit-modal']", "[data-cy='pay-edit-form']")),
      "[]",
      "Edit payment: nothing from the page behind is on top of the dialog",
    );
  }));
