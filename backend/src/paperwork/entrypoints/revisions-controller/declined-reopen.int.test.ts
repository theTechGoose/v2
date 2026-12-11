/**
 * REQ-1276 — over HTTP: a declined quote is revised and published — it is on
 * offer again (status sent, the next version), the customer's decline stays
 * on file (the quote's `declines`, and the filed version), and the customer
 * can answer the new version. A quote that was not declined publishes as
 * before; another account can do none of it.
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

const PORT = 9291;
const BASE = `http://localhost:${PORT}`;
const json = { "content-type": "application/json" };
async function drain(res: Response) {
  await res.body?.cancel();
}
async function login(phone: string): Promise<string> {
  await drain(
    await fetch(`${BASE}/auth/send-otp`, {
      method: "POST",
      headers: json,
      body: JSON.stringify({ phoneNumber: phone }),
    }),
  );
  const stored = await new OtpStore().get(phone);
  const v = await fetch(`${BASE}/auth/verify-otp`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ phoneNumber: phone, code: stored!.code }),
  }).then((r) => r.json());
  await drain(
    await fetch(`${BASE}/me`, {
      method: "PUT",
      headers: { ...json, "x-session-id": v.sessionId },
      body: JSON.stringify({ name: "Rafa Castro" }),
    }),
  );
  return v.sessionId;
}
const auth = (sid: string) => ({ ...json, "x-session-id": sid });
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
const call = (
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
) =>
  fetch(`${BASE}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
const line = (price: number) => ({
  description: "Shingles",
  quantity: 1,
  unit: "job",
  price,
});
/** a sent $1,000 quote for a new customer */
async function sentQuote(sid: string) {
  const c = await call("POST", "/customers", auth(sid), {
    name: "Ann Lee",
    address: "1 Main St",
  }).then((r) => r.json());
  const q = await call("POST", "/quotes", auth(sid), {
    summary: "Roof replacement",
    customerId: c.id,
    lineItems: [line(100000)],
    estimatedTotal: 100000,
  }).then((r) => r.json());
  await drain(await call("PUT", `/quotes/${q.id}`, auth(sid), { status: "sent" }));
  return q.id as string;
}

Deno.test("REQ-1276: a declined quote is revised and published — on offer again as the next version, the decline kept on file, and the customer can answer it", async () => {
  await withServer(async () => {
    const sid = await login("+15125556401");
    const id = await sentQuote(sid);

    // the customer declines (no session — their link)
    const declined = await call("POST", `/quotes/${id}/decline`, json, {
      reason: "price",
      note: "Too high for us",
      name: "Ann Lee",
    });
    assertEquals(declined.status, 200);
    await drain(declined);
    const lost = await call("GET", `/quotes/${id}`, auth(sid)).then((r) => r.json());
    assertEquals(lost.status, "lost");
    assertEquals(lost.declineReason, "price");
    const lostAt = lost.lostAt;
    assert(lostAt, "the decline is stamped");

    // the owner lowers the price: it waits as the next version, the quote is still declined
    const edit = await call("PUT", `/quotes/${id}`, auth(sid), {
      lineItems: [line(80000)],
      estimatedTotal: 80000,
    });
    assertEquals(edit.status, 200, "a declined quote takes an edit");
    const waiting = await edit.json();
    assertEquals(waiting.pendingRevision?.estimatedTotal, 80000);
    assertEquals(waiting.status, "lost", "nothing reopens until it is published");
    assertEquals(waiting.estimatedTotal, 100000);

    // publish → on offer again
    const pub = await call("POST", `/quotes/${id}/publish`, auth(sid), {});
    assertEquals(pub.status, 200);
    const live = await pub.json();
    assertEquals(live.status, "sent", "the quote is on offer again");
    assertEquals(live.version, 2);
    assertEquals(live.estimatedTotal, 80000);
    assertEquals(live.id, id, "the same quote");
    for (const k of ["lostAt", "declineReason", "declineNote", "declinedName"]) {
      assertEquals(k in live, false, `${k} is off the live quote`);
    }
    assertEquals(live.declines, [{
      at: lostAt,
      reason: "price",
      note: "Too high for us",
      name: "Ann Lee",
      version: 1,
    }], "the customer's answer stays on file, against Version 1");

    // read back, and the filed Version 1 is the declined one
    const again = await call("GET", `/quotes/${id}`, auth(sid)).then((r) => r.json());
    assertEquals([again.status, again.version, again.declines?.length], ["sent", 2, 1]);
    const versions = await call("GET", `/quotes/${id}/versions`, auth(sid)).then((r) => r.json());
    const v1 = versions.find((v: { version: number }) => v.version === 1);
    assertEquals(v1?.content?.status, "lost", "Version 1 is filed as declined");
    assertEquals(v1?.content?.estimatedTotal, 100000);

    // the customer can answer the new version: it is not refused as declined
    const accept = await call("POST", `/quotes/${id}/accept`, json, { name: "Ann Lee" });
    const answer = await accept.json().catch(() => ({}));
    assert(
      answer.reason !== "declined",
      `the new version is not refused as declined (${accept.status} ${JSON.stringify(answer)})`,
    );

    // and may decline it too — recorded on its own
    if (answer.ok !== true) {
      const second = await call("POST", `/quotes/${id}/decline`, json, { reason: "timing" });
      assertEquals(second.status, 200);
      await drain(second);
      const twice = await call("GET", `/quotes/${id}`, auth(sid)).then((r) => r.json());
      assertEquals([twice.status, twice.declineReason, twice.declines?.length], ["lost", "timing", 1]);
    }
  });
});

Deno.test("REQ-1276: a quote that was not declined publishes as before — sent, with no declines; another account can neither edit nor publish a declined one", async () => {
  await withServer(async () => {
    const sid = await login("+15125556402");
    const id = await sentQuote(sid);
    await drain(await call("PUT", `/quotes/${id}`, auth(sid), {
      lineItems: [line(90000)],
      estimatedTotal: 90000,
    }));
    const live = await call("POST", `/quotes/${id}/publish`, auth(sid), {}).then((r) => r.json());
    assertEquals([live.status, live.version, "declines" in live], ["sent", 2, false]);

    // a declined quote of this account, and a stranger
    const mine = await sentQuote(sid);
    await drain(await call("POST", `/quotes/${mine}/decline`, json, { reason: "price" }));
    await drain(await call("PUT", `/quotes/${mine}`, auth(sid), {
      lineItems: [line(70000)],
      estimatedTotal: 70000,
    }));
    const other = await login("+15125556403");
    const edit = await call("PUT", `/quotes/${mine}`, auth(other), { estimatedTotal: 1 });
    assert(edit.status === 403 || edit.status === 404, `a stranger's edit is refused (${edit.status})`);
    await drain(edit);
    const pub = await call("POST", `/quotes/${mine}/publish`, auth(other), {});
    assert(pub.status === 403 || pub.status === 404, `a stranger's publish is refused (${pub.status})`);
    await drain(pub);
    const still = await call("GET", `/quotes/${mine}`, auth(sid)).then((r) => r.json());
    assertEquals([still.status, still.version ?? 1, still.pendingRevision?.estimatedTotal], ["lost", 1, 70000]);
  });
});
