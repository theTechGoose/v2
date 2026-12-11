/**
 * REQ-1257 (REQ-1243 "edit any object") — a saved satellite measurement has a NAME: stored on
 * the measurement, given back on every read (the address when none was given), edited by
 * PUT /roof/measurements/:id. A PUT that changes the address updates THAT measurement — the
 * list keeps one card, with the new address, the same id and its first date. Another
 * account's measurement is refused (403). Runs on the FAKE sources: nothing leaves the box.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { RoofModule } from "@roof/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [RoofModule] })
class TestApp {}
const PORT = 9257;
const BASE = `http://localhost:${PORT}`;

async function withServer(fn: () => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  Deno.env.delete("ROOF_SOURCES");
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

// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any };
async function call(method: string, path: string, body?: unknown, H: Record<string, string> = {}): Promise<Res> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...H },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

async function login(phone: string): Promise<Record<string, string>> {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", { phoneNumber: phone, code: stored!.code });
  return { "x-session-id": v.body.sessionId as string };
}

const facet = (lat: number, lng: number) => ({
  pitch: 6,
  points: [
    { lat, lng },
    { lat, lng: lng + 0.000108 },
    { lat: lat + 0.00018, lng: lng + 0.000108 },
    { lat: lat + 0.00018, lng },
  ],
});
const FIRST = {
  address: "4505 Socastee Blvd, Myrtle Beach, SC 29588",
  lat: 33.686,
  lng: -78.9803,
  facets: [facet(33.686, -78.9803)],
  wastePct: 10,
};

Deno.test("REQ-1257 a measurement is saved with a name, read back with it, and renamed by PUT; with no name it reads as its address", async () => {
  await withServer(async () => {
    const H = await login("+15125552571");
    const named = await call("POST", "/roof/measurements", { ...FIRST, name: "  Johnson house — main roof " }, H);
    assertEquals(named.status, 201);
    assertEquals(named.body.name, "Johnson house — main roof");
    const plain = await call("POST", "/roof/measurements", { ...FIRST, address: "1 Ocean Blvd, Myrtle Beach, SC" }, H);
    assertEquals(plain.body.name, "1 Ocean Blvd, Myrtle Beach, SC", "no name → the address");

    const renamed = await call("PUT", `/roof/measurements/${named.body.id}`, { ...FIRST, name: "Johnson — garage" }, H);
    assertEquals(renamed.status, 200);
    assertEquals(renamed.body.name, "Johnson — garage");
    const one = await call("GET", `/roof/measurements/${named.body.id}`, undefined, H);
    assertEquals(one.body.name, "Johnson — garage");

    // a PUT without a name keeps the name it has; "" puts it back to the address
    const kept = await call("PUT", `/roof/measurements/${named.body.id}`, { ...FIRST, wastePct: 12 }, H);
    assertEquals(kept.body.name, "Johnson — garage");
    const cleared = await call("PUT", `/roof/measurements/${named.body.id}`, { ...FIRST, name: "" }, H);
    assertEquals(cleared.body.name, FIRST.address);

    const long = await call("POST", "/roof/measurements", { ...FIRST, name: "x".repeat(121) }, H);
    assertEquals(long.status, 400);
    assertEquals(long.body.code, "name_too_long");
  });
});

Deno.test("REQ-1257 changing the address of a saved measurement updates THAT measurement — one card, same id and first date, the new address and point", async () => {
  await withServer(async () => {
    const H = await login("+15125552572");
    const made = await call("POST", "/roof/measurements", { ...FIRST, name: "Johnson house" }, H);
    const moved = {
      ...FIRST,
      name: "Johnson house",
      address: "4601 Dick Pond Rd, Myrtle Beach, SC 29588",
      lat: 33.69,
      lng: -78.99,
      facets: [facet(33.69, -78.99)],
    };
    const res = await call("PUT", `/roof/measurements/${made.body.id}`, moved, H);
    assertEquals(res.status, 200);
    const list = await call("GET", "/roof/measurements", undefined, H);
    assertEquals(list.body.length, 1, "still one measurement");
    assertEquals(list.body[0].id, made.body.id);
    assertEquals(list.body[0].address, moved.address);
    assertEquals(list.body[0].lat, 33.69);
    assertEquals(list.body[0].createdAt, made.body.createdAt);
    assertEquals(list.body[0].name, "Johnson house");
  });
});

Deno.test("REQ-1257 another account cannot rename or move my measurement (403, as every other roof route answers) and never sees it", async () => {
  await withServer(async () => {
    const A = await login("+15125552573");
    const B = await login("+15125552574");
    const made = await call("POST", "/roof/measurements", { ...FIRST, name: "Mine" }, A);
    const hijack = await call("PUT", `/roof/measurements/${made.body.id}`, { ...FIRST, name: "Theirs" }, B);
    assertEquals(hijack.status, 403);
    assertEquals((await call("GET", `/roof/measurements/${made.body.id}`, undefined, A)).body.name, "Mine");
    assertEquals((await call("GET", "/roof/measurements", undefined, B)).body.length, 0);
  });
});
