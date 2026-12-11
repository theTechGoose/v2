/**
 * REQ-1247 (part of REQ-1243, "need to be able to edit any object in this
 * application") — Timesheet → Edit on a punch (or a shift: its two punches).
 * The pure half lives in front-end/lib/punch-edit.ts: the draft starts from
 * the punch's time, type, worker and note; the PUT carries only what changed
 * plus the reason; a shift's two punches are saved in the order that never
 * breaks in/out alternation on the way; "edited" names the last edit.
 */
import * as fs from "fs";
import * as path from "path";
import {
  lastEdit,
  punchDraft,
  punchEditBody,
  shiftSaveOrder,
} from "../../front-end/lib/punch-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

/** a datetime-local value in the test's own zone */
const local = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const OUT = {
  id: "p2",
  userId: "u1",
  workerId: "w1",
  type: "out" as const,
  at: "2026-12-09T17:00:00.000Z",
  source: "manual" as const,
  reason: "forgot to clock",
  createdAt: "2026-12-09T18:00:00.000Z",
  voided: null,
};
const IN = { ...OUT, id: "p1", type: "in" as const, at: "2026-12-09T09:00:00.000Z" };

describe("REQ-1247 editing a time punch", () => {
  test("REQ-1247 the draft starts from the punch: time, type, worker, note", () => {
    expect(punchDraft(OUT, local)).toEqual({
      id: "p2",
      workerId: "w1",
      type: "out",
      at: local(OUT.at),
      origAt: local(OUT.at),
      note: "forgot to clock",
    });
    expect(punchDraft({ ...OUT, source: "worker", reason: null }, local).note).toBe("");
  });

  test("REQ-1247 the PUT carries only what changed, with the reason; nothing changed is null", () => {
    const d = punchDraft(OUT, local);
    expect(punchEditBody(d, OUT, "  stayed late ")).toBeNull();
    const later = new Date("2026-12-09T18:30:00.000Z");
    expect(punchEditBody({ ...d, at: local(later.toISOString()) }, OUT, "  stayed late ")).toEqual({
      at: later.toISOString(),
      reason: "stayed late",
    });
    expect(punchEditBody({ ...d, workerId: "w2", type: "in", note: " hedge " }, OUT, "wrong person")).toEqual({
      workerId: "w2",
      type: "in",
      note: "hedge",
      reason: "wrong person",
    });
  });

  test("REQ-1247 a shift's punches save in the order that keeps in/out alternating", () => {
    const di = punchDraft(IN, local), dout = punchDraft(OUT, local);
    const at = (iso: string) => local(iso);
    // later: the out goes first (the in would land after the old out)
    expect(shiftSaveOrder({ ...di, at: at("2026-12-09T18:00:00.000Z") }, { ...dout, at: at("2026-12-09T20:00:00.000Z") }, OUT)).toEqual(["p2", "p1"]);
    // longer at the end: out first too
    expect(shiftSaveOrder(di, { ...dout, at: at("2026-12-09T18:00:00.000Z") }, OUT)).toEqual(["p2", "p1"]);
    // earlier or shorter: the in goes first
    expect(shiftSaveOrder({ ...di, at: at("2026-12-09T07:00:00.000Z") }, { ...dout, at: at("2026-12-09T08:00:00.000Z") }, OUT)).toEqual(["p1", "p2"]);
    expect(shiftSaveOrder({ ...di, at: at("2026-12-09T10:00:00.000Z") }, dout, OUT)).toEqual(["p1", "p2"]);
  });

  test("REQ-1247 'edited' names the last edit; a punch never edited has none", () => {
    expect(lastEdit(OUT)).toBeNull();
    const e1 = { at: "2026-12-10T10:00:00.000Z", by: { userId: "u1", name: "Alex" }, reason: "a", before: { workerId: "w1", type: "out" as const, at: OUT.at, reason: null } };
    const e2 = { ...e1, at: "2026-12-10T11:00:00.000Z", reason: "b" };
    expect(lastEdit({ ...OUT, edits: [e1, e2] })).toEqual(e2);
  });

  test("REQ-1247 every word of the Edit form exists in English and Spanish, and Edit reads Edit / Editar", () => {
    const keys = ["ts.edit", "ts.editTitle", "ts.editShiftTitle", "ts.editReason", "ts.edited", "ts.editedBy", "ts.err.punch_voided", "ts.err.nothing_changed"];
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of keys) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
      expect(d["ts.editedBy"]).toContain("{name}");
    }
    expect(dict("en")["ts.edit"]).toBe("Edit");
    expect(dict("es")["ts.edit"]).toBe("Editar");
  });
});
