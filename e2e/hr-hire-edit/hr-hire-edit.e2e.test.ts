/**
 * REQ-1253 (part of REQ-1243, "need to be able to edit any object in this application, payment,
 * invoice, customer etc...") — a hire's fields were frozen at creation. In a real browser: the
 * roster row and the hire's file each show Edit; it opens a form pre-filled with first name, last
 * name, phone, email, department and start date; Save keeps them. A department change says what
 * it does to the packet and the packet follows it (the signed document stays signed). Also at
 * 390 px, in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Hire = {
  id: string;
  token: string;
  name: string;
  firstName: string;
  status: string;
  departmentName: string;
  phone: string;
  email: string;
  startDate: string;
  packet: { docId: string; done: boolean }[];
};

const FORM = "[data-cy='hr-edit-form']";
/** expect.eq compares with !==: lists are compared as their JSON */
const j = (v: unknown) => JSON.stringify(v);

async function setup(http: Http, auth: Auth) {
  await send(http, auth, "PUT", "/api/hr/settings", { autoSend: false });
  const doc = async (name: string) =>
    (await send<{ id: string }>(http, auth, "POST", "/api/hr/documents", { name, label: name, kind: "ack", contentHtml: `<p>${name}</p>` })).id;
  const A = await doc("Handbook"), B = await doc("Code of conduct"), C = await doc("Dialer rules");
  const dept = async (name: string, docIds: string[]) => {
    const d = await send<{ id: string }>(http, auth, "POST", "/api/hr/departments", { name, division: "outbound" });
    await send(http, auth, "PUT", `/api/hr/departments/${d.id}`, { docIds });
    return d.id;
  };
  return { A, B, C, sales: await dept("Sales", [A, B]), dialing: await dept("Dialing", [C]) };
}

/** the form's six boxes, read in one go */
const formValues = () => {
  const v = (cy: string) => (document.querySelector(`[data-cy='${cy}']`) as HTMLInputElement | HTMLSelectElement | null)?.value ?? null;
  return [v("hr-edit-first"), v("hr-edit-last"), v("hr-edit-phone"), v("hr-edit-email"), v("hr-edit-dept"), v("hr-edit-start")];
};

/** the roster row of `id`: its Edit control's facts */
const rowEdit = (name: string) => {
  const row = [...document.querySelectorAll("[data-cy='hr-hire-row']")].find((r) =>
    r.querySelector("[data-cy='hr-hire-name']")?.textContent?.trim() === name
  ) as HTMLElement | undefined;
  if (!row) return { found: false, text: "", ok: false, why: "no row" };
  const edit = row.querySelector("[data-cy='hr-hire-edit']") as HTMLElement | null;
  if (!edit) return { found: true, text: "", ok: false, why: "no Edit" };
  const r = edit.getBoundingClientRect(), rr = row.getBoundingClientRect();
  const why = r.width === 0 ? "hidden"
    : r.top < rr.top - 1 || r.bottom > rr.bottom + 1 ? "outside its row"
    : r.left < 0 || r.right > globalThis.innerWidth ? "outside the screen"
    : edit.scrollWidth > edit.clientWidth + 1 ? "clipped"
    : "";
  return { found: true, text: edit.textContent?.trim() ?? "", ok: why === "", why };
};

