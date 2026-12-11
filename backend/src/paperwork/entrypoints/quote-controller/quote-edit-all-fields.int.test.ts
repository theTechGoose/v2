/**
 * REQ-1265 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a quote is edited, every
 * field it was created with, through PUT /quotes/:id:
 *  - a draft takes every field live and keeps each one; a new customer is
 *    snapshotted the way creation snapshots one;
 *  - a customer of another account is refused (422 unknown_customer), on PUT
 *    and on POST, and nothing is stored;
 *  - another account's quote is not this account's to edit;
 *  - a sent quote files every field — service address and the per-language
 *    text included — as the pending revision (REQ-201), the customer's link
 *    keeps the published version until Publish;
 *  - a signed quote refuses them (REQ-202: change orders).
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { CrmModule } from "@crm/mod-root.ts";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [UsersModule, CrmModule, PaperworkModule, AnalyticsModule] })
class TestApp {}

const PORT = 9275;
const BASE = `http://localhost:${PORT}`;
type Auth = Record<string, string>;
// deno-lint-ignore no-explicit-any
type Json = any;

async function login(phone: string): Promise<Auth> {
  await (await fetch(`${BASE}/auth/send-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone }),
  })).body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`${BASE}/auth/verify-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  return { "content-type": "application/json", "x-session-id": v.sessionId };
}

async function call(
  auth: Auth,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Json }> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: auth,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  let json: Json = null;
  try {
    json = JSON.parse(text);
  } catch { /* not json */ }
  return { status: r.status, json };
}

async function withServer(
  fn: (owner: Auth, other: Auth) => Promise<void>,
) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const owner = await login("+15125550171");
    const other = await login("+15125550172");
    await fn(owner, other);
  } finally {
    await server.stop();
    await resetKv();
  }
}

async function customer(auth: Auth, name: string): Promise<string> {
  const r = await call(auth, "POST", "/customers", {
    name,
    email: `${name.split(" ")[0].toLowerCase()}@example.com`,
    address: "1 Old Rd, Austin TX",
  });
  assert(r.status < 300, `customer created (${r.status})`);
  return r.json.id;
}

async function draft(auth: Auth, customerId: string): Promise<Json> {
  const r = await call(auth, "POST", "/quotes", {
    customerId,
    summary: "Fence repair for the back yard",
    jobName: "Fence repair",
    description: "Replace two broken posts.\nPaint the gate.",
    serviceAddress: "1 Old Rd, Austin TX",
    lineItems: [
      { description: "Fence posts", quantity: 2, unit: "ea", price: 4500 },
      { description: "Gate paint", quantity: 1, unit: "job", price: 12000 },
    ],
    estimatedTotal: 21000,
    terms: [{
      stepId: "payment_terms",
      label: "Payment terms",
      value: "Deposit 30% + balance",
    }],
    effectiveDate: "2027-01-04",
    startDate: "2027-01-11",
    estimatedCompletionDate: "2027-01-15",
  });
  assertEquals(r.status < 300, true, `draft created (${r.status})`);
  return r.json;
}

/** every field of the create flow, each one changed */
function everyField(customerId: string) {
  return {
    customerId,
    jobName: "Cedar fence",
    jobNameByLang: { es: "Cerca de cedro" },
    summary: "New cedar fence along the north side",
    summaryByLang: { es: "Cerca nueva de cedro en el lado norte" },
    description: "Tear out the old fence.\nBuild 40 ft of cedar fence.",
    descriptionByLang: {
      es: "Quitar la cerca vieja.\nConstruir 40 pies de cerca de cedro.",
    },
    serviceAddress: "77 Cedar Ln, Round Rock TX",
    lineItems: [
      {
        description: "Cedar pickets",
        quantity: 40,
        unit: "ft",
        price: 2750,
        descriptionByLang: { es: "Tablas de cedro" },
      },
      { description: "Haul away", quantity: 1, unit: "load", price: 123456 },
    ],
    estimatedTotal: 40 * 2750 + 123456,
    terms: [
      { stepId: "payment_terms", label: "Payment terms", value: "50 / 50" },
      { stepId: "warranty", label: "Warranty", value: "2 years" },
    ],
    effectiveDate: "2027-02-01",
    startDate: "2027-02-08",
    estimatedCompletionDate: "2027-02-20",
  };
}

function assertHasEvery(row: Json, want: ReturnType<typeof everyField>) {
  for (const [k, v] of Object.entries(want)) {
    assertEquals(row[k], v, `${k} is kept`);
  }
}

Deno.test("REQ-1265: a draft quote takes every field it was created with through PUT, and keeps each one; the new customer is snapshotted", async () => {
  await withServer(async (owner) => {
    const first = await customer(owner, "Ana Torres");
    const second = await customer(owner, "Beto Ruiz");
    const q = await draft(owner, first);
    const want = everyField(second);
    const put = await call(owner, "PUT", `/quotes/${q.id}`, want);
    assertEquals(put.status, 200, JSON.stringify(put.json));
    const row = (await call(owner, "GET", `/quotes/${q.id}`)).json;
    assertHasEvery(row, want);
    assertEquals(row.status, "draft");
    assertEquals(row.pendingRevision, undefined, "a draft edits live");
    assertEquals(
      row.customerSnapshot?.name,
      "Beto Ruiz",
      "the quote names the new customer, not the old snapshot",
    );
  });
});

