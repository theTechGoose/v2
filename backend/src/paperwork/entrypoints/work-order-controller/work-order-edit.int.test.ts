/**
 * REQ-1266 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a work order can be
 * edited, every field, from its row. PUT /work-orders/:id changes every field
 * the create form sets — customer, quote, invoice, description, service
 * address, dates, assignee, notes, status — on the same record (same id, same
 * number); a blank clears an optional field (and unlinks a customer / quote /
 * invoice); a customer, quote or invoice of another account is refused, on
 * create and on edit; another account cannot edit the order at all.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { CrmModule } from "@crm/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [UsersModule, CrmModule, PaperworkModule] })
class TestApp {}

const PORT = 9278;
const BASE = `http://localhost:${PORT}`;

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
async function call(
  sid: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<Res> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-session-id": sid },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string): Promise<string> {
  const send = await fetch(`${BASE}/auth/send-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone }),
  });
  await send.body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`${BASE}/auth/verify-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  return v.sessionId;
}

async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    await fn();
  } finally {
    await server.stop();
    await resetKv();
  }
}

/** a customer with a quote and an invoice of its own */
async function customerWithDocs(sid: string, name: string) {
  const customer =
    (await call(sid, "POST", "/customers", { name, address: `${name} St` }))
      .body;
  assert(customer.id, JSON.stringify(customer));
  const quote = (await call(sid, "POST", "/quotes", {
    customerId: customer.id,
    summary: `${name} job`,
    lineItems: [{ description: "Job", quantity: 1, unit: "job", price: 9000 }],
    estimatedTotal: 9000,
  })).body;
  assert(quote.id, JSON.stringify(quote));
  const invoice = (await call(sid, "POST", "/invoices", {
    customerId: customer.id,
    quoteId: quote.id,
    amount: 9000,
  })).body;
  assert(invoice.id, JSON.stringify(invoice));
  return { customer, quote, invoice };
}

Deno.test("REQ-1266: PUT /work-orders/:id changes every field the create form sets, on the same record; a blank clears an optional field", async () => {
  await withServer(async () => {
    const sid = await login("+15125550161");
    const a = await customerWithDocs(sid, "Ana Ruiz");
    const b = await customerWithDocs(sid, "Ben Cole");
    const created = await call(sid, "POST", "/work-orders", {
      customerId: a.customer.id,
      quoteId: a.quote.id,
      invoiceId: a.invoice.id,
      description: "Replace gutters",
      serviceAddress: "1 Elm St",
      scheduledFor: "2026-12-20",
      assignee: "Crew A",
      notes: "Gate code 1234",
    });
    assertEquals(created.status, 200, JSON.stringify(created.body));
    const wo = created.body;

    const put = await call(sid, "PUT", `/work-orders/${wo.id}`, {
      customerId: b.customer.id,
      quoteId: b.quote.id,
      invoiceId: b.invoice.id,
      description: "Replace gutters and downspouts",
      serviceAddress: "9 Oak Ave",
      scheduledFor: "2026-12-22",
      completedOn: "2026-12-23",
      assignee: "Crew B",
      notes: "Back gate",
      status: "done",
    });
    assertEquals(put.status, 200, JSON.stringify(put.body));
    const got = (await call(sid, "GET", `/work-orders/${wo.id}`)).body;
    assertEquals(
      [
        got.id,
        got.number,
        got.customerId,
        got.quoteId,
        got.invoiceId,
        got.description,
        got.serviceAddress,
        got.scheduledFor,
        got.completedOn,
        got.assignee,
        got.notes,
        got.status,
      ],
      [
        wo.id,
        wo.number,
        b.customer.id,
        b.quote.id,
        b.invoice.id,
        "Replace gutters and downspouts",
        "9 Oak Ave",
        "2026-12-22",
        "2026-12-23",
        "Crew B",
        "Back gate",
        "done",
      ],
    );
    // the customer it now names is the new one, links included
    assertEquals(got.customerSnapshot?.name, "Ben Cole");
    assertEquals(got.links.customer.id, b.customer.id);
    assertEquals(got.links.quote.id, b.quote.id);
    assertEquals(got.links.invoice.id, b.invoice.id);
    // one work order — nothing was added beside it
    assertEquals((await call(sid, "GET", "/work-orders")).body.length, 1);

    // a blank clears an optional field; the customer / quote / invoice unlink
    const cleared = await call(sid, "PUT", `/work-orders/${wo.id}`, {
      customerId: "",
      quoteId: "",
      invoiceId: "",
      description: "Replace gutters and downspouts",
      serviceAddress: "",
      scheduledFor: "",
      completedOn: "",
      assignee: "",
      notes: "",
      status: "open",
    });
    assertEquals(cleared.status, 200, JSON.stringify(cleared.body));
    const bare = (await call(sid, "GET", `/work-orders/${wo.id}`)).body;
    for (
      const k of [
        "customerId",
        "quoteId",
        "invoiceId",
        "serviceAddress",
        "scheduledFor",
        "completedOn",
        "assignee",
        "notes",
        "customerSnapshot",
      ]
    ) {
      assertEquals(bare[k], undefined, `${k} cleared`);
    }
    assertEquals(bare.links, {});
    assertEquals(bare.status, "open");
    // the description cannot be blanked
    const noDesc = await call(sid, "PUT", `/work-orders/${wo.id}`, {
      description: "  ",
    });
    assertEquals(noDesc.status, 400);
  });
});

Deno.test("REQ-1266: a customer, quote or invoice of another account is refused on create and on edit; another account cannot edit the order", async () => {
  await withServer(async () => {
    const sid = await login("+15125550162");
    const other = await login("+15125550163");
    const mine = await customerWithDocs(sid, "Ana Ruiz");
    const theirs = await customerWithDocs(other, "Zed Ortiz");
    const wo = (await call(sid, "POST", "/work-orders", {
      customerId: mine.customer.id,
      description: "Mulch beds",
    })).body;
    assert(wo.id, JSON.stringify(wo));

    for (
      const [field, id] of [
        ["customerId", theirs.customer.id],
        ["quoteId", theirs.quote.id],
        ["invoiceId", theirs.invoice.id],
        ["quoteId", "no-such-quote"],
      ] as const
    ) {
      const put = await call(sid, "PUT", `/work-orders/${wo.id}`, {
        [field]: id,
      });
      assertEquals(
        [put.status, put.body?.reason, put.body?.field],
        [404, "not_found", field],
        `edit with another account's ${field}`,
      );
      const post = await call(sid, "POST", "/work-orders", {
        description: "Sneaky",
        [field]: id,
      });
      assertEquals(
        [post.status, post.body?.reason, post.body?.field],
        [404, "not_found", field],
        `create with another account's ${field}`,
      );
    }
    // nothing changed, nothing was created
    const still = (await call(sid, "GET", `/work-orders/${wo.id}`)).body;
    assertEquals([still.customerId, still.quoteId, still.invoiceId], [
      mine.customer.id,
      undefined,
      undefined,
    ]);
    assertEquals((await call(sid, "GET", "/work-orders")).body.length, 1);

    // another account cannot edit (or read) the order
    const foreign = await call(other, "PUT", `/work-orders/${wo.id}`, {
      description: "Mine now",
    });
    assertEquals(foreign.status, 403);
    assertEquals(
      (await call(sid, "GET", `/work-orders/${wo.id}`)).body.description,
      "Mulch beds",
    );
  });
});
