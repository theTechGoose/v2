/**
 * REQ-1269 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a conversation can be
 * renamed. In a real browser:
 *   1. /assistant: every conversation row shows "Edit" in words at rest; it
 *      opens the row's name in place, Save keeps it on the thread (read back
 *      from the API) and the row reads it — after a reload too. On a phone in
 *      Spanish the docked list's rows read "Editar", whole, inside the row.
 *   2. /communications: a thread with a number that is not a customer's reads
 *      the number and its Edit names it in place (our thread record; the row
 *      and the open conversation's header then read the name); a customer's
 *      thread reads the customer's name and its Edit opens the customer's own
 *      edit form. Fits at 390 px; "Editar" in Spanish.
 *
 * A story must never buy a number or text anyone, so the line and the threads
 * are written straight into the served app's KV by backend/scripts/
 * seed-story-line.ts and seed-story-threads.ts (fictional 555-01xx numbers).
 * Run with KV_PATH set to the served app's KV file.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, layoutProblems, send, shows, signIn, typeKeys } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];
const ROOT = new URL("../..", import.meta.url).pathname;
const n2 = () => String(Math.floor(Math.random() * 100)).padStart(2, "0");

async function script(args: string[]): Promise<string[]> {
  const kv = Deno.env.get("KV_PATH");
  if (!kv) throw new Error("needs KV_PATH: the served app's KV file (the one its backend was started with)");
  let envFile: string[] = [];
  try {
    Deno.statSync(`${ROOT}.env`);
    envFile = [`--env-file=${ROOT}.env`]; // the served backend's own secrets key seals the line
  } catch { /* no .env: both sides use the dev key */ }
  const out = await new Deno.Command("deno", {
    args: ["run", "-A", "--unstable-kv", ...envFile, ...args],
    cwd: `${ROOT}backend`,
    env: { KV_PATH: kv },
    stdout: "piped",
    stderr: "piped",
  }).output();
  if (!out.success) throw new Error(`${args[0]}: ${new TextDecoder().decode(out.stderr)}`);
  return new TextDecoder().decode(out.stdout).trim().split("\n").map((l) => l.trim()).filter(Boolean);
}

/** the row's Edit: words, visible at rest, whole, inside its row, clear of the title */
const rowEditFacts = ({ row, edit, title }: { row: string; edit: string; title: string }) => {
  const r = document.querySelector(row) as HTMLElement | null;
  const e = r?.querySelector(edit) as HTMLElement | null;
  const t = r?.querySelector(title) as HTMLElement | null;
  if (!r || !e || !t) return { found: false, text: "", ok: false, why: "missing" };
  const rr = r.getBoundingClientRect(), er = e.getBoundingClientRect(), tr = t.getBoundingClientRect();
  const visible = er.width > 0 && er.height > 0 && getComputedStyle(e).visibility !== "hidden" && Number(getComputedStyle(e).opacity) > 0.5;
  const inside = er.left >= rr.left - 1 && er.right <= rr.right + 1 && er.top >= rr.top - 1 && er.bottom <= rr.bottom + 1;
  const cut = e.scrollWidth > e.clientWidth + 1;
  const overlap = tr.right > er.left + 1 && tr.left < er.right - 1 && tr.bottom > er.top + 1 && tr.top < er.bottom - 1;
  const onScreen = er.right <= globalThis.innerWidth + 1 && er.left >= -1;
  return {
    found: true,
    text: e.textContent?.trim() ?? "",
    ok: visible && inside && !cut && !overlap && onScreen,
    why: JSON.stringify({ visible, inside, cut, overlap, onScreen }),
  };
};

const asstRow = (id: string) => `[data-cy='asst-thread'][data-id='${id}']`;

