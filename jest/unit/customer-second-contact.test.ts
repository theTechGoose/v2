/**
 * REQ-1220 — a customer can carry a SECOND phone and a SECOND email. The
 * client's issue sheet (12/2/2026): "Access to 2 Emails and 2 Phone numbers on
 * Customer's card."
 *
 * The first phone / email stay the primary (every send goes there); the
 * second ones are validated like the first, refused when equal to their own
 * primary, found by every search, matched by duplicate detection, exported
 * after the existing columns, and shown wherever the first is shown.
 *
 * Lazy-required so a missing export reds only the tests that use it.
 */
import * as fs from "fs";
import * as path from "path";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const form = () => require("../../shared/customer-form/mod");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const contact = () => require("../../shared/quote-flow/customer-contact");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const csearch = () => require("../../shared/quote-flow/customer-search");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const gsearch = () => require("../../shared/documents/search");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const dedupe = () => require("../../shared/quote-flow/customer-dedupe");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const facts = () => require("../../shared/quote-flow/quote-facts");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const exportsMod = () => require("../../shared/documents/exports");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const cardEdit = () => require("../../front-end/lib/customer-card-edit");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
const es = JSON.parse(read("lang/es.json")) as Record<string, string>;

const base = () => ({ ...form().emptyCustomerForm(), name: "Maria Lopez" });

describe("REQ-1220 the customer form's second phone and second email", () => {
  test("REQ-1220 empty second fields are fine, and an old form (no second keys) validates as before", () => {
    const { validateCustomerForm } = form();
    expect(validateCustomerForm({ ...base(), phone2: "", email2: "" }))
      .toEqual({});
    expect(validateCustomerForm(base())).toEqual({});
    expect(validateCustomerForm({
      ...base(),
      phone: "(512) 555-0101",
      email: "m@l.example",
      phone2: "(512) 555-0202",
      email2: "office@l.example",
    })).toEqual({});
  });

  test("REQ-1220 a malformed second phone / email is refused with the first's own rule", () => {
    const { validateCustomerForm } = form();
    expect(validateCustomerForm({ ...base(), phone2: "55-12" }))
      .toEqual({ phone2: "invalid" });
    expect(validateCustomerForm({ ...base(), email2: "office@" }))
      .toEqual({ email2: "invalid" });
  });

  test("REQ-1220 a second phone / email equal to its own primary is refused", () => {
    const { validateCustomerForm } = form();
    expect(validateCustomerForm({
      ...base(),
      phone: "(512) 555-0101",
      phone2: "+1 512 555 0101",
    })).toEqual({ phone2: "same" });
    expect(validateCustomerForm({
      ...base(),
      email: "m@l.example",
      email2: " M@L.example ",
    })).toEqual({ email2: "same" });
  });

  test("REQ-1220 the form's error text names the second fields, in both languages", () => {
    const { customerFormErrorKey } = form();
    expect(customerFormErrorKey("phone2", "invalid")).toBe(
      "customerForm.err.phoneInvalid",
    );
    expect(customerFormErrorKey("email2", "invalid")).toBe(
      "customerForm.err.emailInvalid",
    );
    expect(customerFormErrorKey("phone2", "same")).toBe(
      "customerForm.err.phone2Same",
    );
    expect(customerFormErrorKey("email2", "same")).toBe(
      "customerForm.err.email2Same",
    );
    for (
      const k of [
        "customerForm.phone2",
        "customerForm.email2",
        "customerForm.addPhone2",
        "customerForm.addEmail2",
        "customerForm.err.phone2Same",
        "customerForm.err.email2Same",
        "customer.samePhone",
        "customer.sameEmail",
      ]
    ) {
      expect([k, typeof en[k]]).toEqual([k, "string"]);
      expect([k, typeof es[k]]).toEqual([k, "string"]);
    }
  });

  test("REQ-1220 the contact error to show first, for a form that owns its submit (New invoice)", () => {
    const { customerFormContactErrorKey } = form();
    expect(customerFormContactErrorKey({})).toBeNull();
    expect(customerFormContactErrorKey({ name: "required" })).toBeNull();
    expect(customerFormContactErrorKey({ phone: "invalid" })).toBe(
      "customerForm.err.phoneInvalid",
    );
    expect(customerFormContactErrorKey({ email2: "same" })).toBe(
      "customerForm.err.email2Same",
    );
  });

  test("REQ-1220 prefill: the stored second values fill the form; an old customer's form has none", () => {
    const { customerFormFrom } = form();
    const f = customerFormFrom({
      name: "Maria",
      phoneNumber: "(512) 555-0101",
      phoneNumber2: "(512) 555-0202",
      email2: "office@l.example",
    });
    expect(f.phone2).toBe("(512) 555-0202");
    expect(f.email2).toBe("office@l.example");
    const old = customerFormFrom({ name: "Maria" });
    expect("phone2" in old).toBe(false);
    expect("email2" in old).toBe(false);
  });

  test('REQ-1220 create sends the filled second values trimmed; edit sends them ("" clears) only when the form carries them', () => {
    const { customerCreatePayload, customerUpdatePayload } = form();
    const v = {
      ...base(),
      phone: "(512) 555-0101",
      email: "m@l.example",
      phone2: " (512) 555-0202 ",
      email2: " office@l.example ",
    };
    const created = customerCreatePayload(v);
    expect(created.phoneNumber2).toBe("(512) 555-0202");
    expect(created.email2).toBe("office@l.example");
    expect("email2" in customerCreatePayload({ ...base(), email2: "  " }))
      .toBe(false);

    const upd = customerUpdatePayload({
      ...base(),
      email: "m@l.example",
      phone2: "",
      email2: "x@y.co",
    });
    expect(upd.phoneNumber2).toBe("");
    expect(upd.email2).toBe("x@y.co");
    const old = customerUpdatePayload(base());
    expect("phoneNumber2" in old).toBe(false);
    expect("email2" in old).toBe(false);
  });

  test("REQ-1220 a second phone / email with no first moves up to first on save", () => {
    const { customerCreatePayload, customerUpdatePayload } = form();
    const c = customerCreatePayload({
      ...base(),
      phone2: "(512) 555-0202",
      email2: "office@l.example",
    });
    expect(c.phoneNumber).toBe("(512) 555-0202");
    expect(c.email).toBe("office@l.example");
    expect("phoneNumber2" in c).toBe(false);
    expect("email2" in c).toBe(false);
    const u = customerUpdatePayload({ ...base(), phone2: "(512) 555-0202" });
    expect(u.phoneNumber).toBe("(512) 555-0202");
    expect(u.phoneNumber2).toBe("");
  });
});

