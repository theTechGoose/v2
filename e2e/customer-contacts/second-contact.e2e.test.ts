/**
 * REQ-1220 — the client's issue sheet (12/2/2026): "Access to 2 Emails and 2
 * Phone numbers on Customer's card."
 *
 * In a browser, on a fresh account: New customer → "Add a second phone" and
 * "Add a second email" reveal the second fields; the customer is saved with two
 * phones and two emails; all four show — each a tel: / mailto: link — on the
 * board's card, the client sheet and the customer's page, and again after a
 * reload; the top bar finds the customer by the second phone. Looked at
 * 1280 px and 390 px wide, nothing clipped, overlapping or wider than the
 * screen.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, shows, signIn, typeKeys } from "../_shared/story-kit.ts";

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

/** the card's flip (and any other finite animation) has ended — for a still screenshot */
async function settled(page: Page) {
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        document.getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished.catch(() => null)),
      ),
      new Promise((r) => setTimeout(r, 4_000)),
    ])
  );
}

async function openCard(page: Page, name: string) {
  await page.locator(".ccard2", { hasText: name }).waitFor({ timeout: 20_000 });
  await clickUntil(
    page,
    `.ccard2:has-text("${name}") .ccard2__name`,
    async () => (await page.locator(".ccard2--open").count()) > 0,
  );
  await settled(page);
}

async function checkCard(
  page: Page,
  expect: StoryTools["expect"],
  name: string,
) {
  await openCard(page, name);
  const links = await hrefs(page, [
    ".ccard2--open [data-cy='ccard2-link-phone']",
    ".ccard2--open [data-cy='ccard2-link-phone2']",
    ".ccard2--open [data-cy='ccard2-link-email']",
    ".ccard2--open [data-cy='ccard2-link-email2']",
  ]);
  expect.eq(
    links[".ccard2--open [data-cy='ccard2-link-phone']"],
    "tel:+15125550141",
    "card: phone 1 dials",
  );
  expect.eq(
    links[".ccard2--open [data-cy='ccard2-link-phone2']"],
    "tel:+17375550172",
    "card: phone 2 dials",
  );
  expect.eq(
    links[".ccard2--open [data-cy='ccard2-link-email']"],
    `mailto:${E1}`,
    "card: email 1 writes",
  );
  expect.eq(
    links[".ccard2--open [data-cy='ccard2-link-email2']"],
    `mailto:${E2}`,
    "card: email 2 writes",
  );
}

async function checkSheet(page: Page, expect: StoryTools["expect"]) {
  await clickUntil(
    page,
    ".ccard2--open [data-cy='ccard2-open']",
    () => shows(page, "[data-cy='client-sheet']"),
  );
  const links = await hrefs(page, [
    "[data-cy='client-sheet-phone']",
    "[data-cy='client-sheet-phone2']",
    "[data-cy='client-sheet-email']",
    "[data-cy='client-sheet-email2']",
  ]);
  expect.eq(
    links["[data-cy='client-sheet-phone']"],
    "tel:+15125550141",
    "sheet: phone 1",
  );
  expect.eq(
    links["[data-cy='client-sheet-phone2']"],
    "tel:+17375550172",
    "sheet: phone 2",
  );
  expect.eq(
    links["[data-cy='client-sheet-email']"],
    `mailto:${E1}`,
    "sheet: email 1",
  );
  expect.eq(
    links["[data-cy='client-sheet-email2']"],
    `mailto:${E2}`,
    "sheet: email 2",
  );
  await expect.see("Phone 2");
  await expect.see("Email 2");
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

Deno.test("REQ-1220: a customer with two phones and two emails — added through New customer, shown as links on the card, the sheet and the customer's page, again after a reload, found by the second phone in the top bar", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Two Contacts",
    });
    const name = `Rosa Delgado ${Math.floor(Math.random() * 90_000) + 10_000}`;
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/customers");
    await page.locator(".ph2__cta").waitFor({ timeout: 20_000 });
    await clickUntil(
      page,
      ".ph2__cta",
      () => shows(page, "[data-cy='customer-form']"),
    );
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
    const created = await res.json();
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

    // the board's card
    await checkCard(page, expect, name);
    const cardProblems = await layoutProblems(page, [
      ".ccard2--open [data-cy='ccard2-row-phone']",
      ".ccard2--open [data-cy='ccard2-row-phone2']",
      ".ccard2--open [data-cy='ccard2-row-email']",
      ".ccard2--open [data-cy='ccard2-row-email2']",
    ]);
    expect.eq(JSON.stringify(cardProblems), "[]", "card rows at 1280 px");
    await page.screenshot({ path: `${folder}/card-1280.png` });

    // the client sheet
    await checkSheet(page, expect);
    await page.screenshot({ path: `${folder}/sheet-1280.png` });

    // reload: still there, on the card and the sheet
    await page.reload();
    await checkCard(page, expect, name);
    await checkSheet(page, expect);

    // the customer's page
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

    // Edit customer opens with both second fields already shown and filled
    await clickUntil(
      page,
      "[data-cy='customer-workspace'] .cws-info .cws-btn--ghost",
      () => shows(page, "[data-cy='customer-form']"),
    );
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

Deno.test("REQ-1220: at 390 px — the New customer form's second fields, the card, the sheet and the customer's page: nothing clipped, overlapping or wider than the screen", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, {
      name: "Two Contacts",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const name = `Rosa Delgado ${Math.floor(Math.random() * 90_000) + 10_000}`;

    await page.goto("/customers");
    await page.locator(".ph2__cta").waitFor({ timeout: 20_000 });
    await clickUntil(
      page,
      ".ph2__cta",
      () => shows(page, "[data-cy='customer-form']"),
    );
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
    const created = await (await saved).json();
    await form.waitFor({ state: "detached", timeout: 15_000 });

    await checkCard(page, expect, name);
    expect.eq(
      JSON.stringify(
        await layoutProblems(page, [
          ".ccard2--open [data-cy='ccard2-row-phone']",
          ".ccard2--open [data-cy='ccard2-row-phone2']",
          ".ccard2--open [data-cy='ccard2-row-email']",
          ".ccard2--open [data-cy='ccard2-row-email2']",
        ]),
      ),
      "[]",
      "card at 390 px",
    );
    await page.screenshot({ path: `${folder}/card-390.png` });
    await checkSheet(page, expect);
    expect.eq(
      JSON.stringify(
        await layoutProblems(page, [
          "[data-cy='client-sheet-phone']",
          "[data-cy='client-sheet-phone2']",
          "[data-cy='client-sheet-email']",
          "[data-cy='client-sheet-email2']",
        ]),
      ),
      "[]",
      "sheet at 390 px",
    );
    await page.screenshot({ path: `${folder}/sheet-390.png` });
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
