/**
 * REQ-1246 (part of REQ-1243, "need to be able to edit any object in this
 * application") — the Away row's Edit form. Its pure half lives in
 * front-end/lib/absence-edit.ts: the form starts from what the absence was
 * marked with (days, what happens to the work, who covers, the note), is
 * checked as Mark out checks it, and maps to the same body Mark out posts.
 */
import * as fs from "fs";
import * as path from "path";
import {
  awayFormFrom,
  awayPayload,
  awayProblem,
} from "../../front-end/lib/absence-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

const OUT = {
  id: "a1",
  userId: "u1",
  crewId: "c1",
  name: "Grass crew",
  from: "2026-12-14",
  to: "2026-12-16",
  disposition: "cover" as const,
  coverWorkerId: "w9",
  coverName: "Sol",
  note: "Beach week",
  createdAt: "2026-12-10T00:00:00.000Z",
};

describe("REQ-1246 editing a day off", () => {
  test("REQ-1246 the form starts from the absence: days, what happens, who covers, the note", () => {
    expect(awayFormFrom(OUT)).toEqual({
      crewId: "c1",
      name: "Grass crew",
      from: "2026-12-14",
      to: "2026-12-16",
      disposition: "cover",
      cover: "worker:w9",
      note: "Beach week",
    });
    expect(awayFormFrom({ ...OUT, coverWorkerId: undefined, coverCrewId: "c2" }).cover).toBe("crew:c2");
    const deferred = awayFormFrom({ ...OUT, workerId: "w1", crewId: undefined, disposition: "defer", coverWorkerId: undefined, note: undefined });
    expect([deferred.workerId, deferred.crewId, deferred.cover, deferred.note]).toEqual(["w1", undefined, "", ""]);
  });

  test("REQ-1246 checked as Mark out checks it", () => {
    const f = awayFormFrom(OUT);
    expect(awayProblem(f)).toBeNull();
    expect(awayProblem({ ...f, to: "2026-12-13" })).toBe("field.away.badDates");
    expect(awayProblem({ ...f, from: "" })).toBe("field.away.badDates");
    expect(awayProblem({ ...f, cover: "" })).toBe("field.away.coverRequired");
    expect(awayProblem({ ...f, disposition: "skip", cover: "" })).toBeNull();
  });

  test("REQ-1246 the body is what Mark out posts — who covers only when covered, a blank note dropped", () => {
    const f = awayFormFrom(OUT);
    expect(awayPayload(f)).toEqual({
      crewId: "c1",
      from: "2026-12-14",
      to: "2026-12-16",
      disposition: "cover",
      coverWorkerId: "w9",
      note: "Beach week",
    });
    expect(awayPayload({ ...f, cover: "crew:c2" }).coverCrewId).toBe("c2");
    const skip = awayPayload({ ...f, disposition: "skip", note: "  " });
    expect(skip).toEqual({ crewId: "c1", from: "2026-12-14", to: "2026-12-16", disposition: "skip" });
  });

  test("REQ-1246 every word of the Edit form exists in English and Spanish, and Edit reads Edit / Editar", () => {
    for (const l of ["en", "es"]) {
      const d = dict(l);
      for (const k of ["field.away.edit", "field.away.editTitle"]) {
        expect(typeof d[k]).toBe("string");
        expect(d[k].length).toBeGreaterThan(3);
      }
      expect(d["field.away.editTitle"]).toContain("{name}");
    }
    expect(dict("en")["field.away.edit"]).toBe("Edit");
    expect(dict("es")["field.away.edit"]).toBe("Editar");
  });
});
