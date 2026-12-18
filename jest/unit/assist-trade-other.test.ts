/**
 * REQ-1285 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action: "Fix the
 * missing input box: for the other option on the website's qualifying questions so visitors can
 * type in a description of their business."
 *
 * On the campaign's page (/try-monster-assist) the question about what the business does ends in
 * "Otro" — and a person who taps it had nowhere to say what the business is (a tax and notary
 * office did exactly that on the Facebook form, where the question is typed). Now tapping it opens
 * a box under the buttons; what is typed rides with the request, into the draft, and reaches the
 * team beside "Other". The box never holds a lead back: it may stay empty. /landing4 — an
 * ad-tested page (REQ-1196: a changed landing page is a new one) — is left as it was.
 */
import * as fs from "fs";
import * as path from "path";
import {
  ASSIST_TRADE_OTHER_MAX,
  assistTradeOtherOf,
} from "../../shared/assist-lead/mod";
import { leadDraftSaveOf } from "../../shared/lead-draft/mod";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const en: Record<string, string> = require("../../lang/en.json");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const es: Record<string, string> = require("../../lang/es.json");

const ID = "abcdefghijklmnop12345678";

describe("REQ-1285 the trade question's Other opens a box to describe the business", () => {
  it("REQ-1285 what was typed is read leniently: only beside Other, trimmed, its spaces and line breaks made one space, cut to the length, never refused", () => {
    expect(ASSIST_TRADE_OTHER_MAX).toBe(80);
    expect(assistTradeOtherOf("other", "  Impuestos   y\n notaría ")).toBe(
      "Impuestos y notaría",
    );
    // any other trade: the box is not on view, so nothing typed in it counts
    expect(assistTradeOtherOf("roofing", "Impuestos y notaría")).toBe("");
    expect(assistTradeOtherOf(undefined, "Impuestos")).toBe("");
    // nothing typed, or not text at all
    for (const none of ["", "   ", undefined, null, 7, {}, ["x"]]) {
      expect(assistTradeOtherOf("other", none)).toBe("");
    }
    const long = "a".repeat(200);
    expect(assistTradeOtherOf("other", long)).toBe("a".repeat(80));
    // control characters are spaces: nothing unprintable reaches the team's email
    expect(assistTradeOtherOf("other", "tax\u0000es\tand notary")).toBe(
      "tax es and notary",
    );
  });

  it("REQ-1285 the draft keeps it while the form is typed — beside Other only, and a draft without it reads as before", () => {
    const s = leadDraftSaveOf({
      id: ID,
      step: 2,
      trade: "other",
      tradeOther: "  Impuestos y   notaría ",
    })!;
    expect(s.trade).toBe("other");
    expect(s.tradeOther).toBe("Impuestos y notaría");
    const plumber = leadDraftSaveOf({
      id: ID,
      step: 2,
      trade: "plumbing",
      tradeOther: "Impuestos",
    })!;
    expect("tradeOther" in plumber).toBe(false);
    expect("tradeOther" in leadDraftSaveOf({ id: ID, trade: "other" })!).toBe(
      false,
    );
  });

  it("REQ-1285 the box is worded in both languages", () => {
    expect(es["tma.tradeOther.label"]).toBe("Describe tu negocio");
    expect(en["tma.tradeOther.label"]).toBe("Describe your business");
    expect(es["tma.tradeOther.ph"]).toBe("Ej.: impuestos y notaría");
    expect(en["tma.tradeOther.ph"]).toBe("E.g. taxes and notary");
  });

  it("REQ-1285 the form has the box: a labelled text field in the trade question, on view only while Other is the answer, cut to the length, and it is posted and saved with the draft", () => {
    const lead = read("front-end/islands/Landing4Lead.tsx");
    expect(lead).toMatch(/id="lead-trade-other"/);
    expect(lead).toMatch(/data-cy="l4-lead-trade-other"/);
    expect(lead).toMatch(/maxLength=\{ASSIST_TRADE_OTHER_MAX\}/);
    expect(lead).toMatch(/<label[^>]*for="lead-trade-other"/);
    // the request and the draft both read it through the one reader
    expect(lead.match(/assistTradeOtherOf\(/g)?.length).toBeGreaterThanOrEqual(
      2,
    );
    expect(lead).toMatch(
      /tradeOther\?: \{ label: string; placeholder: string \}/,
    );
    const client = read("front-end/clients/landing.ts");
    expect(client).toMatch(/tradeOther\?: string;/);
  });

  it("REQ-1285 the campaign's page turns the box on; /landing4, an ad-tested page, is left as it was", () => {
    const tma = read("front-end/routes/try-monster-assist.tsx");
    expect(tma).toMatch(/tradeOther=\{\{/);
    expect(tma).toMatch(/tma\("tradeOther\.label"\)/);
    expect(tma).toMatch(/tma\("tradeOther\.ph"\)/);
    const l4 = read("front-end/routes/landing4.tsx");
    expect(l4).not.toMatch(/tradeOther/);
  });

  it("REQ-1285 the team reads it: the request's parser keeps it and the email says it beside Other", () => {
    const mod = read(
      "backend/src/communication/domain/business/demo-request/mod.ts",
    );
    expect(mod).toMatch(/tradeOther\?: string;/);
    expect(mod).toMatch(/assistTradeOtherOf\(/);
    const draftMail = read(
      "backend/src/communication/domain/business/lead-draft/mod.ts",
    );
    expect(draftMail).toMatch(/tradeOther/);
  });
});