describe("REQ-1220 the server's rule (shared with the DTO gate)", () => {
  test("REQ-1220 customerContactError checks the second values with the first's keys", () => {
    const { customerContactError } = contact();
    expect(customerContactError({ phoneNumber2: "555-12" })).toBe(
      "customer.invalidPhone",
    );
    expect(customerContactError({ email2: "office@" })).toBe(
      "customer.invalidEmail",
    );
    expect(customerContactError({ phoneNumber2: "", email2: "" })).toBeNull();
    expect(
      customerContactError({
        phoneNumber: "(512) 555-0101",
        phoneNumber2: "(512) 555-0202",
        email: "a@b.co",
        email2: "c@d.co",
      }),
    ).toBeNull();
  });

  test("REQ-1220 secondContactClash: a second equal to its primary (by digits / case-blind)", () => {
    const { secondContactClash } = contact();
    expect(secondContactClash({
      phoneNumber: "(512) 555-0101",
      phoneNumber2: "5125550101",
    })).toBe("customer.samePhone");
    expect(secondContactClash({ email: "A@b.co", email2: "a@B.co " })).toBe(
      "customer.sameEmail",
    );
    expect(secondContactClash({ phoneNumber2: "5125550101" })).toBeNull();
    expect(secondContactClash({
      phoneNumber: "(512) 555-0101",
      phoneNumber2: "(512) 555-0202",
    })).toBeNull();
  });
});

