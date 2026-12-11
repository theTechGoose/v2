/**
 * REQ-732 — Raphael: "fix every issue the demo found, loop until there are none."
 * Demo-loop cycle 5 (run r37f88707), issue m26 "Escape and backdrop click don't
 * close dialogs": New invoice and Nueva suscripción ignored Escape. Escape was
 * per-dialog and opt-in (only ClientsPage's New customer, REQ-289, had one —
 * REQ-1240: ClientsPage is gone with the board), and
 * the shared <Backdrop> (REQ-354) wired the mouse only.
 *
 * The rule: every dialog on <Backdrop> closes on Escape. Only the topmost open
 * dialog closes; an Escape a nested list already handled (defaultPrevented, or
 * stopped before it reached the document) and an Escape that ends an IME
 * composition close nothing. Escape goes through `onEscape` when given, else
 * `onClose` — so the busy guards in `onClose` hold for Escape too.
 */
import { assert, assertEquals } from "@std/assert";
import { DOMParser } from "@b-fuze/deno-dom";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createEscapeLayers, type EscapeKeyEvent } from "./backdrop-dismiss.ts";
import Backdrop from "../components/Backdrop.tsx";

type Listener = (e: EscapeKeyEvent) => void;

function fakeDoc() {
  const listeners = new Set<Listener>();
  return {
    listeners,
    addEventListener: (_t: string, f: Listener) => {
      listeners.add(f);
    },
    removeEventListener: (_t: string, f: Listener) => {
      listeners.delete(f);
    },
    press(
      key: string,
      init: { defaultPrevented?: boolean; isComposing?: boolean } = {},
    ) {
      const e = {
        key,
        defaultPrevented: init.defaultPrevented ?? false,
        isComposing: init.isComposing ?? false,
        preventDefault() {
          e.defaultPrevented = true;
        },
      };
      for (const f of [...listeners]) f(e);
      return e;
    },
  };
}

Deno.test("REQ-732 m26: Escape closes the one open dialog and marks the key handled", () => {
  const doc = fakeDoc();
  const layers = createEscapeLayers(doc);
  let closed = 0;
  layers.push(() => closed++);
  const e = doc.press("Escape");
  assertEquals(closed, 1);
  assert(
    e.defaultPrevented,
    "the Escape is marked handled for other listeners",
  );
});

Deno.test("REQ-732 m26: only the topmost dialog closes; the next Escape closes the one under it", () => {
  const doc = fakeDoc();
  const layers = createEscapeLayers(doc);
  const log: string[] = [];
  const popLower = layers.push(() => log.push("lower"));
  const popUpper = layers.push(() => log.push("upper"));
  doc.press("Escape");
  assertEquals(log, ["upper"]);
  popUpper(); // the upper dialog unmounts
  doc.press("Escape");
  assertEquals(log, ["upper", "lower"]);
  popLower();
});

Deno.test("REQ-732 m26: a handled Escape, an IME composition and other keys close nothing", () => {
  const doc = fakeDoc();
  const layers = createEscapeLayers(doc);
  let closed = 0;
  layers.push(() => closed++);
  doc.press("Escape", { defaultPrevented: true });
  doc.press("Escape", { isComposing: true });
  doc.press("Enter");
  doc.press("Esc ");
  assertEquals(closed, 0);
});

Deno.test("REQ-732 m26: one document listener while any dialog is open, none after the last closes", () => {
  const doc = fakeDoc();
  const layers = createEscapeLayers(doc);
  assertEquals(doc.listeners.size, 0);
  const a = layers.push(() => {});
  const b = layers.push(() => {});
  assertEquals(doc.listeners.size, 1);
  a(); // out of order: the lower one unmounts first
  assertEquals(doc.listeners.size, 1);
  b();
  assertEquals(doc.listeners.size, 0);
  a(); // a second pop is harmless
  assertEquals(doc.listeners.size, 0);
});

Deno.test("REQ-732 m26: a closed-over layer that unmounted out of order never fires", () => {
  const doc = fakeDoc();
  const layers = createEscapeLayers(doc);
  const log: string[] = [];
  layers.push(() => log.push("lower"));
  const popUpper = layers.push(() => log.push("upper"));
  const popMiddleLater = layers.push(() => log.push("top"));
  popMiddleLater();
  popUpper();
  doc.press("Escape");
  assertEquals(log, ["lower"]);
});

function keydown(doc: { dispatchEvent(e: Event): boolean }, key: string) {
  const ev = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "key", { value: key });
  doc.dispatchEvent(ev);
  return ev;
}

