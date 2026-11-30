/**
 * REQ-1181 / REQ-1179 / REQ-1182 — the demo account over HTTP, in process on an in-memory KV,
 * through the SAME composed router the deploy runs: the demo address asks for a code and is told it
 * is the demo (nothing mailed); the fixed code signs it in — the first time makes and fills the
 * account; a wrong code and any other address are refused; the account says it is a demo; its
 * owner resets it; nobody else's account can be reset or says demo.
 */
import "#reflect-metadata";
import { assert, assertEquals } from "#std/assert";
import { DanetApplication, Module } from "#danet/core";
import { UsersModule } from "@users/mod-root.ts";
import { DemoAccountModule } from "@demo-account/mod-root.ts";
import { resetKv } from "@core/data/kv/mod.ts";
import { isDemoAccount } from "@core/data/demo-account/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { SendEmailOtp } from "@users/domain/coordinators/send-email-otp/mod.ts";
import { composeRouter } from "../../../../../compose-router.ts";

@Module({ imports: [UsersModule, DemoAccountModule] })
class TestApp {}
/** a free port, so parallel worktrees running this file never collide */
const PORT = (() => {
  const l = Deno.listen({ port: 0, hostname: "127.0.0.1" });
  const p = (l.addr as Deno.NetAddr).port;
  l.close();
  return p;
})();
// deno-lint-ignore no-explicit-any
type Res = { status: number; body: any; cookie: string | null };
type Call = (
  method: string,
  path: string,
  body?: unknown,
  headers?: HeadersInit,
) => Promise<Res>;

