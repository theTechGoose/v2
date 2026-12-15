/**
 * REQ-1281 — Raphael, 2026-12-15: "on the customer view for invoices the open
 * button should be 'edit' the link should open it".
 *
 * In a real browser, on a customer's page → Invoices: every invoice that can
 * be edited shows a button reading "Edit" on its row (unpaid, paid, draft) and
 * no button reads "Open"; a cancelled one has none. Edit lands on that
 * invoice's edit form, filled in. The invoice's number opens the invoice in
 * the app — not the page the customer sees. The same on the Overview's unpaid
 * list, and in Spanish at 390 px.
 */
import { story } from "#shots";
import { clickUntil, send, shows, signIn } from "../_shared/story-kit.ts";

const FORM = "[data-cy='invoice-edit-form']";
type Inv = { id: string; number?: string };

/** what one invoice row shows, read in one go */
const rowFacts = ({ table, id }: { table: string; id: string }) => {
  const row = document.querySelector(`${table} [data-cy='cws-invoice-row'][data-id='${id}']`) as HTMLElement | null;
  if (!row) return { found: false } as const;
  const link = row.querySelector(".cws-doc a") as HTMLAnchorElement | null;
  const edit = row.querySelector("[data-cy='cws-invoice-edit']") as HTMLElement | null;
  const controls = [...row.querySelectorAll(".cws-rowact a, .cws-rowact button")] as HTMLElement[];
  const rects = controls.map((c) => c.getBoundingClientRect());
  const rr = row.getBoundingClientRect();
  const er = edit?.getBoundingClientRect();
  const pdf = row.querySelector("[data-cy='cws-invoice-pdf']")?.getBoundingClientRect();
  return {
    found: true,
    number: link?.textContent?.trim() ?? "",
    linkHref: link?.getAttribute("href") ?? "",
    labels: controls.map((c) => c.textContent?.trim() ?? ""),
    hasEdit: !!edit,
    editText: edit?.textContent?.trim() ?? "",
    editHref: edit?.getAttribute("href") ?? "",
    editAria: edit?.getAttribute("aria-label") ?? "",
    editWhole: !!edit && !!er && er.width > 0 && er.height > 0 && edit.scrollWidth <= edit.clientWidth + 1 &&
      er.left >= rr.left - 1 && er.right <= rr.right + 1 && er.left >= 0 && er.right <= globalThis.innerWidth + 0.5,
    editH: er ? Math.round(er.height) : 0,
    pdfH: pdf ? Math.round(pdf.height) : 0,
    // how many buttons sit on each line of the row, top to bottom, and each button's width
    lines: [...new Set(rects.map((r) => Math.round(r.top)))].sort((a, b) => a - b)
      .map((top) => rects.filter((r) => Math.round(r.top) === top).length),
    widths: rects.map((r) => Math.round(r.width)),
    overlap: rects.some((a, i) =>
      rects.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
    ),
    sideways: document.documentElement.scrollWidth > globalThis.innerWidth + 1,
  } as const;
};

