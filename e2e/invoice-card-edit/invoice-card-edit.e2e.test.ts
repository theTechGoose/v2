/**
 * REQ-1244 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — the owner asked "where is
 * the edit invoice?": it sat three clicks deep (flip the card → Open → Edit
 * invoice). In a real browser: every invoice card shows Edit on its FRONT,
 * one click opens that invoice's edit form on screen, the change saves; a
 * paid card has it too, a cancelled one does not. Also at 390 px, in Spanish.
 */
import { story } from "#shots";
import { send, signIn } from "../_shared/story-kit.ts";

const FORM = "[data-cy='invoice-edit-form']";
type Inv = { id: string; status: string; amount: number };

async function customer(http: Parameters<typeof send>[0], auth: Parameters<typeof send>[1]) {
  return await send<{ id: string }>(http, auth, "POST", "/api/customers", {
    name: "Ana Torres",
    email: "ana@blackhole.postmarkapp.com",
  });
}

async function invoice(
  http: Parameters<typeof send>[0],
  auth: Parameters<typeof send>[1],
  customerId: string,
  job: string,
  status: "draft" | "sent",
): Promise<Inv> {
  return await send<Inv>(http, auth, "POST", "/api/invoices", {
    customerId,
    status,
    jobName: job,
    amount: 8000,
    lineItems: [{ description: "Mowing", quantity: 1, price: 8000 }],
    dueDate: "2027-01-31",
  });
}

/** the card whose job line reads `job`, and facts about its front Edit button */
const cardFacts = (job: string) => {
  const card = [...document.querySelectorAll("article.qcard")].find((c) =>
    c.querySelector("[data-cy='invoice-card-job']")?.textContent?.trim() === job
  ) as HTMLElement | undefined;
  if (!card) return { found: false } as const;
  const edit = card.querySelector("[data-cy='invoice-card-edit']") as HTMLElement | null;
  const body = card.querySelector(".qcard__body") as HTMLElement | null;
  const cr = card.getBoundingClientRect();
  const er = edit?.getBoundingClientRect();
  const row = [...card.querySelectorAll(".qcard__open-link, [data-cy='invoice-card-edit'], .qcard__print-link")]
    .map((e) => e.getBoundingClientRect());
  return {
    found: true,
    flipped: card.classList.contains("qcard--flipped"),
    hasEdit: !!edit,
    text: edit?.textContent?.trim() ?? "",
    inFront: !!edit && !!body && body.contains(edit),
    inside: !!er && er.width > 0 && er.left >= cr.left - 1 && er.right <= cr.right + 1,
    cut: !!edit && edit.scrollWidth > edit.clientWidth + 1,
    tall: er ? Math.round(er.height) : 0,
    // the three front controls never overlap each other
    overlap: row.some((a, i) =>
      row.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)
    ),
  } as const;
};

/** "" when the edit form's top and its first field are in the window with nothing on top of them */
const formOnScreen = () => {
  const form = document.querySelector("[data-cy='invoice-edit-form']") as HTMLElement | null;
  if (!form) return "no form";
  const r = form.getBoundingClientRect();
  if (r.top < -1 || r.top > globalThis.innerHeight - 120) return `form top at ${Math.round(r.top)} of ${globalThis.innerHeight}`;
  const first = form.querySelector("input, select, textarea") as HTMLElement | null;
  if (!first) return "no field";
  const f = first.getBoundingClientRect();
  const hit = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2);
  if (!hit || !(hit === first || first.contains(hit) || hit.contains(first) && form.contains(hit))) {
    return `the first field is covered by ${hit ? hit.tagName + "." + (hit as HTMLElement).className : "nothing"}`;
  }
  const edge = document.elementFromPoint(r.left + r.width / 2, r.top + 2);
  if (!edge || !form.contains(edge) && edge !== form) return `the form's top edge is covered by ${edge ? edge.tagName + "." + (edge as HTMLElement).className : "nothing"}`;
  return "";
};

const editOf = (job: string) =>
  `article.qcard:has([data-cy='invoice-card-job']:text-is("${job}")) [data-cy='invoice-card-edit']`;

