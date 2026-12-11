/**
 * REQ-1260 — Raphael, 2026-12-11: "in v2 earlier batches is not deleteable
 * only the current." Every row of "Earlier batches" has its own Delete batch
 * control; the open batch stays open unless it was the one deleted. The
 * decision lives in front-end/lib/field-batches.ts (pure); the list's wiring
 * is read from the island's source.
 */
import * as fs from "fs";
import * as path from "path";
import { batchDeleteAsk, openAfterDelete } from "../../front-end/lib/field-batches";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
const fill = (s: string, vars: Record<string, string | number> = {}) =>
  s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
const tr = (d: Record<string, string>) => (key: string, vars?: Record<string, string | number>) =>
  fill(d[key] ?? key, vars);

const b = (id: string, tag = "") => ({ id, tag });

describe("REQ-1260 an earlier batch is deleted from its own row", () => {
  test("REQ-1260 deleting an earlier batch keeps the open batch open — as the list now has it", () => {
    const open = b("new", "stale");
    const rows = [b("new", "fresh")];
    expect(openAfterDelete(rows, open, "old")).toEqual({ open: rows[0], moved: false });
  });

  test("REQ-1260 an open batch the list no longer carries (emptied of invoices) still stays open", () => {
    const open = b("emptied");
    expect(openAfterDelete([b("other")], open, "old")).toEqual({ open, moved: false });
  });

  test("REQ-1260 deleting the open batch opens the newest batch left, or none", () => {
    const rows = [b("mid"), b("old")];
    expect(openAfterDelete(rows, b("new"), "new")).toEqual({ open: rows[0], moved: true });
    expect(openAfterDelete([], b("new"), "new")).toEqual({ open: null, moved: true });
    expect(openAfterDelete([], null, "gone")).toEqual({ open: null, moved: true });
  });

  test("REQ-1260 the row's question is that batch's own — what goes and what stays", () => {
    const earlier = [{ status: "draft" }, { status: "sent" }];
    expect(batchDeleteAsk(earlier, tr(en))).toBe(
      "Delete this batch? Drafts deleted: 1 (their visits can be billed again). Already sent, kept in Invoices: 1.",
    );
    expect(batchDeleteAsk([{ status: "paid" }, { status: "sent" }], tr(es))).toBe(
      "¿Eliminar este lote? Ya enviadas, se quedan en Facturas: 2.",
    );
  });

  test("REQ-1260 wiring: every row of Earlier batches carries a delete control that does not open the row, and asks with the row's own invoices", () => {
    const src = read("front-end/islands/FieldBatchesPage.tsx");
    const list = src.slice(src.indexOf('t("field.lt.past")'));
    const row = list.slice(list.indexOf("batches.map("), list.indexOf('t("field.lt.noPast")'));
    expect(row).toContain('data-cy="lt-past-delete"');
    expect(row).toContain("stopPropagation()");
    expect(row).toContain('data-cy="lt-past-delete-ask"');
    expect(row).toContain("batchDeleteAsk(b.invoices, t)");
    expect(row).toContain('data-cy="lt-past-delete-confirm"');
    expect(row).toContain('data-cy="lt-past-delete-cancel"');
    // the note of what happened is said in the list, where the row was
    expect(list).toContain('data-cy="lt-past-flash"');
    // one delete for both places, by the batch's id — never "the open one" only
    expect(src).toMatch(/fieldClient\.deleteBatch\(b\.id\)/);
    expect(src).toContain("openAfterDelete(");
  });
});
