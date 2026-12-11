/**
 * REQ-1256 (part of REQ-1243, "need to be able to edit any object in this application, payment,
 * invoice, customer etc...") — the HR lists. In a real browser: a custom HR system's card under
 * Settings → Systems shows Edit (a built-in one does not: its name is fixed); it opens the name,
 * description and kind pre-filled and Save keeps them. A department row and a document card each
 * show a control reading Edit that opens the editor they already had. Also at 390 px, in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Sys = { id: string; name: string; desc: string; kind: string };

const SYS_FORM = "[data-cy='hr-sys-edit-form']";
/** expect.eq compares with !==: lists are compared as their JSON */
const j = (v: unknown) => JSON.stringify(v);

async function setup(http: Http, auth: Auth) {
  const badge = await send<Sys>(http, auth, "POST", "/api/hr/systems", { name: "Bage printer", kind: "other", desc: "Lobyy" });
  const worker = await send<Sys>(http, auth, "POST", "/api/hr/systems", { key: "dm-worker" });
  const dept = await send<{ id: string }>(http, auth, "POST", "/api/hr/departments", { name: "Sales", division: "outbound" });
  const doc = await send<{ id: string }>(http, auth, "POST", "/api/hr/documents", { name: "Handbook", label: "Handbook", kind: "ack", contentHtml: "<p>Hi</p>" });
  return { badge, worker, dept, doc };
}

/** a control's facts against its container (row or card) and the screen: "" when it sits whole */
const placement = (args: { container: string; control: string; index?: number }) => {
  const box = document.querySelectorAll(args.container)[args.index ?? 0] as HTMLElement | undefined;
  if (!box) return { text: "", why: `no ${args.container}` };
  const el = box.querySelector(args.control) as HTMLElement | null;
  if (!el) return { text: "", why: `no ${args.control}` };
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  const why = r.width === 0 ? "hidden"
    : r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1 ? "outside its container"
    : r.left < 0 || r.right > globalThis.innerWidth ? "off screen"
    : el.scrollWidth > el.clientWidth + 1 ? "clipped"
    : "";
  return { text: el.textContent?.trim() ?? "", why };
};

const CUSTOM = "[data-cy='hr-sys-card'][data-key='custom']";
const BUILTIN = "[data-cy='hr-sys-card'][data-key='dm-worker']";

Deno.test("REQ-1256: a custom HR system's card shows Edit — name, description and kind pre-filled, saved; a built-in one has no Edit; a department row and a document card show Edit that opens their editor", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Hr Owner" });
    const s = await setup(http, auth);
    await page.setViewportSize({ width: 1280, height: 900 });

    // (a) the system
    await page.goto("/settings?tab=systems");
    await page.locator(`${CUSTOM} [data-cy='hr-sys-edit']`).waitFor({ timeout: 20_000 });
    const p0 = await page.evaluate(placement, { container: CUSTOM, control: "[data-cy='hr-sys-edit']" });
    expect.eq(p0.text, "Edit", "the custom card's control reads Edit");
    expect.eq(p0.why, "", "Edit sits whole on the card");
    expect.eq(await page.locator(`${BUILTIN} [data-cy='hr-sys-edit']`).count(), 0, "a built-in system keeps its fixed name: no Edit");

    await clickUntil(page, `${CUSTOM} [data-cy='hr-sys-edit']`, () => shows(page, SYS_FORM));
    const values = await page.evaluate(() =>
      ["hr-sys-edit-name", "hr-sys-edit-desc", "hr-sys-edit-kind"].map((cy) =>
        (document.querySelector(`[data-cy='${cy}']`) as HTMLInputElement | null)?.value ?? null
      )
    );
    expect.eq(j(values), j(["Bage printer", "Lobyy", "other"]), "pre-filled with name, description and kind");
    await page.locator("[data-cy='hr-sys-edit-name']").fill("Badge printer");
    await page.locator("[data-cy='hr-sys-edit-desc']").fill("Front lobby");
    await page.locator("[data-cy='hr-sys-edit-kind']").selectOption("sso");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/hr/systems/${s.badge.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='hr-sys-edit-save']").click();
    expect.eq((await saved).status(), 200, "Save is a PUT that lands");
    await page.locator(SYS_FORM).waitFor({ state: "detached", timeout: 10_000 });
    await page.locator(`${CUSTOM} [data-cy='hr-sys-name']`, { hasText: "Badge printer" }).waitFor({ timeout: 10_000 });
    const after = (await send<{ systems: Sys[] }>(http, auth, "GET", "/api/hr/systems")).systems.find((x) => x.id === s.badge.id)!;
    expect.eq(j([after.name, after.desc, after.kind]), j(["Badge printer", "Front lobby", "sso"]), "saved");

    // (b) the department row
    await page.goto("/hr/departments");
    await page.locator("[data-cy='hr-dept-row'] [data-cy='hr-dept-edit']").waitFor({ timeout: 20_000 });
    const p1 = await page.evaluate(placement, { container: "[data-cy='hr-dept-row']", control: "[data-cy='hr-dept-edit']" });
    expect.eq(p1.text, "Edit", "the department row's control reads Edit");
    expect.eq(p1.why, "", "it sits whole on the row");
    await clickUntil(page, "[data-cy='hr-dept-edit']", () => shows(page, "[data-cy='hr-dept-cfg-name']"));
    expect.eq(await page.locator("[data-cy='hr-dept-cfg-name']").inputValue(), "Sales", "it opens the department's editor");

    // (b) the document card
    await page.goto("/hr/documents");
    await page.locator("[data-cy='hr-doc-card'] [data-cy='hr-doc-edit']").waitFor({ timeout: 20_000 });
    const p2 = await page.evaluate(placement, { container: "[data-cy='hr-doc-card']", control: "[data-cy='hr-doc-edit']" });
    expect.eq(p2.text, "Edit", "the document card's control reads Edit");
    expect.eq(p2.why, "", "it sits whole on the card");
    await clickUntil(page, "[data-cy='hr-doc-edit']", () => shows(page, "[data-cy='hr-doc-name']"));
    expect.eq(await page.locator("[data-cy='hr-doc-name']").inputValue(), "Handbook", "it opens the document's builder");
    expect(s.dept.id.length > 0 && s.doc.id.length > 0 && s.worker.id.length > 0, "set up");
  }));