Deno.test("REQ-1244: Edit is on the front of an invoice card — one click opens that invoice's edit form on screen and the change saves; a paid card has it, a cancelled one does not", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const c = await customer(http, auth);
    const sent = await invoice(http, auth, c.id, "Sent job REQ-1244", "sent");
    const draft = await invoice(http, auth, c.id, "Draft job REQ-1244", "draft");
    const paid = await invoice(http, auth, c.id, "Paid job REQ-1244", "sent");
    await send(http, auth, "POST", "/api/payments", {
      invoiceId: paid.id,
      amount: 8000,
      method: "zelle",
      receivedAt: "2026-12-01T15:00:00.000Z",
    });
    const gone = await invoice(http, auth, c.id, "Cancelled job REQ-1244", "sent");
    await send(http, auth, "POST", `/api/invoices/${gone.id}/void`, { reason: "billed twice" });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/invoices");
    await page.locator(editOf("Sent job REQ-1244")).waitFor({ timeout: 20_000 });

    for (const job of ["Sent job REQ-1244", "Draft job REQ-1244", "Paid job REQ-1244"]) {
      const f = await page.evaluate(cardFacts, job);
      expect(f.found && f.hasEdit, `${job}: the card carries Edit`);
      expect(f.found && !f.flipped && f.inFront, `${job}: on the front face, with the card not flipped`);
      expect.eq(f.found ? f.text : "", "Edit", `${job}: the button reads Edit`);
      expect(f.found && f.inside && !f.cut && !f.overlap, `${job}: Edit sits inside the card, whole, clear of Open and Print`);
    }
    const cancelled = await page.evaluate(cardFacts, "Cancelled job REQ-1244");
    expect(cancelled.found && !cancelled.hasEdit, "a cancelled invoice has no Edit");

    // one click: the form of THAT invoice, on screen, nothing flipped
    await page.locator(editOf("Sent job REQ-1244")).click();
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    expect(new URL(page.url()).searchParams.get("open") === sent.id, "the page's link now opens this invoice");
    expect(new URL(page.url()).searchParams.get("edit") === "1", "in edit mode");
    expect.eq(await page.evaluate(formOnScreen), "", "the edit form is on screen after the click, nothing over its first field");

    const price = page.locator("[data-cy='invoice-edit-line-price-0']");
    await price.fill("95");
    await price.blur();
    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${sent.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='invoice-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");

    // Edit on another card moves the panel to that invoice, still in edit mode
    await page.locator(editOf("Draft job REQ-1244")).click();
    await page.waitForFunction(
      (id) => new URL(location.href).searchParams.get("open") === id,
      draft.id,
      { timeout: 10_000 },
    );
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    const draftPrice = page.locator("[data-cy='invoice-edit-line-price-0']");
    await draftPrice.fill("120");
    await draftPrice.blur();
    const savedDraft = page.waitForResponse((r) =>
      r.url().endsWith(`/api/invoices/${draft.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='invoice-edit-save']").click();
    expect.eq((await savedDraft).status(), 200, "the draft's edit saves");
    const after = await send<Inv>(http, auth, "GET", `/api/invoices/${draft.id}`);
    expect.eq(after.amount, 12000, "the draft's total is the edited $120");

    // a paid card (its lane starts folded — open it): Edit opens the form with the paid hint
    const paidLane = page.locator("section.qtrack", { has: page.locator(editOf("Paid job REQ-1244")) });
    if (await paidLane.evaluate((el) => el.classList.contains("qtrack--collapsed"))) {
      await paidLane.locator(".qtrack__head").click();
      await page.locator("section.qtrack:not(.qtrack--collapsed)", { has: page.locator(editOf("Paid job REQ-1244")) })
        .waitFor({ timeout: 5_000 });
    }
    await page.locator(editOf("Paid job REQ-1244")).click();
    await page.locator("[data-cy='invoice-edit-paid-hint']").waitFor({ timeout: 15_000 });
    expect(await page.locator(FORM).isVisible(), "a paid invoice's form opens from its card too");
  }));

Deno.test("REQ-1244: a link that opens an invoice in edit mode lands on its form; in Spanish at 390 px the card's Abrir, Editar and Imprimir fit side by side", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const c = await customer(http, auth);
    const sent = await invoice(http, auth, c.id, "Jardinería REQ-1244", "sent");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/invoices");
    await page.locator(editOf("Jardinería REQ-1244")).waitFor({ timeout: 20_000 });
    const f = await page.evaluate(cardFacts, "Jardinería REQ-1244");
    expect.eq(f.found ? f.text : "", "Editar", "the button reads Editar");
    expect(f.found && f.inFront && f.inside && !f.cut && !f.overlap, "Editar sits whole on the card's front at 390 px");
    expect(f.found && f.tall >= 22, `it is tall enough to press with a thumb: ${f.found ? f.tall : 0}px`);

    await page.locator(editOf("Jardinería REQ-1244")).click();
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    expect.eq(await page.evaluate(formOnScreen), "", "the form is on screen on a phone, clear of the sticky top bar");

    // the deep link alone (a fresh load) lands on the form too
    await page.goto(`/invoices?open=${sent.id}&edit=1`);
    await page.locator(FORM).waitFor({ timeout: 20_000 });
    expect(await page.locator("[data-cy='invoice-edit-save']").isVisible(), "the deep link opens the edit form");
    // …and brings it on screen: on a sent invoice it sits below the pay QR and the reminder line
    await page.waitForFunction(
      () => {
        const f = document.querySelector("[data-cy='invoice-edit-form']");
        return !!f && f.getBoundingClientRect().top < globalThis.innerHeight - 120;
      },
      undefined,
      { timeout: 5_000 },
    ).catch(() => {});
    expect.eq(await page.evaluate(formOnScreen), "", "a fresh load of the edit link lands on the form, not above it");
  }));
