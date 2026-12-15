/**
 * REQ-1240 REVISION (2026-12-15) — the line a deleted customer leaves for the
 * next page ("<name> deleted") is on screen for its four seconds.
 *
 * Its clock started when the page mounted, but the page draws the line only
 * once its data has arrived: with a read slower than four seconds the line
 * was never drawn at all (reproduced with the read held for 5 s; found when
 * the delete story went red with four stories running at once).
 */
import * as fs from "fs";
import * as path from "path";
import { TOAST_MS, toastClockRuns } from "../../front-end/lib/customers-home";

const ROOT = path.resolve(__dirname, "../..");
const src = fs.readFileSync(path.join(ROOT, "front-end/islands/CustomerWorkspace.tsx"), "utf8");

describe("REQ-1240 REVISION the message's clock", () => {
  test("four seconds", () => {
    expect(TOAST_MS).toBe(4000);
  });

  test("it does not run while the page cannot draw the message", () => {
    expect(toastClockRuns({ text: "Cyd deleted" }, false)).toBe(false);
  });

  test("it runs once the page is drawn", () => {
    expect(toastClockRuns({ text: "Cyd deleted" }, true)).toBe(true);
  });

  test("no message, no clock", () => {
    expect(toastClockRuns(null, true)).toBe(false);
    expect(toastClockRuns(null, false)).toBe(false);
  });

  test("the page counts the message's time with this rule, from its data", () => {
    expect(src).toMatch(/toastClockRuns\(toast, !!ws\)/);
    expect(src).toMatch(/setTimeout\(\(\) => setToast\(null\), TOAST_MS\)/);
    expect(src).not.toMatch(/setTimeout\(\(\) => setToast\(null\), 4000\)/);
    // the effect runs again when the data arrives
    expect(src).toMatch(/\}, \[toast, !!ws\]\);/);
  });
});
