/**
 * REQ-1244 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — Edit sits on the FRONT of
 * every invoice card and opens the edit form in one click. The pure pieces
 * live in front-end/lib/invoice-card.ts: where Edit takes the owner, which
 * mode the detail panel starts in, and which cards carry the button.
 */
import * as fs from "fs";
import * as path from "path";
import {
  cardHasEdit,
  detailStartMode,
  invoiceEditTarget,
} from "../../front-end/lib/invoice-card";

const ROOT = path.resolve(__dirname, "../..");
const dict = (l: string) =>
  JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8")) as Record<string, string>;

describe("REQ-1244 Edit on the invoice card", () => {
  test("REQ-1244 on the Invoices page Edit opens the invoice in place, in edit mode, and drops a left-over pay flag", () => {
    expect(invoiceEditTarget("https://documonster.com/invoices?lang=es&pay=1#x", "inv-1")).toEqual({
      inPlace: true,
      url: "/invoices?lang=es&open=inv-1&edit=1",
    });
    expect(invoiceEditTarget("https://documonster.com/invoices/", "inv-2")).toEqual({
      inPlace: true,
      url: "/invoices/?open=inv-2&edit=1",
    });
  });

  test("REQ-1244 from any other page Edit is a deep link to the Invoices page", () => {
    expect(invoiceEditTarget("https://documonster.com/customers/abc?tab=invoices", "inv-3")).toEqual({
      inPlace: false,
      url: "/invoices?open=inv-3&edit=1",
    });
  });

  test("REQ-1244 the detail panel starts in the mode its link asks for", () => {
    expect(detailStartMode("?open=a&edit=1", false)).toBe("edit");
    expect(detailStartMode("?open=a&pay=1", false)).toBe("pay");
    expect(detailStartMode("?open=a", false)).toBe("none");
    // pay wins when both are present (a stale edit flag never hides the pay form)
    expect(detailStartMode("?open=a&edit=1&pay=1", false)).toBe("pay");
  });

  test("REQ-1244 a cancelled invoice never starts in edit mode", () => {
    expect(detailStartMode("?open=a&edit=1", true)).toBe("none");
  });

  test("REQ-1244 every card carries Edit except a cancelled one", () => {
    for (const stage of ["scheduled", "overdue", "out", "claimed", "drafting", "paid"] as const) {
      expect(cardHasEdit(stage)).toBe(true);
    }
    expect(cardHasEdit("void")).toBe(false);
  });

  test("REQ-1244 the button's word exists in both languages", () => {
    expect(dict("en")["invoicesPage.card.edit"]).toBe("Edit");
    expect(dict("es")["invoicesPage.card.edit"]).toBe("Editar");
  });
});
