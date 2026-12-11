/**
 * REQ-1253 (part of REQ-1243, "need to be able to edit any object in this application") — an HR
 * hire has Edit on its roster row and on its file: a form pre-filled with first name, last name,
 * phone, email, department and start date. The form's rules live in front-end/lib/hr-hire-edit.ts
 * (pure), with the note a department change shows (the API's rule: the packet follows the new
 * department until it is complete), and its words exist in both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  deptChangeNote,
  hireForm,
  hirePayload,
  hireProblems,
} from "../../front-end/lib/hr-hire-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const CASEY = {
  firstName: "Csey",
  lastName: "Jnes",
  phone: "+15125551701",
  email: "casey@blackhole.postmarkapp.com",
  departmentId: "d1",
  startDate: "2027-01-04",
  status: "invited" as const,
};

describe("REQ-1253 editing a hire", () => {
  test("REQ-1253 the form opens pre-filled with all six fields the hire was created with", () => {
    expect(hireForm(CASEY)).toEqual({
      first: "Csey",
      last: "Jnes",
      phone: "(512) 555-1701",
      email: "casey@blackhole.postmarkapp.com",
      departmentId: "d1",
      startDate: "2027-01-04",
    });
    expect(hireForm({ ...CASEY, phone: "", lastName: "" }).phone).toBe("");
  });

  test("REQ-1253 the create form's checks, field by field, with its own words", () => {
    const ok = hireForm(CASEY);
    expect(hireProblems(ok)).toEqual({});
    expect(hireProblems({ ...ok, first: " ", phone: "512", email: "casey@", startDate: "soon", departmentId: "" })).toEqual({
      first: "hr.new.err.name_required",
      phone: "hr.new.err.phone_invalid",
      email: "hr.new.err.email_invalid",
      startDate: "hr.new.err.date_invalid",
      departmentId: "hr.new.err.department_required",
    });
    expect(hireProblems({ ...ok, phone: "", email: "" })).toEqual({ contact: "hr.new.err.contact_required" });
    expect(hireProblems({ ...ok, phone: "" })).toEqual({});
  });

  test("REQ-1253 Save sends every field trimmed", () => {
    expect(hirePayload({ first: " Casey ", last: " Jones ", phone: " (512) 555-1702 ", email: " c@blackhole.postmarkapp.com ", departmentId: "d2", startDate: "2027-01-11" })).toEqual({
      firstName: "Casey",
      lastName: "Jones",
      phone: "(512) 555-1702",
      email: "c@blackhole.postmarkapp.com",
      departmentId: "d2",
      startDate: "2027-01-11",
    });
  });

  test("REQ-1253 a department change says what happens to the packet: it follows the new department until the packet is complete, after that only the label changes", () => {
    expect(deptChangeNote(CASEY, "d1")).toBe(null);
    for (const status of ["invited", "opened", "signing", "expired"] as const) {
      expect(deptChangeNote({ ...CASEY, status }, "d2")).toBe("hr.edit.deptOpen");
    }
    for (const status of ["signed", "provisioning", "active", "offboarded"] as const) {
      expect(deptChangeNote({ ...CASEY, status }, "d2")).toBe("hr.edit.deptSettled");
    }
  });

  test("REQ-1253 the words of Edit and its form exist in English and Spanish; the control reads Edit / Editar", () => {
    const keys = [
      "hr.hires.edit",
      "hr.edit.title",
      "hr.edit.save",
      "hr.edit.saving",
      "hr.edit.deptOpen",
      "hr.edit.deptSettled",
      "hr.new.err.date_invalid",
      "hr.new.err.email_invalid",
      "hr.new.err.department_not_found",
    ];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
    }
    expect([dict("en")["hr.hires.edit"], dict("es")["hr.hires.edit"]]).toEqual(["Edit", "Editar"]);
  });
});
