/**
 * REQ-1220 — the client's issue sheet (12/2/2026): "Access to 2 Emails and 2
 * Phone numbers on Customer's card."
 *
 * In a browser, on a fresh account: New customer → "Add a second phone" and
 * "Add a second email" reveal the second fields; the customer is saved with two
 * phones and two emails; all four show — each a tel: / mailto: link — on the
 * customer's page, and again after a reload; the top bar finds the customer by
 * the second phone. Looked at 1280 px and 390 px wide, nothing clipped,
 * overlapping or wider than the screen.
 * REQ-1240: the board's card and the client sheet are gone (SUPERSEDED) — the
 * form opens in the new view and the customer's page is where the four show.
 */
import { story, type StoryTools } from "#shots";
import { signIn, typeKeys } from "../_shared/story-kit.ts";
import { openEditForm, openNewCustomerForm } from "../_shared/customer-page.ts";

type Page = StoryTools["page"];

const P1 = "(512) 555-0141";
const P2 = "(737) 555-0172";
const P2_DIGITS = "7375550172";
const E1 = "rosa@example.com";
const E2 = "rosa.office@example.com";

/** every element matched: inside the viewport horizontally, text not cut */
async function layoutProblems(
  page: Page,
  selectors: string[],
): Promise<string[]> {
  return await page.evaluate((sels: string[]) => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw + 1) {
      out.push(
        `page wider than the screen (${document.documentElement.scrollWidth} > ${vw})`,
      );
    }
    const boxes: Array<{ s: string; r: DOMRect }> = [];
    for (const s of sels) {
      const el = document.querySelector(s) as HTMLElement | null;
      if (!el) {
        out.push(`${s}: missing`);
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.left < -0.5 || r.right > vw + 0.5) {
        out.push(`${s}: outside the screen (${r.left}..${r.right})`);
      }
      if (el.scrollWidth > el.clientWidth + 1) {
        out.push(`${s}: text clipped (${el.scrollWidth} > ${el.clientWidth})`);
      }
      boxes.push({ s, r });
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i].r, b = boxes[j].r;
        if (a.width === 0 || b.width === 0) continue;
        if (
          a.left < b.right - 0.5 && b.left < a.right - 0.5 &&
          a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
        ) {
          out.push(`${boxes[i].s} overlaps ${boxes[j].s}`);
        }
      }
    }
    return out;
  }, selectors);
}

/** the customer saved under `name`, read back through the API */
async function savedByName(
  http: StoryTools["http"],
  auth: Record<string, string>,
  name: string,
): Promise<
  {
    id: string;
    phoneNumber?: string;
    phoneNumber2?: string;
    email?: string;
    email2?: string;
  }
> {
  const list = await (await http("/api/customers", { headers: auth })).json();
  const c = list.find((x: { name: string }) => x.name === name);
  if (!c) throw new Error(`no customer named ${name}`);
  return c;
}

/** the hrefs of the links matching each selector, read at once */
async function hrefs(
  page: Page,
  sels: string[],
): Promise<Record<string, string | null>> {
  return await page.evaluate(
    (ss: string[]) =>
      Object.fromEntries(
        ss.map((
          s,
        ) => [s, document.querySelector(s)?.getAttribute("href") ?? null]),
      ),
    sels,
  );
}

async function checkWorkspace(
  page: Page,
  expect: StoryTools["expect"],
  id: string,
) {
  await page.goto(`/customers/${encodeURIComponent(id)}`);
  await page.locator("[data-cy='cws-phone2']").waitFor({ timeout: 20_000 });
  const links = await hrefs(page, [
    "[data-cy='cws-phone']",
    "[data-cy='cws-phone2']",
    "[data-cy='cws-email2']",
  ]);
  expect.eq(
    links["[data-cy='cws-phone']"],
    "tel:+15125550141",
    "page: phone 1",
  );
  expect.eq(
    links["[data-cy='cws-phone2']"],
    "tel:+17375550172",
    "page: phone 2",
  );
  expect.eq(links["[data-cy='cws-email2']"], `mailto:${E2}`, "page: email 2");
  const text = await page.locator("[data-cy='customer-workspace']").innerText();
  for (const v of [E1, E2, "(737) 555-0172"]) {
    expect(text.includes(v), `the customer's page shows ${v}`);
  }
}

