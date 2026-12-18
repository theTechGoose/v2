import { assertEquals } from "@std/assert";
import { claimRegistration } from "./pixel-registration.ts";
import { REGISTRATION_AT_DASHBOARD_SINCE } from "../../shared/meta-pixel/pixel.ts";

/**
 * REQ-1274 — "the biggest thing is register complete that happens when the user lands on the
 * dashboard": what the dashboard's gate asks on a landing. The backend (POST /me/registration,
 * in process) says whether THIS landing is the account's registration; the gate only spares it
 * the question for an account /me already shows is not due, and hands it what the browser said
 * of itself. REQ-229's rule stands: a backend that does not answer, or says no, is no event.
 */
type Fetch = (req: Request) => Response | Promise<Response>;
const g = globalThis as { __backendFetch?: Fetch };

async function withBackend<T>(
  answer: (req: Request) => Response,
  run: (seen: Request[]) => Promise<T>,
): Promise<T> {
  const seen: Request[] = [];
  const prev = g.__backendFetch;
  g.__backendFetch = (req) => {
    seen.push(req.clone());
    return answer(req);
  };
  try {
    return await run(seen);
  } finally {
    g.__backendFetch = prev;
  }
}

const page = (cookie = "pm_session=sess_1") =>
  new Request("http://app/dashboard?welcome=back", {
    headers: { cookie, "user-agent": "Story/1.0" },
  });

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const madeAfter = new Date(
  Date.parse(REGISTRATION_AT_DASHBOARD_SINCE) + 3_600_000,
).toISOString();
const fresh = { id: "u_1", createdAt: madeAfter };

Deno.test("REQ-1274 claimRegistration — a new account's landing the backend says is its registration: CompleteRegistration keyed by the account, asked with the session and what the browser said of itself", async () => {
  await withBackend(
    () => json({ eventId: "reg:u_1" }),
    async (seen) => {
      const ev = await claimRegistration(
        page(
          "pm_session=sess_1; _fbp=fb.1.1765490000000.123456789; _fbc=fb.1.1765490000000.AbCd",
        ),
        fresh,
        "203.0.113.7",
      );
      assertEquals(ev, {
        name: "CompleteRegistration",
        eventId: "reg:u_1",
        params: { status: true },
      });
      assertEquals(seen.length, 1);
      assertEquals(seen[0].method, "POST");
      assertEquals(new URL(seen[0].url).pathname, "/me/registration");
      assertEquals(seen[0].headers.get("x-session-id"), "sess_1");
      assertEquals(await seen[0].json(), {
        sourceUrl: "http://app/dashboard?welcome=back",
        userAgent: "Story/1.0",
        clientIp: "203.0.113.7",
        fbp: "fb.1.1765490000000.123456789",
        fbc: "fb.1.1765490000000.AbCd",
      });
    },
  );
});

Deno.test("REQ-1274 claimRegistration — the backend says no (counted already, staff, a staff member acting as the person): no event", async () => {
  await withBackend(
    () => json({ eventId: null }),
    async (seen) => {
      assertEquals(await claimRegistration(page(), fresh), null);
      assertEquals(
        seen.length,
        1,
        "it was asked: an impersonation is the session's, only the backend knows",
      );
    },
  );
  // an id that is not this account's is not this account's registration
  await withBackend(
    () => json({ eventId: "reg:someone_else" }),
    async () => assertEquals(await claimRegistration(page(), fresh), null),
  );
});

Deno.test("REQ-1274 claimRegistration — an account /me shows is not due is never asked about: counted, made before the rule began, staff, an editor acting in someone else's account", async () => {
  await withBackend(
    () => json({ eventId: "reg:u_1" }),
    async (seen) => {
      assertEquals(
        await claimRegistration(page(), {
          ...fresh,
          registrationReportedAt: madeAfter,
        }),
        null,
      );
      assertEquals(
        await claimRegistration(page(), {
          id: "u_1",
          createdAt: "2026-06-01T00:00:00.000Z",
        }),
        null,
      );
      assertEquals(
        await claimRegistration(page(), { ...fresh, superAdmin: true }),
        null,
      );
      assertEquals(
        await claimRegistration(page(), {
          ...fresh,
          actor: { id: "editor_1" },
        }),
        null,
      );
      // the front-end's stand-in user (createdAt 0) and an account with no date at all
      assertEquals(
        await claimRegistration(page(), { id: "dev", createdAt: 0 }),
        null,
      );
      assertEquals(await claimRegistration(page(), { id: "u_1" }), null);
      assertEquals(seen.length, 0, "no backend call for any of them");
    },
  );
});

