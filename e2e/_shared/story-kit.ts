/**
 * What the client-issue stories of 2026-12-10 (REQ-1217 onward) share: signing
 * a fresh account in past onboarding, clicking an island's control until the
 * page shows the effect, and typing the way a person does — one key at a time.
 */
import type { StoryTools } from "#shots";
import { answerQuestions, type AnswerOptions } from "./onboarding-answers.ts";

export const JSON_HEADERS = { "content-type": "application/json" };

type Http = StoryTools["http"];
type Page = StoryTools["page"];

/** a US cell that is a real number shape: exchange 200–499 (never 1xx, never 555) */
export function storyPhone(): string {
  const exchange = 200 + Math.floor(Math.random() * 300);
  const line = String(Math.floor(Math.random() * 10_000)).padStart(4, "0");
  return `+1512${exchange}${line}`;
}

/**
 * A worker cell nobody holds, as ten digits — fictional (555-01xx, in one of
 * ten area codes). A worker's cell is their sign-in and unique across ALL
 * accounts, so the story's own (new) account cannot know which are taken:
 * a throwaway worker proves the cell free and is deleted again. (REQ-1238's
 * story looked only at its own account and met a held cell 14 times in 100
 * on a long-lived dev database, 2026-12-11.)
 */
export async function freeWorkerCell(
  http: Http,
  auth: Record<string, string>,
): Promise<string> {
  const areas = ["843", "512", "214", "305", "404", "415", "602", "702", "713", "801"];
  for (let i = 0; i < 60; i++) {
    const area = areas[Math.floor(Math.random() * areas.length)];
    const cell = `${area}55501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name: "Probe", phoneNumber: cell, pin: "1234" }),
    });
    const body = await r.json().catch(() => null) as { id?: string } | null;
    if (r.status === 201 && body?.id) {
      await send(http, auth, "DELETE", `/api/field/workers/${body.id}`);
      return cell;
    }
  }
  throw new Error("no free fictional worker cell");
}

export interface SignedIn {
  /** headers that carry the session cookie, for the story's own API calls */
  auth: Record<string, string>;
  cookie: string;
  phone: string;
  userId: string;
}

export interface SignInOptions extends AnswerOptions {
  lang?: "en" | "es";
  /** leave the account in the welcome wizard (default: answer every question) */
  skipOnboarding?: boolean;
}

/** a fresh account, signed in on `page`, past onboarding unless asked otherwise */
export async function signIn(
  http: Http,
  page: Page,
  baseUrl: string,
  opts: SignInOptions = {},
): Promise<SignedIn> {
  const lang = opts.lang ?? "en";
  const phone = storyPhone();
  const r = await http("/api/auth/verify", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ phoneNumber: phone, code: "000000" }),
  });
  let body = await r.json();
  let cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  if (body.recoverable === true) {
    const f = await http("/api/auth/start-fresh", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ token: body.recoveryToken }),
    });
    body = await f.json();
    cookie = (f.headers.get("set-cookie") ?? "").split(";")[0];
  }
  if (!cookie) {
    throw new Error(`sign-in: no session cookie (${JSON.stringify(body)})`);
  }
  const auth = { ...JSON_HEADERS, cookie };
  const me = await http("/api/me", {
    method: "PUT",
    headers: auth,
    body: JSON.stringify({ language: lang, name: opts.name ?? "Story Owner" }),
  });
  await me.body?.cancel();
  if (!opts.skipOnboarding) {
    await answerQuestions(http, auth, { ...opts, name: opts.name ?? "Story Owner" });
  }
  const [name, value] = cookie.split("=");
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies(
    [...hosts].flatMap((domain) => [
      { name, value, domain, path: "/" },
      { name: "pm_lang", value: lang, domain, path: "/" },
    ]),
  );
  return { auth, cookie, phone, userId: String(body.userId ?? "") };
}

/** POST/PUT JSON as the signed-in account; throws with the body when the answer is not ok */
export async function send<T = unknown>(
  http: Http,
  auth: Record<string, string>,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const r = await http(path, {
    method,
    headers: auth,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

/** an island may still be hydrating when its control appears: click until the page shows the effect */
export async function clickUntil(
  page: Page,
  selector: string,
  done: () => Promise<boolean>,
): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await done()) return;
    try {
      await page.locator(selector).first().click({ timeout: 2_000 });
    } catch {
      // not there or not clickable yet: the polls below say whether the effect landed
    }
    for (let i = 0; i < 5; i++) {
      if (await done()) return;
      await page.waitForTimeout(200);
    }
  }
  throw new Error(`${selector}: the click never took`);
}

/** is anything matching `selector` on the page and visible */
export async function shows(page: Page, selector: string): Promise<boolean> {
  return await page.locator(selector).first().isVisible().catch(() => false);
}

/**
 * Empty a text box and type `text` into it one key at a time (a person's
 * typing: one input event per key, which `fill` does not give). Retries while
 * the island is still hydrating: the box must end up holding the text.
 */
export async function typeKeys(
  page: Page,
  selector: string,
  text: string,
): Promise<void> {
  const box = page.locator(selector).first();
  for (let attempt = 0; attempt < 6; attempt++) {
    await box.click({ timeout: 5_000 });
    await box.fill("");
    await box.pressSequentially(text, { delay: 25 });
    if ((await box.inputValue()) === text) return;
    await page.waitForTimeout(300);
  }
  throw new Error(`${selector}: never held "${text}"`);
}

/**
 * REQ-1243 — a row's controls fit: each visible one sits inside `row` and the screen, its words
 * are not cut, and no two of them overlap. Answers the problems found, one line each ([] = fits).
 */
export async function layoutProblems(
  page: Page,
  row: string,
  controls: string[],
): Promise<string[]> {
  return await page.evaluate(({ row, controls }) => {
    const out: string[] = [];
    const box = document.querySelector(row);
    if (!box) return [`${row}: not on the page`];
    const r = box.getBoundingClientRect();
    const rects: Array<[string, DOMRect]> = [];
    for (const sel of controls) {
      const el = box.querySelector(sel) as HTMLElement | null;
      if (!el) {
        out.push(`${sel}: not in ${row}`);
        continue;
      }
      const c = el.getBoundingClientRect();
      if (c.width === 0 || c.height === 0) {
        out.push(`${sel}: not visible`);
        continue;
      }
      if (c.left < r.left - 1 || c.right > r.right + 1 || c.top < r.top - 1 || c.bottom > r.bottom + 1) {
        out.push(`${sel}: outside ${row} (${Math.round(c.left)}..${Math.round(c.right)} in ${Math.round(r.left)}..${Math.round(r.right)})`);
      }
      if (c.left < -1 || c.right > globalThis.innerWidth + 1) out.push(`${sel}: off the screen`);
      if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA" && el.scrollWidth > el.clientWidth + 1) {
        out.push(`${sel}: its words are cut (${el.scrollWidth} > ${el.clientWidth})`);
      }
      rects.push([sel, c]);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const [a, ra] = rects[i];
        const [b, rb] = rects[j];
        const overlap = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) > 1 &&
          Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top) > 1;
        if (overlap) out.push(`${a} overlaps ${b}`);
      }
    }
    return out;
  }, { row, controls });
}
