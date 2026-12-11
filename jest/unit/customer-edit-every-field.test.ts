/**
 * REQ-1267 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a customer can be edited,
 * every field, with Edit in plain sight.
 *
 * Part 1, the pure rules (shared/customer-form): the edit form starts from
 * EVERY field `POST /customers` accepts — read off the backend's
 * CreateCustomerDto itself, so a field added there later reds this test until
 * the edit form carries it — and the PUT body carries every one of them back:
 * the language as "" when it is "Not set" (that clears it), the customer type
 * as "" (that clears it), business and VIP as true/false.
 * Part 2, the wiring: Edit sits in the customer page's header, outside the
 * More menu; the left bar's rows open the customer's page (where Edit is) in
 * one click; the form renders the new controls; both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  CUSTOMER_SEGMENTS,
  customerCreatePayload,
  customerEditPayload,
  customerExtrasFrom,
  customerFormFrom,
  emptyCustomerExtras,
  emptyCustomerForm,
} from "../../shared/customer-form/mod";
import { customerNavRows } from "../../front-end/lib/customer-nav";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const dict = (l: string) =>
  JSON.parse(read(`lang/${l}.json`)) as Record<string, string>;

/** the property names of `class <name> {…}` in the backend's customer DTO */
function dtoFields(name: string): string[] {
  const src = read("backend/src/crm/dto/customer.ts");
  const start = src.indexOf(`export class ${name} {`);
  const body = src.slice(start, src.indexOf("\n}\n", start));
  return [...body.matchAll(/^\s{2}(\w+)[!?]:/gm)].map((m) => m[1]);
}

const MARIA = {
  id: "c1",
  name: "María López",
  businessName: "López Properties",
  phoneNumber: "(512) 555-0101",
  email: "maria@example.com",
  address: "4410 Ranch Rd, Austin, TX 78735",
  street: "4410 Ranch Rd",
  city: "Austin",
  state: "TX",
  zip: "78735",
  notes: "Gate code 4411",
  language: "es",
  isBusiness: true,
  vip: true,
  segment: "hoa",
};

describe("REQ-1267 the edit form carries every field a customer can be created with", () => {
  test("REQ-1267 every field POST /customers accepts goes back in the edit's PUT body (address as its parts)", () => {
    const created = dtoFields("CreateCustomerDto");
    expect(created.length).toBeGreaterThan(10);
    // (a second phone / email goes once the form shows it — stored, or added)
    const body = customerEditPayload(
      customerFormFrom({
        ...MARIA,
        phoneNumber2: "(512) 555-0102",
        email2: "office@example.com",
      }),
      "es",
      customerExtrasFrom(MARIA),
    );
    // the one composed field: the edit sends its parts and the server recomposes it
    const missing = created.filter((f) => f !== "address" && !(f in body));
    expect(missing).toEqual([]);
    for (const part of ["street", "city", "state", "zip"]) {
      expect(part in body).toBe(true);
    }
    // and nothing settable at creation is refused on edit
    const updatable = dtoFields("UpdateCustomerDto");
    expect(created.filter((f) => !updatable.includes(f))).toEqual([]);
  });

  test("REQ-1267 the form starts from every stored value — business, VIP and type included", () => {
    expect(customerExtrasFrom(MARIA)).toEqual({
      isBusiness: true,
      vip: true,
      segment: "hoa",
    });
    expect(customerExtrasFrom({})).toEqual(emptyCustomerExtras());
    expect(customerExtrasFrom({ segment: "bogus" }).segment).toBe("");
    expect(CUSTOMER_SEGMENTS).toEqual([
      "property_mgmt",
      "homeowner",
      "small_biz",
      "hoa",
    ]);
  });

  test("REQ-1267 Save sends every value: a language set back to 'Not set' and a cleared type go as \"\" (the server clears them)", () => {
    const body = customerEditPayload(
      { ...customerFormFrom(MARIA), name: " María L. " },
      "",
      { isBusiness: false, vip: false, segment: "" },
    );
    expect(body).toMatchObject({
      name: "María L.",
      language: "",
      isBusiness: false,
      vip: false,
      segment: "",
    });
  });

  test("REQ-1267 a second phone and a second email added on edit to a customer created with one go in the PUT body", () => {
    const form = customerFormFrom({
      name: "Ana",
      phoneNumber: "5125550102",
      email: "ana@example.com",
    });
    expect("phone2" in form).toBe(false);
    const body = customerEditPayload(
      { ...form, phone2: "5125550103", email2: "ana2@example.com" },
      "en",
      emptyCustomerExtras(),
    );
    expect(body.phoneNumber2).toBe("5125550103");
    expect(body.email2).toBe("ana2@example.com");
    expect(body.language).toBe("en");
  });

  test("REQ-1267 a new customer still sends only what was filled (business, VIP and type only when set)", () => {
    const v = { ...emptyCustomerForm(), name: "Ana" };
    expect(customerCreatePayload(v, "", emptyCustomerExtras())).toEqual({
      name: "Ana",
    });
    expect(customerCreatePayload(v, "es", {
      isBusiness: true,
      vip: true,
      segment: "small_biz",
    })).toEqual({
      name: "Ana",
      language: "es",
      isBusiness: true,
      vip: true,
      segment: "small_biz",
    });
  });
});

