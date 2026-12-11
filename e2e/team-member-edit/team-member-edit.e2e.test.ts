/**
 * REQ-1252 (part of REQ-1243, "need to be able to edit any object in this application, payment,
 * invoice, customer etc...") — a typo in an invited team member's name or phone used to mean
 * Remove and invite again. In a real browser: every team member row on /admins shows Edit beside
 * Remove; it opens a form in the row pre-filled with the name and phone; Save fixes both in place.
 * After a phone change the new number signs in as that team member and the old one is out.
 * Also at 390 px, in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, JSON_HEADERS, send, shows, signIn, storyPhone } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Admin = { id: string; name?: string; phoneNumber: string };

const ROW = "[data-cy='adm-row']";
const FORM = "[data-cy='adm-edit-form']";

/** a phone's sign-in through the proxy (the dev code), as the login page does */
async function verify(http: Http, phone: string) {
  const r = await http("/api/auth/verify", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ phoneNumber: phone, code: "000000" }),
  });
  const body = await r.json();
  const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  return { body, auth: { ...JSON_HEADERS, cookie } };
}

/** expect.eq compares with !==: lists are compared as their JSON */
const j = (v: unknown) => JSON.stringify(v);
const cell = (e164: string) => `(${e164.slice(2, 5)}) ${e164.slice(5, 8)}-${e164.slice(8)}`;

/** facts about a row's Edit control and the row: read in one go */
const rowFacts = (id: string) => {
  const row = document.querySelector(`[data-cy='adm-row'][data-id='${id}']`) as HTMLElement | null;
  if (!row) return { found: false } as const;
  const edit = row.querySelector("[data-cy='adm-edit']") as HTMLElement | null;
  const remove = row.querySelector("[data-cy='adm-remove']") as HTMLElement | null;
  const rr = row.getBoundingClientRect();
  const inside = (el: HTMLElement | null) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left >= rr.left - 1 && r.right <= rr.right + 1 && r.top >= rr.top - 1 && r.bottom <= rr.bottom + 1;
  };
  const er = edit?.getBoundingClientRect();
  const xr = remove?.getBoundingClientRect();
  const overlap = !!er && !!xr && er.left < xr.right - 1 && xr.left < er.right - 1 && er.top < xr.bottom - 1 && xr.top < er.bottom - 1;
  const form = row.querySelector("[data-cy='adm-edit-form']") as HTMLElement | null;
  const formParts = form ? [...form.querySelectorAll("input, button")] as HTMLElement[] : [];
  return {
    found: true,
    hasEdit: !!edit,
    text: edit?.textContent?.trim() ?? "",
    visible: !!edit && edit.offsetParent !== null,
    editInside: inside(edit),
    removeInside: inside(remove),
    cut: !!edit && edit.scrollWidth > edit.clientWidth + 1,
    overlap,
    formOpen: !!form,
    formInside: formParts.length > 0 && formParts.every((p) => inside(p) && p.scrollWidth <= p.clientWidth + 1),
    name: (form?.querySelector("[data-cy='adm-edit-name']") as HTMLInputElement | null)?.value ?? null,
    phone: (form?.querySelector("[data-cy='adm-edit-phone']") as HTMLInputElement | null)?.value ?? null,
    shownName: row.querySelector("[data-cy='adm-row-name']")?.textContent?.trim() ?? "",
    shownPhone: row.querySelector("[data-cy='adm-row-phone']")?.textContent?.trim() ?? "",
  } as const;
};

