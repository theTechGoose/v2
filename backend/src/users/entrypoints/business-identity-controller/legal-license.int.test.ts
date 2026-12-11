/**
 * REQ-1254 (REQ-1243 "edit any object") — Settings shows the business's legal name and its
 * license number, and now edits them: PUT /profile/identity takes both, trims them, clears
 * one sent as "", keeps the rest of the identity as it was, and refuses an over-long value
 * whole (400, nothing stored) instead of storing a page of text.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { UsersModule } from "@users/mod-root.ts";
import { FilesModule } from "@files/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [UsersModule, FilesModule] })
class TestApp {}

const PORT = 9254;
const BASE = `http://localhost:${PORT}`;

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

// deno-lint-ignore no-explicit-any
async function put(sid: string, body: unknown): Promise<{ status: number; body: any }> {
  const r = await fetch(`${BASE}/profile/identity`, {
    method: "PUT",
    headers: { "content-type": "application/json", "x-session-id": sid },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
}
// deno-lint-ignore no-explicit-any
async function get(sid: string): Promise<any> {
  return await fetch(`${BASE}/profile/identity`, { headers: { "x-session-id": sid } }).then((r) => r.json());
}

Deno.test("REQ-1254 the legal name and the license number are saved trimmed, edited again later, and the business name beside them is left alone", async () => {
  await withServer(async () => {
    const sid = await login("+15125552541");
    assertEquals((await put(sid, { businessName: "Riley Roofing" })).status, 200);
    const first = await put(sid, { legalName: "  Riley Roofing LLC  ", businessLicense: " SC-RBC-1042 " });
    assertEquals(first.status, 200);
    assertEquals(first.body.legalName, "Riley Roofing LLC");
    assertEquals(first.body.businessLicense, "SC-RBC-1042");

    const edited = await put(sid, { legalName: "Riley Roofing & Gutters LLC", businessLicense: "SC-RBC-2077" });
    assertEquals(edited.status, 200);
    const got = await get(sid);
    assertEquals(got.legalName, "Riley Roofing & Gutters LLC");
    assertEquals(got.businessLicense, "SC-RBC-2077");
    assertEquals(got.businessName, "Riley Roofing", "the business name is untouched");
  });
});

Deno.test("REQ-1254 an emptied box clears the value; one only spaces clears it too", async () => {
  await withServer(async () => {
    const sid = await login("+15125552542");
    await put(sid, { legalName: "Riley Roofing LLC", businessLicense: "SC-RBC-1042" });
    assertEquals((await put(sid, { legalName: "" })).status, 200);
    assertEquals((await put(sid, { businessLicense: "   " })).status, 200);
    const got = await get(sid);
    assertEquals(got.legalName ?? "", "");
    assertEquals(got.businessLicense ?? "", "");
  });
});

Deno.test("REQ-1254 a legal name over 200 characters or a license over 100 is refused whole (400) and the stored values stay", async () => {
  await withServer(async () => {
    const sid = await login("+15125552543");
    await put(sid, { legalName: "Riley Roofing LLC", businessLicense: "SC-RBC-1042" });
    const longName = await put(sid, { legalName: "L".repeat(201) });
    assertEquals(longName.status, 400);
    assertEquals(JSON.stringify(longName.body).includes("settings.legalNameTooLong"), true, JSON.stringify(longName.body));
    const longLicense = await put(sid, { legalName: "Other LLC", businessLicense: "9".repeat(101) });
    assertEquals(longLicense.status, 400);
    assertEquals(JSON.stringify(longLicense.body).includes("settings.licenseTooLong"), true, JSON.stringify(longLicense.body));
    const got = await get(sid);
    assertEquals(got.legalName, "Riley Roofing LLC");
    assertEquals(got.businessLicense, "SC-RBC-1042");
  });
});

Deno.test("REQ-1254 each account edits only its own: B's save never touches A's legal name", async () => {
  await withServer(async () => {
    const a = await login("+15125552544");
    const b = await login("+15125552545");
    await put(a, { legalName: "Alpha Roofing LLC" });
    await put(b, { legalName: "Bravo Lawn LLC" });
    assertEquals((await get(a)).legalName, "Alpha Roofing LLC");
    assertEquals((await get(b)).legalName, "Bravo Lawn LLC");
  });
});
