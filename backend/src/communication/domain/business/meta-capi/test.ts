/**
 * REQ-1211 — the launch task list of 2026-12-05, "Configure Meta Pixel and Conversions API":
 * "Configure server-side tracking through the Conversions API. Send the agreed conversion events
 * through both browser and server tracking. Configure event deduplication so conversions are not
 * counted twice. Send Lead events only after successful form submission." The pure half: the event
 * Meta is sent, what identifies the person (hashed), and where it goes.
 */
import { assertEquals, assertMatch } from "#std/assert";
import { matchKeysOf } from "#meta-pixel/matching.ts";
import {
  capiEvent,
  browserContextOf,
  capiEventsUrl,
  capiLeadEvent,
  clientIpOf,
  cookieValue,
  fbcOf,
  sha256Hex,
} from "./mod.ts";

Deno.test("REQ-1211 meta-capi — SHA-256 as lowercase hex, as Meta asks for every identifier", async () => {
  assertEquals(
    await sha256Hex("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

Deno.test("REQ-1211 meta-capi — the Lead: the browser's event name and id, the page it was made on, the person hashed, the browser's own marks in the clear", async () => {
  const ev = await capiLeadEvent({
    eventId: "lead:0a1b2c3d",
    eventTimeMs: 1_797_000_000_123,
    sourceUrl: "https://documonster.com/try-monster-assist?utm_source=facebook",
    phone: "+1 (512) 555-0199",
    email: "  Jose@TuNegocio.com ",
    name: "José  García López",
    clientIp: "203.0.113.9",
    userAgent: "Mozilla/5.0 (iPhone)",
    fbp: "fb.1.1796999999999.1234567890",
    fbc: "fb.1.1796999999999.IwAR0abc",
    custom: { lead_mode: "assist", utm_source: "facebook" },
  });
  assertEquals(ev.event_name, "Lead");
  assertEquals(ev.event_id, "lead:0a1b2c3d");
  // seconds, not milliseconds
  assertEquals(ev.event_time, 1_797_000_000);
  assertEquals(ev.action_source, "website");
  assertEquals(
    ev.event_source_url,
    "https://documonster.com/try-monster-assist?utm_source=facebook",
  );
  // the identifiers are normalized, then hashed: the address lowercased and trimmed, the phone
  // as digits with the country code, the names lowercased
  assertEquals(ev.user_data.em, [await sha256Hex("jose@tunegocio.com")]);
  assertEquals(ev.user_data.ph, [await sha256Hex("15125550199")]);
  assertEquals(ev.user_data.fn, [await sha256Hex("josé")]);
  assertEquals(ev.user_data.ln, [await sha256Hex("lópez")]);
  // what the browser already tells Meta itself goes unhashed, as Meta requires
  assertEquals(ev.user_data.client_ip_address, "203.0.113.9");
  assertEquals(ev.user_data.client_user_agent, "Mozilla/5.0 (iPhone)");
  assertEquals(ev.user_data.fbp, "fb.1.1796999999999.1234567890");
  assertEquals(ev.user_data.fbc, "fb.1.1796999999999.IwAR0abc");
  assertEquals(ev.custom_data, { lead_mode: "assist", utm_source: "facebook" });
  // nothing readable about the person is in it
  const wire = JSON.stringify(ev);
  for (const clear of ["jose@", "Jose@", "5125550199", "García", "José"]) {
    assertEquals([clear, wire.includes(clear)], [clear, false]);
  }
});

Deno.test("REQ-1211 meta-capi — what is not known is left out, never sent empty: no email, one name, no address, no marks", async () => {
  const ev = await capiLeadEvent({
    eventId: "lead:0a1b2c3d",
    eventTimeMs: 1_797_000_000_999,
    sourceUrl: "https://documonster.com/try-monster-assist",
    phone: "+15125550199",
    email: "",
    name: "Cher",
    clientIp: "127.0.0.1",
  });
  assertEquals(Object.keys(ev.user_data).sort(), ["fn", "ph"]);
  assertEquals("custom_data" in ev, false);
});

Deno.test("REQ-1211 meta-capi — the click id: the pixel's own cookie when the browser has one, else built from the link's fbclid, else nothing", () => {
  assertEquals(
    fbcOf({ cookie: "fb.1.1700000000000.AbC", fbclid: "IwAR0zzz", nowMs: 5 }),
    "fb.1.1700000000000.AbC",
  );
  assertEquals(
    fbcOf({ cookie: undefined, fbclid: "IwAR0zzz", nowMs: 1_797_000_000_123 }),
    "fb.1.1797000000123.IwAR0zzz",
  );
  assertEquals(fbcOf({ cookie: "", fbclid: "", nowMs: 5 }), undefined);
  // a cookie that is not the pixel's shape is not passed on
  assertEquals(
    fbcOf({ cookie: "junk value", fbclid: undefined, nowMs: 5 }),
    undefined,
  );
});

Deno.test("REQ-1211 meta-capi — a cookie read off the request's header", () => {
  const header = "pm_lang=es; _fbp=fb.1.1796999999999.1234567890; _fbc=fb.1.1.Ab";
  assertEquals(cookieValue(header, "_fbp"), "fb.1.1796999999999.1234567890");
  assertEquals(cookieValue(header, "_fbc"), "fb.1.1.Ab");
  assertEquals(cookieValue(header, "_fb"), undefined);
  assertEquals(cookieValue(null, "_fbp"), undefined);
});

Deno.test("REQ-1211 meta-capi — the visitor's address: the one the site's own proxy saw, else the first of the forwarded chain; never a private or loopback one", () => {
  const h = (o: Record<string, string>) => (k: string) => o[k.toLowerCase()];
  assertEquals(
    clientIpOf(h({ "x-pm-client-ip": "198.51.100.7", "x-forwarded-for": "203.0.113.9" })),
    "198.51.100.7",
  );
  assertEquals(
    clientIpOf(h({ "x-forwarded-for": "203.0.113.9, 10.0.0.2" })),
    "203.0.113.9",
  );
  assertEquals(clientIpOf(h({ "x-forwarded-for": "2001:db8::1" })), "2001:db8::1");
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.9", "172.16.0.4", "::1", "localhost", "not an ip"]) {
    assertEquals([ip, clientIpOf(h({ "x-pm-client-ip": ip }))], [ip, undefined]);
  }
  assertEquals(clientIpOf(h({})), undefined);
});

Deno.test("REQ-1211 meta-capi — where it goes: the data set's events edge of the Graph API, versioned only when a version is named", () => {
  assertEquals(
    capiEventsUrl("1464713341904619"),
    "https://graph.facebook.com/1464713341904619/events",
  );
  assertEquals(
    capiEventsUrl("1464713341904619", "v21.0"),
    "https://graph.facebook.com/v21.0/1464713341904619/events",
  );
  // a version that is not one, or a data set id that is not digits, never shapes the URL
  assertEquals(
    capiEventsUrl("1464713341904619", "../../x"),
    "https://graph.facebook.com/1464713341904619/events",
  );
  assertMatch(String(capiEventsUrl("12/../3")), /^$/);
});

// REQ-1287 — the meeting notes of 2026-12-16: "Implement a persistent ID … to track cross-page user
// journeys and conversions". The server's copy carries the id the page's pixel sends.
Deno.test("REQ-1287 meta-capi — the browser's persistent id rides the event as external_id, as it is (64 hex characters, what the page's pixel sends); anything else is left out, never sent", async () => {
  const id = "0f".repeat(32);
  const base = { eventId: "lead:1", eventTimeMs: 1_797_000_000_000, sourceUrl: "https://documonster.com/try-monster-assist", phone: "+15125550199" };
  const withId = await capiLeadEvent({ ...base, externalId: id });
  assertEquals(withId.user_data.external_id, [id]);
  for (const bad of [undefined, "", "abc", id.toUpperCase(), `${id}0`, "<script>"]) {
    const ev = await capiLeadEvent({ ...base, externalId: bad });
    assertEquals("external_id" in ev.user_data, false, String(bad));
  }
  // a page's forwarded browser context (the registration landing): kept only when it is an id
  assertEquals(browserContextOf({ sourceUrl: "https://documonster.com/dashboard", externalId: id }, "https://documonster.com/dashboard").externalId, id);
  assertEquals("externalId" in browserContextOf({ externalId: "nope" }, "https://documonster.com/dashboard"), false);
  assertEquals("externalId" in browserContextOf({ externalId: 7 }, "https://documonster.com/dashboard"), false);
});

// REQ-1290 — Raphael, 2026-12-18: "why would we do this and not send the real phone number when
// we get it?" … "okay do that." The browser's pixel is handed the hashes of what was typed; they
// must be the very hashes the server's copy of the same Lead carries, so the two say one person.
Deno.test("REQ-1290 meta-capi: the server's copy and the browser's hand-over write a person by one rule — the same four hashes", async () => {
  const who = { name: "  Marta Elena Ruiz ", email: " Marta@RuizRemodeling.example ", phone: "+1 (512) 555-0143" };
  const ev = await capiEvent({
    eventName: "Lead",
    eventId: "lead:test",
    eventTimeMs: 1_797_600_000_000,
    sourceUrl: "https://documonster.com/try-monster-assist",
    ...who,
  });
  const keys = await matchKeysOf(who);
  assertEquals(ev.user_data.em, [keys.em]);
  assertEquals(ev.user_data.ph, [keys.ph]);
  assertEquals(ev.user_data.fn, [keys.fn]);
  assertEquals(ev.user_data.ln, [keys.ln]);
  assertEquals(keys.ph, await sha256Hex("15125550143"));
  assertEquals(keys.em, await sha256Hex("marta@ruizremodeling.example"));
});
