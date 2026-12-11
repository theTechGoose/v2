/**
 * REQ-1239 — the person's text size as the page carries it: the app shell serves
 * `<meta name="pm-text-size" content="normal|large|larger">` and, for a bigger size, the
 * `/text-size.js` script that multiplies the letters. Settings calls this on save so the page
 * follows at once. Browser-only.
 */
import { TEXT_SIZE_META, type TextSize } from "../../shared/text-size/mod.ts";

type Runtime = { apply(size?: string): void };

export function applyTextSizeOnPage(
  doc: Document,
  size: TextSize,
  src = "/text-size.js",
): void {
  let meta = doc.querySelector(`meta[name="${TEXT_SIZE_META}"]`);
  if (!meta) {
    meta = doc.createElement("meta");
    meta.setAttribute("name", TEXT_SIZE_META);
    doc.head.appendChild(meta);
  }
  meta.setAttribute("content", size);
  const rt = (globalThis as { __pmTextSize?: Runtime }).__pmTextSize;
  if (rt) {
    rt.apply(size);
    return;
  }
  // normal on a page that never loaded the script: nothing to undo
  if (size === "normal" || doc.querySelector("script[data-pm-text-size]")) {
    return;
  }
  const script = doc.createElement("script");
  script.src = src;
  script.setAttribute("data-pm-text-size", "");
  doc.head.appendChild(script); // it reads the meta when it runs
}
