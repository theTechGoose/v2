/**
 * REQ-1265 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a quote is edited, every
 * field, from its card. In a real browser:
 *  - every quote card shows Edit on its FRONT (a draft and a sent quote
 *    alike); one click lands on that quote's edit form, on screen;
 *  - the form holds every field the quote was created with, pre-filled; the
 *    story changes each one, saves, reads the quote back from the API and
 *    reopens the form to see each kept; the total follows the lines as typed,
 *    with thousands separators;
 *  - a sent quote's edit waits as the next version (REQ-201) — the customer's
 *    link keeps the published one; a signed quote says why it has no Edit;
 *  - at 390 px in Spanish, "Editar" fits on the card and the form lands clear
 *    of the sticky top bar, nothing in it clipped or off the screen.
 */
import { story } from "#shots";
import { layoutProblems, send, signIn } from "../_shared/story-kit.ts";

type Http = Parameters<typeof send>[0];
type Auth = Parameters<typeof send>[1];
// deno-lint-ignore no-explicit-any
type Json = any;

const FORM = "[data-cy='quote-edit-form']";
/** expect.eq compares with ===: objects are compared as their JSON */
const j = (v: unknown) => JSON.stringify(v);

async function customer(http: Http, auth: Auth, name: string) {
  return await send<{ id: string }>(http, auth, "POST", "/api/customers", {
    name,
    email: `${name.split(" ")[0].toLowerCase()}@blackhole.postmarkapp.com`,
  });
}

async function quote(
  http: Http,
  auth: Auth,
  customerId: string,
  jobName: string,
  jobNameEs = "Reparación de cerca",
): Promise<Json> {
  return await send<Json>(http, auth, "POST", "/api/quotes", {
    customerId,
    lang: "en",
    jobName,
    jobNameByLang: { es: jobNameEs },
    summary: "Fence repair for the back yard",
    summaryByLang: { es: "Reparación de la cerca del patio" },
    description: "Replace two posts.\nPaint the gate.",
    descriptionByLang: { es: "Cambiar dos postes.\nPintar el portón." },
    serviceAddress: "1 Old Rd, Austin TX",
    lineItems: [
      {
        description: "Fence posts",
        quantity: 2,
        unit: "ea",
        price: 4500,
        descriptionByLang: { es: "Postes de cerca" },
      },
      { description: "Gate paint", quantity: 1, unit: "job", price: 12000 },
    ],
    estimatedTotal: 21000,
    terms: [
      { stepId: "payment_terms", label: "Payment terms", value: "50 / 50" },
      { stepId: "warranty", label: "Warranty", value: "1 year" },
    ],
    effectiveDate: "2027-01-04",
    startDate: "2027-01-11",
    estimatedCompletionDate: "2027-01-15",
  });
}

const cardSel = (title: string) =>
  `article.qcard:has(.qcard__title:text-is("${title}"))`;
const editOf = (title: string) => `${cardSel(title)} [data-cy='qcard-edit']`;

/** the card titled `title`, and facts about its front Edit */
const cardFacts = (title: string) => {
  const card = [...document.querySelectorAll("article.qcard")].find((c) =>
    c.querySelector(".qcard__title")?.textContent?.trim() === title
  ) as HTMLElement | undefined;
  if (!card) return { found: false } as const;
  const edit = card.querySelector("[data-cy='qcard-edit']") as HTMLElement | null;
  const back = card.querySelector(".qcard__back") as HTMLElement | null;
  const cr = card.getBoundingClientRect();
  const er = edit?.getBoundingClientRect();
  const cta = card.querySelector("[data-cy='qcard-cta']")?.getBoundingClientRect();
  return {
    found: true,
    flipped: card.classList.contains("qcard--flipped"),
    hasEdit: !!edit,
    text: edit?.textContent?.trim() ?? "",
    inFront: !!edit && !!back && !back.contains(edit),
    inside: !!er && er.width > 0 && er.left >= cr.left - 1 && er.right <= cr.right + 1,
    cut: !!edit && edit.scrollWidth > edit.clientWidth + 1,
    tall: er ? Math.round(er.height) : 0,
    overlapsCta: !!er && !!cta && er.left < cta.right - 1 && cta.left < er.right - 1 &&
      er.top < cta.bottom - 1 && cta.top < er.bottom - 1,
  } as const;
};

