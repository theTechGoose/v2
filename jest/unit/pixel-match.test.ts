/**
 * REQ-1290 — Raphael, 2026-12-18, on what Meta's "automatic advanced matching" sends ("why would we
 * do this and not send the real phone number when we get it?" … "is this normal, it doesnt seem
 * like it is."), to the proposal "turn the automatic setting off and send the typed details to the
 * pixel ourselves at submit": "okay do that."
 *
 * The pure half. shared/meta-pixel/matching.ts owns how a person's details are written before
 * they are hashed — one rule, the server's Conversions API copy and the browser alike — and the
 * hand-over: the pixel's snippet starts the pixel with NO person data (Meta's library takes a
 * person's details on a later `init` only when the first carried none — proven on production,
 * probe of 2026-12-18) and leaves `window.__pmPxWho`, which a form calls once, with hashes only,
 * when it has been accepted — before its Lead.
 */
import * as fs from "fs";
import * as path from "path";
import { createHash, webcrypto } from "crypto";
import {
  matchKeysOf,
  matchValuesOf,
  tellPixelWho,
} from "../../shared/meta-pixel/matching";
import {
  FAKE_PIXEL_ID,
  pixelBootScript,
  pixelEventScript,
} from "../../shared/meta-pixel/pixel";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const VID = "c".repeat(64);
const CFG = {
  mode: "fake" as const,
  id: FAKE_PIXEL_ID,
  loader: "/meta-pixel-fake.js",
};

/** run the pixel's snippet against a stand-in window; every call fbq was given, and the window */
function boot(vid?: string) {
  const calls: unknown[][] = [];
  const w: Record<string, unknown> = { name: "", __pmVid: vid };
  w.parent = w;
  const fbq = (...a: unknown[]) => calls.push(a);
  (fbq as unknown as Record<string, unknown>).queue = [];
  w.fbq = fbq;
  new Function("window", "document", "fbq", pixelBootScript(CFG))(w, {}, fbq);
  return {
    calls,
    who: w.__pmPxWho as ((u: unknown) => unknown) | undefined,
    w,
  };
}

