/**
 * REQ-1217 — a typed name finds the customer, in a real browser, typed one
 * key at a time. The client's sheet (12/2/2026): "Fix search bar with
 * customers, is not reading when typing the names". Before the fix the New
 * invoice client box answered "davis karen", "jose rodriguez", "smith sons"
 * and "obrien" with no rows at all.
 */
import { story, type StoryTools } from "#shots";
import { clickUntil, send, shows, signIn, typeKeys } from "../_shared/story-kit.ts";

const NAMES = [
  "Karen Davis",
  "Jose Luis Rodriguez",
  "Smith & Sons Roofing",
  "Robert O'Brien",
  "María José Peña",
  "Bob Jones",
];

const CLIENT = "[data-cy='new-invoice-client']";
const BOX = `${CLIENT} [data-cy='search-select-input']`;
const OPTION = `${CLIENT} [data-cy='search-select-option']`;

/** the rows the open client list draws for what is typed in the box */
async function rowsFor(page: StoryTools["page"], typed: string): Promise<string[]> {
  await typeKeys(page, BOX, typed);
  // the list filters in the same render as the keystroke; read box + rows together
  for (let i = 0; i < 20; i++) {
    const seen = await page.evaluate(
      ({ box, option }: { box: string; option: string }) => ({
        value: (document.querySelector(box) as HTMLInputElement | null)?.value ?? "",
        rows: [...document.querySelectorAll(option)].map((e) =>
          (e.textContent ?? "").replace(/\s+/g, " ").trim()
        ),
      }),
      { box: BOX, option: OPTION },
    );
    if (seen.value === typed) return seen.rows.filter((r: string) => !r.startsWith("+"));
    await page.waitForTimeout(100);
  }
  throw new Error(`the client box never settled on "${typed}"`);
}

Deno.test("REQ-1217: in New invoice, a client's name typed key by key finds them — words in any order, a middle name skipped, punctuation left out", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Name Search" });
    for (const name of NAMES) await send(http, auth, "POST", "/api/customers", { name });

    await page.goto("/invoices");
    await clickUntil(page, "[data-cy='invoice-new']", () => shows(page, BOX));

    const cases: Array<[string, string]> = [
      ["davis karen", "Karen Davis"],
      ["jose rodriguez", "Jose Luis Rodriguez"],
      ["smith sons", "Smith & Sons Roofing"],
      ["obrien", "Robert O'Brien"],
      ["maria pena", "María José Peña"],
    ];
    for (const [typed, name] of cases) {
      const rows = await rowsFor(page, typed);
      expect.eq(rows.length, 1, `"${typed}" draws one client row (${JSON.stringify(rows)})`);
      expect(rows[0].includes(name), `"${typed}" finds ${name} (${rows[0]})`);
    }

    const none = await rowsFor(page, "karen zzz");
    expect.eq(none.length, 0, `a word nobody carries finds no one (${JSON.stringify(none)})`);

    // the found row is pickable: the form then carries that client
    await typeKeys(page, BOX, "davis karen");
    await page.locator(OPTION).filter({ hasText: "Karen Davis" }).first().click();
    const picked = await page.locator(BOX).inputValue();
    expect(picked.includes("Karen Davis"), `the pick fills the box (${picked})`);
    const id = await page.locator(`${CLIENT} input[name='customerId']`).inputValue();
    expect(id.length > 0, "the form carries the picked client's id");
  }));

Deno.test("REQ-1217: the top bar finds a client typed without the apostrophe", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Name Search" });
    for (const name of NAMES) await send(http, auth, "POST", "/api/customers", { name });

    await page.goto("/dashboard");
    const INPUT = "[data-cy='global-search-input']";
    await page.locator(INPUT).waitFor({ timeout: 15_000 });
    await typeKeys(page, INPUT, "obrien");
    const panel = "[data-cy='global-search-results'][data-state='ready'][data-q='obrien']";
    await page.locator(panel).waitFor({ timeout: 15_000 });
    const rows = await page.locator(`${panel} [data-cy='global-search-row'][data-type='customer']`)
      .allInnerTexts();
    expect.eq(rows.length, 1, `one client row for "obrien" (${JSON.stringify(rows)})`);
    expect(rows[0].includes("Robert O'Brien"), `it is Robert O'Brien (${rows[0]})`);
  }));
