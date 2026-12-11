/**
 * REQ-1245 (part of REQ-1243, "need to be able to edit any object in this
 * application") — the worker card's Edit form. Its pure half lives in
 * front-end/lib/worker-edit.ts: the form starts from EVERY field the add form
 * set (the PIN blank — blank keeps it), checks the boxes with the add form's
 * own words, and maps to the PUT body. Its words exist in both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  workerEditForm,
  workerEditPayload,
  workerEditProblems,
} from "../../front-end/lib/worker-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const LUIS = {
  id: "w1",
  userId: "u1",
  name: "Luis Ortega",
  phoneNumber: "5125550148",
  role: "foreman" as const,
  language: "en" as const,
  crewId: "c1",
  crewName: "Grass crew",
  email: "luis@example.com",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

describe("REQ-1245 editing a worker", () => {
  test("REQ-1245 the form starts from every field the worker was added with, the PIN blank", () => {
    expect(workerEditForm(LUIS)).toEqual({
      name: "Luis Ortega",
      phone: "5125550148",
      pin: "",
      foreman: true,
      language: "en",
      email: "luis@example.com",
      crewId: "c1",
    });
    // a worker from before languages, crews and emails: Spanish, no crew, no email, not a foreman
    expect(workerEditForm({ ...LUIS, role: undefined, language: undefined, crewId: undefined, email: undefined })).toEqual({
      name: "Luis Ortega",
      phone: "5125550148",
      pin: "",
      foreman: false,
      language: "es",
      email: "",
      crewId: "",
    });
  });

  test("REQ-1245 the boxes are checked with the add form's words; a blank PIN is fine (it keeps the PIN)", () => {
    const f = workerEditForm(LUIS);
    expect(workerEditProblems(f)).toEqual({});
    expect(workerEditProblems({ ...f, name: "  ", phone: "512555", pin: "12", email: "nope" })).toEqual({
      name: "field.wk.err.nameRequired",
      phone: "field.wk.err.phone10",
      pin: "field.wk.err.pin4",
      email: "field.wk.err.email",
    });
    expect(workerEditProblems({ ...f, pin: "4821" })).toEqual({});
  });

  test("REQ-1245 the PUT body carries every field; no PIN when the box is blank; a cleared email and no crew are sent as such", () => {
    const f = workerEditForm(LUIS);
    expect(workerEditPayload({ ...f, name: "  Luis O. ", pin: "4821" })).toEqual({
      name: "Luis O.",
      phoneNumber: "5125550148",
      pin: "4821",
      role: "foreman",
      language: "en",
      email: "luis@example.com",
      crewId: "c1",
    });
    const plain = workerEditPayload({ ...f, foreman: false, email: " ", crewId: "" });
    expect("pin" in plain).toBe(false);
    expect(plain).toEqual({
      name: "Luis Ortega",
      phoneNumber: "5125550148",
      role: "worker",
      language: "en",
      email: "",
      crewId: null,
    });
  });

  test("REQ-1245 every word of the Edit form exists in English and Spanish, and Edit reads Edit / Editar", () => {
    const keys = ["field.wk.edit", "field.wk.editTitle", "field.wk.pinKeep", "field.wk.editSignIn"];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
      expect(d["field.wk.editTitle"]).toContain("{name}");
    }
    expect(dict("en")["field.wk.edit"]).toBe("Edit");
    expect(dict("es")["field.wk.edit"]).toBe("Editar");
  });
});
