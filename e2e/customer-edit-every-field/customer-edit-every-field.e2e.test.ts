/**
 * REQ-1267 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a customer can be edited,
 * every field, with Edit in plain sight. In a real browser: the customer page's
 * header shows "Edit" without opening More; it opens the customer form filled
 * with every field the customer was created with (name, business name, phone,
 * email, the address parts, notes, language, type, business, VIP); a second
 * phone and a second email are ADDED, the language goes back to "Not set", the
 * type is cleared, business and VIP are turned off, everything else changed;
 * Save keeps all of it on the same record (read back from the API), and Edit
 * again shows it. A left-bar row opens a customer's page with Edit in sight in
 * one click. In Spanish at 390 px the header's "Editar" is whole, inside the
 * header, clear of the other buttons, and the form fits the phone.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, layoutProblems, send, signIn } from "../_shared/story-kit.ts";
import { FORM, openCustomerPage, openEditForm } from "../_shared/customer-page.ts";

type Page = StoryTools["page"];
// deno-lint-ignore no-explicit-any
type Customer = Record<string, any> & { id: string };

const CREATED = {
  name: "María López",
  businessName: "López Properties",
  phoneNumber: "(512) 555-0101",
  email: "maria@example.com",
  street: "4410 Ranch Rd",
  city: "Austin",
  state: "TX",
  zip: "78735",
  notes: "Gate code 4411",
  language: "es",
  isBusiness: true,
  vip: true,
  segment: "hoa",
};

/** every value the form shows, read at once */
const formValues = (sel: string) => {
  const f = document.querySelector(sel);
  const v = (cy: string) => {
    const el = f?.querySelector(`[data-cy='${cy}']`) as HTMLInputElement | HTMLSelectElement | null;
    if (!el) return null;
    return el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;
  };
  return {
    name: v("cf-name"),
    business: v("cf-business"),
    phone: v("cf-phone"),
    phone2: v("cf-phone2"),
    email: v("cf-email"),
    email2: v("cf-email2"),
    street: v("cf-street"),
    city: v("cf-city"),
    state: v("cf-state"),
    zip: v("cf-zip"),
    notes: v("cf-notes"),
    language: v("cf-language"),
    segment: v("cf-segment"),
    isBusiness: v("cf-business-flag"),
    vip: v("cf-vip"),
  };
};

/** "" when the form and everything in it sit inside the window, no button cut */
const fitsWindow = (sel: string) => {
  const el = document.querySelector(sel) as HTMLElement | null;
  if (!el) return `missing ${sel}`;
  for (const n of [el, ...el.querySelectorAll("input, select, button, label, textarea, h2")]) {
    const r = (n as HTMLElement).getBoundingClientRect();
    if (r.width > 0 && (r.left < -1 || r.right > globalThis.innerWidth + 1)) {
      return `${(n as HTMLElement).tagName.toLowerCase()}[${(n as HTMLElement).dataset.cy ?? ""}] spills: ${Math.round(r.left)}..${Math.round(r.right)} of ${globalThis.innerWidth}`;
    }
  }
  for (const b of el.querySelectorAll("button")) {
    if (b.scrollWidth > b.clientWidth + 1) return `a button is cut: ${b.textContent}`;
  }
  return "";
};

/** the header's Edit: in the header, not inside the More menu, visible */
const editInHeader = () => {
  const edit = document.querySelector(".cws-hero [data-cy='cws-edit']") as HTMLElement | null;
  if (!edit) return { found: false, text: "", inMenu: false, visible: false, menuOpen: false };
  const r = edit.getBoundingClientRect();
  return {
    found: true,
    text: edit.textContent?.trim() ?? "",
    inMenu: !!edit.closest("[data-cy='cws-menu']"),
    visible: r.width > 0 && r.height > 0,
    menuOpen: !!document.querySelector("[data-cy='cws-menu']"),
  };
};

