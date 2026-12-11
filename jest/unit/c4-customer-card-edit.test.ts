/**
 * REQ-600 — demo-loop cycle 4, issue M5 (run r857a9d67): "Customer card has
 * no way to add phone/email; batch invoice can't be sent; address arrow dead".
 *
 *  - the /customers card panel (front-end/islands/ClientsBoard.tsx) rendered
 *    the Phone and Email rows only when a value existed and had no edit
 *    control, so a customer made from Field → Add task (name + address) could
 *    never get a contact;
 *  - the Address row drew an arrow with no href or handler;
 *  - the batch send's "Add an email or phone to {name}" fix linked to bare
 *    /customers, and /customers had no way to open one card from the URL.
 *
 * Pure logic: front-end/lib/customer-card-edit.ts; wiring: the island sources.
 * REQ-1240: the board's tests were removed with the board (SUPERSEDED). `?open=<id>` and the fix
 * link now open the customer's own page, where Edit details carries the phone, email and address.
 */
import * as fs from "fs";
import * as path from "path";

// Lazy accessor so a missing module reds only the tests that use it.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const ce = () => require("../../front-end/lib/customer-card-edit");

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const en = JSON.parse(read("lang/en.json")) as Record<string, string>;
const es = JSON.parse(read("lang/es.json")) as Record<string, string>;

describe("REQ-600 (cycle 4, M5) customer-card-edit — the card's contact edits", () => {
  it("REQ-600 openIdFromSearch reads ?open=<id>, else null", () => {
    const { openIdFromSearch } = ce();
    expect(openIdFromSearch("?open=abc-123")).toBe("abc-123");
    expect(openIdFromSearch("?segment=new&open=c%2F1")).toBe("c/1");
    expect(openIdFromSearch("?open=")).toBeNull();
    expect(openIdFromSearch("?segment=new")).toBeNull();
    expect(openIdFromSearch("")).toBeNull();
    expect(openIdFromSearch(undefined)).toBeNull();
  });

  it("REQ-600 customerFixHref points at the customer's own page (REQ-1240: on the customer page)", () => {
    const { customerFixHref } = ce();
    expect(customerFixHref("c-42")).toBe("/customers/c-42");
    expect(customerFixHref("a b")).toBe("/customers/a%20b");
    expect(customerFixHref(undefined)).toBe("/customers");
    expect(customerFixHref("")).toBe("/customers");
  });

  it("REQ-600 cardFieldPatch runs the customer form's own rule (REQ-278/352)", () => {
    const { cardFieldPatch } = ce();
    expect(cardFieldPatch("phone", "(512) 555-3150")).toEqual({
      patch: { phoneNumber: "(512) 555-3150" },
    });
    expect(cardFieldPatch("phone", "512-555")).toEqual({
      error: "customer.invalidPhone",
    });
    expect(cardFieldPatch("email", " joe@example.com ")).toEqual({
      patch: { email: "joe@example.com" },
    });
    expect(cardFieldPatch("email", "joe@")).toEqual({
      error: "customer.invalidEmail",
    });
    expect(cardFieldPatch("address", " 12 Elm St ")).toEqual({
      patch: { address: "12 Elm St" },
    });
    // blank clears the field — not a format error
    expect(cardFieldPatch("phone", "  ")).toEqual({ patch: { phoneNumber: "" } });
  });

  it("REQ-600 apiFieldErrorKey maps the backend's refusal key to its field", () => {
    const { apiFieldErrorKey } = ce();
    expect(apiFieldErrorKey("customer.invalidPhone")).toBe(
      "customer.invalidPhone",
    );
    expect(apiFieldErrorKey("customer.invalidEmail")).toBe(
      "customer.invalidEmail",
    );
    expect(apiFieldErrorKey("boom")).toBeNull();
    expect(apiFieldErrorKey(undefined)).toBeNull();
  });
});

describe("REQ-600 (cycle 4, M5) wiring — the customer can be deep-linked", () => {
  const route = read("front-end/routes/clients/index.tsx");
  const batches = read("front-end/islands/FieldBatchesPage.tsx");

  it("REQ-600 /customers?open=<id> opens that customer (REQ-1240: on the customer page)", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { customersEntry } = require("../../front-end/lib/customers-home");
    expect(customersEntry("?open=c-42")).toEqual({
      kind: "page",
      href: "/customers/c-42",
    });
    expect(route).toMatch(/customersEntry\(ctx\.url\.searchParams\)/);
    expect(route).toMatch(/entry\.kind === "page"\) return goTo\(entry\.href\)/);
  });

  it("REQ-600 the batch send's fix opens the customer's card", () => {
    expect(batches).not.toContain('href="/customers"');
    expect(batches).toContain("customerFixHref(f.customerId)");
  });
});