Deno.test("REQ-1220: a customer with two phones and two emails — added through New customer, shown as links on the customer's page, again after a reload, found by the second phone in the top bar (REQ-1240: on the customer page)", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Two Contacts",
    });
    const name = `Rosa Delgado ${Math.floor(Math.random() * 90_000) + 10_000}`;
    await page.setViewportSize({ width: 1280, height: 900 });
    await openNewCustomerForm(page);
    const form = page.locator("[data-cy='customer-form']");

    // the common case stays light: no second fields until asked for
    expect.eq(
      await form.locator("[data-cy='cf-phone2']").count(),
      0,
      "no second phone field at first",
    );
    expect.eq(
      await form.locator("[data-cy='cf-email2']").count(),
      0,
      "no second email field at first",
    );
    await expect.see("Add a second phone");
    await expect.see("Add a second email");

    await form.locator("[data-cy='cf-name']").fill(name);
    await form.locator("[data-cy='cf-phone']").fill("5125550141");
    await form.locator("[data-cy='cf-email']").fill(E1);
    await form.locator("[data-cy='cf-add-phone2']").click();
    await form.locator("[data-cy='cf-phone2']").waitFor({ timeout: 5_000 });
    await form.locator("[data-cy='cf-phone2']").fill("512.555.0141");
    await form.locator("[data-cy='cf-add-email2']").click();
    await form.locator("[data-cy='cf-email2']").fill(E2);
    // the second phone equal to the first is refused, under its own field
    await form.locator("[data-cy='cf-save']").click();
    await expect.see("That's the same as the first phone.");
    await page.screenshot({ path: `${folder}/form-same-1280.png` });
    await form.locator("[data-cy='cf-phone2']").fill("7375550172");
    expect.eq(
      await form.locator("[data-cy='cf-phone2']").inputValue(),
      P2,
      "the second phone is masked like the first",
    );
    expect.eq(
      await form.locator("[data-cy='cf-phone']").inputValue(),
      P1,
      "the first phone as typed",
    );
    const formProblems = await layoutProblems(page, [
      "[data-cy='cf-phone']",
      "[data-cy='cf-email']",
      "[data-cy='cf-phone2']",
      "[data-cy='cf-email2']",
    ]);
    expect.eq(
      JSON.stringify(formProblems),
      "[]",
      "the form's four contact fields sit cleanly at 1280 px",
    );
    await page.screenshot({ path: `${folder}/form-1280.png` });

    const saved = page.waitForResponse((r) =>
      r.url().includes("/api/customers") && r.request().method() === "POST"
    );
    await form.locator("[data-cy='cf-save']").click();
    const res = await saved;
    expect.eq(
      res.status() < 300,
      true,
      `POST /customers answered ${res.status()}`,
    );
    // the page moves on to her own page at once (REQ-1240), so read the saved record back
    const created = await savedByName(http, auth, name);
    await form.waitFor({ state: "detached", timeout: 15_000 });
    expect.eq(
      JSON.stringify([
        created.phoneNumber,
        created.phoneNumber2,
        created.email,
        created.email2,
      ]),
      JSON.stringify(["5125550141", P2_DIGITS, E1, E2]),
      "stored: two phones (as typed, like the first always was), two emails",
    );

    // the saved customer's own page opens (REQ-1240), and a fresh load of it
    await page.waitForURL((u) => u.pathname === `/customers/${created.id}`, {
      timeout: 20_000,
    });
    await checkWorkspace(page, expect, created.id);
    await page.reload();
    await checkWorkspace(page, expect, created.id);
    expect.eq(
      JSON.stringify(
        await layoutProblems(page, [
          "[data-cy='cws-phone']",
          "[data-cy='cws-phone2']",
          "[data-cy='cws-email2']",
        ]),
      ),
      "[]",
      "customer's page at 1280 px",
    );
    await page.screenshot({
      path: `${folder}/customer-page-1280.png`,
      fullPage: true,
    });

    // Edit details (More) opens with both second fields already shown and filled
    await openEditForm(page);
    expect.eq(
      await form.locator("[data-cy='cf-phone2']").inputValue(),
      P2,
      "edit form: second phone prefilled",
    );
    expect.eq(
      await form.locator("[data-cy='cf-email2']").inputValue(),
      E2,
      "edit form: second email prefilled",
    );
    await form.locator("[data-cy='cf-cancel']").click();

    // the top bar finds the customer by the second phone
    await page.goto("/dashboard");
    const INPUT = "[data-cy='global-search-input']";
    await page.locator(INPUT).waitFor({ timeout: 15_000 });
    await typeKeys(page, INPUT, P2_DIGITS);
    const panel =
      `[data-cy='global-search-results'][data-state='ready'][data-q='${P2_DIGITS}']`;
    await page.locator(panel).waitFor({ timeout: 15_000 });
    const rows = await page.locator(
      `${panel} [data-cy='global-search-row'][data-type='customer']`,
    ).allInnerTexts();
    expect.eq(
      rows.length,
      1,
      `one customer row for ${P2_DIGITS} (${JSON.stringify(rows)})`,
    );
    expect(rows[0].includes(name), `it is ${name} (${rows[0]})`);

    // and an old-style customer (no second values) is untouched by any of it
    const plain = await (await http("/api/customers", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        name: "Plain Customer",
        phoneNumber: "(512) 555-0199",
      }),
    })).json();
    expect.eq(
      JSON.stringify(["phoneNumber2" in plain, "email2" in plain]),
      "[false,false]",
      "a customer saved without second values has none",
    );
  }));

