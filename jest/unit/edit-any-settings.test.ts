/**
 * REQ-1243 "need to be able to edit any object in this application" — the pure rules behind
 * four of its edits, and their words in both languages:
 *   REQ-1254 Settings: the business's legal name and license number (front-end/lib/identity-legal.ts)
 *   REQ-1255 Settings: an "other payment link" edited in place (front-end/lib/pay-link-edit.ts)
 *   REQ-1257 /tools/satellite: a saved measurement's name, Edit, and a new address (front-end/lib/roof-edit.ts)
 *   REQ-1258 /communications: the line's name (front-end/lib/line-label.ts)
 */
import * as fs from "fs";
import * as path from "path";
import {
  LEGAL_NAME_MAX,
  legalFieldPatch,
  LICENSE_MAX,
} from "../../front-end/lib/identity-legal";
import {
  payLinkEditError,
  replacePayLink,
} from "../../front-end/lib/pay-link-edit";
import {
  afterLocate,
  roofBody,
  roofCardSub,
  roofCardTitle,
  roofNameField,
} from "../../front-end/lib/roof-edit";
import {
  LINE_LABEL_MAX,
  lineLabelError,
  lineTitle,
} from "../../front-end/lib/line-label";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

function wordsExist(keys: string[]) {
  for (const l of ["en", "es"]) {
    const d = dict(l);
    for (const k of keys) {
      expect([l, k, typeof d[k]]).toEqual([l, k, "string"]);
      expect(d[k].trim().length).toBeGreaterThan(1);
    }
  }
}

describe("REQ-1254 the legal name and the license number", () => {
  test("REQ-1254 a typed value is saved trimmed; the same value as saved is no save at all", () => {
    expect(legalFieldPatch("legalName", "  Riley Roofing LLC ", undefined)).toEqual({
      patch: { legalName: "Riley Roofing LLC" },
    });
    expect(legalFieldPatch("businessLicense", "SC-RBC-1042", "SC-RBC-1042")).toBeNull();
    expect(legalFieldPatch("businessLicense", " SC-RBC-1042 ", "SC-RBC-1042")).toBeNull();
  });
  test("REQ-1254 an emptied box clears the stored value", () => {
    expect(legalFieldPatch("legalName", "   ", "Riley Roofing LLC")).toEqual({ patch: { legalName: "" } });
    expect(legalFieldPatch("legalName", "", undefined)).toBeNull();
  });
  test("REQ-1254 over the cap is the box's own error, not a save", () => {
    expect(legalFieldPatch("legalName", "L".repeat(LEGAL_NAME_MAX + 1), "")).toEqual({
      error: "settings.legalNameTooLong",
    });
    expect(legalFieldPatch("businessLicense", "9".repeat(LICENSE_MAX + 1), "")).toEqual({
      error: "settings.licenseTooLong",
    });
    expect(LEGAL_NAME_MAX).toBe(200);
    expect(LICENSE_MAX).toBe(100);
  });
  test("REQ-1254 its words exist in English and Spanish", () => {
    wordsExist([
      "settings.legalName",
      "settings.license",
      "settings.legalNamePh",
      "settings.licensePh",
      "settings.legalNameTooLong",
      "settings.licenseTooLong",
    ]);
  });
});

describe("REQ-1255 editing an other payment link", () => {
  const links = [
    { id: "a1", name: "Extra Pay", url: "https://extrapay.example/riley", enabled: true },
    { id: "b2", name: "Bank portal", url: "https://bank.example/pay", enabled: false },
  ];
  test("REQ-1255 the edited link keeps its id, place and on/off; the other is untouched", () => {
    const next = replacePayLink(links, "b2", { name: " First Bank ", url: " https://firstbank.example/pay " });
    expect(next).toEqual([
      links[0],
      { id: "b2", name: "First Bank", url: "https://firstbank.example/pay", enabled: false },
    ]);
    expect(links[1].name).toBe("Bank portal"); // the list passed in is not changed
  });
  test("REQ-1255 the same rules as Add link: a name, under 40, an https link — each named by its Add-link words", () => {
    expect(payLinkEditError(links, "a1", { name: "", url: "https://x.example" })).toBe(
      "settings.payLinks.err.name_missing",
    );
    expect(payLinkEditError(links, "a1", { name: "N".repeat(41), url: "https://x.example" })).toBe(
      "settings.payLinks.err.name_too_long",
    );
    expect(payLinkEditError(links, "a1", { name: "Extra", url: "http://x.example" })).toBe(
      "settings.payLinks.err.url_not_https",
    );
    expect(payLinkEditError(links, "a1", { name: "Extra", url: "nope" })).toBe(
      "settings.payLinks.err.url_invalid",
    );
    expect(payLinkEditError(links, "a1", { name: "Extra", url: "https://x.example/pay" })).toBeNull();
  });
  test("REQ-1255 its words exist in English and Spanish", () => {
    wordsExist([
      "settings.payLinks.edit",
      "settings.payLinks.save",
      "settings.payLinks.cancel",
      "settings.payLinks.name",
      "settings.payLinks.url",
      "settings.payLinks.err.name_missing",
      "settings.payLinks.err.url_not_https",
    ]);
    expect(dict("en")["settings.payLinks.edit"]).toBe("Edit");
    expect(dict("es")["settings.payLinks.edit"]).toBe("Editar");
  });
});

