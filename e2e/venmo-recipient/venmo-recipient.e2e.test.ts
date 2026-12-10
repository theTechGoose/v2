/**
 * REQ-1219 — the Venmo button works when the business's Venmo is a phone
 * number, in a real browser. The client's sheet (12/7/26): "Make payments
 * via Venmo, is not working." Before the fix a phone-number Venmo drew the
 * button `https://venmo.com/5125550108?txn=pay…` (Venmo: 404), a formatted
 * phone or an email drew no button at all, and Settings saved "Alex Lawn"
 * (a name, not a Venmo) without a word.
 */
import { story, type StoryTools } from "#shots";
import { send, shows, signIn } from "../_shared/story-kit.ts";

const ROW = "[data-pay-method='venmo']";
const TOGGLE = `${ROW} input[type='checkbox']`;
const FIELDS = `${ROW} input[type='text']`;
const INVALID = "[data-cy='pay-venmo-invalid']";

type Http = StoryTools["http"];

async function savedVenmo(http: Http, auth: Record<string, string>) {
  const id = await (await http("/api/profile/identity", { headers: auth })).json();
  return id?.acceptedPaymentMethods?.venmo as
    | { enabled?: boolean; handle?: string }
    | undefined;
}

async function seedInvoice(http: Http, auth: Record<string, string>) {
  const customer = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
    name: "Ana Torres",
    email: "ana@blackhole.postmarkapp.com",
  });
  const today = new Date().toISOString().slice(0, 10);
  const inv = await send<{ id: string }>(http, auth, "POST", "/api/invoices", {
    customerId: customer.id,
    status: "sent",
    jobName: "Lawn care",
    amount: 6500,
    issuedDate: today,
    dueDate: today,
  });
  const office = await (await http(`/api/invoices/${inv.id}`, { headers: auth })).json();
  return { id: inv.id, number: String(office.number ?? "") };
}

/** type a Venmo into both boxes of the Settings row and leave the field */
async function typeVenmo(page: StoryTools["page"], value: string) {
  const fields = page.locator(FIELDS);
  await fields.nth(0).fill(value);
  await fields.nth(1).fill(value);
  await fields.nth(1).blur();
}

Deno.test("REQ-1219: Settings refuses a Venmo no one could pay ('Alex Lawn') and saves a phone number; the customer's invoice then has a Venmo button that pays that phone number with the amount", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const inv = await seedInvoice(http, auth);

    await page.goto("/settings");
    await page.locator(ROW).waitFor({ timeout: 15_000 });
    // the checkbox belongs to an island: tick until its fields show
    for (let i = 0; i < 20 && !(await shows(page, FIELDS)); i++) {
      if (!(await page.locator(TOGGLE).isChecked())) {
        await page.locator(TOGGLE).check().catch(() => {});
      }
      await page.waitForTimeout(250);
    }
    expect(await shows(page, FIELDS), "turning Venmo on shows its fields");

    // 1. a name is not a Venmo: said under the field, and nothing is saved
    await typeVenmo(page, "Alex Lawn");
    await page.locator(INVALID).waitFor({ timeout: 10_000 });
    const said = (await page.locator(INVALID).textContent()) ?? "";
    expect(
      /@username/.test(said) && /phone/i.test(said),
      `the message says what a Venmo is (${said})`,
    );
    await page.waitForTimeout(600);
    const refused = await savedVenmo(http, auth);
    expect(
      (refused?.handle ?? "") !== "Alex Lawn",
      `'Alex Lawn' was not saved (${JSON.stringify(refused)})`,
    );

    // 2. a phone number is: it saves as typed
    const saved = page.waitForResponse((r) =>
      r.url().includes("/profile/identity") && r.request().method() === "PUT" &&
      (r.request().postData() ?? "").includes("512-555-0108")
    );
    await typeVenmo(page, "512-555-0108");
    expect.eq((await saved).status(), 200, "the phone-number Venmo saved");
    expect.eq(await page.locator(INVALID).count(), 0, "no complaint about a phone number");
    const kept = await savedVenmo(http, auth);
    expect.eq(kept?.handle, "512-555-0108", "stored as typed");
    expect.eq(kept?.enabled, true, "and on");

    // 3. the customer's page: a Venmo BUTTON, paying that number, amount and invoice number filled in
    await page.context().clearCookies();
    await page.goto(`/i/${inv.id}`);
    const venmo = page.locator("[data-cy='pay-venmo']");
    await venmo.waitFor({ timeout: 15_000 });
    expect.eq(
      await venmo.getAttribute("href"),
      `https://account.venmo.com/?txn=pay&recipients=5125550108&amount=65.00${
        inv.number ? `&note=${encodeURIComponent(inv.number)}` : ""
      }`,
      "Venmo opens on the phone number with the amount",
    );
    expect.eq(
      await page.locator("[data-cy='pay-venmo-copy']").count(),
      0,
      "a button, not a copy-this row",
    );
  }));