Deno.test("REQ-1220: at 390 px — the New customer form's second fields and the customer's page: nothing clipped, overlapping or wider than the screen (REQ-1240: on the customer page)", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Two Contacts",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const name = `Rosa Delgado ${Math.floor(Math.random() * 90_000) + 10_000}`;

    await openNewCustomerForm(page);
    const form = page.locator("[data-cy='customer-form']");
    await form.locator("[data-cy='cf-add-phone2']").click();
    await form.locator("[data-cy='cf-add-email2']").click();
    await form.locator("[data-cy='cf-name']").fill(name);
    await form.locator("[data-cy='cf-phone']").fill(P1);
    await form.locator("[data-cy='cf-email']").fill(E1);
    await form.locator("[data-cy='cf-phone2']").fill(P2);
    await form.locator("[data-cy='cf-email2']").fill(E2);
    expect.eq(
      JSON.stringify(
        await layoutProblems(page, [
          "[data-cy='cf-phone']",
          "[data-cy='cf-email']",
          "[data-cy='cf-phone2']",
          "[data-cy='cf-email2']",
        ]),
      ),
      "[]",
      "form at 390 px",
    );
    await page.screenshot({ path: `${folder}/form-390.png` });
    const saved = page.waitForResponse((r) =>
      r.url().includes("/api/customers") && r.request().method() === "POST"
    );
    await form.locator("[data-cy='cf-save']").click();
    expect((await saved).status() < 300, "POST /customers saved");
    const created = await savedByName(http, auth, name);
    await form.waitFor({ state: "detached", timeout: 15_000 });

    await checkWorkspace(page, expect, created.id);
    expect.eq(
      JSON.stringify(
        await layoutProblems(page, [
          "[data-cy='cws-phone']",
          "[data-cy='cws-phone2']",
          "[data-cy='cws-email2']",
        ]),
      ),
      "[]",
      "customer's page at 390 px",
    );
    await page.screenshot({
      path: `${folder}/customer-page-390.png`,
      fullPage: true,
    });
    await (await http(`/api/customers/${created.id}`, { headers: auth })).body
      ?.cancel();
  }));