Deno.test("REQ-1252: a team member's row shows Edit; it opens the name and phone pre-filled; Save fixes both in place — the new number signs in as that team member and the old number is out", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const owner = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const oldPhone = storyPhone();
    const newPhone = storyPhone();
    const made = await send<Admin>(http, owner.auth, "POST", "/api/me/admins", { phoneNumber: oldPhone.slice(2), name: "Hnas" });
    // the team member already accepted: signed in with the old number, working in the owner's account
    const before = await verify(http, oldPhone);
    expect.eq(before.body.userId, owner.userId, "the old number acts in the owner's account");

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/admins");
    await page.locator(`${ROW}[data-id='${made.id}'] [data-cy='adm-edit']`).waitFor({ timeout: 20_000 });
    const f0 = await page.evaluate(rowFacts, made.id);
    expect(f0.found && f0.hasEdit && f0.visible, "the row shows Edit without opening anything");
    expect.eq(f0.found ? f0.text : "", "Edit", "it reads Edit");
    expect(f0.found && f0.editInside && f0.removeInside && !f0.cut && !f0.overlap, "Edit and Remove sit whole inside the row, apart");

    await clickUntil(page, `${ROW}[data-id='${made.id}'] [data-cy='adm-edit']`, () => shows(page, FORM));
    const f1 = await page.evaluate(rowFacts, made.id);
    expect.eq(j(f1.found ? [f1.name, f1.phone] : []), j(["Hnas", oldPhone.slice(2)]), "pre-filled with the invite's name and phone");

    await page.locator("[data-cy='adm-edit-name']").fill("Hans Gruber");
    await page.locator("[data-cy='adm-edit-phone']").fill(newPhone.slice(2));
    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/me/admins/${made.id}`) && r.request().method() === "PUT");
    await page.locator("[data-cy='adm-edit-save']").click();
    expect.eq((await saved).status(), 200, "Save is a PUT that lands");
    await page.locator(FORM).waitFor({ state: "detached", timeout: 10_000 });
    const f2 = await page.evaluate(rowFacts, made.id);
    expect.eq(j(f2.found ? [f2.shownName, f2.shownPhone] : []), j(["Hans Gruber", cell(newPhone)]), "the same row shows the fixed name and number");
    expect.eq(await page.locator(ROW).count(), 1, "one team member — edited, not removed and re-added");

    // the phone is the sign-in identity
    const cut = await http("/api/me", { headers: before.auth });
    await cut.body?.cancel();
    expect.eq(cut.status, 401, "the old number's session is cut");
    const old = await verify(http, oldPhone);
    expect(old.body.userId !== owner.userId, "the old number no longer signs into the owner's account");
    const fresh = await verify(http, newPhone);
    expect.eq(fresh.body.userId, owner.userId, "the new number signs in as the team member, in the owner's account");
    const me = await send<{ actor?: { name: string } }>(http, fresh.auth, "GET", "/api/me");
    expect.eq(me.actor?.name, "Hans Gruber", "greeted by the fixed name");

    // a reload still shows the edit (it was saved, not just drawn)
    await page.reload();
    await page.locator(`${ROW}[data-id='${made.id}'] [data-cy='adm-row-name']`).waitFor({ timeout: 20_000 });
    const f3 = await page.evaluate(rowFacts, made.id);
    expect.eq(f3.found ? f3.shownName : "", "Hans Gruber", "saved");
  }));

Deno.test("REQ-1252: in Spanish at 390 px the row's Editar and Quitar fit side by side, the form opens inside the row pre-filled, and a bad phone is refused in the form", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const owner = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    const phone = storyPhone();
    const made = await send<Admin>(http, owner.auth, "POST", "/api/me/admins", { phoneNumber: phone.slice(2), name: "Sofía Jerez" });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/admins");
    await page.locator(`${ROW}[data-id='${made.id}'] [data-cy='adm-edit']`).waitFor({ timeout: 20_000 });
    const f0 = await page.evaluate(rowFacts, made.id);
    expect.eq(f0.found ? f0.text : "", "Editar", "it reads Editar");
    expect(f0.found && f0.editInside && f0.removeInside && !f0.cut && !f0.overlap, "Editar and Quitar sit whole inside the row at 390 px, apart");

    await clickUntil(page, `${ROW}[data-id='${made.id}'] [data-cy='adm-edit']`, () => shows(page, FORM));
    const f1 = await page.evaluate(rowFacts, made.id);
    expect.eq(j(f1.found ? [f1.name, f1.phone] : []), j(["Sofía Jerez", phone.slice(2)]), "pre-filled");
    expect(f1.found && f1.formInside, "every box and button of the form sits whole inside the row at 390 px");

    await page.locator("[data-cy='adm-edit-phone']").fill("512");
    await page.locator("[data-cy='adm-edit-save']").click();
    await page.locator("[data-cy='adm-edit-error']").waitFor({ timeout: 10_000 });
    await expect.see("Escribe un número de 10 dígitos");
    const still = await send<Admin[]>(http, owner.auth, "GET", "/api/me/admins");
    expect.eq(still[0].phoneNumber, phone, "nothing saved");
    await page.locator("[data-cy='adm-edit-cancel']").click();
    await page.locator(FORM).waitFor({ state: "detached", timeout: 10_000 });
  }));
