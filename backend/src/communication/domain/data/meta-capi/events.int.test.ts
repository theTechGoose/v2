/**
 * REQ-1274 — every conversion the server knows of goes to Meta's Conversions API, not only the
 * Lead: `send` takes any standard event with the Lead's exact behaviour (kept in memory off the
 * real deploy, `no_token` without a token, never throws), and `track` takes the shared builders'
 * PixelEvent as it is — its name, its id, its params as the event's custom data.
 */
import "#reflect-metadata";
import { assertEquals } from "#std/assert";
import { MetaCapi } from "./mod.ts";
import { registrationEvent } from "#meta-pixel/pixel.ts";
import { checkoutEvent } from "#meta-pixel/standard-events.ts";

const TOKEN = ["EAA", "test", "token", "0002"].join("_");

Deno.test("REQ-1274 meta-capi int — track: the shared event's name, id and params, with who and where; off the real deploy it is kept, never sent", async () => {
  const capi = new MetaCapi();
  capi.realOverride = false;
  const ev = checkoutEvent(
    "monster",
    "u1",
    Date.parse("2026-12-11T12:00:00Z"),
  )!;
  const res = await capi.track(ev, {
    sourceUrl: "https://documonster.com/welcome",
    phone: "+15125550199",
    email: "ana@roof.test",
    custom: { page: "/welcome" },
  });
  assertEquals(res, { ok: true, mode: "fake" });
  assertEquals(capi.sent.length, 1);
  const sent = capi.sent[0];
  assertEquals(sent.event_name, "InitiateCheckout");
  assertEquals(sent.event_id, "checkout:monster:u1:20261211");
  assertEquals(sent.custom_data?.value, 99);
  assertEquals(sent.custom_data?.content_ids, ["monster"]);
  assertEquals(sent.custom_data?.page, "/welcome");
  assertEquals(typeof sent.event_time, "number");
});

Deno.test("REQ-1274 meta-capi int — send on the real deploy: one POST naming the event; without a token nothing is sent; a dead network is an answer", async () => {
  const bodies: string[] = [];
  const capi = new MetaCapi();
  capi.realOverride = true;
  capi.tokenOverride = TOKEN;
  capi.datasetOverride = "1464713341904619";
  capi.fetchOverride = ((_u: string | URL | Request, init?: RequestInit) => {
    bodies.push(String(init?.body));
    return Promise.resolve(
      new Response(JSON.stringify({ events_received: 1 }), { status: 200 }),
    );
  }) as typeof fetch;
  const ev = registrationEvent("u1");
  assertEquals(
    await capi.track(ev, { sourceUrl: "https://documonster.com/dashboard" }),
    {
      ok: true,
      mode: "real",
    },
  );
  assertEquals(bodies.length, 1);
  const data = JSON.parse(bodies[0]).data[0];
  assertEquals([data.event_name, data.event_id, data.custom_data], [
    "CompleteRegistration",
    "reg:u1",
    { status: true },
  ]);

  capi.tokenOverride = "";
  assertEquals(
    await capi.send({
      eventName: "Purchase",
      eventId: "buy:x:y",
      eventTimeMs: Date.now(),
      sourceUrl: "https://documonster.com/settings",
    }),
    { ok: false, mode: "off", reason: "no_token" },
  );
  assertEquals(bodies.length, 1);

  capi.tokenOverride = TOKEN;
  capi.fetchOverride =
    (() => Promise.reject(new Error(`boom ${TOKEN}`))) as typeof fetch;
  const dead = await capi.send({
    eventName: "Subscribe",
    eventId: "sub:x:y",
    eventTimeMs: Date.now(),
    sourceUrl: "https://documonster.com/settings",
  });
  assertEquals([dead.ok, dead.mode, dead.reason?.includes(TOKEN)], [
    false,
    "real",
    false,
  ]);
});
