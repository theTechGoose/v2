/**
 * REQ-1290 — Raphael, 2026-12-18, on what Meta's "automatic advanced matching" sends with every
 * visitor's page view (the site's own phone number and a sample customer's e-mail, scanned off
 * the page): "why would we do this and not send the real phone number when we get it?" … "is
 * this normal, it doesnt seem like it is." — and to "turn the automatic setting off and send the
 * typed details to the pixel ourselves at submit": "okay do that."
 *
 * The stories run on the fakes: the stand-in pixel records every `fbq` call on `window.__pmPixel`
 * and refuses a second start the way Meta's library does (a start that already carried a person's
 * data takes no more — recorded as `initRefused`). So: the page starts the pixel with nothing
 * about anyone; when a form is accepted the pixel is started again with the SHA-256 hashes of
 * what was typed and the browser's own id, and only then is the Lead sent.
 */
import { story, type StoryTools } from "#shots";
import { answerQuestions } from "../_shared/onboarding-answers.ts";
import { english, signIn } from "../meta-pixel/_pixel.ts";

type Page = StoryTools["page"];

/** seven digits whose exchange never starts with 0 or 1 (a number a carrier would refuse) */
const digits = () =>
  String(2 + Math.floor(Math.random() * 8)) +
  String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");

async function sha(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(buf)).map((b) =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

/** an island's button is on the page before it hydrates: click until the page shows the effect */
async function clickUntil(
  page: Page,
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await done()) return;
    try {
      await page.locator(selector).click({ timeout: 2_000 });
    } catch {
      // the button is gone or not clickable yet
    }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

interface Seen {
  /** every call the pixel was given, as [verb, …] with a start's person data last */
  calls: { verb: string; name: string; data: Record<string, string> | null }[];
  id: string;
}

/** what the pixel was told so far and the browser's own id, in one read */
function seen(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __pmPixel?: unknown[][];
      __pmVid?: string;
    };
    return {
      calls: (w.__pmPixel ?? []).map((c) => ({
        verb: String(c[0]),
        name: String(c[1] ?? ""),
        data: c[0] === "init" || c[0] === "initRefused"
          ? (c[2] as Record<string, string> | undefined) ?? null
          : null,
      })),
      id: w.__pmVid ?? "",
    };
  });
}