Deno.test("REQ-1256: in Spanish at 390 px the system card, department row and document card each show Editar whole on screen, and the system form fits its card", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Hr Owner", lang: "es" });
    await setup(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/settings?tab=systems");
    await page.locator(`${CUSTOM} [data-cy='hr-sys-edit']`).waitFor({ timeout: 20_000 });
    await page.locator(`${CUSTOM} [data-cy='hr-sys-edit']`).hover(); // the evidence frame of the card
    const p0 = await page.evaluate(placement, { container: CUSTOM, control: "[data-cy='hr-sys-edit']" });
    expect.eq(p0.text, "Editar", "it reads Editar");
    expect.eq(p0.why, "", "Editar sits whole on the system card");
    await clickUntil(page, `${CUSTOM} [data-cy='hr-sys-edit']`, () => shows(page, SYS_FORM));
    const fits = await page.evaluate(() => {
      const form = document.querySelector("[data-cy='hr-sys-edit-form']") as HTMLElement | null;
      const card = form?.closest("[data-cy='hr-sys-card']") as HTMLElement | null;
      if (!form || !card) return "no form in a card";
      const c = card.getBoundingClientRect();
      for (const el of form.querySelectorAll("input, select, button")) {
        const r = (el as HTMLElement).getBoundingClientRect();
        if (r.left < c.left - 1 || r.right > c.right + 1) return `${(el as HTMLElement).dataset.cy} spills out of the card`;
        if (r.right > globalThis.innerWidth) return `${(el as HTMLElement).dataset.cy} is off screen`;
      }
      return "";
    });
    expect.eq(fits, "", "the system form fits its card on a phone");
    await page.locator("[data-cy='hr-sys-edit-cancel']").click();
    await page.locator(SYS_FORM).waitFor({ state: "detached", timeout: 10_000 });

    await page.goto("/hr/departments");
    await page.locator("[data-cy='hr-dept-row'] [data-cy='hr-dept-edit']").waitFor({ timeout: 20_000 });
    await page.locator("[data-cy='hr-dept-edit']").hover();
    const p1 = await page.evaluate(placement, { container: "[data-cy='hr-dept-row']", control: "[data-cy='hr-dept-edit']" });
    expect.eq(p1.text, "Editar", "the department row reads Editar");
    expect.eq(p1.why, "", "Editar sits whole on the department row, on screen");

    await page.goto("/hr/documents");
    await page.locator("[data-cy='hr-doc-card'] [data-cy='hr-doc-edit']").waitFor({ timeout: 20_000 });
    await page.locator("[data-cy='hr-doc-edit']").hover();
    const p2 = await page.evaluate(placement, { container: "[data-cy='hr-doc-card']", control: "[data-cy='hr-doc-edit']" });
    expect.eq(p2.text, "Editar", "the document card reads Editar");
    expect.eq(p2.why, "", "Editar sits whole on the document card");
  }));
