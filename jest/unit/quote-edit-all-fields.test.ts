/**
 * REQ-1265 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a quote is edited, every
 * field, from its card. The pure half lives in front-end/lib/quote-edit.ts:
 *  - which cards carry Edit on their front (a draft and a sent quote alike),
 *    which say in a few words why not (signed: change orders; declined), and
 *    where Edit takes the owner (/quotes?open=<id>&edit=1, in place on /quotes);
 *  - the form starts from EVERY field the quote was created with (the working
 *    copy — a waiting revision folded in), and Save sends each changed one,
 *    the per-language text included;
 *  - the running total follows the lines with thousands separators.
 * And the wiring: the card, the decided row, the panel and both dictionaries.
 */
import * as fs from "fs";
import * as path from "path";
import {
  quoteCardEdit,
  quoteEditFields,
  quoteEditMode,
  quoteEditStart,
  quoteEditTarget,
  quoteFieldsPatch,
  quoteLinesForEdit,
  quoteLinesPatch,
  quoteEditTotal,
} from "../../front-end/lib/quote-edit";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const dict = (l: string) =>
  JSON.parse(read(`lang/${l}.json`)) as Record<string, string>;

const QUOTE = {
  id: "q1",
  status: "draft",
  lang: "en",
  customerId: "c1",
  jobName: "Fence repair",
  jobNameByLang: { es: "Reparación de cerca" },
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
    { description: "Gate paint", quantity: 1, unit: "job", price: 120000 },
  ],
  estimatedTotal: 129000,
  terms: [
    { stepId: "payment_terms", label: "Payment terms", value: "50 / 50" },
    { stepId: "warranty", label: "Warranty", value: "1 year" },
  ],
  effectiveDate: "2027-01-04T00:00:00.000Z",
  startDate: "2027-01-11",
  estimatedCompletionDate: "2027-01-15",
};

describe("REQ-1265 which quote cards carry Edit, and where it goes", () => {
  test("REQ-1265 a draft and every sent stage carry Edit; signed and declined say why not; the sample has none", () => {
    for (
      const stage of [
        "draft",
        "undelivered",
        "sent",
        "opened",
        "cooling",
        "stale",
      ]
    ) {
      expect(quoteCardEdit({ stage })).toBe("edit");
    }
    expect(quoteCardEdit({ stage: "won" })).toBe("signed");
    // REQ-1276: a declined quote is revised and sent again — Edit
    expect(quoteCardEdit({ stage: "lost" })).toBe("edit");
    expect(quoteCardEdit({ stage: "draft", isSample: true })).toBe("none");
  });

  test("REQ-1265 the panel edits a draft live and a sent, unsigned quote as the next version; nothing else", () => {
    expect(quoteEditMode({ status: "draft" })).toBe("live");
    expect(quoteEditMode({ status: "sent", sentAt: "2026-12-01" })).toBe(
      "revision",
    );
    expect(quoteEditMode({ status: "viewed", sentAt: "2026-12-01" })).toBe(
      "revision",
    );
    expect(
      quoteEditMode({ status: "accepted", acceptedAt: "2026-12-02" }),
    ).toBeNull();
    // REQ-1276: a declined quote is edited as its next version
    expect(quoteEditMode({ status: "lost", sentAt: "2026-12-01" })).toBe(
      "revision",
    );
    expect(quoteEditMode({ status: "draft", isSample: true })).toBeNull();
    expect(quoteEditMode(null)).toBeNull();
  });

  test("REQ-1265 Edit opens the quote in edit mode — in place on /quotes, else the /quotes deep link", () => {
    expect(quoteEditTarget("https://x.test/dashboard", "q 1")).toEqual({
      inPlace: false,
      url: "/quotes?open=q+1&edit=1",
    });
    expect(
      quoteEditTarget("https://x.test/quotes?open=q0#questions", "q1"),
    ).toEqual({ inPlace: true, url: "/quotes?open=q1&edit=1" });
    expect(quoteEditStart("?open=q1&edit=1")).toBe("q1");
    expect(quoteEditStart("?open=q1")).toBeNull();
    expect(quoteEditStart("?edit=1")).toBeNull();
  });
});

