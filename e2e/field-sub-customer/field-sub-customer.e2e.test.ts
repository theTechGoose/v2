/**
 * REQ-1250 — "need to be able to edit any object in this application" (REQ-1243): a Repeat visit's
 * customer. In a real browser on Field → Repeat visits: the card's "Edit" opens the visit's form
 * filled as it was made — and its customer can now be changed (it was locked before). Save moves
 * the visit to the new customer; today's open visit follows. Also at 390 px and in Spanish.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, signIn } from "../_shared/story-kit.ts";

type Http = StoryTools["http"];
type Auth = Record<string, string>;
type Sub = { id: string; customerId: string; customerName: string; region: { id: string } };

/** the company's day — the backend's FIELD_TZ default (America/New_York) */
const todayIso = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Ana's repeat visit today, staffed; Bob is another customer */
async function world(http: Http, auth: Auth) {
  const today = todayIso();
  const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Ana Torres", address: "725 Frederick Rd, Rockingham, VA" });
  const bob = await send<{ id: string }>(http, auth, "POST", "/api/customers", { name: "Bob Reyes", address: "845 Frederick Rd, Rockingham, VA" });
  const sub = await send<Sub>(http, auth, "POST", "/api/field/subscriptions", {
    customerId: ana.id,
    address: "725 Frederick Rd, Rockingham, VA",
    startDate: today,
    items: [{ taskTypeName: "Lawn cut", priceCents: 6500 }],
  });
  for (let i = 0; i < 100; i++) {
    const r = await http("/api/field/workers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ name: "Luis", phoneNumber: `84355501${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`, pin: "2468" }),
    });
    if (r.ok) {
      const w = await r.json();
      await send(http, auth, "PUT", `/api/field/regions/${sub.region.id}/worker`, { workerId: w.id });
      break;
    }
    await r.body?.cancel();
  }
  await send(http, auth, "GET", `/api/field/tasks?date=${today}`); // today's visit exists
  return { today, ana, bob, sub };
}

const card = (id: string) => `[data-cy='subs-card'][data-id='${id}']`;
const FORM = "[data-cy='subs-form']";
const PICK = `${FORM} [data-cy='subs-customer'] [data-cy='search-select-input']`;

/** the customer box and its hint sit inside the form and the window */
const pickerFits = () => {
  const form = document.querySelector("[data-cy='subs-form']") as HTMLElement | null;
  const box = document.querySelector("[data-cy='subs-customer']") as HTMLElement | null;
  const hint = document.querySelector("[data-cy='subs-customer-hint']") as HTMLElement | null;
  if (!form || !box || !hint) return "missing the form, the picker or its hint";
  const f = form.getBoundingClientRect();
  for (const el of [box, hint]) {
    const r = el.getBoundingClientRect();
    if (r.left < f.left - 1 || r.right > f.right + 1) return `${el.dataset.cy} leaves the form: ${Math.round(r.left)}..${Math.round(r.right)} of ${Math.round(f.left)}..${Math.round(f.right)}`;
    if (r.right > globalThis.innerWidth + 1) return `${el.dataset.cy} past the window`;
  }
  return "";
};

Deno.test("REQ-1250: a repeat visit's Edit opens its form with the customer it was made for, the customer can be changed, and Save moves the visit — and today's open visit — to the new customer", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const { today, bob, sub } = await world(http, auth);

    await page.goto("/field/subscriptions");
    const edit = page.locator(`${card(sub.id)} [data-cy='subs-edit']`);
    await edit.waitFor({ timeout: 20_000 });
    expect.eq((await edit.innerText()).trim(), "Edit", "the card shows Edit");
    await clickUntil(page, `${card(sub.id)} [data-cy='subs-edit']`, () => page.locator(FORM).isVisible());
    const pick = page.locator(PICK);
    expect.eq(await pick.inputValue(), "Ana Torres", "the form opens with the visit's customer");
    expect.eq(await pick.isDisabled(), false, "the customer can be changed");
    expect(await page.locator(`${FORM} [data-cy='subs-customer-hint']`).isVisible(), "the form says which visits move");

    await pick.fill("Bob");
    await page.locator(`${FORM} [data-cy='subs-customer'] [data-cy='search-select-option']`).filter({ hasText: "Bob Reyes" }).first().click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(`${FORM} [data-cy='subs-customer']`).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(pickerFits), "", "the customer picker and its hint fit at 390 px");
    await page.setViewportSize({ width: 1280, height: 900 });

    const saved = page.waitForResponse((r) => r.url().endsWith(`/api/field/subscriptions/${sub.id}`) && r.request().method() === "PUT");
    await page.locator(`${FORM} [data-cy='subs-submit']`).click();
    const res = await saved;
    expect.eq(res.status(), 200, "the visit is saved");
    expect.eq(JSON.parse(res.request().postData() ?? "{}").customerId, bob.id, "the new customer is sent");
    await page.locator(`${card(sub.id)} .sub__client`).filter({ hasText: "Bob Reyes" }).waitFor({ timeout: 15_000 });
    const listed = (await send<Sub[]>(http, auth, "GET", "/api/field/subscriptions")).find((s) => s.id === sub.id)!;
    expect.eq(listed.customerId, bob.id, "the repeat visit is Bob's");
    const tasks = await send<{ subscriptionId: string; customerId: string }[]>(http, auth, "GET", `/api/field/tasks?date=${today}`);
    expect.eq(tasks.filter((x) => x.subscriptionId === sub.id).map((x) => x.customerId).join(), bob.id, "today's open visit follows");
  }));

Deno.test("REQ-1250: in Spanish at 390 px the customer can be changed in Editar and the hint reads whole", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const { sub } = await world(http, auth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/field/subscriptions");
    const edit = page.locator(`${card(sub.id)} [data-cy='subs-edit']`);
    await edit.waitFor({ timeout: 20_000 });
    expect.eq((await edit.innerText()).trim(), "Editar", "Editar on the card");
    await clickUntil(page, `${card(sub.id)} [data-cy='subs-edit']`, () => page.locator(FORM).isVisible());
    expect.eq(await page.locator(PICK).isDisabled(), false, "the customer can be changed");
    const hint = await page.locator(`${FORM} [data-cy='subs-customer-hint']`).innerText();
    expect(hint.includes("cliente anterior"), `the hint in Spanish: ${hint}`);
    await page.locator(`${FORM} [data-cy='subs-customer']`).scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    expect.eq(await page.evaluate(pickerFits), "", "the picker and hint fit at 390 px in Spanish");
  }));