/** "" when the edit form's top and its first field are in the window with nothing on top of them */
const formOnScreen = () => {
  const form = document.querySelector("[data-cy='quote-edit-form']") as HTMLElement | null;
  if (!form) return "no form";
  const r = form.getBoundingClientRect();
  if (r.top < -1 || r.top > globalThis.innerHeight - 120) {
    return `form top at ${Math.round(r.top)} of ${globalThis.innerHeight}`;
  }
  const first = form.querySelector("input, select, textarea") as HTMLElement | null;
  if (!first) return "no field";
  const f = first.getBoundingClientRect();
  const hit = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2);
  if (!hit || !(hit === first || first.contains(hit) || hit.contains(first) && form.contains(hit))) {
    return `the first field is covered by ${hit ? hit.tagName + "." + (hit as HTMLElement).className : "nothing"}`;
  }
  return "";
};

/** every value of the form, read at once */
const formValues = () => {
  const v = (cy: string) =>
    (document.querySelector(`[data-cy='${cy}']`) as HTMLInputElement | null)?.value ?? null;
  const lines = [...document.querySelectorAll("[data-cy='quote-edit-line']")].map((_, i) => [
    v(`quote-edit-line-desc-${i}`),
    v(`quote-edit-line-qty-${i}`),
    v(`quote-edit-line-unit-${i}`),
    v(`quote-edit-line-price-${i}`),
    v(`quote-edit-line-other-${i}`),
  ]);
  const terms = [...document.querySelectorAll("[data-cy^='quote-edit-term-']")]
    .map((e) => (e as HTMLInputElement).value);
  return {
    customer: v("quote-edit-customer"),
    jobName: v("quote-edit-job-name"),
    summary: v("quote-edit-summary"),
    details: v("quote-edit-job-details"),
    address: v("quote-edit-service-address"),
    start: v("quote-edit-start-date"),
    done: v("quote-edit-completion-date"),
    effective: v("quote-edit-effective-date"),
    jobNameEs: v("quote-edit-job-name-other"),
    summaryEs: v("quote-edit-summary-other"),
    detailsEs: v("quote-edit-job-details-other"),
    lines,
    terms,
    total: document.querySelector("[data-cy='quote-edit-total']")?.textContent?.trim() ?? "",
  };
};