describe("REQ-1220 search finds a customer by the second phone or email", () => {
  const cust = {
    id: "c1",
    number: "C-001",
    name: "Zelda Ortiz",
    phoneNumber: "(512) 555-0199",
    phoneNumber2: "(737) 222-4455",
    email: "z@x.com",
    email2: "zelda.office@ortiz.example",
    createdAt: "2026-11-06T10:00:00.000Z",
  };

  test("REQ-1220 customerMatchesQuery (the customers list, GET /customers?q=, the assistant's pickers)", () => {
    const { customerMatchesQuery } = csearch();
    expect(customerMatchesQuery(cust, "737 222 4455")).toBe(true);
    expect(customerMatchesQuery(cust, "7372224455")).toBe(true);
    expect(customerMatchesQuery(cust, "(737) 222")).toBe(true);
    expect(customerMatchesQuery(cust, "zelda.office")).toBe(true);
    expect(customerMatchesQuery(cust, "ortiz.example")).toBe(true);
    expect(customerMatchesQuery(cust, "999 888")).toBe(false);
    const old = { name: "Ann", phoneNumber: "(512) 555-0101" };
    expect(customerMatchesQuery(old, "555-0101")).toBe(true);
    expect(customerMatchesQuery(old, "737")).toBe(false);
  });

  test("REQ-1220 the top bar (searchRecords) finds the customer by either second value", () => {
    const { searchRecords } = gsearch();
    const data = { customers: [cust], quotes: [], invoices: [] };
    const ids = (q: string) =>
      searchRecords(data, q, { types: ["customer"] }).map((h: { id: string }) =>
        h.id
      );
    expect(ids("737-222-4455")).toEqual(["c1"]);
    expect(ids("2224455")).toEqual(["c1"]);
    expect(ids("zelda.office@ortiz.example")).toEqual(["c1"]);
    expect(ids("999 888 7777")).toEqual([]);
  });

  test("REQ-1220 a document is found by its customer's second phone too", () => {
    const { searchRecords } = gsearch();
    const data = {
      customers: [cust],
      quotes: [],
      invoices: [{
        id: "i1",
        number: "INV-001",
        seq: 1,
        customerId: "c1",
        status: "sent",
        amount: 1000,
        createdAt: "2026-11-07T10:00:00.000Z",
      }],
    };
    const hits = searchRecords(data, "7372224455", { types: ["invoice"] });
    expect(hits.map((h: { id: string }) => h.id)).toEqual(["i1"]);
  });
});

describe("REQ-1220 duplicates: a typed phone / email equal to another customer's FIRST or SECOND", () => {
  const list = [
    {
      id: "c1",
      name: "Zelda Ortiz",
      phoneNumber: "(512) 555-0199",
      phoneNumber2: "(737) 222-4455",
      email: "z@x.com",
      email2: "office@ortiz.example",
    },
  ];

  test("REQ-1220 findExistingCustomer matches the second phone and the second email", () => {
    const { findExistingCustomer } = dedupe();
    expect(
      findExistingCustomer(list, { name: "New", phoneNumber: "737.222.4455" })
        ?.id,
    )
      .toBe("c1");
    expect(
      findExistingCustomer(list, { name: "New", email: "OFFICE@ortiz.example" })
        ?.id,
    )
      .toBe("c1");
    expect(
      findExistingCustomer(list, { name: "New", phoneNumber: "(512) 555-0199" })
        ?.id,
    )
      .toBe("c1");
    expect(
      findExistingCustomer(list, {
        name: "New",
        phoneNumber: "(512) 555-0000",
      }),
    )
      .toBeNull();
  });

  test('REQ-1220 the duplicate notice reads a second-value match as the same customer, not "another"', () => {
    const { duplicateNotice } = dedupe();
    const n = duplicateNotice(list[0], {
      name: "Zelda Ortiz",
      phoneNumber: "7372224455",
    });
    expect(n.key).toBe("asstChat.customerStep.alreadyExistsContact");
    const e = duplicateNotice(list[0], {
      name: "Zelda Ortiz",
      email: "office@ortiz.example",
    });
    expect(e.key).toBe("asstChat.customerStep.alreadyExistsContact");
  });

  test("REQ-1220 the assistant's prefill match (matchPrefillCustomer) knows the second values", () => {
    const { matchPrefillCustomer } = facts();
    expect(matchPrefillCustomer(list, { customerPhone: "737-222-4455" })?.id)
      .toBe("c1");
    expect(
      matchPrefillCustomer(list, { customerEmail: "office@ortiz.example" })?.id,
    )
      .toBe("c1");
  });
});

