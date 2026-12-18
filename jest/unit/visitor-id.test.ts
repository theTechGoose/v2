/**
 * REQ-1287 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action:
 * "Implement a persistent ID using the Facebook tracking pixel: stored in local storage with an
 * expiration policy and hash session data to track cross-page user journeys and conversions in
 * GA4."
 *
 * One id per browser: 64 hex characters made at random (the shape of a SHA-256 hash — it says
 * nothing about the person), kept in localStorage with the day it lapses — 90 days after the
 * browser's last visit — and mirrored in a first-party cookie so the server's copy of a
 * conversion carries the same one. Every page hands it to Tag Manager (`visitor_id` on the
 * dataLayer), to Google Analytics (`visitor_id` on every event) and to the Meta Pixel
 * (`external_id`), and the server's Conversions API copy sends it as `external_id` too.
 */
import * as fs from "fs";
import * as path from "path";
import {
  VISITOR_COOKIE,
  VISITOR_ID_RE,
  VISITOR_KEY,
  VISITOR_TTL_DAYS,
  visitorIdOf,
  visitorIdScript,
} from "../../shared/meta-pixel/visitor-id";
import { FAKE_PIXEL_ID, pixelBootScript } from "../../shared/meta-pixel/pixel";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const DAY = 86_400_000;
const NOW = Date.parse("2026-12-18T15:00:00Z");
const A = "a".repeat(64);
const B = "b".repeat(64);

