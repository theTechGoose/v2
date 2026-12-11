/**
 * REQ-1258 (REQ-1243 "edit any object") — /communications: the line row has an Edit next to
 * Release. Edit opens the line's name in place; Save stores it on OUR line record (PUT
 * /api/communications/lines/:id — the phone company is never called); the row then reads the
 * name over the number, and Settings → Systems lists the line by it too. Fits at 390 px;
 * "Editar" in Spanish.
 *
 * A story must never buy a number, so the line is written straight into the served app's KV by
 * backend/scripts/seed-story-line.ts (a fictional 555-01xx number). That needs the served app's
 * KV file: run with KV_PATH set to it (the same KV_PATH the server was started with).
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, layoutProblems, send, signIn, typeKeys } from "../_shared/story-kit.ts";

type Page = StoryTools["page"];
const ROOT = new URL("../..", import.meta.url).pathname;

async function seedLine(userId: string, number: string): Promise<string> {
  const kv = Deno.env.get("KV_PATH");
  if (!kv) throw new Error("needs KV_PATH: the served app's KV file (the one its backend was started with)");
  let envFile: string[] = [];
  try {
    Deno.statSync(`${ROOT}.env`);
    envFile = [`--env-file=${ROOT}.env`]; // the served backend's own secrets key seals the line
  } catch { /* no .env: both sides use the dev key */ }
  const out = await new Deno.Command("deno", {
    args: ["run", "-A", "--unstable-kv", ...envFile, "scripts/seed-story-line.ts", userId, number],
    cwd: `${ROOT}backend`,
    env: { KV_PATH: kv },
    stdout: "piped",
    stderr: "piped",
  }).output();
  const text = new TextDecoder().decode(out.stdout).trim();
  if (!out.success) throw new Error(`seed-story-line: ${new TextDecoder().decode(out.stderr)}`);
  return text.split("\n").pop()!.trim();
}

async function openPhone(page: Page) {
  await page.goto("/communications");
  await page.locator("[data-cy='comms-page'][data-mode='line']").waitFor({ timeout: 20_000 });
  await page.locator("[data-cy='comms-line-edit']").waitFor({ timeout: 10_000 });
  await page.waitForLoadState("load");
}

const shows = (page: Page, sel: string) => page.locator(sel).first().isVisible().catch(() => false);

Deno.test("REQ-1258: /communications — Edit on the line row names the line (our record only, PUT /lines/:id); the row and Settings → Systems show the name; fits at 390 px; Editar in Spanish", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Line Owner" });
    const me = await send<{ id?: string; user?: { id: string } }>(http, auth, "GET", "/api/me");
    const userId = String(me.id ?? me.user?.id);
    const number = `+1843555${String(100 + Math.floor(Math.random() * 100)).padStart(4, "0")}`;
    const lineId = await seedLine(userId, number);
    // the softphone's SDK is not this story's
    await page.route("https://esm.sh/**", (r) => r.abort());

    await page.setViewportSize({ width: 1280, height: 900 });
    await openPhone(page);
    const edit = page.locator("[data-cy='comms-line-edit']");
    expect.eq((await edit.innerText()).trim(), "Edit", "the row's control reads Edit");
    expect.eq(((await page.locator("[data-cy='comms-line-title']").textContent()) ?? "").trim(), "Your line", "no name yet");

    await clickUntil(page, "[data-cy='comms-line-edit']", () => shows(page, "[data-cy='comms-line-name']"));
    expect.eq(await page.locator("[data-cy='comms-line-name']").inputValue(), "", "the name box opens with the name it has (none)");
    await typeKeys(page, "[data-cy='comms-line-name']", "Office line");
    const put = page.waitForResponse((r) =>
      r.url().endsWith(`/api/communications/lines/${lineId}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='comms-line-save']").click();
    expect.eq((await put).status(), 200, "saved");
    await page.locator("[data-cy='comms-line-title']:has-text('Office line')").waitFor({ timeout: 5_000 });
    expect.eq(await page.locator("[data-cy='comms-line-name']").count(), 0, "the box closes");

    const { line } = await send<{ line: { label?: string; number: string } }>(http, auth, "GET", "/api/communications/line");
    expect.eq(line.label, "Office line", "stored on the line");
    expect.eq(line.number, number, "the number is untouched");

    // Edit again: the box holds the saved name; Cancel changes nothing
    await openPhone(page);
    expect.eq(((await page.locator("[data-cy='comms-line-title']").textContent()) ?? "").trim(), "Office line", "after a reload");
    await clickUntil(page, "[data-cy='comms-line-edit']", () => shows(page, "[data-cy='comms-line-name']"));
    expect.eq(await page.locator("[data-cy='comms-line-name']").inputValue(), "Office line", "the saved name is in the box");
    await typeKeys(page, "[data-cy='comms-line-name']", "Something else");
    await page.locator("[data-cy='comms-line-cancel']").click();
    await page.locator("[data-cy='comms-line-title']:has-text('Office line')").waitFor({ timeout: 5_000 });

    // wherever the line is listed: Settings → Systems
    await page.goto("/settings?tab=systems");
    await clickUntil(page, "[data-cy='settings-tab-systems']", () => shows(page, "[data-cy='sys-line']"));
    await page.locator("[data-cy='sys-line']:has-text('Office line')").waitFor({ timeout: 10_000 });

    // on a phone: the row's controls fit, closed and open
    await page.setViewportSize({ width: 390, height: 844 });
    await openPhone(page);
    const closed = await layoutProblems(page, "[data-cy='comms-line']", [
      "[data-cy='comms-line-title']",
      "[data-cy='comms-line-number']",
      "[data-cy='comms-line-edit']",
      "[data-cy='comms-release']",
    ]);
    expect.eq(closed.join(" | "), "", "390 px: the line row fits");
    await clickUntil(page, "[data-cy='comms-line-edit']", () => shows(page, "[data-cy='comms-line-name']"));
    const open = await layoutProblems(page, "[data-cy='comms-line']", [
      "[data-cy='comms-line-name']",
      "[data-cy='comms-line-save']",
      "[data-cy='comms-line-cancel']",
    ]);
    expect.eq(open.join(" | "), "", "390 px: the open row fits");
    await page.screenshot({ path: `${Deno.env.get("SHOTS_DIR") ?? "."}/req-1258-390.png` }).catch(() => {});

    // in Spanish
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const host = new URL(baseUrl).hostname;
    await page.context().addCookies(
      [...new Set([host, "localhost", "127.0.0.1"])].map((domain) => ({ name: "pm_lang", value: "es", domain, path: "/" })),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPhone(page);
    expect.eq((await page.locator("[data-cy='comms-line-edit']").innerText()).trim(), "Editar", "Editar in Spanish");
  }));
