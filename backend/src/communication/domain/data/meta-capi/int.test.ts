/**
 * REQ-1211 — the server's copy of a conversion, sent to Meta's Conversions API. The service with a
 * capturing fetch in Meta's seat: on the real deploy with a token it posts one event to the data
 * set the page's pixel runs on; without a token it sends nothing and says so; off the real deploy
 * (the gate, a dev box) nothing leaves — the event is kept in memory, where a test reads it. It
 * never throws: a conversion that could not be reported is never a reason to fail a lead.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { MetaCapi } from "./mod.ts";

/** a token of Meta's shape, assembled here so no key-shaped literal sits in the repo */
const TOKEN = ["EAA", "test", "token", "0001"].join("_");
const LEAD = {
  eventId: "lead:0a1b2c3d",
  eventTimeMs: 1_797_000_000_123,
  sourceUrl: "https://documonster.com/try-monster-assist",
  phone: "+15125550199",
  email: "jose@tunegocio.com",
  name: "José García",
  userAgent: "Mozilla/5.0",
};

function capturing(reply: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(reply());
  }) as typeof fetch;
  return { calls, fetcher };
}

Deno.test("REQ-1211 meta-capi int — on the real deploy with a token: one POST to the data set's events edge, the token on the query and nowhere in the body, the event in `data`", async () => {
  const { calls, fetcher } = capturing(() =>
    new Response(JSON.stringify({ events_received: 1, fbtrace_id: "t" }), { status: 200 })
  );
  const capi = new MetaCapi();
  capi.realOverride = true;
  capi.tokenOverride = TOKEN;
  capi.datasetOverride = "1464713341904619";
  capi.fetchOverride = fetcher;
  const res = await capi.lead(LEAD);
  assertEquals(res, { ok: true, mode: "real" });
  assertEquals(calls.length, 1);
  const url = new URL(calls[0].url);
  assertEquals(url.origin + url.pathname, "https://graph.facebook.com/1464713341904619/events");
  assertEquals(url.searchParams.get("access_token"), TOKEN);
  assertEquals(calls[0].init.method, "POST");
  const body = JSON.parse(String(calls[0].init.body));
  assertEquals(JSON.stringify(body).includes(TOKEN), false);
  assertEquals(body.data.length, 1);
  assertEquals(body.data[0].event_name, "Lead");
  assertEquals(body.data[0].event_id, "lead:0a1b2c3d");
  assertEquals(body.data[0].action_source, "website");
  assertEquals("test_event_code" in body, false);
  // nothing kept in memory on the real path
  assertEquals(capi.sent.length, 0);
});

Deno.test("REQ-1211 meta-capi int — a test event code, when one is set, rides the request: the events show under Test events in Events Manager", async () => {
  const { calls, fetcher } = capturing(() =>
    new Response(JSON.stringify({ events_received: 1 }), { status: 200 })
  );
  const capi = new MetaCapi();
  capi.realOverride = true;
  capi.tokenOverride = TOKEN;
  capi.testCodeOverride = "TEST12345";
  capi.fetchOverride = fetcher;
  await capi.lead(LEAD);
  assertEquals(JSON.parse(String(calls[0].init.body)).test_event_code, "TEST12345");
});

Deno.test("REQ-1211 meta-capi int — on the real deploy without a token nothing is sent and the answer says why", async () => {
  const { calls, fetcher } = capturing(() => new Response("{}", { status: 200 }));
  const capi = new MetaCapi();
  capi.realOverride = true;
  capi.tokenOverride = "";
  capi.fetchOverride = fetcher;
  assertEquals(await capi.lead(LEAD), { ok: false, mode: "off", reason: "no_token" });
  assertEquals(calls.length, 0);
});

Deno.test("REQ-1211 meta-capi int — off the real deploy nothing leaves: the event is kept in memory, whatever token is around", async () => {
  const { calls, fetcher } = capturing(() => new Response("{}", { status: 200 }));
  const capi = new MetaCapi();
  capi.realOverride = false;
  capi.tokenOverride = TOKEN;
  capi.fetchOverride = fetcher;
  assertEquals(await capi.lead(LEAD), { ok: true, mode: "fake" });
  assertEquals(calls.length, 0);
  assertEquals(capi.sent.length, 1);
  assertEquals(capi.sent[0].event_id, "lead:0a1b2c3d");
});

