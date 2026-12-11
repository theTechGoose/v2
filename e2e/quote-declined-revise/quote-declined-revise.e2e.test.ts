/**
 * REQ-1276 — a declined quote can be revised and sent again (part of
 * REQ-1243: "need to be able to edit any object in this application").
 *
 * Ana declined the $210 fence quote ("price"). On /quotes its row used to read
 * "Declined · not editable". Now the row shows "Edit": the form opens as the
 * next version and says what publishing does; the owner lowers a price, saves
 * it as Version 2 and publishes — the quote is on offer again (no longer
 * Declined), the API has it sent at Version 2 with Ana's decline on file.
 * At 390 px in Spanish the row's "Editar" fits and is big enough to tap.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

type Http = Parameters<typeof send>[0];
type Auth = Parameters<typeof send>[1];
// deno-lint-ignore no-explicit-any
type Json = any;

const FORM = "[data-cy='quote-edit-form']";
const j = (v: unknown) => JSON.stringify(v);

/** a sent quote for a new customer, declined by them over their link */
async function declinedQuote(http: Http, auth: Auth, jobName: string) {
  const ana = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
    name: "Ana Torres",
    email: "ana@blackhole.postmarkapp.com",
  });
  const q = await send<Json>(http, auth, "POST", "/api/quotes", {
    customerId: ana.id,
    lang: "en",
    jobName,
    summary: "Fence repair for the back yard",
    description: "Replace two posts.\nPaint the gate.",
    serviceAddress: "1 Old Rd, Austin TX",
    lineItems: [
      { description: "Fence posts", quantity: 2, unit: "ea", price: 4500 },
      { description: "Gate paint", quantity: 1, unit: "job", price: 12000 },
    ],
    estimatedTotal: 21000,
    terms: [
      { stepId: "payment_terms", label: "Payment terms", value: "50 / 50" },
    ],
  });
  await send(http, auth, "PUT", `/api/quotes/${q.id}`, { status: "sent" });
  const r = await http(`/api/quotes/${q.id}/decline`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reason: "price", note: "Too high", name: "Ana Torres" }),
  });
  if (!r.ok) throw new Error(`decline → ${r.status} ${await r.text()}`);
  await r.body?.cancel();
  return q.id as string;
}

/** the declined row titled `title`: its Edit, read at once */
const rowFacts = (title: string) => {
  const row = [...document.querySelectorAll(".qdone__row")].find((r) =>
    r.querySelector(".qdone__title")?.textContent?.trim() === title
  ) as HTMLElement | undefined;
  if (!row) return { found: false } as const;
  const edit = row.querySelector("[data-cy='qcard-edit']") as HTMLElement | null;
  const er = edit?.getBoundingClientRect();
  const amt = row.querySelector(".qdone__amt")?.getBoundingClientRect();
  return {
    found: true,
    text: row.innerText.replace(/\s+/g, " ").trim(),
    edit: (edit?.textContent ?? "").trim(),
    shown: !!er && er.width > 0 && er.height > 0,
    left: er?.left ?? -1,
    right: er?.right ?? -1,
    tall: er ? Math.round(er.height) : 0,
    cut: !!edit && edit.scrollWidth > edit.clientWidth + 1,
    overAmount: !!er && !!amt && er.left < amt.right - 1 && amt.left < er.right - 1 &&
      er.top < amt.bottom - 1 && amt.top < er.bottom - 1,
    docWidth: document.documentElement.scrollWidth,
  } as const;
};