Deno.test("REQ-1265: Edit is on the front of a draft quote's card; its form holds every field the quote was created with, each one changes on screen and is kept", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ana = await customer(http, auth, "Ana Torres");
    const beto = await customer(http, auth, "Beto Ruiz");
    const q = await quote(http, auth, ana.id, "Fence repair");

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/quotes");
    await page.locator(editOf("Fence repair")).waitFor({ timeout: 20_000 });
    const f = await page.evaluate(cardFacts, "Fence repair");
    expect(f.found && f.hasEdit && !f.flipped && f.inFront, "the draft's card carries Edit on its front, not flipped");
    expect.eq(f.found ? f.text : "", "Edit", "it reads Edit");
    expect(f.found && f.inside && !f.cut && !f.overlapsCta, "Edit sits whole inside the card, clear of the card's own button");

    // one click: THAT quote's form, on screen
    await page.locator(editOf("Fence repair")).click();
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    const url = new URL(page.url());
    expect.eq(url.searchParams.get("open"), q.id, "the page's link opens this quote");
    expect.eq(url.searchParams.get("edit"), "1", "in edit mode");
    expect.eq(await page.evaluate(formOnScreen), "", "the form is on screen, nothing over its first field");

    // pre-filled with every field
    expect.eq(j(await page.evaluate(formValues)), j({
      customer: ana.id,
      jobName: "Fence repair",
      summary: "Fence repair for the back yard",
      details: "Replace two posts.\nPaint the gate.",
      address: "1 Old Rd, Austin TX",
      start: "2027-01-11",
      done: "2027-01-15",
      effective: "2027-01-04",
      jobNameEs: "Reparación de cerca",
      summaryEs: "Reparación de la cerca del patio",
      detailsEs: "Cambiar dos postes.\nPintar el portón.",
      lines: [
        ["Fence posts", "2", "ea", "45", "Postes de cerca"],
        ["Gate paint", "1", "job", "120", ""],
      ],
      terms: ["50 / 50", "1 year"],
      total: "New total $210.00",
    }), "the form starts from every field of the quote");

    // change every field
    await page.selectOption("[data-cy='quote-edit-customer']", beto.id);
    await page.fill("[data-cy='quote-edit-job-name']", "Cedar fence");
    await page.fill("[data-cy='quote-edit-summary']", "New cedar fence on the north side");
    await page.fill("[data-cy='quote-edit-job-details']", "Tear out the old fence.\nBuild 40 ft of cedar.");
    await page.fill("[data-cy='quote-edit-service-address']", "77 Cedar Ln, Round Rock TX");
    await page.fill("[data-cy='quote-edit-start-date']", "2027-02-08");
    await page.fill("[data-cy='quote-edit-completion-date']", "2027-02-20");
    await page.fill("[data-cy='quote-edit-effective-date']", "2027-02-01");
    await page.fill("[data-cy='quote-edit-job-name-other']", "Cerca de cedro");
    await page.fill("[data-cy='quote-edit-summary-other']", "Cerca nueva de cedro en el lado norte");
    await page.fill("[data-cy='quote-edit-job-details-other']", "Quitar la cerca vieja.\nConstruir 40 pies de cedro.");
    await page.fill("[data-cy='quote-edit-line-desc-0']", "Cedar pickets");
    await page.fill("[data-cy='quote-edit-line-qty-0']", "40");
    await page.fill("[data-cy='quote-edit-line-unit-0']", "ft");
    await page.fill("[data-cy='quote-edit-line-price-0']", "27.50");
    await page.fill("[data-cy='quote-edit-line-other-0']", "Tablas de cedro");
    await page.fill("[data-cy='quote-edit-line-desc-1']", "Haul away");
    await page.fill("[data-cy='quote-edit-line-unit-1']", "load");
    await page.fill("[data-cy='quote-edit-line-price-1']", "1234.56");
    await page.fill("[data-cy='quote-edit-line-other-1']", "Retiro de escombros");
    await page.fill("[data-cy='quote-edit-term-0']", "Deposit 30% + balance");
    await page.fill("[data-cy='quote-edit-term-1']", "2 years");
    expect.eq(
      await page.locator("[data-cy='quote-edit-total']").textContent(),
      "New total $2,334.56",
      "the total follows the lines as typed, with a thousands comma",
    );
    await page.screenshot({ path: `${folder}/quote-edit-form-1280.png`, fullPage: false });

    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/quotes/${q.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='quote-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator("[data-cy='quote-edit-saved-draft']").waitFor({ timeout: 10_000 });

    const row = await send<Json>(http, auth, "GET", `/api/quotes/${q.id}`);
    expect.eq(j({
      customerId: row.customerId,
      customer: row.customerSnapshot?.name,
      jobName: row.jobName,
      jobNameByLang: row.jobNameByLang,
      summary: row.summary,
      summaryByLang: row.summaryByLang,
      description: row.description,
      descriptionByLang: row.descriptionByLang,
      serviceAddress: row.serviceAddress,
      startDate: row.startDate,
      estimatedCompletionDate: row.estimatedCompletionDate,
      effectiveDate: row.effectiveDate,
      lineItems: row.lineItems,
      estimatedTotal: row.estimatedTotal,
      terms: row.terms.map((t: Json) => t.value),
      status: row.status,
    }), j({
      customerId: beto.id,
      customer: "Beto Ruiz",
      jobName: "Cedar fence",
      jobNameByLang: { es: "Cerca de cedro" },
      summary: "New cedar fence on the north side",
      summaryByLang: { es: "Cerca nueva de cedro en el lado norte" },
      description: "Tear out the old fence.\nBuild 40 ft of cedar.",
      descriptionByLang: { es: "Quitar la cerca vieja.\nConstruir 40 pies de cedro." },
      serviceAddress: "77 Cedar Ln, Round Rock TX",
      startDate: "2027-02-08",
      estimatedCompletionDate: "2027-02-20",
      effectiveDate: "2027-02-01",
      lineItems: [
        {
          description: "Cedar pickets",
          quantity: 40,
          unit: "ft",
          price: 2750,
          descriptionByLang: { es: "Tablas de cedro" },
        },
        {
          description: "Haul away",
          quantity: 1,
          unit: "load",
          price: 123456,
          descriptionByLang: { es: "Retiro de escombros" },
        },
      ],
      estimatedTotal: 233456,
      terms: ["Deposit 30% + balance", "2 years"],
      status: "draft",
    }), "the API reads back every changed field on the same draft");

    // reopen from the list: the form shows what was saved
    await page.goto("/quotes");
    await page.locator(editOf("Cedar fence")).waitFor({ timeout: 20_000 });
    await page.locator(editOf("Cedar fence")).click();
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    const again = await page.evaluate(formValues);
    expect.eq(
      j([again.customer, again.jobName, again.address, again.jobNameEs, again.lines[1], again.terms, again.total]),
      j([
        beto.id,
        "Cedar fence",
        "77 Cedar Ln, Round Rock TX",
        "Cerca de cedro",
        ["Haul away", "1", "load", "1234.56", "Retiro de escombros"],
        ["Deposit 30% + balance", "2 years"],
        "New total $2,334.56",
      ]),
      "reopened, the form shows every saved value",
    );
  }));

