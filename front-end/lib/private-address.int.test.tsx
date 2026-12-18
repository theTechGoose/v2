import { assert, assertEquals } from "@std/assert";
import { App } from "fresh";
import type { PageProps } from "fresh";
import type { FunctionComponent } from "preact";
import type { State } from "../utils.ts";
import * as appShell from "../routes/_app.tsx";
import * as verify from "../routes/verify.tsx";
import * as verifyInternal from "../routes/verify-internal.tsx";

/**
 * REQ-1291 — found 2026-12-18 while proving REQ-1290 on production: the code page's address held
 * the person's phone as text, and every tracker sends the page's address. The served half: the
 * script that takes the value out of the address is the first thing in the page's head, and the
 * code pages answer a load WITHOUT the value from the cookie that script kept — so a reload, the
 * language toggle and Back still show the page.
 */
type Fetch = (req: Request) => Response | Promise<Response>;
const g = globalThis as { __backendFetch?: Fetch };
type Page = FunctionComponent<PageProps<unknown, State>>;

async function get(
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string; location: string | null }> {
  const prev = g.__backendFetch;
  g.__backendFetch = () =>
    new Response(JSON.stringify({ name: "Unauthorized" }), { status: 401 });
  try {
    const app = new App<State>()
      .appWrapper(appShell.default as unknown as Page)
      .route("/verify", {
        handler: verify.handler,
        component: verify.default as Page,
      })
      .route("/verify-internal", {
        component: verifyInternal.default as unknown as Page,
      });
    const res = await app.handler()(
      new Request(`http://app${path}`, { headers }),
    );
    return {
      status: res.status,
      body: await res.text(),
      location: res.headers.get("location"),
    };
  } finally {
    g.__backendFetch = prev;
  }
}

Deno.test("REQ-1291 the code page is served with the address script first in its head — before the page's context and every tag", async () => {
  const { status, body } = await get(
    "/verify?phone=%2B15125550143&lang=en&px=lead",
  );
  assertEquals(status, 200);
  const at = body.indexOf('"/verify":["phone","pm_vp"]');
  assert(at > 0, "the address script is on the page");
  assert(at < body.indexOf("page_area"), "before the page's context");
  assert(at < body.indexOf("window.__pmVid=v;"), "before the browser's id");
  assert(at < body.indexOf("data-gtm="), "before Tag Manager");
  assert(at < body.indexOf("fbq('init'"), "before the Meta Pixel");
  assert(at < body.indexOf("gtag('config'"), "before Google Analytics");
  assert(body.includes("(512) 555-0143"), "the page shows the number");
});

Deno.test("REQ-1291 the code page loaded without the phone answers from the kept cookie — the same page, the same number; with neither it sends the person back to the start", async () => {
  const held = await get("/verify?lang=en&px=lead", {
    cookie: "pm_lang=en; pm_vp=%2B15125550143",
  });
  assertEquals(held.status, 200);
  assert(held.body.includes("(512) 555-0143"), "the kept number is shown");
  // the phone in the address wins over an older kept one
  const both = await get("/verify?phone=%2B15125550199&lang=en", {
    cookie: "pm_vp=%2B15125550143",
  });
  assert(both.body.includes("(512) 555-0199"));
  assert(!both.body.includes("(512) 555-0143"));
  const none = await get("/verify?lang=en");
  assertEquals([none.status, none.location], [302, "/"]);
  // another page's kept value is not this page's
  const other = await get("/verify?lang=en", {
    cookie: "pm_ve=hello%40documonster.example",
  });
  assertEquals([other.status, other.location], [302, "/"]);
});

Deno.test("REQ-1291 the team's code page: the same script, and a load without the e-mail answers from its own kept cookie", async () => {
  const first = await get(
    "/verify-internal?email=hello%40documonster.example",
  );
  assertEquals(first.status, 200);
  assert(first.body.includes('"/verify-internal":["email","pm_ve"]'));
  assert(first.body.includes("hello@documonster.example"));
  const held = await get("/verify-internal", {
    cookie: "pm_ve=hello%40documonster.example",
  });
  assertEquals(held.status, 200);
  assert(held.body.includes("hello@documonster.example"));
  const none = await get("/verify-internal");
  assertEquals([none.status, none.location], [302, "/login-internal"]);
});