Deno.test("REQ-1274 claimRegistration — fails closed: the backend errors, or there is no session cookie", async () => {
  await withBackend(
    () => json({ name: "Boom" }, 500),
    async () => assertEquals(await claimRegistration(page(), fresh), null),
  );
  await withBackend(
    () => {
      throw new Error("down");
    },
    async () => assertEquals(await claimRegistration(page(), fresh), null),
  );
  await withBackend(
    () => json({ eventId: "reg:u_1" }),
    async (seen) => {
      assertEquals(
        await claimRegistration(new Request("http://app/dashboard"), fresh),
        null,
      );
      assertEquals(seen.length, 0, "no session, no backend call");
    },
  );
});

Deno.test("REQ-1274 claimRegistration — the assistant's ask: only once setup is behind the account; mid-setup nothing is asked of the backend, and the question is put only for an account that may be due", async () => {
  await withBackend(
    () => json({ eventId: "reg:u_1" }),
    async (seen) => {
      let asked = 0;
      const midSetup = () => {
        asked++;
        return Promise.resolve(false);
      };
      assertEquals(await claimRegistration(page(), fresh, "", midSetup), null);
      assertEquals([asked, seen.length], [1, 0], "mid-setup: no claim");

      const past = () => {
        asked++;
        return Promise.resolve(true);
      };
      assertEquals(
        (await claimRegistration(page(), fresh, "", past))?.eventId,
        "reg:u_1",
      );
      assertEquals([asked, seen.length], [2, 1], "setup behind it: the claim");

      // an account that is not due is never even asked whether setup is behind it
      assertEquals(
        await claimRegistration(
          page(),
          { ...fresh, registrationReportedAt: madeAfter },
          "",
          past,
        ),
        null,
      );
      assertEquals([asked, seen.length], [2, 1]);
      // a setup check that fails is not a registration
      assertEquals(
        await claimRegistration(
          page(),
          fresh,
          "",
          () => Promise.reject(new Error("down")),
        ),
        null,
      );
      assertEquals(seen.length, 1);
    },
  );
});

Deno.test("REQ-1274 claimRegistration — a form posted to the page is not a landing", async () => {
  await withBackend(
    () => json({ eventId: "reg:u_1" }),
    async (seen) => {
      const post = new Request("http://app/dashboard", {
        method: "POST",
        headers: { cookie: "pm_session=sess_1" },
      });
      assertEquals(await claimRegistration(post, fresh), null);
      assertEquals(seen.length, 0);
    },
  );
});

Deno.test("REQ-1274 claimRegistration — only a page the person is LOOKING at is a landing: a script's fetch of the address, or a frame showing it, asks nothing (the event would be stamped and never fired)", async () => {
  await withBackend(
    () => json({ eventId: "reg:u_1" }),
    async (seen) => {
      const as = (dest: string) =>
        new Request("http://app/dashboard", {
          headers: { cookie: "pm_session=sess_1", "sec-fetch-dest": dest },
        });
      assertEquals(await claimRegistration(as("empty"), fresh), null);
      assertEquals(await claimRegistration(as("iframe"), fresh), null);
      assertEquals(seen.length, 0, "the backend was never asked");
      // the browser's own navigation is the landing
      assertEquals(
        (await claimRegistration(as("document"), fresh))?.eventId,
        "reg:u_1",
      );
      assertEquals(seen.length, 1);
    },
  );
});

/**
 * REQ-1290 — Raphael, 2026-12-18: "why would we do this and not send the real phone number when
 * we get it?" … "okay do that." The registration's browser event names its person the way the
 * server's copy does (backend AccountConversions): the account's phone, e-mail and name as
 * SHA-256 hashes — and a seeded placeholder name is not a name.
 */
async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(buf)).map((b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

Deno.test("REQ-1290 claimRegistration — the registration carries who the account is, as hashes: the phone, the e-mail, the first and last name; a placeholder name is left out; an account with none of them is the event as before", async () => {
  await withBackend(
    () => json({ eventId: "reg:u_1" }),
    async () => {
      const ev = await claimRegistration(page(), {
        ...fresh,
        phoneNumber: "+15125550143",
        email: " Marta@RuizRemodeling.example ",
        name: "Marta Elena Ruiz",
      });
      assertEquals(ev, {
        name: "CompleteRegistration",
        eventId: "reg:u_1",
        params: { status: true },
        who: {
          em: await sha("marta@ruizremodeling.example"),
          ph: await sha("15125550143"),
          fn: await sha("marta"),
          ln: await sha("ruiz"),
        },
      });
      const seeded = await claimRegistration(page(), {
        ...fresh,
        phoneNumber: "+15125550143",
        name: "New user",
      });
      assertEquals(seeded?.who, { ph: await sha("15125550143") });
      const bare = await claimRegistration(page(), fresh);
      assertEquals(bare, {
        name: "CompleteRegistration",
        eventId: "reg:u_1",
        params: { status: true },
      });
    },
  );
});