async function withServer(fn: (call: Call, mails: string[]) => Promise<void>) {
  Deno.env.set("KV_PATH", ":memory:");
  await resetKv();
  const app = new DanetApplication();
  await app.init(TestApp);
  const mails: string[] = [];
  app.get(SendEmailOtp).email = {
    send: (
      input,
    ) => (mails.push(input.to), Promise.resolve({ ok: true, messageId: "m" })),
  };
  const hono = (app as unknown as {
    app: { fetch: (r: Request) => Response | Promise<Response> };
  }).app;
  const handler = composeRouter({
    backendFetch: (r) => hono.fetch(r),
    frontendFetch: () => new Response("not here", { status: 404 }),
  });
  const ac = new AbortController();
  const srv = Deno.serve(
    { port: PORT, signal: ac.signal, onListen: () => {} },
    handler,
  );
  const call: Call = async (method, path, body, headers = {}) => {
    const r = await fetch(`http://localhost:${PORT}${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch { /* raw */ }
    return {
      status: r.status,
      body: parsed,
      cookie: r.headers.get("set-cookie"),
    };
  };
  try {
    await fn(call, mails);
  } finally {
    ac.abort();
    await srv.finished;
    await app.close();
    await resetKv();
  }
}
const H = (sessionId: string) => ({ "x-session-id": sessionId });
const EMAIL = "hello@documonster.com";

Deno.test({
  name:
    "REQ-1181 the demo address asks for a code: nothing is mailed, the answer says it is the demo and that its code has four digits",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call, mails) => {
      const sent = await call("POST", "/api/auth/send-email-otp", {
        email: EMAIL,
        language: "en",
      });
      assertEquals([sent.status, sent.body], [200, {
        sent: true,
        demo: true,
        codeLength: 4,
      }]);
      assertEquals(mails, []);
      const other = await call("POST", "/api/auth/send-email-otp", {
        email: "tom@example.test",
        language: "en",
      });
      assertEquals([other.status, other.body], [200, { sent: true }]);
      assertEquals(mails, ["tom@example.test"]);
    }),
});

Deno.test({
  name:
    "REQ-1181 hello@documonster.com + 1984 signs in: the first time makes the demo account and fills it; the next time it is the same account",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const first = await call("POST", "/api/demo-account/sign-in", {
        email: " Hello@DocuMonster.com ",
        code: "1984",
      });
      assertEquals(first.status, 200);
      assertEquals(
        [first.body.ok, first.body.isNewUser, first.body.redirectTo],
        [true, false, "/dashboard"],
      );
      assert(
        first.cookie?.startsWith("pm_session="),
        "the session cookie is set",
      );
      const userId = first.body.userId as string;
      assertEquals(await isDemoAccount(userId), true);
      assertEquals(
        (await new SessionStore().get(first.body.sessionId))?.userId,
        userId,
      );
      assertEquals(
        (await new CustomerStore().listByUser(userId)).length,
        15,
        "the account is filled",
      );
      const user = await new UserStore().get(userId);
      assertEquals([user.email, user.name, user.phoneNumber], [
        EMAIL,
        "Professor X",
        "",
      ]);

      const again = await call("POST", "/api/demo-account/sign-in", {
        email: EMAIL,
        code: "1984",
      });
      assertEquals([again.status, again.body.userId], [200, userId]);
      assertEquals(
        (await new CustomerStore().listByUser(userId)).length,
        15,
        "signing in again does not fill it twice",
      );
      // the signed-in pages work on that session
      const me = await call(
        "GET",
        "/api/me",
        undefined,
        H(again.body.sessionId),
      );
      assertEquals([me.status, me.body.email], [200, EMAIL]);
    }),
});

Deno.test({
  name:
    "REQ-1181 a wrong code, the product's own six-digit codes, and any other address are refused — and nothing is made",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      for (const code of ["1985", "0000", "000000", "198400", ""]) {
        const r = await call("POST", "/api/demo-account/sign-in", {
          email: EMAIL,
          code,
        });
        assertEquals([r.status, r.body, r.cookie], [401, {
          ok: false,
          error: "invalid_code",
        }, null], `code ${JSON.stringify(code)}`);
      }
      for (
        const email of [
          "admin@documonster.com",
          "tom@example.test",
          "",
          "not-an-email",
        ]
      ) {
        const r = await call("POST", "/api/demo-account/sign-in", {
          email,
          code: "1984",
        });
        assertEquals([r.status, r.body], [401, {
          ok: false,
          error: "invalid_code",
        }], `email ${JSON.stringify(email)}`);
      }
      assertEquals(
        await new UserStore().findByEmail(EMAIL),
        null,
        "no account was made by a refused sign-in",
      );
      // the ordinary email sign-in never takes the demo code
      const ordinary = await call("POST", "/api/auth/verify-email-otp", {
        email: EMAIL,
        code: "1984",
      });
      assert(
        ordinary.status >= 400,
        "the six-digit sign-in refuses a four-digit code",
      );
    }),
});

Deno.test({
  name:
    "REQ-1181 a real account on the demo address is not opened by the demo code",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const real = await new UserStore().create({
        email: EMAIL,
        name: "A real person",
      });
      const r = await call("POST", "/api/demo-account/sign-in", {
        email: EMAIL,
        code: "1984",
      });
      assertEquals([r.status, r.body, r.cookie], [409, {
        ok: false,
        error: "account_in_use",
      }, null]);
      assertEquals(await isDemoAccount(real.id), false);
    }),
});

Deno.test({
  name:
    "REQ-1182 / REQ-1179 the account says it is a demo, and its owner resets it: what a demo added is gone, the original is back, the session stays",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const signed = await call("POST", "/api/demo-account/sign-in", {
        email: EMAIL,
        code: "1984",
      });
      const h = H(signed.body.sessionId);
      const userId = signed.body.userId as string;
      const status = await call(
        "GET",
        "/api/demo-account/status",
        undefined,
        h,
      );
      assertEquals([status.status, status.body.demo, status.body.seeds], [
        200,
        true,
        1,
      ]);

      await new CustomerStore().create(userId, { name: "Deadpool" });
      assertEquals((await new CustomerStore().listByUser(userId)).length, 16);
      const reset = await call("POST", "/api/demo-account/reset", {}, h);
      assertEquals([
        reset.status,
        reset.body.ok,
        reset.body.customers,
        reset.body.seeds,
      ], [200, true, 15, 2]);
      const names = (await new CustomerStore().listByUser(userId)).map((c) =>
        c.name
      );
      assertEquals([
        names.length,
        names.includes("Deadpool"),
        names.includes("Wolverine"),
      ], [15, false, true]);
      const me = await call("GET", "/api/me", undefined, h);
      assertEquals(me.status, 200, "still signed in after the reset");
    }),
});

Deno.test({
  name:
    "REQ-1182 / REQ-1179 an ordinary account is not a demo and cannot be reset through the demo's door; no session, no answer",
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withServer(async (call) => {
      const user = await new UserStore().create({
        email: "tom@example.test",
        name: "Tom",
      });
      const session = await new SessionStore().create(user.id);
      const customer = await new CustomerStore().create(user.id, {
        name: "A real customer",
      });
      const status = await call(
        "GET",
        "/api/demo-account/status",
        undefined,
        H(session.id),
      );
      assertEquals([status.status, status.body], [200, { demo: false }]);
      const reset = await call(
        "POST",
        "/api/demo-account/reset",
        {},
        H(session.id),
      );
      assertEquals([reset.status, reset.body], [409, {
        ok: false,
        error: "not_a_demo_account",
      }]);
      assertEquals(
        (await new CustomerStore().getOwned(customer.id, user.id)).name,
        "A real customer",
      );
      assertEquals((await call("GET", "/api/demo-account/status")).status, 401);
      assertEquals(
        (await call("POST", "/api/demo-account/reset", {})).status,
        401,
      );
    }),
});
