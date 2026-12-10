/**
 * REQ-1220 — the client's issue sheet (12/2/2026): "Access to 2 Emails and 2
 * Phone numbers on Customer's card."
 *
 * Integration over HTTP, app booted on an in-memory KV: POST /customers and
 * PUT /customers/:id keep a second phone and a second email (trimmed; "" on
 * edit clears them), GET returns them, a malformed one is a 400 naming the
 * first's own key, one equal to its own primary is a 400 too (also when only
 * the second is sent and the primary is the stored one); GET /search?q=,
 * GET /customers?q= and GET /clients?q= find the customer by either second
 * value; another account never sees them.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { AnalyticsModule } from "@analytics/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [AnalyticsModule] })
class TestApp {}

const PORT = 40000 + Math.floor(Math.random() * 20000);
const BASE = `http://localhost:${PORT}`;

async function login(phone: string): Promise<string> {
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
  return v.sessionId;
}

async function call(
  sid: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-session-id": sid },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch { /* not JSON */ }
  return { status: res.status, json };
}

Deno.test('REQ-1220 a second phone and email: saved trimmed, returned, refused when malformed or equal to the primary, cleared with ""', async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, { port: PORT, swagger: false });
  await server.listen();
  try {
    const sid = await login("+15125557320");
    const created = await call(sid, "POST", "/customers", {
      name: "Zelda Ortiz",
      phoneNumber: "(512) 555-0199",
      email: "z@ortiz.example",
      phoneNumber2: "  (737) 222-4455 ",
      email2: " office@ortiz.example ",
    });
    assert(created.status < 300, `create answered ${created.status}`);
    const id = created.json.id as string;
    assertEquals(created.json.phoneNumber2, "(737) 222-4455");
    assertEquals(created.json.email2, "office@ortiz.example");

    const read = await call(sid, "GET", `/customers/${id}`);
    assertEquals(
      [
        read.json.phoneNumber,
        read.json.email,
        read.json.phoneNumber2,
        read.json.email2,
      ],
      [
        "(512) 555-0199",
        "z@ortiz.example",
        "(737) 222-4455",
        "office@ortiz.example",
      ],
    );

    // malformed → the first's own keys, nothing changes
    const badPhone = await call(sid, "PUT", `/customers/${id}`, {
      phoneNumber2: "555-12",
    });
    assertEquals([badPhone.status, badPhone.json.message], [
      400,
      "customer.invalidPhone",
    ]);
    const badEmail = await call(sid, "PUT", `/customers/${id}`, {
      email2: "office@",
    });
    assertEquals([badEmail.status, badEmail.json.message], [
      400,
      "customer.invalidEmail",
    ]);
    // equal to the STORED primary, the second sent alone → refused
    const same = await call(sid, "PUT", `/customers/${id}`, {
      phoneNumber2: "512.555.0199",
    });
    assertEquals([same.status, same.json.message], [400, "customer.samePhone"]);
    const sameEmail = await call(sid, "PUT", `/customers/${id}`, {
      email2: "Z@Ortiz.example",
    });
    assertEquals([sameEmail.status, sameEmail.json.message], [
      400,
      "customer.sameEmail",
    ]);
    // equal to the primary on create → refused
    const sameNew = await call(sid, "POST", "/customers", {
      name: "Dup",
      phoneNumber: "(512) 555-0111",
      phoneNumber2: "5125550111",
    });
    assertEquals([sameNew.status, sameNew.json.message], [
      400,
      "customer.samePhone",
    ]);
    const still = await call(sid, "GET", `/customers/${id}`);
    assertEquals([still.json.phoneNumber2, still.json.email2], [
      "(737) 222-4455",
      "office@ortiz.example",
    ]);

    // update both
    const upd = await call(sid, "PUT", `/customers/${id}`, {
      phoneNumber2: " (737) 222-9999 ",
      email2: "billing@ortiz.example",
    });
    assertEquals(upd.status, 200);
    assertEquals([upd.json.phoneNumber2, upd.json.email2], [
      "(737) 222-9999",
      "billing@ortiz.example",
    ]);

    // an update that leaves them out keeps them (the old edit form never sends them)
    const nameOnly = await call(sid, "PUT", `/customers/${id}`, {
      name: "Zelda M. Ortiz",
    });
    assertEquals([nameOnly.json.phoneNumber2, nameOnly.json.email2], [
      "(737) 222-9999",
      "billing@ortiz.example",
    ]);

    // "" clears: the field is gone, not ""
    const cleared = await call(sid, "PUT", `/customers/${id}`, {
      phoneNumber2: "",
      email2: " ",
    });
    assertEquals(cleared.status, 200);
    assertEquals(["phoneNumber2" in cleared.json, "email2" in cleared.json], [
      false,
      false,
    ]);

    // an old customer (no second values) reads exactly as before
    const old = await call(sid, "POST", "/customers", {
      name: "Ann Lee",
      phoneNumber: "(512) 555-0102",
    });
    assertEquals(["phoneNumber2" in old.json, "email2" in old.json], [
      false,
      false,
    ]);
  } finally {
    await server.stop();
    await resetKv();
  }
});