Deno.test("REQ-1281: on a customer's page each invoice row's button reads Edit and opens that invoice's edit form; the number opens the invoice in the app; no button reads Open; a cancelled invoice has no Edit; in Spanish at 390 px Editar fits its row", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const c = await send<{ id: string }>(http, auth, "POST", "/api/customers", {
      name: "Ana Torres",
      email: "ana@blackhole.postmarkapp.com",
    });
    const invoice = (job: string, status: "draft" | "sent") =>
      send<Inv>(http, auth, "POST", "/api/invoices", {
        customerId: c.id,
        status,
        jobName: job,
        amount: 8000,
        lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
        dueDate: "2027-01-31",
      });
    const owed = await invoice("Owed job REQ-1281", "sent");
    const draft = await invoice("Draft job REQ-1281", "draft");
    const paid = await invoice("Paid job REQ-1281", "sent");
    await send(http, auth, "POST", "/api/payments", {
      invoiceId: paid.id,
      amount: 8000,
      method: "zelle",
      receivedAt: "2026-12-01T15:00:00.000Z",
    });
    const gone = await invoice("Cancelled job REQ-1281", "sent");
    await send(http, auth, "POST", `/api/invoices/${gone.id}/void`, { reason: "billed twice" });

    const TABLE = "[data-cy='cws-invoices']";
    const rowOf = (id: string) => `${TABLE} [data-cy='cws-invoice-row'][data-id='${id}']`;

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/customers/${c.id}?tab=invoices`);
    await page.locator(rowOf(owed.id)).waitFor({ timeout: 20_000 });

    for (const [inv, what] of [[owed, "owed"], [draft, "draft"], [paid, "paid"]] as const) {
      const f = await page.evaluate(rowFacts, { table: TABLE, id: inv.id });
      expect(f.found && f.hasEdit, `${what}: the row carries Edit`);
      expect.eq(f.found ? f.editText : "", "Edit", `${what}: the button reads Edit`);
      expect.eq(f.found ? f.editHref : "", `/invoices?open=${inv.id}&edit=1`, `${what}: Edit is the link to its edit form`);
      expect(f.found && f.editWhole, `${what}: Edit is whole, inside its row`);
      expect(f.found && !f.overlap, `${what}: the row's buttons do not overlap (${f.found ? f.labels.join(" | ") : ""})`);
      expect(f.found && !f.labels.includes("Open"), `${what}: no button reads Open (${f.found ? f.labels.join(" | ") : ""})`);
      expect.eq(f.found ? f.linkHref : "", `/invoices?open=${inv.id}`, `${what}: the number opens the invoice in the app`);
      expect(f.found && f.editAria.includes(f.number) && f.editAria.startsWith("Edit"), `${what}: a screen reader hears which invoice (${f.found ? f.editAria : ""})`);
      expect(f.found && !f.sideways, `${what}: the page does not scroll sideways`);
    }
    const cancelled = await page.evaluate(rowFacts, { table: TABLE, id: gone.id });
    expect(cancelled.found && !cancelled.hasEdit, "a cancelled invoice has no Edit");
    expect(cancelled.found && !cancelled.labels.includes("Open"), "and no button reading Open");
    expect.eq(cancelled.found ? cancelled.linkHref : "", `/invoices?open=${gone.id}`, "its number still opens it");
    await page.screenshot({ path: `${folder}/customer-invoices-1280.png` });

    // Edit → that invoice's edit form, on screen, filled in
    await clickUntil(page, `${rowOf(owed.id)} [data-cy='cws-invoice-edit']`, () => shows(page, FORM));
    const at = new URL(page.url());
    expect.eq(at.pathname, "/invoices", "Edit lands on the invoices page");
    expect.eq(at.searchParams.get("open"), owed.id, "on this invoice");
    expect.eq(at.searchParams.get("edit"), "1", "in edit mode");
    expect.eq(await page.locator("[data-cy='invoice-edit-line-price-0']").inputValue(), "80", "the form holds the invoice's own line ($80)");
    await page.screenshot({ path: `${folder}/edit-form-from-customer.png` });

    // the number → the invoice itself, not its form, not the customer's page
    await page.goto(`/customers/${c.id}?tab=invoices`);
    await page.locator(rowOf(paid.id)).waitFor({ timeout: 20_000 });
    await clickUntil(page, `${rowOf(paid.id)} .cws-doc a`, () => shows(page, "[data-cy='invoice-detail']"));
    const opened = new URL(page.url());
    expect.eq(opened.pathname, "/invoices", "the number opens the invoice in the app");
    expect.eq(opened.searchParams.get("open"), paid.id, "this invoice");
    expect.eq(opened.searchParams.get("edit"), null, "not in edit mode");
    expect.eq(await page.locator(FORM).count(), 0, "the edit form is not open");
    expect((await page.locator("[data-cy='invoice-detail']").innerText()).includes("Paid job REQ-1281"), "the detail is this invoice's");

    // the Overview's unpaid list is the same table
    await page.goto(`/customers/${c.id}`);
    const UNPAID = "[data-cy='cws-unpaid']";
    await page.locator(`${UNPAID} [data-cy='cws-invoice-row'][data-id='${owed.id}']`).waitFor({ timeout: 20_000 });
    const ov = await page.evaluate(rowFacts, { table: UNPAID, id: owed.id });
    expect.eq(ov.found ? ov.editText : "", "Edit", "overview: the unpaid row reads Edit");
    expect(ov.found && ov.editWhole && !ov.overlap && !ov.sideways, `overview: Edit is whole, clear of its neighbours (${ov.found ? ov.labels.join(" | ") : ""})`);
    expect.eq(ov.found ? ov.linkHref : "", `/invoices?open=${owed.id}`, "overview: the number opens the invoice");
    await page.screenshot({ path: `${folder}/customer-overview-1280.png` });

    // a phone: four buttons sit two by two — Edit is not left alone on a line under the other three
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/customers/${c.id}?tab=invoices`);
    await page.locator(rowOf(owed.id)).waitFor({ timeout: 20_000 });
    const en390 = await page.evaluate(rowFacts, { table: TABLE, id: owed.id });
    expect.eq(en390.found ? en390.lines.join(",") : "", "2,2", `390 en owed: four buttons, two by two (${en390.found ? en390.labels.join(" | ") : ""})`);
    expect(en390.found && new Set(en390.widths).size === 1, `390 en owed: the four are one width (${en390.found ? en390.widths.join(", ") : ""})`);

    // Spanish, on a phone
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const host = new URL(baseUrl).hostname;
    await page.context().addCookies(
      [...new Set([host, "localhost", "127.0.0.1"])].map((domain) => ({ name: "pm_lang", value: "es", domain, path: "/" })),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/customers/${c.id}?tab=invoices`);
    await page.locator(rowOf(owed.id)).waitFor({ timeout: 20_000 });
    for (const [inv, what] of [[owed, "owed"], [draft, "draft"], [paid, "paid"]] as const) {
      await page.locator(rowOf(inv.id)).scrollIntoViewIfNeeded();
      const f = await page.evaluate(rowFacts, { table: TABLE, id: inv.id });
      expect.eq(f.found ? f.editText : "", "Editar", `390 es ${what}: Editar`);
      expect(f.found && f.editWhole, `390 es ${what}: Editar is whole inside its row`);
      expect(f.found && !f.overlap, `390 es ${what}: the row's buttons do not overlap (${f.found ? f.labels.join(" | ") : ""})`);
      expect(f.found && !f.labels.includes("Abrir"), `390 es ${what}: no button reads Abrir`);
      expect(f.found && f.editH >= f.pdfH && f.editH > 0, `390 es ${what}: Editar is as tall as the PDF button beside it (${f.found ? `${f.editH} vs ${f.pdfH}` : ""})`);
      expect(f.found && !f.sideways, `390 es ${what}: the page does not scroll sideways`);
      expect.eq(f.found ? f.lines.join(",") : "", what === "owed" ? "2,2" : "2", `390 es ${what}: the buttons sit in even lines (${f.found ? f.labels.join(" | ") : ""})`);
      expect(f.found && new Set(f.widths).size === 1, `390 es ${what}: the buttons are one width (${f.found ? f.widths.join(", ") : ""})`);
    }
    await page.locator(rowOf(owed.id)).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${folder}/customer-invoices-390-es.png` });
  }));