/** run the script against a stand-in browser; what it left behind */
function visit(
  o: {
    stored?: string | null;
    cookie?: string;
    now?: number;
    protocol?: string;
    noStorage?: boolean;
    noCrypto?: boolean;
  } = {},
) {
  const store = new Map<string, string>();
  if (o.stored != null) store.set("pm:vid", o.stored);
  const cookies: string[] = [];
  const localStorage = o.noStorage
    ? {
      getItem() {
        throw new Error("denied");
      },
      setItem() {
        throw new Error("denied");
      },
    }
    : {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
  let n = 0;
  const crypto = o.noCrypto ? undefined : {
    getRandomValues(b: Uint8Array) {
      for (let i = 0; i < b.length; i++) b[i] = (n++ * 7 + 3) & 255;
      return b;
    },
  };
  const win: Record<string, unknown> = { crypto };
  const doc = {
    get cookie() {
      return o.cookie ?? "";
    },
    set cookie(v: string) {
      cookies.push(v);
    },
  };
  const RealDate = Date;
  const FakeDate = { now: () => o.now ?? NOW };
  new Function(
    "window",
    "document",
    "localStorage",
    "location",
    "Date",
    "crypto",
    visitorIdScript(),
  )(
    win,
    doc,
    localStorage,
    { protocol: o.protocol ?? "https:" },
    FakeDate,
    crypto,
  );
  void RealDate;
  return { win, cookies, store };
}

describe("REQ-1287 one persistent id per browser, with a lapse", () => {
  it("REQ-1287 the id's shape and where it is kept", () => {
    expect(VISITOR_KEY).toBe("pm:vid");
    expect(VISITOR_COOKIE).toBe("pm_vid");
    expect(VISITOR_TTL_DAYS).toBe(90);
    expect(VISITOR_ID_RE.test(A)).toBe(true);
    for (
      const bad of [
        "",
        "a".repeat(63),
        "a".repeat(65),
        "A".repeat(64),
        "g".repeat(64),
      ]
    ) {
      expect(VISITOR_ID_RE.test(bad)).toBe(false);
    }
  });

  it("REQ-1287 a first visit makes an id: 64 hex characters, in localStorage with the day it lapses (90 days on), in the cookie for the same 90 days, on window (where Google's config call and the pixel's init read it) and on the dataLayer — REVISION: no gtag `set`, which reached no hit on production", () => {
    const v = visit();
    const id = v.win.__pmVid as string;
    expect(id).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.parse(v.store.get("pm:vid")!)).toEqual({
      id,
      exp: NOW + 90 * DAY,
    });
    expect(v.cookies).toEqual([
      `pm_vid=${id};path=/;max-age=7776000;samesite=lax;secure`,
    ]);
    const layer = v.win.dataLayer as unknown[];
    expect(layer).toEqual([{ visitor_id: id }]);
    // no https, no secure flag (a dev box)
    expect(visit({ protocol: "http:" }).cookies[0]).not.toMatch(/secure/);
  });

  it("REQ-1287 a later visit keeps the id and moves the lapse on: 90 days from the last visit", () => {
    const later = NOW + 30 * DAY;
    const v = visit({
      stored: JSON.stringify({ id: A, exp: NOW + 90 * DAY }),
      now: later,
    });
    expect(v.win.__pmVid).toBe(A);
    expect(JSON.parse(v.store.get("pm:vid")!)).toEqual({
      id: A,
      exp: later + 90 * DAY,
    });
    expect(v.cookies[0]).toBe(
      `pm_vid=${A};path=/;max-age=7776000;samesite=lax;secure`,
    );
  });

  it("REQ-1287 an id past its lapse is dropped and a new one made — whatever the cookie says; a stored value that is not an id is not used", () => {
    const lapsed = visit({
      stored: JSON.stringify({ id: A, exp: NOW - 1 }),
      cookie: `pm_vid=${A}`,
    });
    expect(lapsed.win.__pmVid).toMatch(/^[a-f0-9]{64}$/);
    expect(lapsed.win.__pmVid).not.toBe(A);
    for (
      const junk of [
        "not json",
        JSON.stringify({ id: "<script>", exp: NOW + DAY }),
        JSON.stringify({ id: A }),
        JSON.stringify([A]),
        "null",
      ]
    ) {
      const v = visit({ stored: junk });
      expect(v.win.__pmVid).toMatch(/^[a-f0-9]{64}$/);
      expect(v.win.__pmVid).not.toBe(A);
    }
  });

  it("REQ-1287 storage that was emptied (or refuses) falls back to the cookie's id; with neither a new one is made and the page still gets it", () => {
    const fromCookie = visit({ cookie: `pm_lang=es; pm_vid=${B}; x=1` });
    expect(fromCookie.win.__pmVid).toBe(B);
    expect(JSON.parse(fromCookie.store.get("pm:vid")!).id).toBe(B);
    const refused = visit({ noStorage: true, cookie: `pm_vid=${B}` });
    expect(refused.win.__pmVid).toBe(B);
    const bare = visit({ noStorage: true });
    expect(bare.win.__pmVid).toMatch(/^[a-f0-9]{64}$/);
    // a cookie that is not an id is not one
    expect(visit({ cookie: "pm_vid=zzz" }).win.__pmVid).not.toBe("zzz");
  });

  it("REQ-1287 a browser with no way to make a random id gets none — and nothing breaks", () => {
    const v = visit({ noCrypto: true });
    expect(v.win.__pmVid).toBeUndefined();
    expect(v.cookies).toEqual([]);
    expect(v.win.dataLayer).toBeUndefined();
  });

  it("REQ-1287 the server reads the same id off the request's cookie, and only an id", () => {
    expect(visitorIdOf(`pm_lang=es; pm_vid=${A}`)).toBe(A);
    expect(visitorIdOf(`pm_vid=${A}`)).toBe(A);
    for (
      const no of [
        null,
        undefined,
        "",
        "pm_vid=abc",
        `pm_vid=${"A".repeat(64)}`,
        `xpm_vid=${A}`,
        `pm_vid=${A}0`,
      ]
    ) {
      expect(visitorIdOf(no)).toBeUndefined();
    }
  });

  it("REQ-1287 REVISION 2 (REQ-1290) the Meta Pixel is told the id as external_id together with the person's details, when a form is accepted — its first start carries nothing, because Meta's library lets a later start add a person only to a start that carried none", () => {
    const boot = pixelBootScript({
      mode: "fake",
      id: FAKE_PIXEL_ID,
      loader: "/meta-pixel-fake.js",
    });
    expect(boot).toContain(
      `fbq('init','${FAKE_PIXEL_ID}');fbq('track','PageView');`,
    );
    expect(boot).not.toContain("fbq('init','" + FAKE_PIXEL_ID + "',window");
    // run it: what fbq was called with, at the start and at the hand-over
    const run = (vid?: string) => {
      const seen: unknown[][] = [];
      const w: Record<string, unknown> = { name: "", __pmVid: vid };
      w.parent = w;
      const fbq = (...a: unknown[]) => seen.push(a);
      (fbq as unknown as Record<string, unknown>).queue = [];
      w.fbq = fbq;
      new Function("window", "document", "fbq", boot)(w, {}, fbq);
      (w.__pmPxWho as (u: unknown) => unknown)({ ph: B });
      return seen;
    };
    expect(run(A)[0]).toEqual(["init", FAKE_PIXEL_ID]);
    expect(run(A)[2]).toEqual([
      "init",
      FAKE_PIXEL_ID,
      { ph: B, external_id: A },
    ]);
    expect(run()[2]).toEqual(["init", FAKE_PIXEL_ID, { ph: B }]);
  });

  it("REQ-1287 the shell runs the id's script before every tag, and the server's copies carry the id: the two forms, the registration landing, Meta's event", () => {
    const app = read("front-end/routes/_app.tsx");
    expect(app).toMatch(/visitorIdScript\(\)/);
    expect(app.indexOf("visitorIdScript()")).toBeLessThan(
      app.indexOf("<GoogleTagManager />"),
    );
    for (
      const f of [
        "backend/src/communication/entrypoints/demo-request-controller/mod.ts",
        "backend/src/communication/entrypoints/contact-public-controller/mod.ts",
      ]
    ) {
      expect(read(f)).toMatch(/externalId: visitorIdOf\(header\("cookie"\)\)/);
    }
    expect(read("front-end/lib/pixel-registration.ts")).toMatch(/externalId:/);
    const capi = read(
      "backend/src/communication/domain/business/meta-capi/mod.ts",
    );
    expect(capi).toMatch(/external_id\?: string\[\];/);
    expect(capi).toMatch(/externalId\?: string;/);
  });
});