Deno.test("REQ-1265: another account's customer is refused on PUT and on POST (422 unknown_customer) and nothing changes; another account's quote is not editable", async () => {
  await withServer(async (owner, other) => {
    const mine = await customer(owner, "Ana Torres");
    const theirs = await customer(other, "Carla Diaz");
    const q = await draft(owner, mine);

    const put = await call(owner, "PUT", `/quotes/${q.id}`, {
      customerId: theirs,
      jobName: "Moved",
    });
    assertEquals(put.status, 422);
    assertEquals(put.json?.error, "unknown_customer");
    const row = (await call(owner, "GET", `/quotes/${q.id}`)).json;
    assertEquals(row.customerId, mine, "the customer stays");
    assertEquals(row.jobName, "Fence repair", "nothing else of the patch lands");

    const post = await call(owner, "POST", "/quotes", {
      customerId: theirs,
      summary: "x",
      lineItems: [{ description: "x", quantity: 1, unit: "ea", price: 100 }],
    });
    assertEquals(post.status, 422);
    assertEquals(post.json?.error, "unknown_customer");

    const foreign = await call(other, "PUT", `/quotes/${q.id}`, {
      jobName: "Not yours",
    });
    assert(
      foreign.status === 403 || foreign.status === 404,
      `another account's quote is refused (got ${foreign.status})`,
    );
    const still = (await call(owner, "GET", `/quotes/${q.id}`)).json;
    assertEquals(still.jobName, "Fence repair");
  });
});

Deno.test("REQ-1265: a sent quote files every field — service address and the per-language text included — as the pending revision; Publish makes them the live version", async () => {
  await withServer(async (owner) => {
    const first = await customer(owner, "Ana Torres");
    const second = await customer(owner, "Beto Ruiz");
    const q = await draft(owner, first);
    assertEquals(
      (await call(owner, "PUT", `/quotes/${q.id}`, { status: "sent" })).status,
      200,
    );
    const want = everyField(second);
    const put = await call(owner, "PUT", `/quotes/${q.id}`, want);
    assertEquals(put.status, 200, JSON.stringify(put.json));
    const live = (await call(owner, "GET", `/quotes/${q.id}`)).json;
    assertEquals(live.serviceAddress, "1 Old Rd, Austin TX", "live unchanged");
    assertEquals(live.jobName, "Fence repair", "live unchanged");
    assertEquals(live.jobNameByLang, undefined, "no translation lands live");
    assertEquals(live.descriptionByLang, undefined, "no translation lands live");
    assertHasEvery(live.pendingRevision, want);

    const pub = await call(owner, "POST", `/quotes/${q.id}/publish`, {});
    assertEquals(pub.status < 300, true, `published (${pub.status})`);
    const after = (await call(owner, "GET", `/quotes/${q.id}`)).json;
    assertHasEvery(after, want);
    assertEquals(after.version, 2);
    assertEquals(after.customerSnapshot?.name, "Beto Ruiz");
  });
});

Deno.test("REQ-1265: a sent quote's renamed job or new summary without new translations waits with its translations cleared, so the old ones are never published", async () => {
  await withServer(async (owner) => {
    const c = await customer(owner, "Ana Torres");
    const q = await draft(owner, c);
    await call(owner, "PUT", `/quotes/${q.id}`, {
      jobNameByLang: { es: "Reparación de cerca" },
      summaryByLang: { es: "Reparación de la cerca del patio" },
    });
    await call(owner, "PUT", `/quotes/${q.id}`, { status: "sent" });
    const put = await call(owner, "PUT", `/quotes/${q.id}`, {
      jobName: "Gate repair",
      summary: "Gate repair only",
    });
    assertEquals(put.status, 200);
    const row = (await call(owner, "GET", `/quotes/${q.id}`)).json;
    assertEquals(row.pendingRevision.jobName, "Gate repair");
    assertEquals(row.pendingRevision.jobNameByLang, {});
    assertEquals(row.pendingRevision.summaryByLang, {});
    assertEquals(row.jobNameByLang, { es: "Reparación de cerca" }, "live keeps its own");
  });
});

Deno.test("REQ-1265: a signed quote refuses a content edit — the service address too — (409 locked_signed); scope changes go through change orders", async () => {
  await withServer(async (owner) => {
    const c = await customer(owner, "Ana Torres");
    const q = await draft(owner, c);
    await call(owner, "PUT", `/quotes/${q.id}`, {
      status: "accepted",
      sentAt: new Date().toISOString(),
      acceptedAt: new Date().toISOString(),
      acceptedName: "Ana Torres",
    });
    for (
      const patch of [
        { serviceAddress: "9 Elsewhere St" },
        { jobName: "Renamed" },
        { descriptionByLang: { es: "Otra cosa" } },
      ]
    ) {
      const put = await call(owner, "PUT", `/quotes/${q.id}`, patch);
      assertEquals(put.status, 409, JSON.stringify(patch));
      assertEquals(put.json?.reason, "locked_signed");
    }
    const row = (await call(owner, "GET", `/quotes/${q.id}`)).json;
    assertEquals(row.serviceAddress, "1 Old Rd, Austin TX");
  });
});
