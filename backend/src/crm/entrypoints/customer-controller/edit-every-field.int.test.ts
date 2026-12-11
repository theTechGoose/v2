/**
 * REQ-1267 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a customer can be edited,
 * every field. Over HTTP, app booted: a customer created with every field
 * POST /customers accepts (one phone, one email) is changed by ONE PUT that
 * carries every field the edit form sends — a second phone and a second email
 * added, the language set back to "Not set" (""), the customer type cleared
 * (""), business and VIP turned off — and GET gives every value back, on the
 * same record (same id, same number). Another account's PUT is refused and
 * changes nothing; no session is a 401.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { CrmModule } from "@crm/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [UsersModule, CrmModule] })
class TestApp {}

const PORT = 9282;
const BASE = `http://localhost:${PORT}`;

async function login(phone: string): Promise<Record<string, string>> {
  const sent = await fetch(`${BASE}/auth/send-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone }),
  });
  await sent.body?.cancel();
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`${BASE}/auth/verify-otp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  return { "content-type": "application/json", "x-session-id": v.sessionId };
}

// deno-lint-ignore no-explicit-any
async function call(method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

const CREATED = {
  name: "María López",
  businessName: "López Properties",
  phoneNumber: "(512) 555-0101",
  email: "maria@example.com",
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

/** what the edit form's Save sends: every field */
const EDITED = {
  name: "María L. Ortega",
  businessName: "Ortega Rentals",
  phoneNumber: "(512) 555-0111",
  phoneNumber2: "(512) 555-0112",
  email: "maria.ortega@example.com",
  email2: "office@example.com",
  street: "12 Elm St",
  city: "Round Rock",
  state: "TX",
  zip: "78664",
  notes: "Side gate",
  language: "",
  isBusiness: false,
  vip: false,
  segment: "",
};

Deno.test("REQ-1267 one PUT changes every field a customer was created with: a second phone and email are added, the language and the type are cleared, business and VIP turn off — same record", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const H = await login("+15125552671");
    const made = await call("POST", "/customers", H, CREATED);
    assertEquals(made.status < 300, true, JSON.stringify(made.body));
    const c = made.body;
    assertEquals([c.isBusiness, c.vip, c.segment, c.language], [true, true, "hoa", "es"]);

    const put = await call("PUT", `/customers/${c.id}`, H, EDITED);
    assertEquals(put.status, 200, JSON.stringify(put.body));

    const after = (await call("GET", `/customers/${c.id}`, H)).body;
    assertEquals(after.id, c.id, "the same record");
    assertEquals(after.number, c.number, "its number kept");
    for (const k of ["name", "businessName", "phoneNumber", "phoneNumber2", "email", "email2", "street", "city", "state", "zip", "notes"] as const) {
      assertEquals(after[k], EDITED[k], k);
    }
    assertEquals(after.address, "12 Elm St, Round Rock, TX 78664", "the address recomposed from its parts");
    assertEquals("language" in after, false, "'Not set' clears the language");
    assertEquals("segment" in after, false, "a cleared type is gone, never a stored \"\"");
    assertEquals(after.isBusiness, false);
    assertEquals(after.vip, false);

    // and back: a type and the flags can be set again on edit
    const again = await call("PUT", `/customers/${c.id}`, H, { ...EDITED, segment: "small_biz", vip: true, isBusiness: true, language: "en" });
    assertEquals(again.status, 200, JSON.stringify(again.body));
    assertEquals([again.body.segment, again.body.vip, again.body.isBusiness, again.body.language], ["small_biz", true, true, "en"]);
    const bad = await call("PUT", `/customers/${c.id}`, H, { segment: "castle" });
    assertEquals(bad.status, 400, "an unknown type is refused");
  } finally {
    await server.stop();
    await resetKv();
  }
});

Deno.test("REQ-1267 another account cannot edit the customer (403, nothing changes); no session is a 401", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const A = await login("+15125552672");
    const B = await login("+15125552673");
    const c = (await call("POST", "/customers", A, CREATED)).body;
    const theirs = await call("PUT", `/customers/${c.id}`, B, EDITED);
    assertEquals(theirs.status, 403, JSON.stringify(theirs.body));
    const anon = await call("PUT", `/customers/${c.id}`, { "content-type": "application/json" }, EDITED);
    assertEquals(anon.status, 401);
    const kept = (await call("GET", `/customers/${c.id}`, A)).body;
    assertEquals([kept.name, kept.segment, kept.language, kept.vip], ["María López", "hoa", "es", true]);
  } finally {
    await server.stop();
    await resetKv();
  }
});
