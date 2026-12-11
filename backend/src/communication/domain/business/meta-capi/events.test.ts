/**
 * REQ-1274 — Raphael, 2026-12-11: "we want to track every single event detailed here … everything
 * we possibly can. the biggest thing is register complete that happens when the user lands on the
 * dashboard." The pure half of the server's copy of ANY standard event: the browser's name and id,
 * Meta's own value shapes (a number, an array), the person hashed — and the Lead exactly as before.
 */
import { assertEquals } from "#std/assert";
import {
  browserContextOf,
  capiEvent,
  capiLeadEvent,
  sha256Hex,
} from "./mod.ts";

Deno.test("REQ-1274 meta-capi — a non-Lead event keeps its name and id, and Meta's value shapes: a number stays a number, an array an array", async () => {
  const ev = await capiEvent({
    eventName: "InitiateCheckout",
    eventId: "checkout:monster:u1:20261211",
    eventTimeMs: 1_797_000_000_500,
    sourceUrl: "https://documonster.com/welcome",
    phone: "+15125550199",
    email: "Ana@Roof.test",
    name: "Ana Roof",
    custom: {
      value: 99,
      currency: "USD",
      content_ids: ["monster"],
      content_type: "product",
      num_items: 1,
      status: true,
      empty: "",
    },
  });
  assertEquals(ev.event_name, "InitiateCheckout");
  assertEquals(ev.event_id, "checkout:monster:u1:20261211");
  assertEquals(ev.event_time, 1_797_000_000);
  assertEquals(ev.action_source, "website");
  assertEquals(ev.user_data.ph, [await sha256Hex("15125550199")]);
  assertEquals(ev.user_data.em, [await sha256Hex("ana@roof.test")]);
  assertEquals(ev.custom_data, {
    value: 99,
    currency: "USD",
    content_ids: ["monster"],
    content_type: "product",
    num_items: 1,
    status: true,
  });
});

Deno.test("REQ-1274 meta-capi — no phone is no `ph`, never an empty one; nothing known is no user field at all", async () => {
  const ev = await capiEvent({
    eventName: "Contact",
    eventId: "contact:0a1b2c3d",
    eventTimeMs: 1_797_000_000_000,
    sourceUrl: "https://documonster.com/contact",
    email: "jo@example.test",
  });
  assertEquals(Object.keys(ev.user_data), ["em"]);
  const bare = await capiEvent({
    eventName: "StartTrial",
    eventId: "trial:u1",
    eventTimeMs: 1_797_000_000_000,
    sourceUrl: "https://documonster.com/settings",
    phone: "",
    custom: { value: Number.NaN },
  });
  assertEquals(bare.user_data, {});
  assertEquals(
    "custom_data" in bare,
    false,
    "a value that is not a number is dropped",
  );
});

Deno.test("REQ-1274 meta-capi — the Lead wrapper is the general builder with the name Lead: the same event, field for field", async () => {
  const input = {
    eventId: "lead:0a1b2c3d",
    eventTimeMs: 1_797_000_000_123,
    sourceUrl: "https://documonster.com/landing2",
    phone: "+1 (512) 555-0199",
    email: " Jose@TuNegocio.com ",
    name: "José García",
    clientIp: "203.0.113.9",
    userAgent: "Mozilla/5.0",
    fbp: "fb.1.1796999999999.1234567890",
    custom: { lead_mode: "demo", page: "" },
  };
  assertEquals(
    await capiLeadEvent(input),
    await capiEvent({ ...input, eventName: "Lead" }),
  );
});

Deno.test("REQ-1274 meta-capi — the browser context a page forwards is untrusted: only a public address, the pixel's own cookie shapes, an absolute http(s) page; junk is dropped", () => {
  const fallback = "https://documonster.com/dashboard";
  assertEquals(
    browserContextOf({
      sourceUrl: "https://documonster.com/dashboard?x=1",
      userAgent: "  Mozilla/5.0 (Mac)  ",
      clientIp: "203.0.113.9",
      fbp: "fb.1.1796999999999.1234567890",
      fbc: "fb.1.1796999999999.IwAR0abc",
    }, fallback),
    {
      sourceUrl: "https://documonster.com/dashboard?x=1",
      userAgent: "Mozilla/5.0 (Mac)",
      clientIp: "203.0.113.9",
      fbp: "fb.1.1796999999999.1234567890",
      fbc: "fb.1.1796999999999.IwAR0abc",
    },
  );
  for (
    const junk of [null, undefined, "x", 42, [], {
      sourceUrl: 5,
      userAgent: {},
      clientIp: "10.0.0.1",
      fbp: "nope",
      fbc: "IwAR0abc",
    }]
  ) {
    assertEquals(
      browserContextOf(junk, fallback),
      { sourceUrl: fallback },
      JSON.stringify(junk),
    );
  }
  assertEquals(
    browserContextOf({ sourceUrl: "javascript:alert(1)" }, fallback).sourceUrl,
    fallback,
  );
  assertEquals(
    browserContextOf({ sourceUrl: "/dashboard" }, fallback).sourceUrl,
    fallback,
  );
  assertEquals(
    browserContextOf({ userAgent: "a".repeat(2000) }, fallback).userAgent
      ?.length,
    512,
  );
});