describe("REQ-1265 the edit form holds every field the quote was created with", () => {
  test("REQ-1265 the form starts from every field, the translations in the other language", () => {
    expect(quoteEditFields(QUOTE)).toEqual({
      customerId: "c1",
      jobName: "Fence repair",
      summary: "Fence repair for the back yard",
      serviceAddress: "1 Old Rd, Austin TX",
      effectiveDate: "2027-01-04",
      startDate: "2027-01-11",
      estimatedCompletionDate: "2027-01-15",
      other: "es",
      jobNameOther: "Reparación de cerca",
      summaryOther: "Reparación de la cerca del patio",
      detailsOther: "Cambiar dos postes.\nPintar el portón.",
      terms: [
        { stepId: "payment_terms", label: "Payment terms", value: "50 / 50" },
        { stepId: "warranty", label: "Warranty", value: "1 year" },
      ],
    });
    // a Spanish quote's other language is English
    expect(quoteEditFields({ ...QUOTE, lang: "es" }).other).toBe("en");
  });

  test("REQ-1265 a sent quote's form is its working copy — the waiting revision folded in", () => {
    const f = quoteEditFields({
      ...QUOTE,
      status: "sent",
      pendingRevision: { serviceAddress: "9 New St", jobNameByLang: {} },
    });
    expect(f.serviceAddress).toBe("9 New St");
    expect(f.jobNameOther).toBe("");
  });

  test("REQ-1265 nothing changed sends nothing", () => {
    const f = quoteEditFields(QUOTE);
    expect(quoteFieldsPatch(QUOTE, f, f)).toEqual({});
  });

  test("REQ-1265 every changed field is sent; a translation edited is sent in its map, the others kept", () => {
    const start = quoteEditFields(QUOTE);
    const now = {
      ...start,
      customerId: "c2",
      jobName: " Cedar fence ",
      summary: "New cedar fence",
      serviceAddress: "77 Cedar Ln",
      effectiveDate: "2027-02-01",
      startDate: "2027-02-08",
      estimatedCompletionDate: "2027-02-20",
      jobNameOther: "Cerca de cedro",
      summaryOther: "Cerca nueva de cedro",
      detailsOther: "Construir la cerca.",
      terms: [
        { ...start.terms[0], value: "Deposit 30% + balance" },
        start.terms[1],
      ],
    };
    expect(quoteFieldsPatch(QUOTE, start, now)).toEqual({
      customerId: "c2",
      jobName: "Cedar fence",
      summary: "New cedar fence",
      serviceAddress: "77 Cedar Ln",
      effectiveDate: "2027-02-01",
      startDate: "2027-02-08",
      estimatedCompletionDate: "2027-02-20",
      jobNameByLang: { es: "Cerca de cedro" },
      summaryByLang: { es: "Cerca nueva de cedro" },
      descriptionByLang: { es: "Construir la cerca." },
      terms: [
        {
          stepId: "payment_terms",
          label: "Payment terms",
          value: "Deposit 30% + balance",
        },
        { stepId: "warranty", label: "Warranty", value: "1 year" },
      ],
    });
  });

  test("REQ-1265 a renamed job with its translation untouched sends no stale map (the server redoes it)", () => {
    const start = quoteEditFields(QUOTE);
    const p = quoteFieldsPatch(QUOTE, start, { ...start, jobName: "Gate" });
    expect(p).toEqual({ jobName: "Gate" });
  });

  test("REQ-1265 a translation emptied drops that language from its map", () => {
    const start = quoteEditFields(QUOTE);
    const p = quoteFieldsPatch(QUOTE, start, { ...start, summaryOther: " " });
    expect(p).toEqual({ summaryByLang: {} });
  });

  test("REQ-1265 lines carry their unit and their translation; an edited translation is kept with the line", () => {
    const lines = quoteLinesForEdit(QUOTE);
    expect(lines.map((l) => [l.description, l.quantity, l.unit, l.price, l.other]))
      .toEqual([
        ["Fence posts", "2", "ea", "45", "Postes de cerca"],
        ["Gate paint", "1", "job", "1200", ""],
      ]);
    const edited = [
      { ...lines[0], unit: "post", other: "Postes de cedro" },
      { ...lines[1], description: "Gate stain", other: "Tinte del portón" },
    ];
    const body = quoteLinesPatch(edited, "es");
    expect(body).toEqual({
      ok: true,
      estimatedTotal: 129000,
      lineItems: [
        {
          description: "Fence posts",
          quantity: 2,
          unit: "post",
          price: 4500,
          descriptionByLang: { es: "Postes de cedro" },
        },
        {
          description: "Gate stain",
          quantity: 1,
          unit: "job",
          price: 120000,
          descriptionByLang: { es: "Tinte del portón" },
        },
      ],
    });
  });

  test("REQ-1265 a line reworded with its translation untouched drops the stale translation; an untouched line keeps it", () => {
    const lines = quoteLinesForEdit(QUOTE);
    const body = quoteLinesPatch(
      [{ ...lines[0], description: "Cedar posts" }, lines[1]],
      "es",
    );
    expect(body.ok && body.lineItems[0].descriptionByLang).toBeUndefined();
    const same = quoteLinesPatch(lines, "es");
    expect(same.ok && same.lineItems[0].descriptionByLang).toEqual({
      es: "Postes de cerca",
    });
  });

  test("REQ-1265 the total follows the lines as typed, with thousands separators", () => {
    expect(
      quoteEditTotal([
        { quantity: "40", price: "27.50" },
        { quantity: "1", price: "1234.56" },
      ]),
    ).toBe("$2,334.56");
    expect(quoteEditTotal([{ quantity: "3", price: "" }])).toBe("$0.00");
  });
});

