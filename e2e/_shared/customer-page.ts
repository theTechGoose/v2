/**
 * REQ-1240 — the customer page is the only Customers view (the board of cards is gone). What the
 * retargeted stories share: open a customer's page, open the customer form in the new view
 * (`/customers?new=1`), and pick an item from the page's More menu (Edit details, Delete customer…)
 * — clicking until the island has hydrated.
 */
import type { StoryTools } from "#shots";
import { clickUntil, shows } from "./story-kit.ts";

type Page = StoryTools["page"];

export const WORKSPACE = "[data-cy='customer-workspace']";
export const FORM = "[data-cy='customer-form']";

/** `/customers/<id>`, the workspace drawn for that customer */
export async function openCustomerPage(page: Page, id: string): Promise<void> {
  await page.goto(`/customers/${encodeURIComponent(id)}`);
  await page.locator(`${WORKSPACE}[data-customer='${id}'] [data-cy='cws-name']`)
    .waitFor({ timeout: 20_000 });
}

/** the customer form in create mode, in the new view (the left bar's New customer) */
export async function openNewCustomerForm(page: Page): Promise<void> {
  await page.goto("/customers?new=1");
  await page.locator(`${FORM}[data-mode='create']`).waitFor({ timeout: 20_000 });
}

/** More → <item> on the open customer page (`cws-edit`, `cws-delete`, …) */
export async function moreMenu(page: Page, item: string): Promise<void> {
  await clickUntil(page, "[data-cy='cws-more']", () => shows(page, "[data-cy='cws-menu']"));
  await page.locator(`[data-cy='cws-menu'] [data-cy='${item}']`).click();
}

/** the header's Edit (REQ-1267: in plain sight, not under More): the customer form in edit mode */
export async function openEditForm(page: Page): Promise<void> {
  await clickUntil(page, "[data-cy='cws-edit']", () => shows(page, `${FORM}[data-mode='edit']`));
}

/** the id of the customer whose page is open */
export function customerIdFromUrl(page: Page): string {
  return decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
}
