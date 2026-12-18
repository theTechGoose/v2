/**
 * REQ-1289 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action: "Reduce
 * the total blocking time: on the Try Monster Assist landing page from 700 milliseconds to improve
 * page speed performance."
 *
 * Measured on production on 2026-12-18 (Lighthouse's mobile conditions, five cold loads a
 * variant): 140 ms of blocking, of which Meta's pixel library is 110 ms, Google's tags 24 ms and
 * the site's own code 3 ms; with the three trackers blocked, 0 ms. The one thing the site can do
 * about Meta's share is choose WHEN its library loads. So a switch: `META_PIXEL_LOAD=interaction`
 * loads Meta's library at the visitor's first touch, key or scroll — or 8 seconds after the page
 * has loaded — instead of during the load. Nothing the page tells the pixel is lost (the calls
 * wait in the snippet's own queue). Unset, the snippet is exactly what it was.
 */
import * as fs from "fs";
import * as path from "path";
import {
  FAKE_PIXEL_ID,
  PIXEL_LOAD_WAIT_MS,
  pixelBootScript,
  pixelLoadOf,
} from "../../shared/meta-pixel/pixel";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const cfg = {
  mode: "fake" as const,
  id: FAKE_PIXEL_ID,
  loader: "/meta-pixel-fake.js",
};

/** a stand-in page: what the boot script did to it */
function page(script: string, readyState = "loading") {
  const listeners: Record<string, (() => void)[]> = {};
  const timers: { fn: () => void; ms: number }[] = [];
  const inserted: { src: string; async: boolean }[] = [];
  const first = {
    parentNode: {
      insertBefore(el: { src: string; async: boolean }) {
        inserted.push(el);
      },
    },
  };
  const win: Record<string, unknown> = {
    name: "",
    addEventListener(k: string, fn: () => void) {
      (listeners[k] = listeners[k] || []).push(fn);
    },
    setTimeout(fn: () => void, ms: number) {
      timers.push({ fn, ms });
      return timers.length;
    },
  };
  win.parent = win;
  const doc = {
    readyState,
    createElement: () => ({ src: "", async: false }),
    getElementsByTagName: () => [first],
  };
  // the page's own globals (fbq once the snippet has made it, setTimeout) are the window's
  new Function(
    "window",
    "document",
    `with(window){${script};window.__fbq=window.fbq;}`,
  )(win, doc);
  const fbq = win.__fbq as { queue: ArrayLike<unknown>[] };
  return {
    inserted,
    listeners,
    timers,
    queued: () => fbq.queue.map((a) => Array.from(a)),
    fire: (k: string) => (listeners[k] ?? []).forEach((fn) => fn()),
  };
}

describe("REQ-1289 when Meta's pixel library loads is the site's choice", () => {
  it("REQ-1289 the switch: META_PIXEL_LOAD=interaction, and anything else is the load it always was", () => {
    expect(pixelLoadOf({ META_PIXEL_LOAD: "interaction" })).toBe("interaction");
    expect(pixelLoadOf({ META_PIXEL_LOAD: " Interaction " })).toBe(
      "interaction",
    );
    for (const v of [undefined, "", "now", "idle", "1", "true"]) {
      expect(pixelLoadOf({ META_PIXEL_LOAD: v })).toBe("now");
    }
    expect(PIXEL_LOAD_WAIT_MS).toBe(8000);
  });

  it("REQ-1289 unset, the snippet is exactly what it was: the library is requested as the snippet runs", () => {
    expect(pixelBootScript(cfg, { load: "now" })).toBe(pixelBootScript(cfg));
    expect(pixelBootScript(cfg, { quiet: true, load: "now" })).toBe(
      pixelBootScript(cfg, { quiet: true }),
    );
    expect(pixelBootScript(cfg)).not.toMatch(/pointerdown|PIXEL|setTimeout/);
    const p = page(pixelBootScript(cfg));
    expect(p.inserted.map((s) => [s.src, s.async])).toEqual([[
      "/meta-pixel-fake.js",
      true,
    ]]);
  });

  it("REQ-1289 switched on, the page's calls wait in the queue and the library is requested once — at the first touch, key or scroll", () => {
    const script = pixelBootScript(cfg, { load: "interaction" });
    for (const first of ["pointerdown", "touchstart", "keydown", "scroll"]) {
      const p = page(script);
      expect(p.inserted).toEqual([]);
      // what the page told the pixel is kept, in order
      expect(p.queued().map((c) => `${c[0]}:${c[1]}`)).toEqual([
        `init:${FAKE_PIXEL_ID}`,
        "track:PageView",
      ]);
      p.fire(first);
      expect(p.inserted.map((s) => [s.src, s.async])).toEqual([[
        "/meta-pixel-fake.js",
        true,
      ]]);
      // once: nothing later asks for it again
      for (
        const again of [
          "pointerdown",
          "touchstart",
          "keydown",
          "scroll",
          "load",
        ]
      ) {
        p.fire(again);
      }
      p.timers.forEach((t) => t.fn());
      expect(p.inserted).toHaveLength(1);
    }
  });

  it("REQ-1289 switched on, a visitor who touches nothing still gets the library: 8 seconds after the page has loaded — or from now, when it already has", () => {
    const script = pixelBootScript(cfg, { load: "interaction" });
    const p = page(script);
    expect(p.timers).toEqual([]);
    p.fire("load");
    expect(p.timers.map((t) => t.ms)).toEqual([8000]);
    expect(p.inserted).toEqual([]);
    p.timers[0].fn();
    expect(p.inserted).toHaveLength(1);
    // a page that had already loaded when the snippet ran
    const late = page(script, "complete");
    expect(late.timers.map((t) => t.ms)).toEqual([8000]);
    late.timers[0].fn();
    expect(late.inserted).toHaveLength(1);
  });

  it("REQ-1289 the rest of the snippet is the same in both: history tracking off, the quiet mode, init with the browser's id, one PageView", () => {
    const now = pixelBootScript(cfg, { quiet: true });
    const later = pixelBootScript(cfg, { quiet: true, load: "interaction" });
    const tail = (s: string) =>
      s.slice(s.indexOf("fbq.disablePushState=true;"));
    expect(tail(later)).toBe(tail(now));
    expect(tail(later)).toContain(
      `fbq('set','autoConfig',false,'${FAKE_PIXEL_ID}');`,
    );
    expect(later.split("fbq('track','PageView')").length - 1).toBe(1);
  });

  it("REQ-1289 the shell's component reads the switch from the deploy's environment and hands it to the snippet", () => {
    const comp = read("front-end/components/MetaPixel.tsx");
    expect(comp).toMatch(
      /pixelLoadOf\(\{\s*META_PIXEL_LOAD: Deno\.env\.get\("META_PIXEL_LOAD"\),?\s*\}\)/,
    );
    expect(comp).toMatch(
      /pixelBootScript\(CONFIG, \{ quiet: !funnel, load: LOAD \}\)/,
    );
  });
});
