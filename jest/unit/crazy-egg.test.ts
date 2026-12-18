/**
 * REQ-125 — Crazy Egg's request (JL Neilsen, support@crazyegg.com, forwarded
 * by Raphael 2026-10-28): "install the Crazy Egg tracking script on
 * https://documonster.com/landing2 … Paste the JavaScript tag into the <head>".
 *
 * The pure half: shared/crazy-egg/script.ts owns the page (/landing2 only —
 * the page Crazy Egg was asked to track), the real script url verbatim, and
 * the fake the gate and a dev box load instead (REQ-318: the fakes), so a
 * test run never records a session in the account.
 */
import * as fs from "fs";
import * as path from "path";
import { isLandingPage } from "../../shared/landing-pages/mod";
import { isPixelPage } from "../../shared/meta-pixel/pixel";
import {
  CRAZY_EGG_SCRIPT,
  crazyEggConfig,
  FAKE_CRAZY_EGG_SCRIPT,
  isCrazyEggPage,
} from "../../shared/crazy-egg/script";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-125 the Crazy Egg tracking script on /landing2", () => {
  it("REQ-125 the script is Crazy Egg's, verbatim: //script.crazyegg.com/pages/scripts/0110/3101.js, async", () => {
    expect(CRAZY_EGG_SCRIPT).toBe(
      "//script.crazyegg.com/pages/scripts/0110/3101.js",
    );
  });

  it("REQ-125 / REQ-1189 /landing2 — and, since Hans's call of 2026-11-28 (\"no matter what page we make … all of it should be on there\"), every landing page, one made later included, and the public pages beside them; never the app, a customer's document or the sign-in", () => {
    for (
      const p of [
        "/landing2",
        "/landing2/",
        "/",
        "/landing",
        "/landing3",
        "/landing4",
        "/landing5",
        "/landing6",
        "/landing17",
        "/contact",
        "/about",
        "/our-clients",
      ]
    ) {
      expect([p, isCrazyEggPage(p)]).toEqual([p, true]);
    }
    for (
      const p of [
        "/landing2x",
        "/landing2/other",
        "/landing-dict.js",
        "/welcome",
        "/dashboard",
        "/login",
        "/verify",
        "/settings",
        "/q/abc",
        "/i/abc",
        "/terms",
        "/privacy",
        "/admin",
        "/api/me",
      ]
    ) {
      expect([p, isCrazyEggPage(p)]).toEqual([p, false]);
    }
  });

  it("REQ-125 Crazy Egg's script on the real deploy; the app's own fake on the gate and a dev box", () => {
    expect(crazyEggConfig({ DENO_DEPLOY: "true" })).toEqual({
      mode: "real",
      src: CRAZY_EGG_SCRIPT,
    });
    expect(crazyEggConfig({ DENO_DEPLOYMENT_ID: "abc" }).mode).toBe("real");
    expect(crazyEggConfig({})).toEqual({
      mode: "fake",
      src: FAKE_CRAZY_EGG_SCRIPT,
    });
    expect(crazyEggConfig({ DENO_DEPLOY: " " }).mode).toBe("fake");
    expect(FAKE_CRAZY_EGG_SCRIPT).toBe("/crazy-egg-fake.js");
    const fakeFile = "front-end/static/crazy-egg-fake.js";
    expect(fs.existsSync(path.join(ROOT, fakeFile))).toBe(true);
    const js = read(fakeFile);
    expect(js).toMatch(/data-crazy-egg-loaded/);
    expect(js).not.toMatch(/crazyegg\.com/);
  });

  it("REQ-125 the app shell carries it, gated on the path: _app renders <CrazyEgg path={url.pathname} /> in the head; the component renders the async script with the mode on it", () => {
    const app = read("front-end/routes/_app.tsx");
    expect(app).toMatch(
      /import CrazyEgg from "\.\.\/components\/CrazyEgg\.tsx"/,
    );
    expect(app).toMatch(/<CrazyEgg path=\{url\.pathname\} \/>/);
    const comp = read("front-end/components/CrazyEgg.tsx");
    expect(comp).toMatch(/isCrazyEggPage\(path\)/);
    expect(comp).toMatch(/<script\s+async/);
    expect(comp).toMatch(/data-crazy-egg=\{CONFIG\.mode\}/);
    expect(comp).toMatch(/type="text\/javascript"/);
  });
});

describe("REQ-1189 every landing page carries the trackers — one made later included", () => {
  it("REQ-1189 a landing page is the front page, /landing, or /landing with a number — nothing else", () => {
    for (
      const p of [
        "/",
        "/landing",
        "/landing2",
        "/landing5",
        "/landing6",
        "/landing42",
        "/landing6/",
      ]
    ) {
      expect([p, isLandingPage(p)]).toEqual([p, true]);
    }
    for (
      const p of [
        "/landing6x",
        "/landing/6",
        "/landings",
        "/landing-dict.js",
        "/contact",
        "/login",
        "",
        "/q/landing6",
      ]
    ) {
      expect([p, isLandingPage(p)]).toEqual([p, false]);
    }
  });

  it("REQ-1189 the Meta Pixel and Crazy Egg load on a landing page nobody has added to a list: /landing6", () => {
    expect(isPixelPage("/landing6")).toBe(true);
    expect(isCrazyEggPage("/landing6")).toBe(true);
    // the pixel's own pages are what they were
    for (
      const p of [
        "/",
        "/landing",
        "/landing4",
        "/verify",
        "/welcome",
        "/login",
        "/settings",
        "/plan/pick",
      ]
    ) {
      expect([p, isPixelPage(p)]).toEqual([p, true]);
    }
    for (const p of ["/dashboard", "/q/abc", "/terms"]) {
      expect([p, isPixelPage(p)]).toEqual([p, false]);
    }
    // REQ-1274 — the company's pages carry the pixel now (the contact form is Meta's Contact)
    expect(isPixelPage("/contact")).toBe(true);
  });

  it("REQ-1189 Google Tag Manager and the Google tag are in the app shell's head for every page, and the shell reads a landing page as Spanish-first from the same rule", () => {
    const app = read("front-end/routes/_app.tsx");
    expect(app).toMatch(/<GoogleTagManager \/>/);
    // REQ-1286 — the Google tag is told when the visit is the team's own (it still loads)
    expect(app).toMatch(
      /<GoogleTag internal=\{internal\} area=\{pageAreaOf\(url\.pathname\)\} \/>/,
    );
    // REQ-1274 — the shell also hands the pixel what a page says this one load is (`events`)
    expect(app).toMatch(
      /<MetaPixel\s+path=\{url\.pathname\}\s+events=\{ctx\.state\.pixelEvents\}\s*\/>/,
    );
    expect(app).toMatch(/const spanishFirst = isLandingPage\(url\.pathname\)/);
    expect(app).not.toMatch(/url\.pathname === "\/landing5"/);
  });
});