describe("REQ-1267 wiring", () => {
  const ws = () => read("front-end/islands/CustomerWorkspace.tsx");
  const form = () => read("front-end/components/CustomerForm.tsx");

  test("REQ-1267 Edit is in the customer page's header, outside the More menu, outlined, and opens the edit form", () => {
    const src = ws();
    const header = src.slice(
      src.indexOf('<header class="cws-hero">'),
      src.indexOf("</header>"),
    );
    const menu = header.slice(header.indexOf("{menuOpen && ("));
    const outside = header.slice(0, header.indexOf('<div class="cws-more">'));
    expect(outside).toMatch(
      /class="cws-btn cws-btn--outline"\s+data-cy="cws-edit"[\s\S]{0,200}setModal\(\{ kind: "edit" \}\)/,
    );
    expect(outside).toMatch(/customerWs\.act\.editShort/);
    expect(menu).not.toMatch(/data-cy="cws-edit"/);
    // one solid primary in the row
    expect((header.match(/cws-btn--primary/g) ?? []).length).toBe(1);
  });

  test("REQ-1267 a left-bar row opens the customer's page, where Edit is, in one click", () => {
    const rows = customerNavRows(
      [{ id: "c 1", name: "Ana", balanceCents: 0, overdueCents: 0 }] as never,
      new Map(),
    );
    expect(rows[0].href).toBe("/customers/c%201");
  });

  test("REQ-1267 the form renders business, VIP and type, and Save sends customerEditPayload", () => {
    const src = form();
    for (const cy of ["cf-business-flag", "cf-vip", "cf-segment"]) {
      expect(src).toContain(`data-cy="${cy}"`);
    }
    expect(src).toMatch(/clientsClient\.update\([^)]*customerEditPayload\(/);
    expect(src).toMatch(
      /customerCreatePayload\(\s*values,\s*language,\s*extras,?\s*\)/,
    );
  });

  test("REQ-1267 the words, in both dictionaries", () => {
    const en = dict("en"), es = dict("es");
    expect(en["customerWs.act.editShort"]).toBe("Edit");
    expect(es["customerWs.act.editShort"]).toBe("Editar");
    for (
      const k of [
        "customerForm.isBusiness",
        "customerForm.vip",
        "customerForm.segment",
        "customerForm.segmentUnset",
      ]
    ) {
      expect([k, typeof en[k], typeof es[k]]).toEqual([k, "string", "string"]);
    }
    expect(es["customerForm.isBusiness"]).toMatch(/empresa/i);
  });
});
