/**
 * REQ-1251 — "need to be able to edit any object in this application" (REQ-1243): a Zone.
 * front-end/lib/field-zone-edit.ts (pure): the zone's Edit form (name, colour) — filled, checked,
 * sent as what changed — and `zoneName`, which every page uses to show a zone: the server's "Zona B"
 * reads "Zone B" in English, a name the owner typed is shown exactly as typed (the Workers page's
 * zoneName is the same function). Its words exist in both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  ZONE_COLORS,
  zoneEditForm,
  zoneEditPayload,
  zoneEditProblem,
  zoneName,
} from "../../front-end/lib/field-zone-edit";
import { zoneName as workersZoneName } from "../../front-end/lib/field-worker-errors";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const zones = [
  { id: "z1", name: "Zona A", color: "#519843" },
  { id: "z2", name: "Socastee South", color: "#2d737c" },
];

describe("REQ-1251 a zone's Edit form and its name everywhere", () => {
  test("REQ-1251 the server's zone names translate, an owner's name is shown as typed — on every page", () => {
    for (const fn of [zoneName, workersZoneName]) {
      expect(fn("Zona B", "en")).toBe("Zone B");
      expect(fn("Zona C2", "en")).toBe("Zone C2");
      expect(fn("Zona 3", "en")).toBe("Zone 3");
      expect(fn("Zona B", "es")).toBe("Zona B");
      expect(fn("Zona Norte", "en")).toBe("Zona Norte");
      expect(fn("Socastee South", "en")).toBe("Socastee South");
      expect(fn("Socastee South", "es")).toBe("Socastee South");
    }
  });

  test("REQ-1251 the form opens with the zone's name and colour; only what changed is sent", () => {
    expect(zoneEditForm(zones[0])).toEqual({ name: "Zona A", color: "#519843" });
    expect(zoneEditPayload({ name: "Zona A", color: "#519843" }, zones[0])).toEqual({});
    expect(zoneEditPayload({ name: "  North   Side ", color: "#519843" }, zones[0])).toEqual({ name: "North Side" });
    expect(zoneEditPayload({ name: "Zona A", color: "#E8A33D" }, zones[0])).toEqual({ color: "#e8a33d" });
    expect(ZONE_COLORS).toContain("#519843");
    expect(ZONE_COLORS.every((c) => /^#[0-9a-f]{6}$/.test(c))).toBe(true);
  });

  test("REQ-1251 a blank, too long or taken name is named; the zone's own name is not 'taken'", () => {
    expect(zoneEditProblem({ name: "  ", color: "#519843" }, "z1", zones)).toBe("field.asg.zoneNameNeeded");
    expect(zoneEditProblem({ name: "x".repeat(81), color: "#519843" }, "z1", zones)).toBe("field.asg.zoneNameLong");
    expect(zoneEditProblem({ name: "socastee  SOUTH", color: "#519843" }, "z1", zones)).toBe("field.asg.zoneNameTaken");
    expect(zoneEditProblem({ name: "Zona A", color: "#519843" }, "z1", zones)).toBeNull();
    expect(zoneEditProblem({ name: "North Side", color: "#519843" }, "z1", zones)).toBeNull();
  });

  test("REQ-1251 every word of the zone's Edit form exists in English and Spanish", () => {
    const keys = [
      "field.asg.editZone",
      "field.asg.editZoneTitle",
      "field.asg.zoneName",
      "field.asg.zoneColor",
      "field.asg.zoneNameNeeded",
      "field.asg.zoneNameLong",
      "field.asg.zoneNameTaken",
      "field.asg.zoneSaved",
      "field.asg.zoneKeepsName",
    ];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
    }
    expect(dict("en")["field.asg.editZone"]).toBe("Edit");
    expect(dict("es")["field.asg.editZone"]).toBe("Editar");
  });
});