Deno.test("REQ-1220 GET /search, /customers?q= and /clients?q= find the customer by the second phone and the second email; another account never does", async () => {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const server = await bootstrapServer(TestApp, {
    port: PORT + 1,
    swagger: false,
  });
  const base = `http://localhost:${PORT + 1}`;
  const req = async (sid: string, path: string) => {
    const r = await fetch(`${base}${path}`, {
      headers: { "x-session-id": sid },
    });
    return await r.json();
  };
  await server.listen();
  try {
    const loginAt = async (phone: string) => {
      await (await fetch(`${base}/auth/send-otp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phoneNumber: phone }),
      })).body?.cancel();
      const stored = await new OtpStore().get(phone);
      const v = await fetch(`${base}/auth/verify-otp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
      }).then((r) => r.json());
      return v.sessionId as string;
    };
    const a = await loginAt("+15125557321");
    const b = await loginAt("+15125557322");
    const post = await fetch(`${base}/customers`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-session-id": a },
      body: JSON.stringify({
        name: "Zelda Ortiz",
        phoneNumber: "(512) 555-0199",
        phoneNumber2: "(737) 222-4455",
        email2: "office@ortiz.example",
      }),
    }).then((r) => r.json());
    await (await fetch(`${base}/customers`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-session-id": a },
      body: JSON.stringify({
        name: "Someone Else",
        phoneNumber: "(512) 555-0100",
      }),
    })).body?.cancel();

    const searchIds = async (sid: string, q: string) =>
      ((await req(sid, `/search?q=${encodeURIComponent(q)}&type=customer`))
        .results as Array<{ id: string }>)
        .map((h) => h.id);
    assertEquals(await searchIds(a, "737-222-4455"), [post.id]);
    assertEquals(await searchIds(a, "7372224455"), [post.id]);
    assertEquals(await searchIds(a, "office@ortiz.example"), [post.id]);

    const listIds = async (sid: string, path: string) =>
      ((await req(sid, path)).items as Array<{ id: string }>).map((c) => c.id);
    assertEquals(await listIds(a, "/customers?q=7372224455"), [post.id]);
    assertEquals(await listIds(a, "/customers?q=office%40ortiz"), [post.id]);
    assertEquals(await listIds(a, "/clients?q=(737)%20222"), [post.id]);
    assertEquals(await listIds(a, "/clients?q=office%40ortiz.example"), [
      post.id,
    ]);

    // another account: nothing by either value, and not the record itself
    assertEquals(await searchIds(b, "7372224455"), []);
    assertEquals(await searchIds(b, "office@ortiz.example"), []);
    assertEquals(await listIds(b, "/customers?q=7372224455"), []);
    const other = await fetch(`${base}/customers/${post.id}`, {
      headers: { "x-session-id": b },
    });
    assert(
      other.status === 403 || other.status === 404,
      `another account reads ${other.status}`,
    );
    await other.body?.cancel();
  } finally {
    await server.stop();
    await resetKv();
  }
});
