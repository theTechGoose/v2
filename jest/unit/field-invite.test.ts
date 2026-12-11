/**
 * REQ-1238 — the client's sheet (12/7/26): "How to invite a worker to assign
 * them tasks". The Add task form's "Invite a worker" box: its checks and the
 * PIN it starts from live in front-end/lib/field-invite.ts (pure); its words
 * exist in both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  cellDigits,
  inviteProblems,
  suggestPin,
} from "../../front-end/lib/field-invite";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

describe("REQ-1238 inviting a worker from Add task", () => {
  test("REQ-1238 the cell is kept as its ten digits however it is typed", () => {
    expect(cellDigits("(843) 555-7177")).toBe("8435557177");
    expect(cellDigits("+1 843 555 7177")).toBe("8435557177");
    expect(cellDigits("843555")).toBe("843555");
    expect(cellDigits("")).toBe("");
  });

  test("REQ-1238 the suggested PIN is always four digits and never starts with 0", () => {
    expect(suggestPin(() => 0)).toBe("1000");
    expect(suggestPin(() => 0.999999)).toBe("9999");
    for (let i = 0; i < 50; i++) expect(suggestPin()).toMatch(/^[1-9]\d{3}$/);
  });

  test("REQ-1238 what is missing is named box by box, with the Workers page's own words", () => {
    expect(inviteProblems({ name: "", phone: "843", pin: "12" })).toEqual({
      name: "field.wk.err.nameRequired",
      phone: "field.wk.err.phone10",
      pin: "field.wk.err.pin4",
    });
    expect(inviteProblems({ name: "Luis", phone: "(843) 555-7177", pin: "4821" })).toEqual({});
  });

  test("REQ-1238 every word of the box and of 'Send invite again' exists in English and Spanish", () => {
    const keys = [
      "field.tk.inviteOpen",
      "field.tk.inviteHint",
      "field.tk.inviteName",
      "field.tk.inviteCell",
      "field.tk.inviteSend",
      "field.tk.inviteDone",
      "field.tk.inviteNotTexted",
      "field.wk.reinvite",
      "field.wk.reinvited",
      "field.wk.reinviteFailed",
    ];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
    }
    expect(dict("en")["field.tk.inviteDone"]).toContain("{name}");
    expect(dict("es")["field.wk.reinvited"]).toContain("{name}");
  });
});