async function save(page: Page, id: string) {
  const put = page.waitForResponse((r) => r.url().endsWith(`/api/customers/${id}`) && r.request().method() === "PUT");
  await page.locator(`${FORM} [data-cy='cf-save']`).click();
  return (await put).status();
}

Deno.test("REQ-1267: the customer page's header shows Edit without opening More; it opens every field the customer was created with; a second phone and email are added, the language and type cleared, everything else changed; Save keeps it all on the same record", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const maria = await send<Customer>(http, auth, "POST", "/api/customers", CREATED);
    const bob = await send<Customer>(http, auth, "POST", "/api/customers", { name: "Bob Ruiz" });

    await page.setViewportSize({ width: 1280, height: 900 });
    await openCustomerPage(page, maria.id);
    await page.locator(".cws-hero [data-cy='cws-edit']").waitFor({ timeout: 10_000 });
    const h = await page.evaluate(editInHeader);
    expect(h.found && h.visible && !h.inMenu && !h.menuOpen, `Edit is in the header, outside More, with More closed: ${JSON.stringify(h)}`);
    expect.eq(h.text, "Edit", "the header's control reads Edit");
    expect.eq(
      (await layoutProblems(page, ".cws-actions", ["[data-cy='cws-send-invoice']", "[data-cy='cws-edit']", "[data-cy='cws-record-payment']"])).join(" | "),
      "",
      "Edit sits whole in the header's row",
    );

    await openEditForm(page);
    const before = await page.evaluate(formValues, FORM);
    expect.eq(
      JSON.stringify(before),
      JSON.stringify({
        name: "María López",
        business: "López Properties",
        phone: "(512) 555-0101",
        phone2: null,
        email: "maria@example.com",
        email2: null,
        street: "4410 Ranch Rd",
        city: "Austin",
        state: "TX",
        zip: "78735",
        notes: "Gate code 4411",
        language: "es",
        segment: "hoa",
        isBusiness: true,
        vip: true,
      }),
      "the form opens filled with every field she was created with",
    );
    await page.screenshot({ path: `${folder}/customer-edit-form-1280.png` });

    const f = page.locator(FORM);
    await f.locator("[data-cy='cf-name']").fill("María L. Ortega");
    await f.locator("[data-cy='cf-business']").fill("Ortega Rentals");
    await f.locator("[data-cy='cf-phone']").fill("(512) 555-0111");
    await f.locator("[data-cy='cf-email']").fill("maria.ortega@example.com");
    // the second phone and email, added to a customer created with one of each
    await f.locator("[data-cy='cf-add-phone2']").click();
    await f.locator("[data-cy='cf-phone2']").fill("(512) 555-0112");
    await f.locator("[data-cy='cf-add-email2']").click();
    await f.locator("[data-cy='cf-email2']").fill("office@example.com");
    await f.locator("[data-cy='cf-street']").fill("12 Elm St");
    await f.locator("[data-cy='cf-city']").fill("Round Rock");
    await f.locator("[data-cy='cf-state']").fill("TX");
    await f.locator("[data-cy='cf-zip']").fill("78664");
    await f.locator("[data-cy='cf-notes']").fill("Side gate");
    await f.locator("[data-cy='cf-language']").selectOption("");
    await f.locator("[data-cy='cf-segment']").selectOption("");
    await f.locator("[data-cy='cf-business-flag']").uncheck();
    await f.locator("[data-cy='cf-vip']").uncheck();
    expect.eq(await save(page, maria.id), 200, "the edit saves");
    await page.locator("[data-cy='cws-name']:text-is('María L. Ortega')").waitFor({ timeout: 10_000 });
    expect.eq(await page.locator(FORM).count(), 0, "the form closed");

    const stored = await send<Customer>(http, auth, "GET", `/api/customers/${maria.id}`);
    expect.eq(
      JSON.stringify([
        stored.id, stored.name, stored.businessName, stored.phoneNumber, stored.phoneNumber2, stored.email, stored.email2,
        stored.address, stored.notes, stored.language ?? null, stored.segment ?? null, stored.isBusiness, stored.vip,
      ]),
      JSON.stringify([
        maria.id, "María L. Ortega", "Ortega Rentals", "(512) 555-0111", "(512) 555-0112", "maria.ortega@example.com", "office@example.com",
        "12 Elm St, Round Rock, TX 78664", "Side gate", null, null, false, false,
      ]),
      "every field stored, on the same customer",
    );
    const all = await send<Customer[]>(http, auth, "GET", "/api/customers");
    expect.eq(all.length, 2, "nobody was removed and added");

    // Edit again: the form shows what was saved
    await openEditForm(page);
    const after = await page.evaluate(formValues, FORM);
    expect.eq(
      JSON.stringify([after.name, after.phone2, after.email2, after.street, after.zip, after.language, after.segment, after.isBusiness, after.vip]),
      JSON.stringify(["María L. Ortega", "(512) 555-0112", "office@example.com", "12 Elm St", "78664", "", "", false, false]),
      "kept",
    );
    await page.locator(`${FORM} [data-cy='cf-cancel']`).click();
    await page.locator(FORM).waitFor({ state: "detached", timeout: 5_000 });

    // the left bar: one click on a row lands on that customer's page, Edit in sight.
    // The row is a plain link, so ONE click: clicking it again while Bob's page is still
    // loading starts the load over (three requests for his page and "the click never took"
    // with four stories running at once, 2026-12-15).
    await page.locator(`[data-cy='nav-customer-row'][data-id='${bob.id}']`).click();
    await page.waitForURL((u) => u.pathname === `/customers/${bob.id}`, { timeout: 30_000 });
    await page.locator(`[data-cy='customer-workspace'][data-customer='${bob.id}'] .cws-hero [data-cy='cws-edit']`).waitFor({ timeout: 30_000 });
    expect.eq(new URL(page.url()).pathname, `/customers/${bob.id}`, "the row opened Bob's page");
  }));

