/**
 * What the pixel's stories share (REQ-080, REQ-229, REQ-1274): reading what the pixel was told —
 * the fake loader's record on the gate, Meta's own requests on the real services — and the few
 * steps every one of them takes (a fresh signed-in account, a wizard field, the pay page).
 */
import type { StoryTools } from "#shots";

export const JSON_HEADERS = { "content-type": "application/json" };
export const digits = () =>
  String(Math.floor(Math.random() * 9_000_000) + 1_000_000);

export interface PixelCall {
  name: string;
  id?: string;
  eventId?: string;
  params: Record<string, string>;
}

/** one call the fake loader recorded (`fbq`'s own arguments), as a PixelCall */
function toCall(args: unknown[]): PixelCall {
  const [verb, a, b, c] = args as [
    string,
    string,
    Record<string, unknown>?,
    { eventID?: string }?,
  ];
  if (verb === "init") return { name: "init", id: a, params: {} };
  // `fbq('set', 'autoConfig', false, id)` — the quiet boot (REQ-1274)
  if (verb === "set") {
    return { name: `set:${a}`, params: { value: String(b) } };
  }
  return {
    name: a,
    params: Object.fromEntries(
      Object.entries((b ?? {}) as Record<string, unknown>).map((
        [k, v],
      ) => [k, String(v)]),
    ),
    eventId: c?.eventID,
  };
}

/** a request Meta's own loader made, as a PixelCall; null for any other request */
function realCall(url: string): PixelCall | null {
  const u = new URL(url);
  if (u.hostname !== "www.facebook.com" || !u.pathname.startsWith("/tr")) {
    return null;
  }
  const params: Record<string, string> = {};
  for (const [k, v] of u.searchParams) {
    const m = /^cd\[(.+)\]$/.exec(k);
    if (m) params[m[1]] = v;
  }
  return {
    name: u.searchParams.get("ev") ?? "",
    id: u.searchParams.get("id") ?? undefined,
    eventId: u.searchParams.get("eid") ?? undefined,
    params,
  };
}

/**
 * REQ-1274 — every event the pixel was told, kept ACROSS navigations and origins. An event sent
 * on the way out of a page (a plan card pressed, the hand-off to the pay page) is gone with that
 * page's own record before a story can read it, so this listens instead: on fakes the fake loader
 * writes each call to the console ("[pm-pixel]" and the call as JSON); on the real deploy Meta's
 * loader sends each one to facebook.com/tr.
 */
export function watchSent(page: StoryTools["page"]) {
  const seen: PixelCall[] = [];
  const MARK = "[pm-pixel]";
  page.on("console", (msg: { text(): string }) => {
    const text = msg.text();
    if (!text.startsWith(MARK)) return;
    try {
      seen.push(toCall(JSON.parse(text.slice(MARK.length)) as unknown[]));
    } catch { /* not a call */ }
  });
  page.on("request", (req: { url(): string }) => {
    const call = realCall(req.url());
    if (call) seen.push(call);
  });
  return {
    /** everything since the last take */
    take: (): PixelCall[] => seen.splice(0),
    /** wait until `count` events of that name were sent (or the time is up); they stay for take() */
    async until(name: string, count = 1, ms = 20_000): Promise<PixelCall[]> {
      const end = Date.now() + ms;
      while (named(seen, name).length < count && Date.now() < end) {
        await page.waitForTimeout(100);
      }
      return named(seen, name);
    },
    /** let anything still on its way arrive (a console line is not instant) */
    settle: (ms = 600) => page.waitForTimeout(ms),
  };
}

/** is the pixel on this page at all? */
export const hasPixel = (page: StoryTools["page"]): Promise<boolean> =>
  page.evaluate(() =>
    typeof (globalThis as unknown as { fbq?: unknown }).fbq !== "undefined"
  );

/** the app's fake loader (the gate) rather than Meta's own (a run on the real services)? */
export const onFakes = (page: StoryTools["page"]): Promise<boolean> =>
  page.evaluate(() =>
    document.documentElement.getAttribute("data-meta-pixel") === "fake"
  );

