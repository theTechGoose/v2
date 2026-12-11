/**
 * REQ-1239 — the client's sheet (12/7/26): "Make the screen bigger so they can
 * see the letters". Settings → Text size (Normal / Large / Larger), the
 * person's own choice. One rule (shared/text-size) for the server, Settings
 * and the app shell; the page's letters are scaled by front-end/static/
 * text-size.js, which a page loads only when the person chose a bigger size.
 */
import * as fs from "fs";
import * as path from "path";
import * as vm from "vm";
import {
  isTextSize,
  TEXT_SIZE_META,
  TEXT_SIZE_SCALE,
  TEXT_SIZES,
  textSizeAppliesTo,
  textSizeOf,
} from "../../shared/text-size/mod";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

type FakeStyle = {
  props: Record<string, string>;
  prio: Record<string, string>;
  getPropertyValue(k: string): string;
  getPropertyPriority(k: string): string;
  setProperty(k: string, v: string, p?: string): void;
};
const style = (props: Record<string, string>, prio: Record<string, string> = {}): FakeStyle => ({
  props,
  prio,
  getPropertyValue(k) {
    return this.props[k] ?? "";
  },
  getPropertyPriority(k) {
    return this.prio[k] ?? "";
  },
  setProperty(k, v, p) {
    this.props[k] = v;
    this.prio[k] = p ?? "";
  },
});

/** run the page's script against a stand-in document; returns what it exposes and what it wrote */
function boot(metaContent: string | null, sheets: unknown[] = []) {
  const styleTag = { id: "", textContent: "" };
  const doc = {
    styleSheets: sheets,
    querySelector: (sel: string) =>
      sel.includes("meta") && metaContent !== null ? { getAttribute: () => metaContent } : null,
    getElementById: () => (styleTag.id ? styleTag : null),
    createElement: () => styleTag,
    head: { appendChild() {} },
    documentElement: { nodeType: 1, getAttribute: () => null, querySelectorAll: () => [] },
    addEventListener() {},
  };
  const watch: { cb?: (records: unknown[]) => void; opts?: Record<string, unknown> } = {};
  const ctx: Record<string, unknown> = {
    document: doc,
    MutationObserver: class {
      constructor(cb: (records: unknown[]) => void) {
        watch.cb = cb;
      }
      observe(_node: unknown, opts: Record<string, unknown>) {
        watch.opts = opts;
      }
    },
    addEventListener() {},
  };
  ctx.window = ctx;
  vm.runInNewContext(read("front-end/static/text-size.js"), ctx);
  const rt = ctx.__pmTextSize as {
    apply(size?: string): void;
    scaled(v: string): string | null;
    scaleRules(rules: unknown[]): void;
    scaleSheets(): void;
    SCALES: Record<string, number>;
  };
  return { rt, styleTag, watch };
}

describe("REQ-1239 the rule", () => {
  test("REQ-1239 three sizes; normal is the default for a person who never chose", () => {
    expect([...TEXT_SIZES]).toEqual(["normal", "large", "larger"]);
    expect(isTextSize("large")).toBe(true);
    for (const bad of ["huge", "", 1, null, undefined]) expect(isTextSize(bad)).toBe(false);
    expect(textSizeOf(undefined)).toBe("normal");
    expect(textSizeOf({})).toBe("normal");
    expect(textSizeOf({ textSize: "bogus" })).toBe("normal");
    expect(textSizeOf({ textSize: "larger" })).toBe("larger");
    expect(TEXT_SIZE_SCALE).toEqual({ normal: 1, large: 1.15, larger: 1.3 });
  });

  test("REQ-1239 while acting in someone's account it is the PERSON's own choice, never the owner's", () => {
    expect(textSizeOf({ textSize: "larger", actor: { textSize: "large" } })).toBe("large");
    expect(textSizeOf({ textSize: "larger", actor: {} })).toBe("normal");
  });

  test("REQ-1239 the app's own pages follow it; the pages a customer reads are shown as the customer sees them", () => {
    for (const p of ["/settings", "/invoices", "/dashboard", "/field/tasks", "/customers/abc"]) {
      expect(textSizeAppliesTo(p)).toBe(true);
    }
    for (const p of ["/i/abc", "/q/abc", "/sign/tok", "/pay/abc", "/co/abc"]) {
      expect(textSizeAppliesTo(p)).toBe(false);
    }
  });
});

