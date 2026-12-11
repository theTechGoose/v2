/**
 * REQ-1255 (REQ-1243 "edit any object") — an "other payment link" is edited in place: the list
 * is saved through the same PUT /profile/identity the card already uses, with the edited link
 * keeping its id, its place in the list and its on/off; the other links and the payment
 * methods beside them are untouched; an edit that breaks the "Add link" rules (no name, a
 * name over 40, an http:// link) is refused whole and the stored list stays as it was.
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

const PORT = 9255;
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

const venmo = { enabled: true, handle: "@riley-roofing" };

async function seed(sid: string) {
  const r = await put(sid, {
    acceptedPaymentMethods: {
      venmo,
      links: [
        { name: "Extra Pay", url: "https://extrapay.example/riley" },
        { name: "Bank portal", url: "https://bank.example/pay/riley", enabled: false },
      ],
    },
  });
  assertEquals(r.status, 200);
  return r.body.acceptedPaymentMethods.links as Array<{ id: string; name: string; url: string; enabled: boolean }>;
}

Deno.test("REQ-1255 editing a payment link keeps its id, its place and its on/off; the other link and Venmo are untouched", async () => {
  await withServer(async () => {
    const sid = await login("+15125552551");
    const [a, b] = await seed(sid);
    const res = await put(sid, {
      acceptedPaymentMethods: {
        venmo,
        links: [a, { ...b, name: "First Bank portal", url: "https://firstbank.example/pay/riley" }],
      },
    });
    assertEquals(res.status, 200);
    const links = (await get(sid)).acceptedPaymentMethods.links;
    assertEquals(links.map((l: { id: string }) => l.id), [a.id, b.id], "same ids, same order");
    assertEquals(links[1].name, "First Bank portal");
    assertEquals(links[1].url, "https://firstbank.example/pay/riley");
    assertEquals(links[1].enabled, false, "its on/off is kept");
    assertEquals(links[0], a, "the other link is untouched");
    assertEquals((await get(sid)).acceptedPaymentMethods.venmo, venmo);
  });
});

Deno.test("REQ-1255 an edit that breaks the Add-link rules is refused whole and the stored list stays", async () => {
  await withServer(async () => {
    const sid = await login("+15125552552");
    const [a, b] = await seed(sid);
    for (
      const [bad, code] of [
        [{ ...a, url: "http://extrapay.example/riley" }, "pay_link_url_not_https"],
        [{ ...a, name: "   " }, "pay_link_name_missing"],
        [{ ...a, name: "N".repeat(41) }, "pay_link_name_too_long"],
        [{ ...a, url: "not a link" }, "pay_link_url_invalid"],
      ] as const
    ) {
      const res = await put(sid, { acceptedPaymentMethods: { venmo, links: [bad, b] } });
      assertEquals(res.status, 400, JSON.stringify(res.body));
      assertEquals(res.body.error, code);
      assertEquals(res.body.index, 0);
    }
    assertEquals((await get(sid)).acceptedPaymentMethods.links, [a, b]);
  });
});
