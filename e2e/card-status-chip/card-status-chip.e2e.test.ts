/**
 * REQ-1261 — found on production while proving REQ-1244 (2026-12-11): an
 * overdue invoice card's status chip read nothing — white letters on the
 * chip's white pill. In a real browser: every invoice card's chip can be
 * read (letters against the pill, 4.5:1 or better), overdue included.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

/** each card's chip: its word and the contrast of its letters on its pill */
const chips = () => {
  const lum = (c: number[]) => {
    const [r, g, b] = c.map((v) => v / 255).map((v) => v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const rgb = (s: string) => (s.match(/[\d.]+/g) ?? []).map(Number);
  return [...document.querySelectorAll("article.qcard .qcard__status")].map((el) => {
    const cs = getComputedStyle(el);
    const fg = rgb(cs.color);
    const bg = rgb(cs.backgroundColor);
    // the pill is 92% white over the card's mood: judge against white
    const a = bg.length > 3 ? bg[3] : 1;
    const over = bg.slice(0, 3).map((v) => v * a + 255 * (1 - a));
    const [hi, lo] = [lum(fg.slice(0, 3)), lum(over)].sort((x, y) => y - x);
    return { word: el.textContent?.trim() ?? "", ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100 };
  });
};

Deno.test("REQ-1261: the status chip on every invoice card can be read — an overdue card says Overdue in letters that show on its white pill", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const c = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres" });
    const mk = (job: string, status: string, dueDate: string) =>
      send(http, auth, "POST", "/api/invoices", {
        customerId: c.id,
        status,
        jobName: job,
        amount: 8000,
        lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
        dueDate,
      });
    await mk("Late job REQ-1261", "sent", "2026-01-15");
    await mk("Open job REQ-1261", "sent", "2099-01-15");
    await mk("Draft job REQ-1261", "draft", "2099-01-15");

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/invoices");
    await page.locator("article.qcard .qcard__status").first().waitFor({ timeout: 20_000 });
    const seen = await page.evaluate(chips);
    expect(seen.length >= 3, `three cards with a chip: ${JSON.stringify(seen)}`);
    expect(seen.some((s) => /overdue/i.test(s.word)), `one of them is overdue: ${JSON.stringify(seen)}`);
    for (const s of seen) {
      expect(s.ratio >= 4.5, `"${s.word}" reads on its pill (${s.ratio}:1, needs 4.5:1)`);
    }
  }));
