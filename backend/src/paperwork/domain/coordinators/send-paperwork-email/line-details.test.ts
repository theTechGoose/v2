/**
 * REQ-1221 — "Add a service and with its own description, add another service
 * and its own description. Each service should have their own description."
 * (client issue sheet, 12/2/2026)
 *
 * The invoice e-mail of a bill with its own lines lists each service with its
 * own description under its name (escaped, line breaks kept), and its price.
 * Before, a standalone invoice's e-mail showed only its title.
 */
import {
  assert,
  assertEquals,
  assertNotMatch,
  assertStringIncludes,
} from "#std/assert";
import type { Invoice } from "@paperwork/dto/invoice.ts";
import type { User } from "@users/dto/user.ts";
import type { BusinessIdentity } from "@users/dto/business-identity.ts";
import { renderInvoiceHtml } from "./mod.ts";

const dana = {
  id: "u-dana",
  name: "Dana Reyes",
  phoneNumber: "+15125550108",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
} as User;
const biz = {
  userId: "u-dana",
  businessName: "Reyes Lawn",
  commsLanguage: "en",
} as BusinessIdentity;

const inv = {
  id: "i-1",
  userId: "u-dana",
  number: "INV-001",
  status: "sent",
  amount: 9000,
  billTo: { name: "Rosa Diaz" },
  jobName: "Lawn mowing, Edging",
  lineItems: [
    {
      description: "Lawn mowing",
      details: "Front and back <yard>\nClippings bagged",
      quantity: 1,
      price: 6000,
    },
    {
      description: "Edging",
      details: "Walks and driveway",
      quantity: 1,
      price: 3000,
    },
    { description: "Leaf pickup", quantity: 1, price: 0 },
  ],
  dueDate: "2026-12-30",
  createdAt: "2026-12-10T12:00:00Z",
  updatedAt: "2026-12-10T12:00:00Z",
} as unknown as Invoice;

Deno.test("REQ-1221 the invoice e-mail lists each service with its own description under its name, escaped", () => {
  const html = renderInvoiceHtml(inv, undefined, dana, biz);
  const rows = [...html.matchAll(/<tr data-line>([\s\S]*?)<\/tr>/g)].map((m) =>
    m[1]
  );
  assertEquals(rows.length, 3, "one row per service");
  assertStringIncludes(rows[0], "Lawn mowing");
  assertStringIncludes(
    rows[0],
    "Front and back &lt;yard&gt;\nClippings bagged",
  );
  assertStringIncludes(rows[0], "$60.00");
  assertStringIncludes(rows[1], "Edging");
  assertStringIncludes(rows[1], "Walks and driveway");
  assertNotMatch(rows[1], /Front and back/, "each its own, never another's");
  assertStringIncludes(rows[2], "Leaf pickup");
  assertNotMatch(rows[2], /data-line-details/, "no empty description block");
  assert(
    rows[0].indexOf("Lawn mowing") < rows[0].indexOf("Front and back"),
    "the description sits under the name",
  );
});

Deno.test("REQ-1221 a batch's visits keep their grouped layout (no line list on top of it)", () => {
  const visits = {
    ...inv,
    lineItems: [{
      description: "Nov 1 — Mow — 12 Elm St",
      quantity: 1,
      price: 4500,
      date: "2026-11-01",
      service: "Mow",
      address: "12 Elm St",
    }],
  } as unknown as Invoice;
  const html = renderInvoiceHtml(visits, undefined, dana, biz);
  assertStringIncludes(html, "data-visit-address");
  assertNotMatch(html, /<tr data-line>/);
});