describe("REQ-1220 the customer export carries Email 2 and Phone 2 after the existing columns", () => {
  test("REQ-1220 the header ends with the two new columns", () => {
    const { CUSTOMER_EXPORT_HEADER } = exportsMod();
    expect(CUSTOMER_EXPORT_HEADER.slice(-2)).toEqual(["Email 2", "Phone 2"]);
    expect(CUSTOMER_EXPORT_HEADER.slice(0, 10)).toEqual([
      "Customer #",
      "Name",
      "Business",
      "Email",
      "Phone",
      "Address",
      "Created",
      "Quotes",
      "Invoices",
      "Open balance",
    ]);
  });

  test("REQ-1220 a row carries the second values; an old customer's are blank", () => {
    const { customerExportRow } = exportsMod();
    const row = customerExportRow({
      id: "c1",
      number: "C-001",
      name: "Zelda",
      email: "z@x.com",
      phoneNumber: "(512) 555-0199",
      email2: "office@ortiz.example",
      phoneNumber2: "(737) 222-4455",
    }, { quotes: [], invoices: [] });
    expect(row.slice(-2)).toEqual(["office@ortiz.example", "(737) 222-4455"]);
    const old = customerExportRow({ id: "c2", name: "Ann" }, {
      quotes: [],
      invoices: [],
    });
    expect(old.slice(-2)).toEqual(["", ""]);
    expect(old.length).toBe(12);
  });
});

describe("REQ-1220 the board card edits the second values in place", () => {
  test("REQ-1220 cardFieldPatch phone2 / email2: the first's rule, and never equal to the primary", () => {
    const { cardFieldPatch, apiFieldErrorKey } = cardEdit();
    expect(cardFieldPatch("phone2", " (737) 222-4455 ")).toEqual({
      patch: { phoneNumber2: "(737) 222-4455" },
    });
    expect(cardFieldPatch("phone2", "555-12")).toEqual({
      error: "customer.invalidPhone",
    });
    expect(cardFieldPatch("email2", "office@")).toEqual({
      error: "customer.invalidEmail",
    });
    expect(cardFieldPatch("phone2", "5125550199", "(512) 555-0199")).toEqual({
      error: "customer.samePhone",
    });
    expect(cardFieldPatch("email2", "Z@x.com", "z@x.com")).toEqual({
      error: "customer.sameEmail",
    });
    expect(cardFieldPatch("email2", "")).toEqual({ patch: { email2: "" } });
    expect(apiFieldErrorKey("customer.samePhone")).toBe("customer.samePhone");
    expect(apiFieldErrorKey("customer.sameEmail")).toBe("customer.sameEmail");
  });
});

describe("REQ-1220 wiring: shown wherever the first is shown, as tel: / mailto: links", () => {
  test("REQ-1220 the client sheet, the board card and the customer's page render the second values", () => {
    const sheet = read("front-end/components/ClientSheet.tsx");
    expect(sheet).toMatch(/telHref\(c\.phoneNumber2\)/);
    expect(sheet).toMatch(/mailto:\$\{c\.email2\}/);
    const board = read("front-end/islands/ClientsBoard.tsx");
    expect(board).toMatch(/field="phone2"/);
    expect(board).toMatch(/field="email2"/);
    const ws = read("front-end/islands/CustomerWorkspace.tsx");
    expect(ws).toMatch(/telHref\(c\.phoneNumber2\)/);
    expect(ws).toMatch(/mailto:\$\{c\.email2\}/);
  });

  test("REQ-1220 the New invoice's new-client check blocks on the second values too", () => {
    const inv = read("front-end/islands/InvoicesPage.tsx");
    expect(inv).toMatch(/customerFormContactErrorKey\(/);
  });
});
