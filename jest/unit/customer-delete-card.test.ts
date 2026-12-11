/**
 * REQ-802 — "the customers tab has no delete customer tab on the customer
 * cards." Every /customers card's panel carries a Delete customer action with
 * an inline confirm; confirming soft-deletes through DELETE /customers/:id
 * and the card leaves the board. Wiring is asserted on the island source
 * (the islands are Preact and the unit project has no DOM); the strings on
 * both language files.
 * REQ-1240: the board's tests were removed with the board (SUPERSEDED). Delete customer lives in
 * the customer page's More menu (front-end/islands/CustomerWorkspace.tsx).
 */
import * as fs from "fs";
import * as path from "path";

const ROOT = path.join(__dirname, "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const lang = (l: string) =>
  JSON.parse(read(`lang/${l}.json`)) as Record<string, string>;

const KEYS = [
  "clientsBoard.panel.delete",
  "clientsBoard.panel.deleteAsk",
  "clientsBoard.panel.deleteYes",
  "clientsBoard.panel.deleteKeep",
  "clientsBoard.panel.deleteError",
  "clientsPage.deleted",
];

describe("REQ-802 — Delete customer on the card", () => {
  it("REQ-802 clientsClient.delete calls DELETE /customers/:id", () => {
    const src = read("front-end/clients/clients.ts");
    expect(src).toMatch(
      /delete:\s*\(id: string[^)]*\)\s*=>\s*api\.delete<\{ ok: true \}>\(`\/customers\/\$\{id\}`/,
    );
  });

  it("REQ-802 the action, the in-page question and both buttons, wired to the client (REQ-1240: on the customer page)", () => {
    const ws = read("front-end/islands/CustomerWorkspace.tsx");
    for (
      const cy of [
        "cws-delete",
        "cws-delete-sheet",
        "cws-delete-yes",
        "cws-delete-keep",
        "cws-delete-error",
      ]
    ) {
      expect(ws).toContain(`data-cy="${cy}"`);
    }
    expect(ws).toMatch(/clientsClient\.delete\(c\.id\)/);
    // the menu entry is a quiet danger item; the confirm is the danger button
    expect(ws).toContain("cws-menu__danger");
    expect(ws).toContain("cws-btn--danger");
    // after it the next page says "<name> deleted"
    expect(ws).toMatch(/putFlash\(tFor\(lang, "customerWs\.deleted", \{ name: c\.name \}\)\)/);
    const en = lang("en");
    const es = lang("es");
    for (
      const k of [
        "customerWs.act.delete",
        "customerWs.delete.ask",
        "customerWs.delete.yes",
        "customerWs.delete.keep",
        "customerWs.delete.error",
        "customerWs.deleted",
      ]
    ) {
      expect(ws).toContain(`"${k}"`);
      expect(typeof en[k]).toBe("string");
      expect(typeof es[k]).toBe("string");
      expect(en[k]).not.toBe(es[k]);
    }
    expect(en["customerWs.delete.ask"]).toContain("{name}");
    expect(es["customerWs.delete.ask"]).toContain("{name}");
    expect(en["customerWs.deleted"]).toContain("{name}");
    expect(es["customerWs.deleted"]).toContain("{name}");
  });

  it("REQ-802 the danger style exists in clients.css", () => {
    const css = read("front-end/static/clients.css");
    expect(css).toMatch(/\.ccard2__panel-act--danger\s*\{/);
    expect(css).toMatch(/\.ccard2__panel-act--ghost\s*\{/);
  });

  it("REQ-802 every string exists in en and es; the es ones are Spanish", () => {
    const en = lang("en");
    const es = lang("es");
    for (const k of KEYS) {
      expect(typeof en[k]).toBe("string");
      expect(typeof es[k]).toBe("string");
      expect(en[k]).not.toBe(es[k]);
    }
    expect(en["clientsBoard.panel.delete"]).toBe("Delete customer");
    expect(es["clientsBoard.panel.delete"]).toBe("Eliminar cliente");
    expect(en["clientsBoard.panel.deleteAsk"]).toContain("{name}");
    expect(es["clientsBoard.panel.deleteAsk"]).toContain("{name}");
    expect(en["clientsPage.deleted"]).toBe("{name} deleted");
    expect(es["clientsPage.deleted"]).toContain("{name}");
  });
});