describe("REQ-1239 the page's script (static/text-size.js)", () => {
  test("REQ-1239 a letter size set in px (or by a token, or clamp) is multiplied; a size relative to its parent is left to follow it", () => {
    const { rt } = boot("large");
    expect(rt.scaled("13px")).toBe("calc(13px * var(--pm-text-scale, 1))");
    expect(rt.scaled("12.5px")).toBe("calc(12.5px * var(--pm-text-scale, 1))");
    expect(rt.scaled("clamp(28px, 4vw, 44px)")).toBe("calc(clamp(28px, 4vw, 44px) * var(--pm-text-scale, 1))");
    expect(rt.scaled("var(--fs-sm)")).toBe("calc(var(--fs-sm) * var(--pm-text-scale, 1))");
    for (const rel of ["1.1em", "90%", "inherit", "smaller", "", "calc(13px * var(--pm-text-scale, 1))"]) {
      expect(rt.scaled(rel)).toBeNull();
    }
  });

  test("REQ-1239 every rule of a stylesheet is covered, inside @media too; !important is kept; a px line height grows with its letters", () => {
    const { rt } = boot("large");
    const a = style({ "font-size": "13px", "line-height": "18px" }, { "font-size": "important" });
    const b = style({ "font-size": "0.9em", "line-height": "1.4" });
    const c = style({ "font-size": "11px" });
    rt.scaleRules([{ style: a }, { cssRules: [{ style: b }, { cssRules: [{ style: c }] }] }]);
    expect(a.props["font-size"]).toBe("calc(13px * var(--pm-text-scale, 1))");
    expect(a.prio["font-size"]).toBe("important");
    expect(a.props["line-height"]).toBe("calc(18px * var(--pm-text-scale, 1))");
    expect(b.props).toEqual({ "font-size": "0.9em", "line-height": "1.4" });
    expect(c.props["font-size"]).toBe("calc(11px * var(--pm-text-scale, 1))");
    // a second pass changes nothing
    rt.scaleRules([{ style: a }]);
    expect(a.props["font-size"]).toBe("calc(13px * var(--pm-text-scale, 1))");
  });

  test("REQ-1239 on load it reads the person's size from the page and scales every sheet it may read; another site's sheet is skipped", () => {
    const own = style({ "font-size": "14px" });
    const foreign = {
      get cssRules(): unknown[] {
        throw new Error("SecurityError");
      },
    };
    const { rt, styleTag } = boot("larger", [foreign, { cssRules: [{ style: own }] }]);
    expect(own.props["font-size"]).toBe("calc(14px * var(--pm-text-scale, 1))");
    expect(styleTag.textContent).toBe(":root{--pm-text-scale:1.3}");
    rt.apply("large");
    expect(styleTag.textContent).toBe(":root{--pm-text-scale:1.15}");
    rt.apply("normal");
    expect(styleTag.textContent).toBe(":root{--pm-text-scale:1}");
  });

  test("REQ-1239 a sheet that was still empty when first read (a <style> the page was still writing) is read again once its rules are there; so is a sheet it @imports", () => {
    const late: { cssRules: unknown[] } = { cssRules: [] };
    const imported: { cssRules: unknown[] } = { cssRules: [] };
    const parent = { cssRules: [{ styleSheet: imported }] };
    const { rt } = boot("large", [late, parent]);
    const a = style({ "font-size": "11px" });
    const b = style({ "font-size": "12px" });
    late.cssRules.push({ style: a });
    imported.cssRules.push({ style: b });
    rt.scaleSheets();
    expect(a.props["font-size"]).toBe("calc(11px * var(--pm-text-scale, 1))");
    expect(b.props["font-size"]).toBe("calc(12px * var(--pm-text-scale, 1))");
  });

  test("REQ-1239 when the page rewrites the text of a <style> tag (hydration does), the new rules are scaled too", () => {
    // found in the browser: on a cached load the top bar's letters stayed 11px — Preact rewrote the
    // text node of an inline <style> after every load event, which made a fresh, unscaled sheet
    const sheets: { cssRules: unknown[] }[] = [{ cssRules: [{ style: style({ "font-size": "11px" }) }] }];
    const { watch } = boot("larger", sheets);
    expect(watch.opts).toMatchObject({ childList: true, subtree: true, characterData: true });
    const rewritten = style({ "font-size": "11px" });
    sheets[0] = { cssRules: [{ style: rewritten }] }; // the browser's new sheet for the same tag
    watch.cb!([{ type: "characterData", target: { nodeType: 3, parentNode: { tagName: "STYLE" } }, addedNodes: [] }]);
    expect(rewritten.props["font-size"]).toBe("calc(11px * var(--pm-text-scale, 1))");
  });

  test("REQ-1239 the script and the rule agree on what each size means", () => {
    const { rt } = boot(null);
    expect(rt.SCALES).toEqual(TEXT_SIZE_SCALE);
  });
});

describe("REQ-1239 wiring", () => {
  test("REQ-1239 the app shell writes the person's size in a head meta and loads the script only for a bigger size, leaving <html> and <body> as older rules pin them", () => {
    const src = read("front-end/routes/_app.tsx");
    expect(src).toMatch(/name=\{TEXT_SIZE_META\}/);
    expect(src).toMatch(/textSizeOf\(ctx\.state\.user\)/);
    expect(src).toMatch(/textSizeAppliesTo\(url\.pathname\)/);
    expect(src).toMatch(/textSize !== "normal"[\s\S]{0,120}text-size\.js/);
    expect(src).toMatch(/<html lang=\{lang\}>/); // REQ-812
    expect(src).toMatch(/<body>/); // REQ-183
    expect(TEXT_SIZE_META).toBe("pm-text-size");
  });

  test("REQ-1239 Settings has the picker and the page follows a save at once", () => {
    const src = read("front-end/islands/SettingsPage.tsx");
    expect(src).toMatch(/data-cy="settings-text-size"/);
    expect(src).toMatch(/applyTextSizeOnPage\(document,/);
  });

  test("REQ-1239 both languages carry the picker's words", () => {
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      for (
        const key of [
          "settings.textSize.title",
          "settings.textSize.label",
          "settings.textSize.normal",
          "settings.textSize.large",
          "settings.textSize.larger",
          "settings.textSize.hint",
        ]
      ) {
        expect(typeof dict[key]).toBe("string");
        expect(dict[key].length).toBeGreaterThan(3);
      }
    }
  });
});
