/**
 * REQ-1252 (part of REQ-1243, "need to be able to edit any object in this application") — a team
 * member's row on /admins has Edit: a form pre-filled with the name and phone the invite set.
 * The form's rules live in front-end/lib/team-member-edit.ts (pure) — the invite's own checks —
 * and its words exist in both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  memberForm,
  memberPayload,
  memberProblems,
  phoneChanged,
} from "../../front-end/lib/team-member-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const HANS = { id: "a1", userId: "o1", phoneNumber: "+15125551601", name: "Hnas", createdAt: "2026-12-01T00:00:00.000Z" };

describe("REQ-1252 editing a team member", () => {
  test("REQ-1252 the form opens pre-filled with every field the invite set: the name and the phone's ten digits", () => {
    expect(memberForm(HANS)).toEqual({ name: "Hnas", phone: "5125551601" });
    expect(memberForm({ ...HANS, name: undefined })).toEqual({ name: "", phone: "5125551601" });
  });

  test("REQ-1252 the invite's checks: a name that is not blank or the sign-up placeholder, a ten-digit phone", () => {
    expect(memberProblems({ name: "Hans Gruber", phone: "5125551603" })).toEqual({});
    expect(memberProblems({ name: "  ", phone: "512" })).toEqual({
      name: "admins.err.name_required",
      phone: "admins.err.bad_phone",
    });
    expect(memberProblems({ name: "New user", phone: "(512) 555-1603" })).toEqual({ name: "admins.err.name_required" });
  });

  test("REQ-1252 Save sends the trimmed name and the phone's digits; a phone change is told apart from a name fix", () => {
    expect(memberPayload({ name: "  Hans Gruber ", phone: "(512) 555-1603" })).toEqual({
      name: "Hans Gruber",
      phoneNumber: "5125551603",
    });
    expect(phoneChanged(HANS, { name: "Hans", phone: "5125551601" })).toBe(false);
    expect(phoneChanged(HANS, { name: "Hans", phone: "5125551603" })).toBe(true);
  });

  test("REQ-1252 the words of Edit and its form exist in English and Spanish; the control reads Edit / Editar", () => {
    const keys = ["admins.edit", "admins.editTitle", "admins.editSaving", "admins.editPhoneHint"];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
    }
    expect(dict("en")["admins.edit"]).toBe("Edit");
    expect(dict("es")["admins.edit"]).toBe("Editar");
    expect(dict("en")["admins.editTitle"]).toMatch(/team member/i);
    expect(dict("en")["admins.editTitle"]).not.toMatch(/\brep\b/i);
  });
});