describe("REQ-1265 wiring", () => {
  const card = read("front-end/islands/QuoteCard.tsx");
  const page = read("front-end/islands/QuotesPage.tsx");
  const rows = read("front-end/components/QuotesSections.tsx");

  test("REQ-1265 the card front carries Edit (or why not) outside its flip-back", () => {
    const back = card.indexOf('class="qcard__back"');
    const edit = card.indexOf('data-cy="qcard-edit"');
    expect(edit).toBeGreaterThan(-1);
    expect(edit).toBeLessThan(back);
    expect(card).toContain("quoteCardEdit(");
    expect(card).toContain('data-cy="qcard-edit-locked"');
    expect(rows).toContain('data-cy="qcard-edit-locked"');
  });

  test("REQ-1265 the page opens the panel in edit mode and brings the form on screen", () => {
    expect(page).toContain("quoteEditTarget(");
    expect(page).toContain("quoteEditStart(");
    expect(page).toContain("revealQuoteEditForm(");
    expect(page).toContain("quoteEditMode(");
    expect(page).toContain("onEdit={editQuote}");
  });

  test("REQ-1265 every new string is in both languages", () => {
    const en = dict("en");
    const es = dict("es");
    expect(en["quoteCard.edit"]).toBe("Edit");
    expect(es["quoteCard.edit"]).toBe("Editar");
    for (
      const k of [
        "quoteCard.editSigned",
        "quotesPage.edit.headingDraft",
        "quotesPage.edit.savedDraft",
        "quotesPage.edit.customer",
        "quotesPage.edit.noCustomer",
        "quotesPage.edit.jobName",
        "quotesPage.edit.summary",
        "quotesPage.edit.unit",
        "quotesPage.edit.serviceAddress",
        "quotesPage.edit.startDate",
        "quotesPage.edit.estimatedCompletionDate",
        "quotesPage.edit.effectiveDate",
        "quotesPage.edit.terms",
        "quotesPage.edit.translations",
        "quotesPage.edit.translationsHint",
        "quotesPage.edit.lineIn",
        "quotesPage.edit.lang.en",
        "quotesPage.edit.lang.es",
        "quotesPage.edit.unknownCustomer",
      ]
    ) {
      expect([k, typeof en[k], typeof es[k]]).toEqual([k, "string", "string"]);
      expect(en[k]).not.toEqual("");
      expect(es[k]).not.toEqual(en[k]);
    }
  });
});
