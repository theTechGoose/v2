/**
 * REQ-1214 — the customer page's Statement dialog: its period presets, the
 * preset it opens on, the PDF's URL, the client's path, and every string in
 * both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  defaultPreset,
  presetPeriod,
  STATEMENT_PRESETS,
  statementPdfUrl,
  statementQuery,
} from "../../front-end/lib/statement-period";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("REQ-1214 statement period presets", () => {
  const today = "2026-03-15";

  it("REQ-1214 This month, Last month, This year run to their last day or today; All time has no start", () => {
    expect(STATEMENT_PRESETS).toEqual(["thisMonth", "lastMonth", "thisYear", "allTime"]);
    expect(presetPeriod("thisMonth", today)).toEqual({ from: "2026-03-01", to: "2026-03-15" });
    expect(presetPeriod("lastMonth", today)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(presetPeriod("thisYear", today)).toEqual({ from: "2026-01-01", to: "2026-03-15" });
    expect(presetPeriod("allTime", today)).toEqual({ to: "2026-03-15" });
  });

  it("REQ-1214 Last month in January is December of the year before; a leap February ends on the 29th", () => {
    expect(presetPeriod("lastMonth", "2026-01-09")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(presetPeriod("lastMonth", "2028-03-01")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  it("REQ-1214 the dialog opens on All time when something still open was billed before this year, else on This year", () => {
    expect(defaultPreset("2025-12-31", today)).toBe("allTime");
    expect(defaultPreset("2026-01-01", today)).toBe("thisYear");
    expect(defaultPreset(undefined, today)).toBe("thisYear");
  });

  it("REQ-1214 the query and the PDF URL carry the period; All time sends no from", () => {
    expect(statementQuery({ from: "2026-01-01", to: "2026-03-15" })).toBe("from=2026-01-01&to=2026-03-15");
    expect(statementQuery({ to: "2026-03-15" })).toBe("to=2026-03-15");
    expect(statementPdfUrl("c 1", { from: "2026-01-01", to: "2026-03-15" })).toBe(
      "/api/customers/c%201/statement/pdf?from=2026-01-01&to=2026-03-15",
    );
  });
});

describe("REQ-1214 statement wiring", () => {
  it("REQ-1214 the client reads GET /customers/:id/statement; the workspace island opens the dialog from a Statement button", () => {
    const client = read("front-end/clients/customer-workspace.ts");
    expect(client).toMatch(/`\/customers\/\$\{encodeURIComponent\(id\)\}\/statement\?\$\{\s*statementQuery\(period\)\s*\}`/);
    const island = read("front-end/islands/CustomerWorkspace.tsx");
    expect(island).toMatch(/data-cy="cws-statement"/);
    expect(island).toMatch(/<StatementDialog/);
    const dialog = read("front-end/components/StatementDialog.tsx");
    expect(dialog).toMatch(/<Backdrop/);
    // one solid primary in the dialog's actions
    expect((dialog.match(/cws-btn--primary/g) ?? []).length).toBe(1);
  });

  it("REQ-1214 every statement string is in both dictionaries", () => {
    const en = JSON.parse(read("lang/en.json"));
    const es = JSON.parse(read("lang/es.json"));
    const keys = Object.keys(en).filter((k) => k.startsWith("customerWs.stmt.") || k.startsWith("statementPdf.") || k === "customerWs.act.statement");
    expect(keys.length).toBeGreaterThan(40);
    for (const k of keys) {
      expect(typeof es[k]).toBe("string");
      expect(es[k].length).toBeGreaterThan(0);
    }
    expect(en["statementPdf.title"]).toBe("Statement");
    expect(es["statementPdf.title"]).toBe("Estado de cuenta");
    expect(en["customerWs.stmt.print"]).toBe("Print statement");
    for (const k of keys) expect(`${en[k]} ${es[k]}`).not.toMatch(/\brep(s)?\b/i);
  });
});
