// REQ-1220 — the customer DTO gate checks a SECOND phone and a SECOND email
// with the first's own rule and keys, trims them, drops a blank one on create,
// and refuses a second equal to its own primary.
import { assertEquals } from "#std/assert";
import {
  assertSecondContact,
  parseCreateCustomer,
  parseUpdateCustomer,
} from "./customer.ts";

function errOf(fn: () => unknown): { status?: number; message: string } {
  try {
    fn();
  } catch (e) {
    return e as { status?: number; message: string };
  }
  throw new Error("expected a throw");
}

Deno.test("REQ-1220 parseCreateCustomer refuses a malformed second phone / email with the first's keys", () => {
  for (const phoneNumber2 of ["123", "555-12", "512-555-01"]) {
    const e = errOf(() => parseCreateCustomer({ name: "Ann", phoneNumber2 }));
    assertEquals([e.status, e.message], [400, "customer.invalidPhone"]);
  }
  for (const email2 of ["davis@@gmail", "carl@", "carl@x"]) {
    const e = errOf(() => parseUpdateCustomer({ email2 }));
    assertEquals([e.status, e.message], [400, "customer.invalidEmail"]);
  }
});

Deno.test("REQ-1220 parseCreateCustomer refuses a second equal to its own primary", () => {
  const p = errOf(() =>
    parseCreateCustomer({
      name: "Ann",
      phoneNumber: "(512) 555-0101",
      phoneNumber2: "+1 512 555 0101",
    })
  );
  assertEquals([p.status, p.message], [400, "customer.samePhone"]);
  const e = errOf(() =>
    parseCreateCustomer({ name: "Ann", email: "a@b.co", email2: "A@B.co" })
  );
  assertEquals([e.status, e.message], [400, "customer.sameEmail"]);
});

Deno.test("REQ-1220 the second values are trimmed; a blank one is left out on create and kept as a clear on update", () => {
  const c = parseCreateCustomer({
    name: "Ann",
    phoneNumber2: "  (737) 222-4455 ",
    email2: " office@ann.example ",
  });
  assertEquals(c.phoneNumber2, "(737) 222-4455");
  assertEquals(c.email2, "office@ann.example");
  const blank = parseCreateCustomer({ name: "Ann", phoneNumber2: "  " });
  assertEquals("phoneNumber2" in blank, false);
  const u = parseUpdateCustomer({ phoneNumber2: " ", email2: "" });
  assertEquals([u.phoneNumber2, u.email2], ["", ""]);
});

Deno.test("REQ-1220 assertSecondContact checks the MERGED customer (an update of the second alone against the stored primary)", () => {
  const e = errOf(() =>
    assertSecondContact({
      phoneNumber: "(512) 555-0101",
      phoneNumber2: "5125550101",
    })
  );
  assertEquals([e.status, e.message], [400, "customer.samePhone"]);
  assertSecondContact({ phoneNumber: "(512) 555-0101" });
  assertSecondContact({ phoneNumber2: "(512) 555-0101" });
});
