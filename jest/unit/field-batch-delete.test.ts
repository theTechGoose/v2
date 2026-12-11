/**
 * REQ-1237 — the client's sheet (12/7/26): "On Batches, they need to have an
 * option to delete." The question the Delete batch button asks says exactly
 * what goes and what stays, in both languages; the wording lives in
 * front-end/lib/field-batches.ts (pure), read against the real dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  batchDeleteAsk,
  batchDeleteCounts,
  batchDeletedFlash,
} from "../../front-end/lib/field-batches";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
const es = JSON.parse(read("lang/es.json")) as Record<string, string>;
const DICTS = { en, es } as const;
type L = keyof typeof DICTS;
const fill = (s: string, vars: Record<string, string | number> = {}) =>
  s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
const tr = (lang: L) => (key: string, vars?: Record<string, string | number>) =>
  fill(DICTS[lang][key] ?? key, vars);

const inv = (status: string) => ({ status });
const mixed = [inv("draft"), inv("sent"), inv("draft"), inv("paid"), inv("draft")];

describe("REQ-1237 deleting a batch", () => {
  test("REQ-1237 counts: drafts are deleted, every issued invoice is kept", () => {
    expect(batchDeleteCounts(mixed)).toEqual({ drafts: 3, kept: 2 });
    expect(batchDeleteCounts([])).toEqual({ drafts: 0, kept: 0 });
    expect(batchDeleteCounts([inv("void"), inv("pending")])).toEqual({ drafts: 0, kept: 2 });
  });

  test("REQ-1237 the question names what goes and what stays (EN)", () => {
    expect(batchDeleteAsk(mixed, tr("en"))).toBe(
      "Delete this batch? Drafts deleted: 3 (their visits can be billed again). Already sent, kept in Invoices: 2.",
    );
    expect(batchDeleteAsk([inv("draft")], tr("en"))).toBe(
      "Delete this batch? Drafts deleted: 1 (their visits can be billed again).",
    );
    expect(batchDeleteAsk([inv("sent")], tr("en"))).toBe(
      "Delete this batch? Already sent, kept in Invoices: 1.",
    );
    expect(batchDeleteAsk([], tr("en"))).toBe("Delete this empty batch?");
  });

  test("REQ-1237 the question in Spanish", () => {
    expect(batchDeleteAsk(mixed, tr("es"))).toBe(
      "¿Eliminar este lote? Borradores eliminados: 3 (sus visitas se pueden facturar de nuevo). Ya enviadas, se quedan en Facturas: 2.",
    );
    expect(batchDeleteAsk([], tr("es"))).toBe("¿Eliminar este lote vacío?");
  });

  test("REQ-1237 the note after: deleted, and what was kept", () => {
    expect(batchDeletedFlash({ deleted: 3, kept: 0 }, tr("en"))).toBe("Batch deleted.");
    expect(batchDeletedFlash({ deleted: 1, kept: 2 }, tr("en"))).toBe(
      "Batch deleted. Sent invoices kept in Invoices: 2.",
    );
    expect(batchDeletedFlash({ deleted: 1, kept: 2 }, tr("es"))).toBe(
      "Lote eliminado. Facturas enviadas que se quedan en Facturas: 2.",
    );
  });

  test("REQ-1237 every key exists in both dictionaries with no leftover placeholder", () => {
    for (const k of ["deleteBatch", "deleteAsk", "deleteDrafts", "deleteKept", "deleteAskEmpty", "deleteYes", "deleted", "deletedKept"]) {
      for (const d of [en, es]) {
        expect(typeof d[`field.lt.${k}`]).toBe("string");
        expect(d[`field.lt.${k}`].length).toBeGreaterThan(3);
      }
    }
  });
});
