/**
 * REQ-1261 — found on production while proving REQ-1244 (2026-12-11): an
 * overdue invoice card's status chip read nothing — white letters
 * (`--mood-status:#fff`) on the chip's white pill. Every card mood's chip
 * colour must be readable on that pill (WCAG AA for small text, 4.5:1).
 */
import * as fs from "fs";
import * as path from "path";

const ROOT = path.resolve(__dirname, "../..");
const FILES = [
  "front-end/islands/InvoicesPage.tsx",
  "front-end/islands/PaymentsPage.tsx",
  "front-end/islands/QuoteCard.tsx",
  "front-end/islands/QuotesPage.tsx",
  "front-end/lib/clients-display.ts",
];

function lum(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** contrast of `hex` letters on the chip's white pill */
const onWhite = (hex: string) => 1.05 / (lum(hex) + 0.05);

describe("REQ-1261 a card's status chip is readable", () => {
  test("REQ-1261 the chip is a white pill (the colours below are judged against it)", () => {
    const css = fs.readFileSync(path.join(ROOT, "front-end/static/quotes.css"), "utf8");
    const rule = css.slice(css.indexOf(".qcard__status {"), css.indexOf("}", css.indexOf(".qcard__status {")));
    expect(rule).toMatch(/background:\s*rgba\(255,\s*255,\s*255,\s*0\.92\)/);
    expect(rule).toMatch(/color:\s*var\(--mood-status/);
  });

  test("REQ-1261 no mood paints its chip letters in a colour that vanishes on white", () => {
    const seen: string[] = [];
    const bad: string[] = [];
    for (const f of FILES) {
      const src = fs.readFileSync(path.join(ROOT, f), "utf8");
      for (const m of src.matchAll(/statusFg:\s*"(#[0-9a-fA-F]{3,6})"/g)) {
        seen.push(`${f} ${m[1]}`);
        if (onWhite(m[1]) < 4.5) bad.push(`${f}: ${m[1]} is ${onWhite(m[1]).toFixed(2)}:1 on white`);
      }
    }
    expect(seen.length).toBeGreaterThan(10);
    expect(bad).toEqual([]);
  });
});
