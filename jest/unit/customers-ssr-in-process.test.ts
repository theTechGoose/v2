/**
 * REQ-1240 REVISION (2026-12-15) — on production, Customers opens the first
 * customer's page and a customer's page is titled with her name.
 *
 * Found on production with the demo account: `/customers` answered 200 with
 * the "New customer — Add a customer, or pick one from the list" view, three
 * times out of three, while the left bar listed 15 customers and the browser's
 * own `GET /api/clients/first` answered 200 with an id; and a customer's page
 * was titled "Customers · DocuMonster".
 *
 * Root cause: both routes read on the page server through the HTTP client
 * (`clientsClient.…({ sessionId })` → `BACKEND_URL`, which is only set by the
 * dev server). On Deno Deploy the API is reached in process
 * (`globalThis.__backendFetch`, lib/backend-fetch.ts); the HTTP read fails
 * there and both routes swallowed the failure.
 */
import * as fs from "fs";
import * as path from "path";
import { customerName, firstCustomer } from "../../front-end/lib/customers-ssr";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

type G = { __backendFetch?: (req: Request) => Response | Promise<Response>; fetch: typeof fetch };
const g = globalThis as unknown as G;
const realFetch = g.fetch;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** production: the API answers in process, and nothing answers over HTTP */
function production(answer: (req: Request) => Response | Promise<Response>): Request[] {
  const seen: Request[] = [];
  g.__backendFetch = (req) => {
    seen.push(req);
    return answer(req);
  };
  g.fetch = (() => Promise.reject(new TypeError("connection refused"))) as unknown as typeof fetch;
  return seen;
}

afterEach(() => {
  delete g.__backendFetch;
  g.fetch = realFetch;
});

describe("REQ-1240 REVISION the first customer, read on the page server", () => {
  test("in process, with the session: the customer to open", async () => {
    const seen = production(() => json({ id: "c1" }));
    expect(await firstCustomer("s1")).toEqual({ id: "c1" });
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0].url).pathname).toBe("/clients/first");
    expect(seen[0].headers.get("x-session-id")).toBe("s1");
    expect(seen[0].method).toBe("GET");
  });

  test("an account with no customer: id null (the empty state), not a failed read", async () => {
    production(() => json({ id: null }));
    expect(await firstCustomer("s1")).toEqual({ id: null });
  });

  test("a read that fails is null — the route draws the home, never a broken redirect", async () => {
    production(() => json({ message: "nope" }, 500));
    expect(await firstCustomer("s1")).toBeNull();
    production(() => {
      throw new Error("boom");
    });
    expect(await firstCustomer("s1")).toBeNull();
    production(() => json({ id: 7 }));
    expect(await firstCustomer("s1")).toBeNull();
  });

  test("no session, no read", async () => {
    const seen = production(() => json({ id: "c1" }));
    expect(await firstCustomer(undefined)).toBeNull();
    expect(seen).toHaveLength(0);
  });
});

describe("REQ-1240 REVISION a customer's name for her page's title", () => {
  test("in process, by id", async () => {
    const seen = production(() => json({ id: "c 1", name: "Ana Torres" }));
    expect(await customerName("c 1", "s1")).toBe("Ana Torres");
    expect(new URL(seen[0].url).pathname).toBe("/customers/c%201");
    expect(seen[0].headers.get("x-session-id")).toBe("s1");
  });

  test("not hers, gone, or unreadable: no name (the page keeps its general title)", async () => {
    production(() => json({ message: "not found" }, 404));
    expect(await customerName("x", "s1")).toBe("");
    production(() => {
      throw new Error("boom");
    });
    expect(await customerName("x", "s1")).toBe("");
    production(() => json({ id: "x" }));
    expect(await customerName("x", "s1")).toBe("");
    expect(await customerName("x", undefined)).toBe("");
  });
});

describe("REQ-1240 REVISION the routes read through it", () => {
  const home = read("front-end/routes/clients/index.tsx");
  const page = read("front-end/routes/customers/[id].tsx");

  test("/customers asks for the first customer in process", () => {
    expect(home).toMatch(/await firstCustomer\(getSessionId\(ctx\.req\)\)/);
    expect(home).not.toContain("clientsClient");
  });

  test("/customers/<id> asks for the name in process", () => {
    expect(page).toMatch(/await customerName\(id, getSessionId\(ctx\.req\)\)/);
    expect(page).not.toContain("clientsClient");
  });

  test("no route of the customers pages reads over HTTP on the server", () => {
    for (const src of [home, page]) expect(src).not.toMatch(/sessionId:\s*getSessionId/);
  });
});