Deno.test("REQ-1276: a declined quote's row shows Edit — revised as Version 2 and published, it is on offer again and the decline stays on file", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const id = await declinedQuote(http, auth, "Declined fence");
    expect.eq(
      (await send<Json>(http, auth, "GET", `/api/quotes/${id}`)).status,
      "lost",
      "seeded: the customer declined it",
    );

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/quotes");
    const row = page.locator(".qdone__row", { hasText: "Declined fence" });
    await row.waitFor({ timeout: 20_000 });
    await row.scrollIntoViewIfNeeded();
    const f = await page.evaluate(rowFacts, "Declined fence");
    await page.screenshot({ path: `${folder}/declined-row.png` });
    expect(f.found && f.shown, "the declined quote's row shows Edit");
    expect.eq(f.found ? f.edit : "", "Edit", "the control reads Edit");
    expect(
      f.found && !f.text.includes("not editable"),
      `the row no longer says it cannot be edited (${f.found ? f.text : ""})`,
    );
    expect(f.found && !f.overAmount && !f.cut, "Edit is whole and does not cover the amount");

    // Edit → the form, as the next version, saying what publishing does
    const edit = row.locator("[data-cy='qcard-edit']");
    for (let i = 0; i < 25 && !(await page.locator(FORM).count()); i++) {
      await edit.click().catch(() => {});
      await page.waitForTimeout(400);
    }
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    expect.eq(
      await page.locator(FORM).getAttribute("data-mode"),
      "revision",
      "a declined quote is edited as its next version",
    );
    const note = page.locator("[data-cy='quote-declined-note']");
    await note.waitFor({ timeout: 5_000 });
    expect(
      /declined/i.test(await note.innerText()),
      "the form says the customer declined and what publishing does",
    );
    await page.screenshot({ path: `${folder}/declined-form.png` });

    // lower the paint to $90 → Version 2 waits
    await page.fill("[data-cy='quote-edit-line-price-1']", "90");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/quotes/${id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='quote-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator("[data-cy='quote-publish']").waitFor({ timeout: 15_000 });
    const waiting = await send<Json>(http, auth, "GET", `/api/quotes/${id}`);
    expect.eq(
      j([waiting.status, waiting.estimatedTotal, waiting.pendingRevision?.estimatedTotal]),
      j(["lost", 21000, 18000]),
      "the new price waits; nothing reopens before Publish",
    );

    // Publish → on offer again
    await page.locator("[data-cy='quote-publish']").click();
    await page.locator("[data-cy='quote-publish-confirm']").waitFor({ timeout: 10_000 });
    const published = page.waitForResponse((r) =>
      r.url().endsWith(`/api/quotes/${id}/publish`) && r.request().method() === "POST"
    );
    await page.locator("[data-cy='quote-publish-confirm']").click();
    expect.eq((await published).status(), 200, "the new version publishes");
    await page.waitForFunction(
      () => {
        const b = document.querySelector("[data-cy='quote-status-badge']");
        return !!b && !/declined/i.test(b.textContent ?? "");
      },
      undefined,
      { timeout: 15_000 },
    );
    await page.screenshot({ path: `${folder}/reopened.png` });
    const live = await send<Json>(http, auth, "GET", `/api/quotes/${id}`);
    expect.eq(
      j([live.status, live.version, live.estimatedTotal, live.lineItems[1].price]),
      j(["sent", 2, 18000, 9000]),
      "the same quote is sent again as Version 2 with the new price",
    );
    expect.eq(
      j([live.declines?.length, live.declines?.[0]?.reason, live.declines?.[0]?.version, "lostAt" in live]),
      j([1, "price", 1, false]),
      "Ana's decline of Version 1 stays on file",
    );
    // it left the closed rows: an open card with Edit on its front
    await page.locator("article.qcard:has(.qcard__title:text-is('Declined fence')) [data-cy='qcard-edit']")
      .first().waitFor({ timeout: 15_000, state: "attached" });
    expect.eq(
      await page.locator(".qdone__row", { hasText: "Declined fence" }).count(),
      0,
      "it is no longer listed as closed",
    );
  }));

Deno.test("REQ-1276: at 390 px in Spanish the declined row reads Editar — whole, inside the screen, big enough to tap", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await declinedQuote(http, auth, "Cerca rechazada");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/quotes");
    const row = page.locator(".qdone__row", { hasText: "Cerca rechazada" });
    await row.waitFor({ timeout: 20_000 });
    await row.scrollIntoViewIfNeeded();
    const f = await page.evaluate(rowFacts, "Cerca rechazada");
    await page.screenshot({ path: `${folder}/declined-row-390-es.png` });
    expect(f.found && f.shown, "the declined quote's row shows its Edit");
    expect.eq(f.found ? f.edit : "", "Editar", "the control reads Editar");
    expect(
      f.found && f.left >= 0 && f.right <= 390 && !f.cut,
      `Editar is whole and inside the screen (${j(f)})`,
    );
    expect(f.found && f.tall >= 32, `Editar is tall enough to tap (${f.found ? f.tall : 0}px)`);
    expect(f.found && !f.overAmount, "Editar does not cover the amount");
    expect(f.found && f.docWidth <= 390, `no sideways scroll (${f.found ? f.docWidth : 0})`);
  }));
