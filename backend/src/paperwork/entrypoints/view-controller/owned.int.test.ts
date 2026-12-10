/**
 * REQ-1229 — the views API is the account's own. Found 2026-12-10 (untouched tree and
 * production): /views had no session check on any route — GET /views listed every account's
 * quote views (their ids are the keys to the public quote pages), and anyone could add, change
 * or delete them. Through the booted app: no session → 401 on every route; another account →
 * 404 on everything that is not theirs; the owner still reads their own. (That the /quotes card's
 * opens still count the customer's visit is the browser story's, through the whole app.)
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { Module } from "#danet/core";
import { bootstrapServer } from "#mrg-keystone/danet";
import { PaperworkModule } from "@paperwork/mod-root.ts";
import { UsersModule } from "@users/mod-root.ts";
import { OtpStore } from "@users/domain/data/otp-store/mod.ts";
import { ViewStore } from "@paperwork/domain/data/view-store/mod.ts";
import { resetKv } from "@core/data/kv/mod.ts";

@Module({ imports: [UsersModule, PaperworkModule] })
class TestApp {}

const PORT = 9229;
const J = { "content-type": "application/json" };
const H = (sid: string) => ({ ...J, "x-session-id": sid });

async function call(method: string, path: string, body?: unknown, headers: HeadersInit = J) {
  const r = await fetch(`http://localhost:${PORT}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  // deno-lint-ignore no-explicit-any
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch { /* raw */ }
  return { status: r.status, body: parsed };
}

async function login(phone: string) {
  await call("POST", "/auth/send-otp", { phoneNumber: phone });
  const stored = await new OtpStore().get(phone);
  const v = await call("POST", "/auth/verify-otp", { phoneNumber: phone, code: stored!.code });
  return { sid: v.body.sessionId as string, userId: (v.body.user?.id ?? v.body.userId) as string };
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

Deno.test("REQ-1229 with no session every /views route is a 401, and nothing is written, changed or removed", async () => {
  await withServer(async () => {
    const alex = await login("+15125556291");
    const quote = (await call("POST", "/quotes", { summary: "Mulch beds", lineItems: [], status: "sent" }, H(alex.sid))).body;
    await call("GET", `/quotes/${quote.id}/public`); // the customer opens the link
    const [view] = await new ViewStore().list();
    assertEquals(view.paperworkId, quote.id);

    const tries: [string, string, unknown?][] = [
      ["GET", "/views"],
      ["GET", "/views?paperworkType=quote"],
      ["GET", `/views?paperworkType=quote&paperworkId=${quote.id}`],
      ["GET", `/views/summary/quote/${quote.id}`],
      ["GET", `/views/${view.id}`],
      ["POST", "/views", { paperworkType: "quote", paperworkId: quote.id, viewedAt: "2026-12-10T10:00:00Z" }],
      ["PUT", `/views/${view.id}`, { viewedAt: "2020-01-01T00:00:00Z" }],
      ["DELETE", `/views/${view.id}`],
    ];
    for (const [method, path, body] of tries) {
      const r = await call(method, path, body);
      assertEquals(r.status, 401, `${method} ${path} → ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    const after = await new ViewStore().list();
    assertEquals(after.length, 1, "nothing added or removed");
    assertEquals(after[0].viewedAt, view.viewedAt, "nothing changed");
  });
});

Deno.test("REQ-1229 another account gets nothing of mine — an empty list, and 404 on my document's views, my view, and any write to them", async () => {
  await withServer(async () => {
    const alex = await login("+15125556292");
    const blair = await login("+15125556293");
    const quote = (await call("POST", "/quotes", { summary: "Mulch beds", lineItems: [], status: "sent" }, H(alex.sid))).body;
    await call("GET", `/quotes/${quote.id}/public`);
    // a record from before the stamp existed, on the same quote
    const old = await new ViewStore().create({ paperworkType: "quote", paperworkId: quote.id, viewedAt: "2026-11-01T10:00:00Z" });
    const stamped = (await new ViewStore().list()).find((x: { id: string }) => x.id !== old.id)!;
    assertEquals((stamped as { userId?: string }).userId, alex.userId, "a recorded open carries the document owner's id");

    assertEquals((await call("GET", "/views", undefined, H(blair.sid))).body, []);
    assertEquals((await call("GET", "/views?paperworkType=quote", undefined, H(blair.sid))).body, []);
    for (
      const [method, path, body] of [
        ["GET", `/views?paperworkType=quote&paperworkId=${quote.id}`],
        ["GET", `/views/summary/quote/${quote.id}`],
        ["GET", `/views/${stamped.id}`],
        ["GET", `/views/${old.id}`],
        ["POST", "/views", { paperworkType: "quote", paperworkId: quote.id, viewedAt: "2026-12-10T10:00:00Z" }],
        ["PUT", `/views/${stamped.id}`, { viewedAt: "2020-01-01T00:00:00Z" }],
        ["DELETE", `/views/${old.id}`],
      ] as [string, string, unknown?][]
    ) {
      const r = await call(method, path, body, H(blair.sid));
      assertEquals(r.status, 404, `${method} ${path} → ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);
    }
    assertEquals((await new ViewStore().list()).length, 2, "both of mine are still there");

    // mine: the list, the document's views, the summary — the old record included
    const mine = await call("GET", "/views", undefined, H(alex.sid));
    assertEquals((mine.body as { id: string }[]).map((x) => x.id).sort(), [old.id, stamped.id].sort());
    const summary = await call("GET", `/views/summary/quote/${quote.id}`, undefined, H(alex.sid));
    assertEquals([summary.status, summary.body.stats.total], [200, 2]);
    // a view cannot be moved onto someone else's document
    const blairQuote = (await call("POST", "/quotes", { summary: "Hedges", lineItems: [] }, H(blair.sid))).body;
    const moved = await call("PUT", `/views/${stamped.id}`, { paperworkId: blairQuote.id, viewedAt: "2026-12-09T09:00:00Z" }, H(alex.sid));
    assertEquals(moved.status, 200, JSON.stringify(moved.body));
    assertEquals([moved.body.paperworkId, moved.body.viewedAt], [quote.id, "2026-12-09T09:00:00Z"]);
  });
});