describe("REQ-1257 a saved satellite measurement", () => {
  const saved = {
    id: "m1",
    name: "4505 Socastee Blvd",
    address: "4505 Socastee Blvd",
  };
  test("REQ-1257 the card reads the name; the address under it only when the name is not the address", () => {
    expect(roofCardTitle({ ...saved, name: "Johnson house" })).toBe("Johnson house");
    expect(roofCardSub({ ...saved, name: "Johnson house" })).toBe("4505 Socastee Blvd");
    expect(roofCardTitle(saved)).toBe("4505 Socastee Blvd");
    expect(roofCardSub(saved)).toBeNull();
    expect(roofCardTitle({ address: "1 Ocean Blvd" })).toBe("1 Ocean Blvd");
  });
  test("REQ-1257 the name box opens empty when the name is only the address (so a new address renames it too)", () => {
    expect(roofNameField(saved)).toBe("");
    expect(roofNameField({ ...saved, name: "Johnson house" })).toBe("Johnson house");
  });
  test("REQ-1257 the saved body carries the name trimmed, \"\" when blank (the address stands in)", () => {
    const body = roofBody({
      name: "  Johnson house ",
      address: "4505 Socastee Blvd",
      lat: 33.68,
      lng: -78.98,
      facets: [],
      wastePct: 10,
      note: "  ",
    });
    expect(body).toEqual({
      name: "Johnson house",
      address: "4505 Socastee Blvd",
      lat: 33.68,
      lng: -78.98,
      facets: [],
      wastePct: 10,
      note: undefined,
    });
    expect(roofBody({ ...body, name: "   " }).name).toBe("");
  });
  test("REQ-1257 Locate while editing keeps the SAME measurement; its sections stay when the new point is close, go when it is far", () => {
    const facets = [{ points: [], pitch: 6, kind: "roof" as const }];
    const near = afterLocate({
      editingId: "m1",
      center: { lat: 33.686, lng: -78.9803 },
      next: { lat: 33.6861, lng: -78.9803 },
      windowM: 60,
      facets,
    });
    expect(near).toEqual({ editingId: "m1", facets });
    const far = afterLocate({
      editingId: "m1",
      center: { lat: 33.686, lng: -78.9803 },
      next: { lat: 33.7, lng: -78.99 },
      windowM: 60,
      facets,
    });
    expect(far).toEqual({ editingId: "m1", facets: [] });
    // with nothing being edited, Locate starts fresh as before
    expect(afterLocate({ editingId: null, center: null, next: { lat: 1, lng: 1 }, windowM: 60, facets })).toEqual({
      editingId: null,
      facets: [],
    });
  });
  test("REQ-1257 its words exist in English and Spanish; the card's control says Edit / Editar", () => {
    wordsExist([
      "roof.edit",
      "roof.name",
      "roof.namePh",
      "roof.editing",
      "roof.newMeasurement",
      "roof.relocateHint",
      "roof.nameTooLong",
    ]);
    expect(dict("en")["roof.edit"]).toBe("Edit");
    expect(dict("es")["roof.edit"]).toBe("Editar");
    expect(dict("en")["roof.editing"]).toContain("{name}");
    expect(dict("es")["roof.editing"]).toContain("{name}");
  });
});

describe("REQ-1258 the phone line's name", () => {
  test("REQ-1258 the row reads the line's name, else 'Your line'", () => {
    expect(lineTitle({ label: "Office" }, "Your line")).toBe("Office");
    expect(lineTitle({ label: "" }, "Your line")).toBe("Your line");
    expect(lineTitle(null, "Your line")).toBe("Your line");
  });
  test("REQ-1258 a name over 40 characters is the box's own error; blank is allowed (it clears)", () => {
    expect(LINE_LABEL_MAX).toBe(40);
    expect(lineLabelError("L".repeat(41))).toBe("comms.line.nameTooLong");
    expect(lineLabelError("  " + "L".repeat(40) + "  ")).toBeNull();
    expect(lineLabelError("")).toBeNull();
  });
  test("REQ-1258 its words exist in English and Spanish; the dictionaries still end with the comms.a2p block", () => {
    wordsExist([
      "comms.line.edit",
      "comms.line.name",
      "comms.line.namePh",
      "comms.line.save",
      "comms.line.cancel",
      "comms.line.nameTooLong",
      "comms.line.nameSaved",
    ]);
    expect(dict("en")["comms.line.edit"]).toBe("Edit");
    expect(dict("es")["comms.line.edit"]).toBe("Editar");
    for (const l of ["en", "es"]) {
      const keys = Object.keys(dict(l));
      expect(keys[keys.length - 1].startsWith("comms.a2p.")).toBe(true);
    }
  });
});
