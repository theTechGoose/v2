/**
 * REQ-1256 (part of REQ-1243, "need to be able to edit any object in this application") — the HR
 * lists: a custom system's card has Edit (name, description, kind; a built-in system keeps its
 * fixed name, so no Edit); a department row and a document card each show a control reading
 * Edit / Editar that opens the editor they already had. Rules: front-end/lib/hr-lists-edit.ts.
 */
import * as fs from "fs";
import * as path from "path";
import {
  canEditSystem,
  systemForm,
  systemPayload,
  systemProblems,
} from "../../front-end/lib/hr-lists-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const BADGE = { id: "s1", key: "custom", name: "Bage printer", kind: "other" as const, desc: "Lobyy" };

describe("REQ-1256 editing the HR lists", () => {
  test("REQ-1256 Edit shows on a custom system only — a built-in system keeps its fixed name", () => {
    expect(canEditSystem(BADGE)).toBe(true);
    for (const key of ["dm-worker", "dm-admin", "dm-email", "dm-text"]) {
      expect(canEditSystem({ ...BADGE, key })).toBe(false);
    }
  });

  test("REQ-1256 the system form opens pre-filled with name, description and kind; Save sends them trimmed", () => {
    expect(systemForm(BADGE)).toEqual({ name: "Bage printer", desc: "Lobyy", kind: "other" });
    expect(systemPayload({ name: " Badge printer ", desc: " Front lobby ", kind: "sso" })).toEqual({
      name: "Badge printer",
      desc: "Front lobby",
      kind: "sso",
    });
  });

  test("REQ-1256 the add form's checks: a name, and not the name of another attached system (any case)", () => {
    const others = [{ id: "s2", name: "CRM" }, { id: "s1", name: "Bage printer" }];
    expect(systemProblems({ name: "Badge printer", desc: "", kind: "other" }, "s1", others)).toEqual({});
    expect(systemProblems({ name: "BAGE PRINTER", desc: "", kind: "other" }, "s1", others)).toEqual({});
    expect(systemProblems({ name: " ", desc: "", kind: "other" }, "s1", others)).toEqual({ name: "hr.systems.err.name_required" });
    expect(systemProblems({ name: "crm", desc: "", kind: "other" }, "s1", others)).toEqual({ name: "hr.systems.err.system_exists" });
  });

  test("REQ-1256 the words exist in English and Spanish; the department row, document card and system card controls read Edit / Editar", () => {
    const edits = ["hr.depts.edit", "hr.docs.card.edit", "hr.systems.edit"];
    for (const k of edits) {
      expect([dict("en")[k], dict("es")[k]]).toEqual(["Edit", "Editar"]);
    }
    const keys = ["hr.systems.editTitle", "hr.systems.err.name_required", "hr.systems.err.kind_invalid", "hr.systems.err.builtin_fixed", "hr.systems.err.system_exists"];
    for (const l of ["en", "es"]) {
      for (const k of keys) expect(dict(l)[k]?.length).toBeGreaterThan(3);
    }
  });
});