/** the pixel's events since the last drain — the fake's record or the real loader's requests */
export function watchPixel(page: StoryTools["page"]) {
  const real: PixelCall[] = [];
  page.on("request", (req: { url(): string }) => {
    const call = realCall(req.url());
    if (call) real.push(call);
  });
  return async function drain(): Promise<PixelCall[]> {
    const fake = await page.evaluate(() => {
      // deno-lint-ignore no-explicit-any
      const w = globalThis as any;
      if (!Array.isArray(w.__pmPixel)) return null;
      const out = w.__pmPixel.slice();
      w.__pmPixel.length = 0;
      return out as unknown[][];
    }).catch(() => null);
    if (fake) {
      return fake.map(toCall);
    }
    const out = real.slice();
    real.length = 0;
    return out;
  };
}

/** the pixel id the page booted with: the fake's init call, or the real loader's request */
export function pixelIdOf(calls: PixelCall[]): string | undefined {
  return calls.find((c) => c.name === "init")?.id ??
    calls.find((c) => c.name === "PageView")?.id;
}

export const named = (calls: PixelCall[], name: string) =>
  calls.filter((c) => c.name === name);

/** a frame for the judge AFTER the page settled: the fake loader's ribbon (top left) names every
 *  event the pixel was told, and a key press on the body is the one harmless action that takes a frame */
export const frame = (page: StoryTools["page"]) =>
  page.locator("body").press("Shift");

/** on fakes the ribbon must read what the record says; on the real loader there is no ribbon */
export async function ribbonSays(
  page: StoryTools["page"],
  expect: StoryTools["expect"],
  text: string,
) {
  const ribbon = await page.locator("#pm-pixel-fake").textContent({
    timeout: 5_000,
  }).catch(() => null);
  if (ribbon !== null) {
    expect(
      ribbon.includes(text),
      `the ribbon names it: "${ribbon}" has "${text}"`,
    );
  }
}

/** English on this browser: the public pages are Spanish-first (REQ-002) */
export async function english(page: StoryTools["page"], baseUrl: string) {
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies(
    [...hosts].map((domain) => ({
      name: "pm_lang",
      value: "en",
      domain,
      path: "/",
    })),
  );
}

/** A fresh account (a new phone each run) signed in on the page's browser context. */
export async function signIn(
  http: StoryTools["http"],
  page: StoryTools["page"],
  baseUrl: string,
  profile: Record<string, string>,
) {
  const phone = `+1512${digits()}`;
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
    body: JSON.stringify({ language: "en", ...profile }),
  });
  await me.body?.cancel();
  const [name, value] = cookie.split("=");
  // the served app answers as 127.0.0.1 (the gate's BASE_URL) AND as localhost (APP_URL, the host
  // the fake's pay page and the return address are minted on, REQ-057/059): one app, both names
  const hosts = new Set([new URL(baseUrl).hostname, "localhost", "127.0.0.1"]);
  await page.context().addCookies([...hosts].flatMap((domain) => [
    { name, value, domain, path: "/" },
    { name: "pm_lang", value: "en", domain, path: "/" },
  ]));
  return { auth, phone, userId: body.userId as string };
}

/** a wizard text step: the island may still be hydrating when the input appears (a value typed
 *  before that leaves Continue disabled), so the fill is repeated until Continue takes it */
export async function fillStep(
  page: StoryTools["page"],
  selector: string,
  value: string,
): Promise<void> {
  const input = page.locator(selector);
  await input.waitFor({ timeout: 60_000 });
  for (let attempt = 0; attempt < 8; attempt++) {
    await input.fill(value);
    try {
      await page.locator("[data-cy='welcome-continue']:not([disabled])")
        .waitFor({ timeout: 1500 });
      return;
    } catch { /* not hydrated yet — fill again */ }
  }
  throw new Error(`the wizard never took "${value}" at ${selector}`);
}

/** REQ-059 — a paid pick goes to the pay page in this tab; pay there (the test card) and follow
 *  the receipt's "Back to DocuMonster" */
export async function pickPayAndGoBack(
  page: StoryTools["page"],
  expect: StoryTools["expect"],
  card: string,
): Promise<void> {
  await page.locator(`[data-cy='${card}']`).click();
  await page.waitForURL(
    (u: URL) => u.pathname === "/pay/fake" && u.searchParams.has("due"),
    { timeout: 60_000 },
  );
  await expect.see("Test pay page");
  await page.locator("[data-cy='fake-pay']").click();
  await expect.see("Paid.");
  await page.locator("[data-cy='fake-pay-back']").click();
}