describe("REQ-1290 the typed details go to the pixel from the site's own code, when a form is accepted", () => {
  it("REQ-1290 a person's details are written one way before hashing: the e-mail trimmed and lowercase, the phone its digits with the country code, the first and the last word of the name lowercase", () => {
    expect(
      matchValuesOf({
        name: "  Marta  Elena Ruiz ",
        email: "  Marta@RuizRemodeling.Example ",
        phone: "+1 (512) 555-0143",
      }),
    ).toEqual({
      em: "marta@ruizremodeling.example",
      ph: "15125550143",
      fn: "marta",
      ln: "ruiz",
    });
    // one word is a first name only; what is not there is not a key
    expect(matchValuesOf({ name: "Cher", phone: "+15125550143" })).toEqual({
      ph: "15125550143",
      fn: "cher",
    });
    expect(matchValuesOf({ name: "  ", email: "", phone: "" })).toEqual({});
    expect(matchValuesOf({})).toEqual({});
  });

  it("REQ-1290 the keys are SHA-256 hashes of those values — 64 hex characters, never the text itself", async () => {
    const keys = await matchKeysOf({
      name: "Marta Ruiz",
      email: "Marta@RuizRemodeling.example",
      phone: "+15125550143",
    }, subtle);
    expect(keys).toEqual({
      em: sha("marta@ruizremodeling.example"),
      ph: sha("15125550143"),
      fn: sha("marta"),
      ln: sha("ruiz"),
    });
    for (const v of Object.values(keys)) expect(v).toMatch(/^[a-f0-9]{64}$/);
    expect(await matchKeysOf({ phone: "+15125550143" }, subtle)).toEqual({
      ph: sha("15125550143"),
    });
    // nothing to hash with (an old browser, a page not on https): no keys, no throw
    expect(await matchKeysOf({ phone: "+15125550143" }, null)).toEqual({});
  });

  it("REQ-1290 the snippet starts the pixel with no person data — the one start Meta's library lets a later one add to — and the PageView follows it", () => {
    const text = pixelBootScript(CFG);
    expect(text).toContain(
      `fbq('init','${FAKE_PIXEL_ID}');fbq('track','PageView');`,
    );
    const page = boot(VID);
    expect(page.calls[0]).toEqual(["init", FAKE_PIXEL_ID]);
    expect(page.calls[1]).toEqual(["track", "PageView"]);
    expect(page.calls).toHaveLength(2);
    expect(typeof page.who).toBe("function");
  });

  it("REQ-1290 the hand-over starts the pixel again with the hashes and the browser's own id, once per page; anything that is not a hash is dropped, and with nothing to say nothing is sent", () => {
    const em = sha("marta@ruizremodeling.example");
    const ph = sha("15125550143");
    const page = boot(VID);
    expect(page.who!({ em, ph, fn: "Marta", zz: em, ln: undefined })).toBe(
      true,
    );
    expect(page.calls[2]).toEqual([
      "init",
      FAKE_PIXEL_ID,
      { em, ph, external_id: VID },
    ]);
    // a second hand-over on the same page is not sent (Meta would refuse it as a duplicate)
    expect(page.who!({ em })).toBe(false);
    expect(page.calls).toHaveLength(3);

    // a browser with no id of its own: the hashes alone
    const noId = boot();
    expect(noId.who!({ ph })).toBe(true);
    expect(noId.calls[2]).toEqual(["init", FAKE_PIXEL_ID, { ph }]);

    // nothing usable: no call, and the one chance is kept for a real hand-over
    const none = boot(VID);
    expect(none.who!({ em: "marta@ruizremodeling.example" })).toBe(false);
    expect(none.who!(null)).toBe(false);
    expect(none.calls).toHaveLength(2);
    expect(none.who!({ em })).toBe(true);
  });

  it("REQ-1290 a form tells the pixel who the person is with hashes only, before its Lead — and a page with no pixel, or a browser that cannot hash, is left alone", async () => {
    const got: unknown[] = [];
    const w = { __pmPxWho: (u: unknown) => (got.push(u), true) };
    expect(
      await tellPixelWho(w, {
        name: "Marta Ruiz",
        email: "marta@ruizremodeling.example",
        phone: "+15125550143",
      }, subtle),
    ).toBe(true);
    expect(got).toEqual([{
      em: sha("marta@ruizremodeling.example"),
      ph: sha("15125550143"),
      fn: sha("marta"),
      ln: sha("ruiz"),
    }]);
    // an internal visit has no pixel on the page: nothing to call, nothing thrown
    expect(await tellPixelWho({}, { phone: "+15125550143" }, subtle)).toBe(
      false,
    );
    expect(await tellPixelWho(undefined, { phone: "+15125550143" }, subtle))
      .toBe(false);
    // no way to hash: the pixel is told nothing (never the text)
    got.length = 0;
    expect(await tellPixelWho(w, { phone: "+15125550143" }, null)).toBe(
      false,
    );
    expect(got).toEqual([]);
    // a hand-over that throws does not reach the form
    const bad = {
      __pmPxWho: () => {
        throw new Error("no");
      },
    };
    expect(await tellPixelWho(bad, { phone: "+15125550143" }, subtle)).toBe(
      false,
    );
  });

  it("REQ-1290 a phone is written the way the server dials it — a ten-digit number gets its country code — and a number that cannot be dialled is no key", () => {
    expect(matchValuesOf({ phone: "(512) 555-0143" })).toEqual({
      ph: "15125550143",
    });
    expect(matchValuesOf({ phone: "1 512 555 0143" })).toEqual({
      ph: "15125550143",
    });
    expect(matchValuesOf({ phone: "+52 55 1234 5678" })).toEqual({
      ph: "525512345678",
    });
    expect(matchValuesOf({ phone: "123" })).toEqual({});
  });

  it("REQ-1290 a conversion the server renders (the code page's Lead, the dashboard's registration) names its person in the same hand-over, before the event — whichever of the two scripts runs first", () => {
    const ph = sha("15125550143");
    const ev = { name: "Lead" as const, eventId: "lead:abcd1234", who: { ph } };
    const text = pixelEventScript(ev);
    const stand = () => {
      const calls: unknown[][] = [];
      const store = new Map<string, string>();
      const w: Record<string, unknown> = { name: "", __pmVid: VID };
      w.parent = w;
      const fbq = (...a: unknown[]) => calls.push(a);
      (fbq as unknown as Record<string, unknown>).queue = [];
      const ls = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      };
      const run = (script: string) =>
        new Function("window", "document", "fbq", "localStorage", script)(
          w,
          {},
          fbq,
          ls,
        );
      return { calls, w, fbq, run };
    };

    // the snippet first (the shell's head), then the page's event
    const a = stand();
    a.w.fbq = a.fbq;
    a.run(pixelBootScript(CFG));
    a.run(text);
    expect(a.calls).toEqual([
      ["init", FAKE_PIXEL_ID],
      ["track", "PageView"],
      ["init", FAKE_PIXEL_ID, { ph, external_id: VID }],
      ["track", "Lead", {}, { eventID: "lead:abcd1234" }],
    ]);

    // the event first (a route's <Head> can come before the shell's snippet): both wait, and the
    // snippet hands the person over BEFORE it sends the waiting event
    const b = stand();
    b.run(text);
    expect(b.calls).toEqual([]);
    expect(b.w.__pmPxW).toEqual({ ph });
    b.w.fbq = b.fbq;
    b.run(pixelBootScript(CFG));
    expect(b.calls).toEqual([
      ["init", FAKE_PIXEL_ID],
      ["track", "PageView"],
      ["init", FAKE_PIXEL_ID, { ph, external_id: VID }],
      ["track", "Lead", {}, { eventID: "lead:abcd1234" }],
    ]);
    expect(b.w.__pmPxW).toBeNull();

    // only hashes are ever written into the page: anything else is left out, and an event with
    // no person is the script it always was
    const plain = pixelEventScript({ name: "Lead", eventId: "lead:abcd1234" });
    expect(plain).not.toContain("__pmPxW");
    expect(
      pixelEventScript({
        name: "Lead",
        eventId: "lead:abcd1234",
        who: { ph: "+15125550143", em: "marta@ruizremodeling.example" },
      }),
    ).toBe(plain);
    const mixed = pixelEventScript({
      name: "Lead",
      eventId: "lead:abcd1234",
      who: { ph, fn: "Marta" },
    });
    expect(mixed).toContain(ph);
    expect(mixed).not.toContain("Marta");
  });

  it("REQ-1290 the wiring: every form that takes a person's details tells the pixel before any event of theirs — in the one client the landing forms post through, and in the sign-up card; the code page and the registration landing render theirs; the server's copy writes the details by the same rule; the gate's stand-in pixel refuses a second start the way Meta's does", () => {
    const client = read("front-end/clients/landing.ts");
    for (
      const fn of [
        "async function reportDemoRequest(",
        "async function reportContact(",
      ]
    ) {
      const at = client.indexOf(fn);
      expect(at).toBeGreaterThan(0);
      const body = client.slice(at, client.indexOf("\n}\n", at));
      const told = body.indexOf("await tellPixelWho(");
      expect(told).toBeGreaterThan(0);
      expect(told).toBeLessThan(body.indexOf("firePixelEvent("));
      expect(body.slice(told, told + 200)).toMatch(/name: input\.name/);
      expect(body.slice(told, told + 200)).toMatch(/email: input\.email/);
      expect(body.slice(told, told + 200)).toMatch(/phone: input\.phone/);
    }
    expect(client).toMatch(/await reportDemoRequest\(input, res\)/);
    expect(client).toMatch(/await reportContact\(input, res\)/);

    // the campaign page's own Lead goes out after the client has answered — so after the hand-over
    const lead = read("front-end/islands/Landing4Lead.tsx");
    expect(lead.indexOf("await landingClient.requestDemo(")).toBeGreaterThan(0);
    expect(lead.indexOf("await landingClient.requestDemo(")).toBeLessThan(
      lead.indexOf('track("lead"'),
    );

    const signup = read("front-end/islands/Landing2Signup.tsx");
    const told2 = signup.indexOf("await tellPixelWho(");
    expect(told2).toBeGreaterThan(0);
    expect(told2).toBeLessThan(signup.indexOf("leadEvent(e164)"));

    const verify = read("front-end/routes/verify.tsx");
    expect(verify).toMatch(/matchKeysOf\(\{ phone \}\)/);
    expect(verify).toMatch(/\{ \.\.\.leadEvent\(phone\), who \}/);
    expect(read("front-end/lib/pixel-registration.ts")).toMatch(
      /matchKeysOf\(/,
    );

    const capi = read(
      "backend/src/communication/domain/business/meta-capi/mod.ts",
    );
    expect(capi).toMatch(/matchValuesOf\(/);
    expect(capi).toMatch(/#meta-pixel\/matching\.ts/);

    const fake = read("front-end/static/meta-pixel-fake.js");
    expect(fake).toMatch(/initRefused/);
  });
});