Deno.test("REQ-732 m26: a mounted <Backdrop> closes on Escape (onEscape over onClose), and stops listening once unmounted", async () => {
  const doc = new DOMParser().parseFromString(
    "<html><body><div id=r></div></body></html>",
    "text/html",
  )!;
  const g = globalThis as unknown as { document?: unknown };
  const prev = g.document;
  g.document = doc;
  try {
    const root = doc.getElementById("r") as unknown as Element;
    let closes = 0;
    let escapes = 0;
    await act(() => {
      render(<Backdrop onClose={() => closes++}>x</Backdrop>, root);
    });
    keydown(doc, "Escape");
    assertEquals(closes, 1, "Escape calls onClose");

    await act(() => {
      render(
        <Backdrop onClose={() => closes++} onEscape={() => escapes++}>
          x
        </Backdrop>,
        root,
      );
    });
    keydown(doc, "Escape");
    assertEquals(
      [closes, escapes],
      [1, 1],
      "onEscape, when given, replaces onClose",
    );

    await act(() => {
      render(null, root);
    });
    keydown(doc, "Escape");
    assertEquals([closes, escapes], [1, 1], "nothing after unmount");
  } finally {
    g.document = prev;
  }
});

const src = (p: string) => Deno.readTextFileSync(new URL(p, import.meta.url));

// REQ-1240: ClientsPage went with the board. New customer opens from
// CustomersHome, Edit details and Delete customer from the customer page's
// More — none of them may add its own Escape listener; the <Backdrop> owns it.
Deno.test("REQ-732 m26: CustomersHome and the customer page add no Escape listener of their own — the Backdrop's onEscape closes the customer form (not while saving; a dirty draft is kept, REQ-300)", () => {
  for (const f of ["CustomersHome.tsx", "CustomerWorkspace.tsx"]) {
    const s = src(`../islands/${f}`);
    assert(
      !/addEventListener\(\s*["']keydown["']/.test(s),
      `${f} registers its own keydown listener (Escape would fire twice)`,
    );
  }
  // REQ-732 AMENDMENT — reconciled with develop on demo-fixes: the modal is
  // develop's CustomerFormDialog (REQ-625); its <Backdrop> owns Escape
  const home = src("../islands/CustomersHome.tsx");
  const modal = home.slice(home.indexOf("{formOpen && ("));
  assert(
    /^\{formOpen && \(\s*<CustomerFormDialog[\s\S]{0,300}onClose=\{closeForm\}/
      .test(modal),
    "CustomersHome opens the shared CustomerFormDialog",
  );
  const form = src("../components/CustomerForm.tsx");
  assert(
    /<Backdrop[\s\S]{0,400}onEscape=\{\(\) => !busy && onClose\(\)\}/
      .test(form),
    "the New customer Backdrop closes on Escape unless the save is in flight",
  );
});

Deno.test("REQ-732 m26 / REQ-1240: the Delete customer ask is on <Backdrop> and its onClose (what Escape runs) holds while the delete is in flight", () => {
  const ws = src("../islands/CustomerWorkspace.tsx");
  const ask = ws.slice(ws.indexOf('modal?.kind === "delete" && ('));
  assert(
    /^modal\?\.kind === "delete" && \(\s*<Backdrop\s+onClose=\{\(\) => modal\.busy \|\| setModal\(null\)\}/
      .test(ask),
    "the delete ask's Backdrop closes only when no delete is in flight",
  );
  assert(
    !/^modal\?\.kind === "delete" && \(\s*<Backdrop[^>]*onEscape=/.test(ask),
    "no onEscape: Escape takes onClose and its busy guard",
  );
});

Deno.test("REQ-732 m26: a list inside a dialog keeps its Escape — SearchSelect and the subscription line search stop it only while something is open", () => {
  const ss = src("../islands/SearchSelect.tsx");
  assert(
    /e\.key === "Escape"\)\s*\{(\s*\/\/[^\n]*)*\s*if \(open\) e\.stopPropagation\(\);/
      .test(ss),
    "SearchSelect: an Escape that closes the open list must not also close the dialog",
  );
  // REQ-921 (624d6d26e): the subscription line search (onComboKey) is gone — a
  // line's service is the ServiceSelect, which is a SearchSelect, so the rule
  // above is the one that holds for it (re-pinned while amending for REQ-1240).
  const fs = src("../islands/FieldSubscriptionsPage.tsx");
  assert(
    !fs.includes("function onComboKey"),
    "a hand-rolled line search is back: pin its Escape here",
  );
  assert(
    /<ServiceSelect\b/.test(fs),
    "the subscription line picks its service with ServiceSelect",
  );
  const svc = src("../components/ServiceSelect.tsx");
  assert(
    /<SearchSelect\b/.test(svc),
    "ServiceSelect is a SearchSelect (whose Escape rule is pinned above)",
  );
});