Deno.test("REQ-1265: a sent quote's card Edit opens its form as the next version — the edit waits unpublished; a signed quote says why it has no Edit", (t) =>
  story(t, async ({ page, expect, http, baseUrl }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner" });
    const ana = await customer(http, auth, "Ana Torres");
    const sent = await quote(http, auth, ana.id, "Sent fence");
    await send(http, auth, "PUT", `/api/quotes/${sent.id}`, { status: "sent" });
    const signed = await quote(http, auth, ana.id, "Signed fence");
    const now = new Date().toISOString();
    await send(http, auth, "PUT", `/api/quotes/${signed.id}`, {
      status: "accepted",
      sentAt: now,
      acceptedAt: now,
      acceptedName: "Ana Torres",
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/quotes");
    await page.locator(editOf("Sent fence")).waitFor({ timeout: 20_000 });
    const f = await page.evaluate(cardFacts, "Sent fence");
    expect(f.found && f.hasEdit && f.inFront && f.text === "Edit", "the sent quote's card carries Edit on its front");

    // the signed quote's row says why there is no Edit
    const signedRow = page.locator(".qdone__row", { hasText: "Signed fence" });
    await signedRow.waitFor({ timeout: 10_000 });
    expect.eq(
      await signedRow.locator("[data-cy='qcard-edit-locked']").textContent(),
      "Signed · changes go in a change order",
      "the signed quote says how it changes",
    );
    expect.eq(await signedRow.locator("[data-cy='qcard-edit']").count(), 0, "and has no dead Edit");

    await page.locator(editOf("Sent fence")).click();
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    expect.eq(await page.locator(FORM).getAttribute("data-mode"), "revision", "a sent quote is edited as its next version");
    expect.eq(await page.evaluate(formOnScreen), "", "the form is on screen");
    await page.fill("[data-cy='quote-edit-service-address']", "9 New St, Austin TX");
    await page.fill("[data-cy='quote-edit-line-price-1']", "150");
    await page.fill("[data-cy='quote-edit-job-name-other']", "Cerca enviada");
    const saved = page.waitForResponse((r) =>
      r.url().endsWith(`/api/quotes/${sent.id}`) && r.request().method() === "PUT"
    );
    await page.locator("[data-cy='quote-edit-save']").click();
    expect.eq((await saved).status(), 200, "the edit saves");
    await page.locator("[data-cy='quote-edit-saved']").waitFor({ timeout: 10_000 });

    const row = await send<Json>(http, auth, "GET", `/api/quotes/${sent.id}`);
    expect.eq(
      j([row.serviceAddress, row.lineItems[1].price, row.jobNameByLang]),
      j(["1 Old Rd, Austin TX", 12000, { es: "Reparación de cerca" }]),
      "the customer's version is unchanged until Publish",
    );
    expect.eq(
      j([
        row.pendingRevision?.serviceAddress,
        row.pendingRevision?.lineItems?.[1]?.price,
        row.pendingRevision?.jobNameByLang,
        row.pendingRevision?.estimatedTotal,
      ]),
      j(["9 New St, Austin TX", 15000, { es: "Cerca enviada" }, 24000]),
      "every change waits as the next version",
    );
    expect(await page.locator("[data-cy='quote-publish']").isVisible(), "and Publish revision is offered");
  }));

Deno.test("REQ-1265: in Spanish at 390 px the card reads Editar and fits; the form lands clear of the sticky top bar with nothing clipped", (t) =>
  story(t, async ({ page, expect, http, baseUrl, folder }) => {
    const { auth } = await signIn(http, page, baseUrl, { name: "Alex Owner", lang: "es" });
    await send(http, auth, "PUT", "/api/me", { language: "es" });
    const ana = await customer(http, auth, "Ana Torres");
    const q = await quote(http, auth, ana.id, "Gardening", "Jardinería");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/quotes");
    await page.locator(editOf("Jardinería")).waitFor({ timeout: 20_000 });
    const f = await page.evaluate(cardFacts, "Jardinería");
    expect.eq(f.found ? f.text : "", "Editar", "the button reads Editar");
    expect(f.found && f.inFront && f.inside && !f.cut && !f.overlapsCta, "Editar sits whole on the card's front");
    expect(f.found && f.tall >= 24, `tall enough for a thumb: ${f.found ? f.tall : 0}px`);
    await page.locator(cardSel("Jardinería")).screenshot({ path: `${folder}/quote-card-390-es.png` });

    await page.locator(editOf("Jardinería")).click();
    await page.locator(FORM).waitFor({ timeout: 15_000 });
    expect.eq(await page.evaluate(formOnScreen), "", "the form is on screen, clear of the sticky top bar");
    await page.screenshot({ path: `${folder}/quote-edit-form-390-es.png`, fullPage: false });

    // nothing in the form is clipped, off the screen or on top of another
    const labels = await page.evaluate(() => {
      const form = document.querySelector("[data-cy='quote-edit-form']")!;
      const fr = form.getBoundingClientRect();
      const out: string[] = [];
      for (const el of form.querySelectorAll("input, select, textarea, button, span, legend, strong")) {
        const r = (el as HTMLElement).getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.left < fr.left - 1 || r.right > fr.right + 1) out.push(`${(el as HTMLElement).dataset.cy ?? el.tagName}: outside the form`);
        if (r.right > globalThis.innerWidth + 1) out.push(`${(el as HTMLElement).dataset.cy ?? el.tagName}: off the screen`);
        if (el.tagName === "BUTTON" && (el as HTMLElement).scrollWidth > (el as HTMLElement).clientWidth + 1) {
          out.push(`${(el as HTMLElement).dataset.cy}: its words are cut`);
        }
      }
      return out;
    });
    expect.eq(j(labels), "[]", "every field and label sits inside the form at 390 px");
    expect.eq(
      await layoutProblems(page, "[data-cy='quote-edit-line'] .qopen__edit-line-nums", [
        "[data-cy='quote-edit-line-qty-0']",
        "[data-cy='quote-edit-line-unit-0']",
        "[data-cy='quote-edit-line-price-0']",
        "[data-cy='quote-edit-line-remove-0']",
      ]).then(j),
      "[]",
      "a line's quantity, unit, price and Quitar fit side by side",
    );
    expect.eq(
      await page.locator("[data-cy='quote-edit-save']").textContent(),
      "Guardar",
      "the draft's Save reads Guardar",
    );

    // the deep link alone lands on the form too
    await page.goto(`/quotes?open=${q.id}&edit=1`);
    await page.locator(FORM).waitFor({ timeout: 20_000 });
    await page.waitForFunction(
      () => {
        const f = document.querySelector("[data-cy='quote-edit-form']");
        return !!f && f.getBoundingClientRect().top < globalThis.innerHeight - 120;
      },
      undefined,
      { timeout: 5_000 },
    ).catch(() => {});
    expect.eq(await page.evaluate(formOnScreen), "", "a fresh load of the edit link lands on the form");
    // the card such a link opens flipped keeps Editar in reach on its back
    expect.eq(
      (await page.locator(`${cardSel("Jardinería")} [data-cy='qcard-edit-back']`).textContent())?.trim(),
      "Editar",
      "the flipped card's back carries Editar too",
    );
  }));