Deno.test("REQ-1269: /assistant — every conversation row shows Edit; it renames the thread in place, the name is kept on the thread and titles its row, after a reload too; in Spanish on a phone the docked rows read Editar, whole", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const a = await send<{ id: string }>(http, auth, "POST", "/api/agents/conversations", {});
    await send(http, auth, "POST", `/api/agents/conversations/${a.id}/draft`, { note: "Need a quote for a backyard patio" });
    const b = await send<{ id: string }>(http, auth, "POST", "/api/agents/conversations", {});

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/assistant");
    await page.locator(`${asstRow(a.id)} [data-cy='asst-thread-edit']`).waitFor({ timeout: 20_000 });
    for (const id of [a.id, b.id]) {
      const f = await page.evaluate(rowEditFacts, { row: asstRow(id), edit: "[data-cy='asst-thread-edit']", title: "[data-cy='asst-thread-title']" });
      expect.eq(f.text, "Edit", "the row's control reads Edit");
      expect(f.ok, `Edit is on the row at rest, whole, clear of the title: ${f.why}`);
    }
    const oldTitle = (await page.locator(`${asstRow(a.id)} [data-cy='asst-thread-title']`).innerText()).trim();

    await clickUntil(page, `${asstRow(a.id)} [data-cy='asst-thread-edit']`, () => shows(page, "[data-cy='asst-thread-name']"));
    expect.eq(await page.locator("[data-cy='asst-thread-name']").inputValue(), oldTitle, "the name box opens with the row's title");
    await page.locator("[data-cy='asst-thread-name']").fill("");
    await typeKeys(page, "[data-cy='asst-thread-name']", "Maria's backyard");
    const put = page.waitForResponse((r) => r.url().endsWith(`/api/agents/conversations/${a.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='asst-thread-save']").click();
    expect.eq((await put).status(), 200, "saved");
    await page.locator(`${asstRow(a.id)} [data-cy='asst-thread-title']:text-is("Maria's backyard")`).waitFor({ timeout: 10_000 });
    expect.eq(await page.locator("[data-cy='asst-thread-name']").count(), 0, "the box closed");
    await page.screenshot({ path: `${folder}/asst-thread-renamed-1280.png` });

    const rows = await send<Array<{ id: string; name?: string; userId: string }>>(http, auth, "GET", "/api/agents/conversations");
    expect.eq(rows.find((r) => r.id === a.id)?.name, "Maria's backyard", "kept on the thread record");
    expect.eq(rows.find((r) => r.id === b.id)?.name, undefined, "the other thread is untouched");

    await page.reload();
    await page.locator(`${asstRow(a.id)} [data-cy='asst-thread-title']:text-is("Maria's backyard")`).waitFor({ timeout: 20_000 });

    // Cancel changes nothing
    await clickUntil(page, `${asstRow(a.id)} [data-cy='asst-thread-edit']`, () => shows(page, "[data-cy='asst-thread-name']"));
    expect.eq(await page.locator("[data-cy='asst-thread-name']").inputValue(), "Maria's backyard", "the saved name is in the box");
    await page.locator("[data-cy='asst-thread-name']").fill("Something else");
    await page.locator("[data-cy='asst-thread-cancel']").click();
    await page.locator(`${asstRow(a.id)} [data-cy='asst-thread-title']:text-is("Maria's backyard")`).waitFor({ timeout: 5_000 });

    // a phone, in Spanish: the conversations dock into the ☰ drawer
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const host = new URL(baseUrl).hostname;
    await page.context().addCookies(
      [...new Set([host, "localhost", "127.0.0.1"])].map((domain) => ({ name: "pm_lang", value: "es", domain, path: "/" })),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/assistant");
    const menu = page.locator("[data-cy='mobile-menu']");
    await menu.waitFor({ timeout: 20_000 });
    await page.locator(`${asstRow(b.id)} [data-cy='asst-thread-edit']`).waitFor({ state: "attached", timeout: 20_000 });
    await clickUntil(page, "[data-cy='mobile-menu']", () => page.locator("aside.threads.threads--dock").isVisible());
    await page.waitForTimeout(500); // the drawer slides
    for (const id of [a.id, b.id]) {
      await page.locator(asstRow(id)).scrollIntoViewIfNeeded();
      const f = await page.evaluate(rowEditFacts, { row: asstRow(id), edit: "[data-cy='asst-thread-edit']", title: "[data-cy='asst-thread-title']" });
      expect.eq(f.text, "Editar", "Editar in Spanish");
      expect(f.ok, `390 px: Editar is whole inside its row: ${f.why}`);
    }
    await page.screenshot({ path: `${folder}/asst-threads-390-es.png` });
    await clickUntil(page, `${asstRow(b.id)} [data-cy='asst-thread-edit']`, () => shows(page, "[data-cy='asst-thread-name']"));
    const open = await layoutProblems(page, "[data-cy='asst-thread-rename']", [
      "[data-cy='asst-thread-name']",
      "[data-cy='asst-thread-save']",
      "[data-cy='asst-thread-cancel']",
    ]);
    expect.eq(open.join(" | "), "", "390 px: the open name box fits");
    expect.eq((await page.locator("[data-cy='asst-thread-save']").innerText()).trim(), "Guardar", "Save in Spanish");
    await page.screenshot({ path: `${folder}/asst-thread-rename-390-es.png` });
  }));

const commsRow = (peer: string) => `.comms-thread-row:has([data-cy='comms-thread'][data-peer='${peer}'])`;

async function openPhone(page: Page) {
  await page.goto("/communications");
  await page.locator("[data-cy='comms-page'][data-mode='line']").waitFor({ timeout: 20_000 });
  await page.locator("[data-cy='comms-thread-edit']").first().waitFor({ timeout: 10_000 });
  await page.waitForLoadState("load");
}

Deno.test("REQ-1269: /communications — a number that is not a customer's is named in place (our thread record) and the row and header read the name; a customer's thread reads the customer's name and its Edit opens the customer's edit form; fits at 390 px; Editar in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Line Owner" });
    const me = await send<{ id?: string; user?: { id: string } }>(http, auth, "GET", "/api/me");
    const userId = String(me.id ?? me.user?.id);
    const line = `+1843555${"01"}${n2()}`;
    await script(["scripts/seed-story-line.ts", userId, line]);
    const stranger = `+1512555${"01"}${n2()}`;
    let customerPeer = `+1512555${"01"}${n2()}`;
    while (customerPeer === stranger) customerPeer = `+1512555${"01"}${n2()}`;
    const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Ruiz", phoneNumber: customerPeer });
    const [strangerId] = await script(["scripts/seed-story-threads.ts", line, stranger, customerPeer]);
    await page.route("https://esm.sh/**", (r) => r.abort()); // the softphone's SDK is not this story's

    await page.setViewportSize({ width: 1280, height: 900 });
    await openPhone(page);
    const title = (peer: string) => page.locator(`${commsRow(peer)} [data-cy='comms-thread-title']`).innerText().then((s) => s.trim());
    expect.eq(await title(customerPeer), "Ana Ruiz", "a customer's thread reads the customer's name");
    expect.eq((await title(stranger)).replace(/\D/g, "").slice(-10), stranger.slice(-10), "another number reads the number");
    for (const peer of [stranger, customerPeer]) {
      const f = await page.evaluate(rowEditFacts, { row: commsRow(peer), edit: "[data-cy='comms-thread-edit']", title: "[data-cy='comms-thread-title']" });
      expect.eq(f.text, "Edit", "the row's control reads Edit");
      expect(f.ok, `Edit is on the row, whole: ${f.why}`);
    }
    expect.eq(
      await page.locator(`${commsRow(customerPeer)} [data-cy='comms-thread-edit']`).getAttribute("href"),
      `/customers/${ana.id}?edit=1`,
      "a customer's Edit points to the customer's Edit",
    );

    await clickUntil(page, `${commsRow(stranger)} [data-cy='comms-thread-edit']`, () => shows(page, "[data-cy='comms-thread-name']"));
    expect.eq(await page.locator("[data-cy='comms-thread-name']").inputValue(), "", "no name yet");
    await typeKeys(page, "[data-cy='comms-thread-name']", "Plumber Joe");
    const put = page.waitForResponse((r) => r.url().endsWith(`/api/communications/threads/${strangerId}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='comms-thread-save']").click();
    expect.eq((await put).status(), 200, "saved");
    await page.locator(`${commsRow(stranger)} [data-cy='comms-thread-title']:text-is('Plumber Joe')`).waitFor({ timeout: 10_000 });
    const listed = await send<Array<{ id: string; name?: string; peer: string }>>(http, auth, "GET", "/api/communications/threads");
    const row = listed.find((x) => x.id === strangerId);
    expect.eq(JSON.stringify([row?.name, row?.peer]), JSON.stringify(["Plumber Joe", stranger]), "kept on our thread record, the number untouched");

    // the open conversation's header reads the name
    await page.locator(`${commsRow(stranger)} [data-cy='comms-thread']`).click();
    await page.locator("[data-cy='comms-convo-peer']:text-is('Plumber Joe')").waitFor({ timeout: 10_000 });
    await page.locator("[data-cy='comms-inbox']").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${folder}/comms-thread-named-1280.png` });

    // a customer's Edit: the customer's page, the edit form open
    await page.locator(`${commsRow(customerPeer)} [data-cy='comms-thread-edit']`).click();
    await page.waitForURL((u) => u.pathname === `/customers/${ana.id}`, { timeout: 20_000 });
    await page.locator("[data-cy='customer-form'][data-mode='edit']").waitFor({ timeout: 20_000 });
    expect.eq(await page.locator("[data-cy='cf-name']").inputValue(), "Ana Ruiz", "the customer's edit form");

    // a phone, in Spanish
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const host = new URL(baseUrl).hostname;
    await page.context().addCookies(
      [...new Set([host, "localhost", "127.0.0.1"])].map((domain) => ({ name: "pm_lang", value: "es", domain, path: "/" })),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await openPhone(page);
    for (const peer of [stranger, customerPeer]) {
      await page.locator(commsRow(peer)).scrollIntoViewIfNeeded();
      const f = await page.evaluate(rowEditFacts, { row: commsRow(peer), edit: "[data-cy='comms-thread-edit']", title: "[data-cy='comms-thread-title']" });
      expect.eq(f.text, "Editar", "Editar in Spanish");
      expect(f.ok, `390 px: Editar is whole inside its row: ${f.why}`);
    }
    await page.screenshot({ path: `${folder}/comms-threads-390-es.png` });
    await clickUntil(page, `${commsRow(stranger)} [data-cy='comms-thread-edit']`, () => shows(page, "[data-cy='comms-thread-name']"));
    expect.eq(await page.locator("[data-cy='comms-thread-name']").inputValue(), "Plumber Joe", "the saved name is in the box");
    const open = await layoutProblems(page, "[data-cy='comms-thread-rename']", [
      "[data-cy='comms-thread-name']",
      "[data-cy='comms-thread-save']",
      "[data-cy='comms-thread-cancel']",
    ]);
    expect.eq(open.join(" | "), "", "390 px: the open name box fits");
    await page.screenshot({ path: `${folder}/comms-thread-rename-390-es.png` });
  }));
