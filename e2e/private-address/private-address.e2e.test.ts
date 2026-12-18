/**
 * REQ-1291 — found 2026-12-18 while proving REQ-1290 on production: the code page's address,
 * `/verify?phone=+1…`, held the person's phone as text, and every tracker sends the page's
 * address with its hits (Meta's pixel and gateway, Google Analytics). So the phone leaves the
 * address before any tag runs — and the page is still the page: it shows the number, a reload
 * keeps it, the language toggle keeps it, and the code signs the person in.
 */
import { story, type StoryTools } from "#shots";
import { english } from "../meta-pixel/_pixel.ts";

type Page = StoryTools["page"];

/** seven digits whose exchange never starts with 0 or 1 (a number a carrier would refuse) */
const digits = () =>
  String(2 + Math.floor(Math.random() * 8)) +
  String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");

/** the page's address as the page itself (and so any tag on it) reads it */
const address = (page: Page): Promise<string> =>
  page.evaluate(() => location.pathname + location.search);

const shown = (cell: string) =>
  `(${cell.slice(0, 3)}) ${cell.slice(3, 6)}-${cell.slice(6)}`;

/** what the address was when each tag's first call was made (the fakes record their calls) */
async function addressAtFirstTag(page: Page): Promise<string[]> {
  return await page.evaluate(() =>
    (window as unknown as { __pmAddr?: string[] }).__pmAddr ?? []
  );
}

Deno.test("REQ-1291: the code page's address never shows the phone to a tag — reached from the landing page, it is gone before the first tag runs; the page still shows the number, survives a reload and the language toggle, and the code signs in", (t) =>
  story(t, async ({ page, expect, baseUrl }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    // a witness that runs before every script of the page: the address each time the dataLayer or
    // the pixel is first given something
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      const seen: string[] = (w.__pmAddr = []) as string[];
      const note = (who: string) =>
        seen.push(`${who} ${location.pathname}${location.search}`);
      let layer: unknown;
      Object.defineProperty(w, "dataLayer", {
        configurable: true,
        get: () => layer,
        set: (v) => {
          if (layer === undefined) note("dataLayer");
          layer = v;
        },
      });
      let fbq: unknown;
      Object.defineProperty(w, "fbq", {
        configurable: true,
        get: () => fbq,
        set: (v) => {
          if (fbq === undefined) note("fbq");
          fbq = v;
        },
      });
    });
    await english(page, baseUrl);
    await page.goto("/");
    const cell = `512${digits()}`;
    await page.locator("#f-phone").fill(cell);
    await page.locator("#contact-form").evaluate((f: HTMLFormElement) =>
      f.requestSubmit()
    );
    await page.waitForURL((u: URL) => u.pathname === "/verify", {
      timeout: 60_000,
    });
    await expect.see(shown(cell));
    const first = await address(page);
    expect(
      !/phone=/.test(first) && !first.includes(cell),
      `the address holds no phone (${first})`,
    );
    expect(/[?&]px=lead/.test(first), "the rest of the address is kept");
    const atTags = await addressAtFirstTag(page);
    expect(
      atTags.length >= 2,
      `the tags started (${atTags.join(" | ")})`,
    );
    expect(
      atTags.every((a) => !a.includes(cell) && !/phone=/.test(a)),
      `it was gone before the first tag ran (${atTags.join(" | ")})`,
    );

    // a reload: the same page, the same number
    await page.reload();
    await expect.see(shown(cell));
    expect.eq(
      new URL(page.url()).pathname,
      "/verify",
      "a reload stays on the code page",
    );
    // the language toggle: the same page in Spanish, the same number
    await page.locator("a[href*='lang=es']").first().click();
    await page.waitForURL((u: URL) =>
      u.pathname === "/verify" && u.searchParams.get("lang") === "es"
    );
    await expect.see(shown(cell));
    expect(
      !(await address(page)).includes(cell),
      "still no phone in the address",
    );

    // the code signs in (the gate's master code)
    const slots = page.locator("input[inputmode=numeric]");
    await slots.first().waitFor({ state: "visible" });
    for (let attempt = 0; attempt < 8; attempt++) {
      // typed until the island holds it (a digit typed before hydration is lost)
      for (let i = 0; i < await slots.count(); i++) {
        await slots.nth(i).fill("0");
      }
      try {
        await page.waitForURL((u: URL) => u.pathname !== "/verify", {
          timeout: 4_000,
        });
        break;
      } catch { /* not hydrated yet — type again */ }
    }
    expect(
      !["/verify", "/", "/login"].includes(new URL(page.url()).pathname),
      `the code signed the person in (${page.url()})`,
    );
  }));

Deno.test("REQ-1291: the code page opened straight from the login form's address, and the team's code page, lose the phone and the e-mail the same way", (t) =>
  story(t, async ({ page, expect }) => {
    const cell = `512${digits()}`;
    await page.goto(
      `/verify?phone=${encodeURIComponent(`+1${cell}`)}&lang=en&from=login`,
    );
    await expect.see(shown(cell));
    expect.eq(
      await address(page),
      "/verify?lang=en&from=login",
      "the phone is out of the address, the rest in place",
    );
    await page.context().clearCookies();
    await page.goto(
      `/verify-internal?email=${
        encodeURIComponent("story@blackhole.postmarkapp.com")
      }`,
    );
    await expect.see("story@blackhole.postmarkapp.com");
    expect.eq(
      await address(page),
      "/verify-internal",
      "the e-mail is out of the address",
    );
    await page.reload();
    await expect.see("story@blackhole.postmarkapp.com");
  }));
