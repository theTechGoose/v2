/**
 * REQ-1239 — the client's sheet (12/7/26): "Make the screen bigger so they
 * can see the letters". In a real browser: Settings → Text size → Larger
 * makes the letters 30% bigger at once and on every page of the app after
 * that; nothing that fit before is cut or pushed off the screen, on a
 * desktop and on a phone; Normal puts it back. A person who never chose a
 * size gets no extra script at all.
 */
import { story, type StoryTools } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];
const PICK = "[data-cy='settings-text-size']";
const PAGES = ["/settings", "/dashboard", "/invoices", "/customers", "/field/tasks"];

/** the letters measured on every app page: the shell's own, plus the page's first heading and buttons */
const measure = () => {
  const px = (el: Element | null) => (el ? parseFloat(getComputedStyle(el).fontSize) : 0);
  const pick = (sel: string) => document.querySelector(sel);
  const probes: Record<string, number> = {
    search: px(pick("[data-cy='global-search-input']")),
    back: px(pick("[data-cy='nav-back']")),
    lang: px(pick("[data-cy='topbar-lang-en']")),
    heading: px(pick("main h1, main h2, h1, h2")),
  };
  const cut: string[] = [];
  for (const el of document.querySelectorAll("button, a.btn, .btn, .chip, label > span, h1, h2, h3")) {
    const h = el as HTMLElement;
    const r = h.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const name = `${h.tagName.toLowerCase()}[${h.dataset.cy ?? h.className.toString().slice(0, 24)}] ${
      (h.textContent ?? "").trim().slice(0, 24)
    }`;
    if (h.scrollWidth > h.clientWidth + 1 && getComputedStyle(h).overflowX !== "visible") cut.push(`cut: ${name}`);
    if (r.right > globalThis.innerWidth + 1 || r.left < -1) {
      // inside something that scrolls sideways on purpose is fine
      let p = h.parentElement, scrolls = false;
      while (p && !scrolls) {
        const o = getComputedStyle(p).overflowX;
        scrolls = o === "auto" || o === "scroll" || o === "hidden";
        p = p.parentElement;
      }
      if (!scrolls) cut.push(`off screen: ${name}`);
    }
  }
  return {
    probes,
    cut: [...new Set(cut)],
    pageWider: document.documentElement.scrollWidth - globalThis.innerWidth,
    meta: document.querySelector("meta[name='pm-text-size']")?.getAttribute("content") ?? null,
    script: document.querySelectorAll("script[src*='text-size']").length,
    scale: getComputedStyle(document.documentElement).getPropertyValue("--pm-text-scale").trim(),
  };
};

async function open(page: Page, path: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await page.locator("[data-cy='global-search-input']").waitFor({ state: "attached", timeout: 20_000 });
  await page.waitForLoadState("load");
  await page.waitForTimeout(700);
  return await page.evaluate(measure);
}

async function choose(page: Page, size: string) {
  await page.locator(PICK).waitFor({ timeout: 15_000 });
  const saved = page.waitForResponse((r) =>
    r.url().endsWith("/api/me") && r.request().method() === "PUT" && r.status() === 200
  );
  await page.locator(PICK).selectOption(size);
  await saved;
}