/** every box and button of the open form is whole and on screen */
const formFits = () => {
  const form = document.querySelector("[data-cy='hr-edit-form']") as HTMLElement | null;
  if (!form) return "no form";
  for (const el of form.querySelectorAll("input, select, button")) {
    const r = (el as HTMLElement).getBoundingClientRect();
    if (r.left < 0 || r.right > globalThis.innerWidth + 1) return `${(el as HTMLElement).dataset.cy ?? el.tagName} is off screen`;
    if ((el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1 && el.tagName === "BUTTON") return `${(el as HTMLElement).dataset.cy} is clipped`;
  }
  return "";
};

Deno.test("REQ-1253: the roster row and the hire's file show Edit; it opens all six fields pre-filled; Save keeps them and the packet follows the new department", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Hr Owner" });
    const s = await setup(http, auth);
    const hire = await send<Hire>(http, auth, "POST", "/api/hr/hires", {
      firstName: "Csey",
      lastName: "Jnes",
      phone: "5125551701",
      email: "casey@blackhole.postmarkapp.com",
      departmentId: s.sales,
      startDate: "2027-01-04",
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/hr/hires");
    await page.locator("[data-cy='hr-hire-edit']").first().waitFor({ timeout: 20_000 });
    const e0 = await page.evaluate(rowEdit, "Csey Jnes");
    expect.eq(e0.text, "Edit", "the row's control reads Edit");
    expect(e0.ok, `Edit sits whole on its row: ${e0.why}`);

    await clickUntil(page, "[data-cy='hr-hire-edit']", () => shows(page, FORM));
    expect(new URL(page.url()).pathname === "/hr/hires", "Edit opens the form on the roster, not the hire's file");
    expect.eq(
      j(await page.evaluate(formValues)),
      j(["Csey", "Jnes", "(512) 555-1701", "casey@blackhole.postmarkapp.com", s.sales, "2027-01-04"]),
      "all six fields pre-filled",
    );
    await page.locator("[data-cy='hr-edit-first']").fill("Casey");
    await page.locator("[data-cy='hr-edit-last']").fill("Jones");
    await page.locator("[data-cy='hr-edit-phone']").fill("(512) 555-1702");
    await page.locator("[data-cy='hr-edit-email']").fill("casey.jones@blackhole.postmarkapp.com");
    await page.locator("[data-cy='hr-edit-start']").fill("2027-01-11");
    await page.locator("[data-cy='hr-edit-dept']").selectOption(s.dialing);
    await page.locator("[data-cy='hr-edit-dept-note']").waitFor({ timeout: 5_000 });
    await expect.see("Documents already signed stay signed");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/hr/hires/${hire.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='hr-edit-save']").click();
    expect.eq((await saved).status(), 200, "Save is a PUT that lands");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 10_000 });
    await page.locator("[data-cy='hr-hire-name']", { hasText: "Casey Jones" }).waitFor({ timeout: 10_000 });
    const after = await send<Hire>(http, auth, "GET", `/api/hr/hires/${hire.id}`);
    expect.eq(
      j([after.name, after.phone, after.email, after.startDate, after.departmentName, after.packet.map((p) => p.docId)]),
      j(["Casey Jones", "+15125551702", "casey.jones@blackhole.postmarkapp.com", "2027-01-11", "Dialing", [s.C]]),
      "every field saved; the packet is the new department's",
    );

    // the hire's file has Edit too
    await page.goto(`/hr/hires/${hire.id}`);
    await page.locator("[data-cy='hr-detail-edit']").waitFor({ timeout: 20_000 });
    expect.eq((await page.locator("[data-cy='hr-detail-edit']").textContent())?.trim(), "Edit", "the file's control reads Edit");
    await clickUntil(page, "[data-cy='hr-detail-edit']", () => shows(page, FORM));
    expect.eq(
      j(await page.evaluate(formValues)),
      j(["Casey", "Jones", "(512) 555-1702", "casey.jones@blackhole.postmarkapp.com", s.dialing, "2027-01-11"]),
      "pre-filled with the saved values",
    );
    await page.locator("[data-cy='hr-edit-first']").fill("Kasey");
    const saved2 = page.waitForResponse((r) => r.url().endsWith(`/api/hr/hires/${hire.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='hr-edit-save']").click();
    expect.eq((await saved2).status(), 200, "the file's Save lands");
    await page.waitForFunction(() => document.querySelector("[data-cy='hr-detail-name']")?.textContent?.trim() === "Kasey Jones", undefined, { timeout: 10_000 });
  }));

Deno.test("REQ-1253: in Spanish at 390 px a hire whose link went out and who signed one document: Editar fits on the row, the form fits the screen, the department note says signed documents stay, and the signed document stays signed", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Hr Owner", lang: "es" });
    const s = await setup(http, auth);
    const hire = await send<Hire>(http, auth, "POST", "/api/hr/hires", { firstName: "Dana", lastName: "Ruiz", phone: "5125551711", departmentId: s.sales, startDate: "2027-02-01" });
    await send(http, auth, "POST", `/api/hr/hires/${hire.id}/send`, {});
    await send(http, auth, "POST", `/api/hr/sign/${hire.token}/docs/${s.A}`, { consent: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/hr/hires");
    await page.locator("[data-cy='hr-hire-edit']").first().waitFor({ timeout: 20_000 });
    const e0 = await page.evaluate(rowEdit, "Dana Ruiz");
    expect.eq(e0.text, "Editar", "it reads Editar");
    expect(e0.ok, `Editar sits whole on its row, on screen: ${e0.why}`);

    await clickUntil(page, "[data-cy='hr-hire-edit']", () => shows(page, FORM));
    expect.eq(await page.evaluate(formFits), "", "the form fits a phone");
    await page.locator("[data-cy='hr-edit-dept']").selectOption(s.dialing);
    await page.locator("[data-cy='hr-edit-dept-note']").waitFor({ timeout: 5_000 });
    await expect.see("Los que ya están firmados siguen firmados");
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/hr/hires/${hire.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='hr-edit-save']").click();
    expect.eq((await saved).status(), 200, "Guardar lands");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 10_000 });
    const after = await send<Hire>(http, auth, "GET", `/api/hr/hires/${hire.id}`);
    expect.eq(
      j(after.packet.map((p) => [p.docId, p.done])),
      j([[s.A, true], [s.C, false]]),
      "the signed Handbook stays signed; Dialer rules joins; Code of conduct leaves",
    );
  }));