async function pixelUp(page: Page) {
  await page.waitForFunction(
    () =>
      ((window as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
        .some((c) => c[1] === "PageView"),
    undefined,
    { timeout: 15_000 },
  );
}

Deno.test("REQ-1290: the campaign page starts the pixel with nothing about anyone; when the form is accepted the pixel is given the hashes of what was typed and the browser's id, and only then the Lead", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/try-monster-assist");
    await pixelUp(page);
    const start = await seen(page);
    const starts = start.calls.filter((c) => c.verb === "init");
    expect.eq(starts.length, 1, "the page starts the pixel once");
    expect.eq(
      JSON.stringify(starts[0].data),
      "null",
      "…with nothing about the visitor",
    );
    expect(/^[a-f0-9]{64}$/.test(start.id), "the browser has its own id");

    // the three questions, then the person
    const q = (id: string) =>
      page.locator(`[data-cy='l4-lead-q'][data-q='${id}']`);
    await clickUntil(
      page,
      "[data-cy='l4-lead-q'][data-q='role'] label:has(input[value='owner'])",
      () => q("trade").isVisible(),
    );
    await q("trade").locator("label:has(input[value='remodeling'])").click();
    await q("timing").waitFor({ state: "visible" });
    await q("timing").locator("label:has(input[value='week'])").click();
    await page.locator("#lead-name").waitFor({ state: "visible" });
    const cell = `512${digits()}`;
    await page.locator("#lead-name").fill("  Marta Elena Ruiz ");
    await page.locator("#lead-business").fill("Ruiz Remodeling");
    await page.locator("#lead-phone").fill(cell);
    await page.locator("#lead-email").fill("Marta@RuizRemodeling.example");
    await page.locator("#lead-consent").check();
    const typed = await seen(page);
    expect.eq(
      typed.calls.filter((c) => c.verb === "init").length,
      1,
      "typing tells the pixel nothing: still the one start",
    );
    await page.locator("[data-cy='l4-lead-submit']").click();
    await page.locator("[data-cy='l4-lead-done']").waitFor({
      state: "visible",
      timeout: 30_000,
    });
    await page.waitForFunction(
      () =>
        ((window as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
          .some((c) => c[1] === "Lead"),
      undefined,
      { timeout: 15_000 },
    );
    const done = await seen(page);
    const second = done.calls.findIndex((c, i) => c.verb === "init" && i > 0);
    const lead = done.calls.findIndex((c) => c.name === "Lead");
    expect(second > 0, "the pixel is started again when the form is accepted");
    expect(second < lead, "…before the Lead is sent");
    const applied = done.calls.findIndex((c) => c.name === "SubmitApplication");
    expect(
      applied > second,
      "…and before the request's SubmitApplication: no event of theirs goes out without them",
    );
    expect.eq(
      JSON.stringify(done.calls[second].data),
      JSON.stringify({
        em: await sha("marta@ruizremodeling.example"),
        ph: await sha(`1${cell}`),
        fn: await sha("marta"),
        ln: await sha("ruiz"),
        external_id: start.id,
      }),
      "with the hashes of the e-mail, the phone, the first and the last name typed, and the browser's id",
    );
    expect.eq(
      done.calls.filter((c) => c.verb === "initRefused").length,
      0,
      "Meta's library would take it: the first start carried no person",
    );
    expect.eq(
      done.calls.filter((c) => c.name === "Lead").length,
      1,
      "one Lead",
    );
    // nothing typed is in what the pixel was told
    const told = JSON.stringify(done.calls).toLowerCase();
    expect(
      !told.includes("marta") && !told.includes(cell) &&
        !told.includes("ruizremodeling"),
      "the pixel is told hashes only — nothing of the text",
    );
    expect.eq(
      await page.locator("[data-cy='l4-lead-done']").count(),
      1,
      "the form's thank-you is on the page",
    );
  }));

Deno.test("REQ-1290: the sign-up card tells the pixel the phone's hash and the browser's id when the code goes out — before its Lead", (t) =>
  story(t, async ({ page, expect }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/landing2");
    await pixelUp(page);
    const start = await seen(page);
    expect.eq(
      JSON.stringify(start.calls.filter((c) => c.verb === "init")[0]?.data),
      "null",
      "the page starts the pixel with nothing about the visitor",
    );
    const cell = `512${digits()}`;
    await page.locator("#reg-consent").waitFor({ state: "visible" });
    for (let i = 0; i < 10; i++) {
      // the card is on the page before it hydrates: a tick that is kept is the sign
      await page.locator("#reg-consent").check();
      await page.locator("#reg-phone").fill(cell);
      if (await page.locator("[data-cy='l2-send-code']").isEnabled()) break;
      await page.waitForTimeout(300);
    }
    await page.locator("[data-cy='l2-send-code']").click();
    await page.waitForFunction(
      () =>
        ((window as unknown as { __pmPixel?: unknown[][] }).__pmPixel ?? [])
          .some((c) => c[1] === "Lead"),
      undefined,
      { timeout: 30_000 },
    );
    const done = await seen(page);
    const second = done.calls.findIndex((c, i) => c.verb === "init" && i > 0);
    const lead = done.calls.findIndex((c) => c.name === "Lead");
    expect(second > 0 && second < lead, "started again before the Lead");
    expect.eq(
      JSON.stringify(done.calls[second].data),
      JSON.stringify({ ph: await sha(`1${cell}`), external_id: start.id }),
      "with the phone's hash and the browser's id",
    );
    expect.eq(
      done.calls.filter((c) => c.verb === "initRefused").length,
      0,
      "nothing Meta's library would refuse",
    );
  }));

/** every call the stand-in pixel was given, across navigations (it writes each to the console) */
function watchCalls(page: Page) {
  const got: unknown[][] = [];
  const MARK = "[pm-pixel]";
  page.on("console", (msg: { text(): string }) => {
    const text = msg.text();
    if (!text.startsWith(MARK)) return;
    try {
      got.push(JSON.parse(text.slice(MARK.length)) as unknown[]);
    } catch { /* not a call */ }
  });
  return {
    take: (): unknown[][] => got.splice(0),
    async until(name: string, ms = 30_000): Promise<unknown[][]> {
      const end = Date.now() + ms;
      while (!got.some((c) => c[1] === name) && Date.now() < end) {
        await page.waitForTimeout(100);
      }
      await page.waitForTimeout(400);
      return got.slice();
    },
  };
}

/** where the first start that carries a person is, and what it carries */
function handOver(calls: unknown[][]) {
  const at = calls.findIndex((c) =>
    c[0] === "init" && c[2] != null && typeof c[2] === "object"
  );
  return {
    at,
    data: at < 0 ? null : calls[at][2] as Record<string, string>,
    refused: calls.filter((c) => c[0] === "initRefused").length,
  };
}

Deno.test("REQ-1290: the contact form tells the pixel who wrote — the hashes of the e-mail and the name typed, and the browser's id — before its Contact", (t) =>
  story(t, async ({ page, expect, baseUrl }) => {
    const calls = watchCalls(page);
    await english(page, baseUrl);
    await page.goto("/contact");
    await expect.see("Get in touch");
    await calls.until("PageView");
    const id = await page.evaluate(() =>
      (window as unknown as { __pmVid?: string }).__pmVid ?? ""
    );
    const email = `Ana-${digits()}@blackhole.postmarkapp.com`;
    const form = page.locator("form:has([data-cy='contact-email'])");
    const send = form.locator("button[type='submit']");
    // filled until the form holds it (a value typed before hydration is lost on the island's first render)
    let taken: { json(): Promise<Record<string, unknown>> } | null = null;
    for (let attempt = 0; attempt < 8 && !taken; attempt++) {
      await page.locator("[data-cy='contact-name']").fill("Ana López");
      await page.locator("[data-cy='contact-email']").fill(email);
      await page.locator("[data-cy='contact-subject']").fill("A question");
      await page.locator("[data-cy='contact-message']").fill(
        "Do you work with painters?",
      );
      const answer = page.waitForResponse(
        (r: { url(): string; request(): { method(): string } }) =>
          r.url().includes("/api/contact") && r.request().method() === "POST",
        { timeout: 4_000 },
      ).catch(() => null);
      await send.click();
      taken = await answer;
    }
    expect(taken !== null, "the contact form was posted");
    const all = await calls.until("Contact");
    const who = handOver(all);
    const contact = all.findIndex((c) => c[1] === "Contact");
    expect(contact > 0, "the form's Contact was sent");
    expect(who.at > 0 && who.at < contact, "the person is told before it");
    expect.eq(
      JSON.stringify(who.data),
      JSON.stringify({
        em: await sha(email.toLowerCase()),
        fn: await sha("ana"),
        ln: await sha("lópez"),
        external_id: id,
      }),
      "the hashes of the address and the name typed, and the browser's id",
    );
    expect.eq(who.refused, 0, "nothing Meta's library would refuse");
  }));

Deno.test("REQ-1290: the code page's Lead names its person — the hash of the phone the code went to, and the browser's id — before the Lead", (t) =>
  story(t, async ({ page, expect, baseUrl }) => {
    const calls = watchCalls(page);
    await english(page, baseUrl);
    await page.goto("/");
    await calls.until("PageView");
    calls.take();
    const cell = `512${digits()}`;
    await page.locator("#f-phone").fill(cell);
    await page.locator("#contact-form").evaluate((f: HTMLFormElement) =>
      f.requestSubmit()
    );
    await page.waitForURL(
      (u: URL) =>
        u.pathname === "/verify" && u.searchParams.get("px") === "lead",
      { timeout: 60_000 },
    );
    await expect.see("code");
    const all = (await calls.until("Lead")).filter((c) => c[0] !== "set");
    const id = await page.evaluate(() =>
      (window as unknown as { __pmVid?: string }).__pmVid ?? ""
    );
    const start = all.findIndex((c) => c[0] === "init");
    const who = handOver(all);
    const lead = all.findIndex((c) => c[1] === "Lead");
    expect(
      start >= 0 && all[start].length === 2,
      "the code page starts the pixel with nothing about anyone",
    );
    expect(lead > 0, "the Lead was sent");
    expect(who.at > start && who.at < lead, "the person is told before it");
    expect.eq(
      JSON.stringify(who.data),
      JSON.stringify({ ph: await sha(`1${cell}`), external_id: id }),
      "the hash of the phone the code went to, and the browser's id",
    );
    expect.eq(who.refused, 0, "nothing Meta's library would refuse");
  }));

Deno.test("REQ-1290: the dashboard's registration names the account's person — the hashes of its phone, e-mail and name — before CompleteRegistration", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const calls = watchCalls(page);
    const { auth, phone } = await signIn(http, page, baseUrl, {});
    const email = `Reg-${digits()}@blackhole.postmarkapp.com`;
    await answerQuestions(http, auth, { name: "Reg Story", email });
    await page.goto("/dashboard");
    const all = await calls.until("CompleteRegistration");
    const who = handOver(all);
    const reg = all.findIndex((c) => c[1] === "CompleteRegistration");
    expect(reg > 0, "the registration was sent");
    expect(who.at > 0 && who.at < reg, "the person is told before it");
    const data = who.data ?? {};
    expect.eq(
      [data.em, data.ph, data.fn, data.ln].join(" "),
      [
        await sha(email.toLowerCase()),
        await sha(phone.replace(/\D/g, "")),
        await sha("reg"),
        await sha("story"),
      ].join(" "),
      "the hashes of the account's e-mail, phone, first and last name",
    );
    expect.eq(who.refused, 0, "nothing Meta's library would refuse");
    const told = JSON.stringify(all).toLowerCase();
    expect(
      !told.includes(phone.replace(/\D/g, "")) && !told.includes("blackhole"),
      "hashes only — nothing of the text",
    );
  }));
