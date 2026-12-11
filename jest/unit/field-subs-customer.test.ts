/**
 * REQ-1250 — "need to be able to edit any object in this application" (REQ-1243): a Repeat visit's
 * customer. front-end/lib/field-subs-edit.ts (pure): the Edit form needs a customer picked, and
 * sends `customerId` only when the pick changed. The hint under the picker exists in both
 * dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import { subsCustomerPatch, subsCustomerProblem } from "../../front-end/lib/field-subs-edit";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

describe("REQ-1250 a repeat visit's customer in its Edit form", () => {
  test("REQ-1250 an edited visit needs a customer picked, as a new one does", () => {
    expect(subsCustomerProblem("")).toBe("field.subs.pickCustomer");
    expect(subsCustomerProblem("  ")).toBe("field.subs.pickCustomer");
    expect(subsCustomerProblem("c1")).toBeNull();
  });

  test("REQ-1250 customerId is sent only when another customer is picked", () => {
    expect(subsCustomerPatch("c2", "c1")).toEqual({ customerId: "c2" });
    expect(subsCustomerPatch("c1", "c1")).toEqual({});
    expect(subsCustomerPatch("", "c1")).toEqual({});
  });

  test("REQ-1250 the hint about which visits move exists in English and Spanish", () => {
    for (const l of ["en", "es"]) {
      const d = dict(l);
      expect(typeof d["field.subs.customerChangeHint"]).toBe("string");
      expect(d["field.subs.customerChangeHint"].length).toBeGreaterThan(20);
      expect(typeof d["field.subs.pickCustomer"]).toBe("string");
    }
  });
});