Deno.test("REQ-1211 meta-capi int — Meta's refusal, a dead network and a slow answer are answers, never throws; the token is in none of them", async () => {
  const refused = new MetaCapi();
  refused.realOverride = true;
  refused.tokenOverride = TOKEN;
  refused.fetchOverride = capturing(() =>
    new Response(
      JSON.stringify({ error: { message: `Invalid OAuth access token ${TOKEN}`, code: 190 } }),
      { status: 400 },
    )
  ).fetcher;
  const a = await refused.lead(LEAD);
  assertEquals(a.ok, false);
  assertEquals(a.mode, "real");
  assertEquals(String(a.reason).includes(TOKEN), false);
  assertEquals(String(a.reason).startsWith("meta_400"), true);

  const dead = new MetaCapi();
  dead.realOverride = true;
  dead.tokenOverride = TOKEN;
  dead.fetchOverride = (() => Promise.reject(new TypeError(`connect failed ${TOKEN}`))) as typeof fetch;
  const b = await dead.lead(LEAD);
  assertEquals(b.ok, false);
  assertEquals(String(b.reason).includes(TOKEN), false);

  // 2xx that received nothing is not a success
  const none = new MetaCapi();
  none.realOverride = true;
  none.tokenOverride = TOKEN;
  none.fetchOverride = capturing(() =>
    new Response(JSON.stringify({ events_received: 0 }), { status: 200 })
  ).fetcher;
  assertEquals((await none.lead(LEAD)).ok, false);
});

// REQ-1286 — the meeting notes of 2026-12-16: "Remove the tracking pixel … to avoid capturing
// internal demo noise in the analytics data." A conversion from a browser the team uses is not an
// ad's: the server's copy is never sent — and never kept by the fake either.
Deno.test("REQ-1286 meta-capi int — an event marked internal is never sent: no request on the real deploy, nothing kept off it, and the answer says why; the same event unmarked goes", async () => {
  const real = new MetaCapi();
  const { calls, fetcher } = capturing(() => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
  real.realOverride = true;
  real.tokenOverride = TOKEN;
  real.fetchOverride = fetcher;
  assertEquals(await real.lead({ ...LEAD, internal: true }), { ok: false, mode: "off", reason: "internal" });
  assertEquals(await real.track({ name: "Contact", eventId: "contact:1" }, { sourceUrl: LEAD.sourceUrl, internal: true }), { ok: false, mode: "off", reason: "internal" });
  assertEquals(calls.length, 0);
  assertEquals((await real.lead({ ...LEAD, internal: false })).ok, true);
  assertEquals(calls.length, 1);
  const fake = new MetaCapi();
  fake.realOverride = false;
  assertEquals(await fake.lead({ ...LEAD, internal: true }), { ok: false, mode: "off", reason: "internal" });
  assertEquals(fake.sent.length, 0);
  assertEquals((await fake.lead(LEAD)).mode, "fake");
  assertEquals(fake.sent.length, 1);
});

// REQ-1287 — the browser's persistent id reaches Meta in the request's body
Deno.test("REQ-1287 meta-capi int — the browser's persistent id is in the event Meta receives, as external_id", async () => {
  const id = "ab".repeat(32);
  const capi = new MetaCapi();
  const { calls, fetcher } = capturing(() => new Response(JSON.stringify({ events_received: 1 }), { status: 200 }));
  capi.realOverride = true;
  capi.tokenOverride = TOKEN;
  capi.fetchOverride = fetcher;
  await capi.lead({ ...LEAD, externalId: id });
  const body = JSON.parse(String(calls[0].init.body)) as { data: { user_data: { external_id?: string[] } }[] };
  assertEquals(body.data[0].user_data.external_id, [id]);
});