Deno.test("REQ-1239: Settings → Text size → Larger — the letters grow 30% at once and on every page after; nothing that fit before is cut or off the screen at 1280 px or 390 px; Normal puts it back and the extra script is gone", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Carla Fieldstone",
      address: "4601 Dick Pond Rd, Myrtle Beach, SC",
    });
    const today = new Date().toISOString().slice(0, 10);
    await send(http, auth, "POST", "/api/invoices", {
      customerId: customer.id,
      status: "sent",
      jobName: "Mowing and edging, front and back yard",
      amount: 6500,
      issuedDate: today,
      dueDate: today,
    });

    // before: every page at its normal size, and no extra script
    const before: Record<string, Awaited<ReturnType<typeof open>>> = {};
    for (const width of [1280, 390]) {
      for (const p of PAGES) before[`${p}@${width}`] = await open(page, p, width);
    }
    const first = before["/settings@1280"];
    expect.eq(first.script, 0, "a person who never chose a size loads no extra script");
    expect.eq(first.meta, "normal", "the page says the size is normal");
    expect(first.probes.search > 0 && first.probes.heading > 0, `the letters are measured (${JSON.stringify(first.probes)})`);

    // Larger, on Settings: the page follows without a reload
    await open(page, "/settings", 1280);
    await choose(page, "larger");
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).getPropertyValue("--pm-text-scale").trim() === "1.3",
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(500);
    const atOnce = await page.evaluate(measure);
    for (const [k, was] of Object.entries(first.probes) as [string, number][]) {
      expect(
        Math.abs(atOnce.probes[k] - was * 1.3) < 0.6,
        `at once, on Settings, "${k}" is 30% bigger: ${was}px → ${atOnce.probes[k]}px`,
      );
    }

    // every page after that, on a desktop and on a phone
    for (const width of [1280, 390]) {
      for (const p of PAGES) {
        const was = before[`${p}@${width}`];
        const now = await open(page, p, width);
        expect.eq(now.meta, "larger", `${p}: the page is served with the person's size`);
        expect.eq(now.script, 1, `${p}: the script is loaded`);
        for (const [k, v] of Object.entries(was.probes) as [string, number][]) {
          if (v === 0) continue;
          expect(
            Math.abs(now.probes[k] - v * 1.3) < 0.6,
            `${p} at ${width} px: "${k}" is 30% bigger (${v}px → ${now.probes[k]}px)`,
          );
        }
        const fresh = now.cut.filter((c) => !was.cut.includes(c));
        expect.eq(fresh.join(" | "), "", `${p} at ${width} px: nothing is cut or off the screen that was not before`);
        expect(
          now.pageWider <= Math.max(1, was.pageWider),
          `${p} at ${width} px: the page is no wider than the screen (${now.pageWider}px past, was ${was.pageWider}px)`,
        );
      }
    }

    // Normal again: back to the same sizes at once; after a reload the script is gone
    await open(page, "/settings", 1280);
    expect.eq(await page.locator(PICK).inputValue(), "larger", "Settings shows the saved size");
    await choose(page, "normal");
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).getPropertyValue("--pm-text-scale").trim() === "1",
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(400);
    const back = await page.evaluate(measure);
    expect.eq(JSON.stringify(back.probes), JSON.stringify(first.probes), "Normal puts every letter back");
    const again = await open(page, "/settings", 1280);
    expect.eq(again.script, 0, "after a reload the extra script is gone");
  }));

Deno.test("REQ-1239: in Spanish on a phone the picker reads whole, Large makes the letters 15% bigger, and a customer's invoice page keeps its own size", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Carla Fieldstone" });
    const today = new Date().toISOString().slice(0, 10);
    const inv = await send<{ id: string }>(http, auth, "POST", "/api/invoices", {
      customerId: customer.id,
      status: "sent",
      jobName: "Corte de pasto",
      amount: 6500,
      issuedDate: today,
      dueDate: today,
    });
    const was = await open(page, "/settings", 390);
    const options = await page.locator(`${PICK} option`).allTextContents();
    expect.eq(options.join(" | "), "Normal | Grande | Más grande", "the three sizes in Spanish");
    await page.locator(PICK).scrollIntoViewIfNeeded();
    const fits = await page.evaluate((sel: string) => {
      const card = (document.querySelector(sel) as HTMLElement).closest("[data-cy='settings-text']") as HTMLElement;
      const r = card.getBoundingClientRect();
      return r.left >= -1 && r.right <= globalThis.innerWidth + 1;
    }, PICK);
    expect(fits, "the picker's card fits a 390 px phone");
    await choose(page, "large");
    await page.waitForFunction(
      () => getComputedStyle(document.documentElement).getPropertyValue("--pm-text-scale").trim() === "1.15",
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForTimeout(400);
    const now = await page.evaluate(measure);
    expect(
      Math.abs(now.probes.search - was.probes.search * 1.15) < 0.6,
      `Large is 15% bigger (${was.probes.search}px → ${now.probes.search}px)`,
    );
    // the page the customer reads is shown as the customer sees it
    await page.goto(`/i/${inv.id}`);
    await page.waitForLoadState("load");
    const pub = await page.evaluate(() => ({
      script: document.querySelectorAll("script[src*='text-size']").length,
      scale: getComputedStyle(document.documentElement).getPropertyValue("--pm-text-scale").trim(),
    }));
    expect.eq(JSON.stringify(pub), JSON.stringify({ script: 0, scale: "" }), "the customer's invoice page is not scaled");
  }));