Deno.test("REQ-1267: in Spanish at 390 px the customer page's header reads Editar, whole and clear of the other buttons, and the form opens filled and fits the phone", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await send<Customer>(http, auth, "POST", "/api/customers", { ...CREATED, name: "Ana María Gutiérrez Villalobos" });
    await page.setViewportSize({ width: 390, height: 844 });
    await openCustomerPage(page, ana.id);
    await page.locator(".cws-hero [data-cy='cws-edit']").waitFor({ timeout: 10_000 });
    const h = await page.evaluate(editInHeader);
    expect.eq(h.text, "Editar", "Editar in Spanish");
    expect(h.visible && !h.inMenu, `Editar is in the header: ${JSON.stringify(h)}`);
    const problems = await layoutProblems(page, ".cws-hero", [
      "[data-cy='cws-send-invoice']",
      "[data-cy='cws-edit']",
      "[data-cy='cws-record-payment']",
      "[data-cy='cws-new-quote']",
      "[data-cy='cws-statement']",
      "[data-cy='cws-more']",
    ]);
    expect.eq(problems.join(" | "), "", "390 px: the header's buttons fit, none cut or overlapping");
    await page.screenshot({ path: `${folder}/customer-header-390-es.png` });

    await openEditForm(page);
    expect.eq(await page.locator(`${FORM} [data-cy='cf-name']`).inputValue(), "Ana María Gutiérrez Villalobos", "filled");
    expect.eq(await page.locator(`${FORM} [data-cy='cf-segment']`).inputValue(), "hoa", "the type");
    expect.eq(await page.locator(`${FORM} [data-cy='cf-vip']`).isChecked(), true, "VIP");
    await page.waitForTimeout(300);
    expect.eq(await page.evaluate(fitsWindow, FORM), "", "the form fits at 390 px");
    await page.locator(`${FORM} [data-cy='cf-segment']`).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${folder}/customer-edit-form-390-es.png` });
  }));
