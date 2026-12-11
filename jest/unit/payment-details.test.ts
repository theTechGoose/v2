/**
 * REQ-1259 — Raphael, 2026-12-11: "my friend paid 30 on venmo with reference number 56 and the
 * payment reciept i got via email says nothing about the payment method or reference number".
 *
 * The pure rules of the "Payment details" block every payment email carries: the method by its
 * name, the reference number when one was recorded, the amount to the cent and the day it was
 * received — in the email's language — and the wiring of the two emails that print it.
 */
import * as fs from "fs";
import * as path from "path";
import {
  paymentDetail,
  paymentDetailsEmailHtml,
  paymentMethodName,
} from "../../shared/documents/payment-details";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const dict = (lang: "en" | "es"): Record<string, string> =>
  JSON.parse(read(`lang/${lang}.json`));
const tr = (lang: "en" | "es") => {
  const d = dict(lang);
  return (key: string, vars?: Record<string, string | number>) =>
    (d[key] ?? key).replace(
      /\{(\w+)\}/g,
      (_, k) => (vars && k in vars ? String(vars[k]) : `{${k}}`),
    );
};
const text = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const VENMO_56 = {
  method: "venmo",
  reference: "56",
  amount: 3000,
  receivedAt: "2026-12-11T21:32:00.000Z",
};

describe("REQ-1259 a payment as its email states it", () => {
  test("REQ-1259 the method is named — Venmo, Check, Credit card — and an unknown one is Other", () => {
    const t = tr("en");
    expect(paymentMethodName(t, "venmo")).toBe("Venmo");
    expect(paymentMethodName(t, "check")).toBe("Check");
    expect(paymentMethodName(t, "card")).toBe("Credit card");
    expect(paymentMethodName(t, "cashapp")).toBe("Cash App");
    expect(paymentMethodName(t, "other")).toBe("Other");
    expect(paymentMethodName(t, "wampum")).toBe("Other");
    expect(paymentMethodName(t, undefined)).toBe("Other");
    expect(paymentMethodName(tr("es"), "check")).toBe("Cheque");
  });

  test("REQ-1259 $30 by Venmo, reference 56: method, reference, amount to the cent, the day received", () => {
    expect(paymentDetail(tr("en"), "en", VENMO_56)).toEqual({
      method: "Venmo",
      reference: "56",
      amount: "$30.00",
      date: "December 11, 2026",
    });
    expect(paymentDetail(tr("es"), "es", VENMO_56).date).toBe(
      "11 de diciembre de 2026",
    );
  });

  test("REQ-1259 a reference is trimmed; none recorded is an empty reference", () => {
    const t = tr("en");
    expect(
      paymentDetail(t, "en", { ...VENMO_56, reference: "  56 " }).reference,
    )
      .toBe("56");
    expect(paymentDetail(t, "en", { ...VENMO_56, reference: "   " }).reference)
      .toBe("");
    expect(
      paymentDetail(t, "en", { method: "cash", amount: 125050 }),
    ).toEqual({ method: "Cash", reference: "", amount: "$1,250.50", date: "" });
  });
});

describe("REQ-1259 the email's Payment details block", () => {
  test("REQ-1259 one payment: Payment method Venmo, Reference number 56, Amount $30.00, Date received", () => {
    const html = paymentDetailsEmailHtml(tr("en"), "en", [VENMO_56]);
    expect(html).toContain("data-payment-details");
    expect(text(html)).toBe(
      "Payment details Payment method Venmo Reference number 56 Amount $30.00 Date received December 11, 2026",
    );
    expect(html).toMatch(/data-payment-method[^>]*>Venmo</);
    expect(html).toMatch(/data-payment-reference[^>]*>56</);
  });

  test("REQ-1259 no reference recorded: no Reference number row, never an empty one", () => {
    const html = paymentDetailsEmailHtml(tr("en"), "en", [{
      ...VENMO_56,
      reference: undefined,
    }]);
    expect(html).not.toContain("data-payment-reference");
    expect(text(html)).toBe(
      "Payment details Payment method Venmo Amount $30.00 Date received December 11, 2026",
    );
  });

  test("REQ-1259 in Spanish: Método de pago, Número de referencia", () => {
    const html = paymentDetailsEmailHtml(tr("es"), "es", [{
      ...VENMO_56,
      method: "check",
    }]);
    expect(text(html)).toBe(
      "Detalles del pago Método de pago Cheque Número de referencia 56 Monto $30.00 Fecha de recepción 11 de diciembre de 2026",
    );
  });

  test("REQ-1259 a deposit and the rest: each payment listed, oldest first, under Payments received", () => {
    const html = paymentDetailsEmailHtml(tr("en"), "en", [
      {
        method: "zelle",
        reference: "ZL-9",
        amount: 2000,
        receivedAt: "2026-12-11T10:00:00.000Z",
      },
      {
        method: "check",
        reference: "1042",
        amount: 1000,
        receivedAt: "2026-12-01T10:00:00.000Z",
      },
    ]);
    expect((html.match(/data-payment-item/g) ?? []).length).toBe(2);
    const t = text(html);
    expect(t.startsWith("Payments received")).toBe(true);
    expect(t.indexOf("Check")).toBeLessThan(t.indexOf("Zelle"));
    expect(t).toContain("Reference number 1042");
    expect(t).toContain("Reference number ZL-9");
  });

  test("REQ-1259 what was typed is escaped; no payments is no block", () => {
    const html = paymentDetailsEmailHtml(tr("en"), "en", [{
      ...VENMO_56,
      reference: `<b>56</b> & "x"`,
    }]);
    expect(html).not.toContain("<b>56</b>");
    expect(html).toContain("&lt;b&gt;56&lt;/b&gt; &amp; &quot;x&quot;");
    expect(paymentDetailsEmailHtml(tr("en"), "en", [])).toBe("");
  });
});

describe("REQ-1259 wiring", () => {
  test("REQ-1259 the dictionaries carry the block's words in both languages", () => {
    for (const lang of ["en", "es"] as const) {
      const d = dict(lang);
      for (
        const k of [
          "paymentDetails.heading",
          "paymentDetails.headingMany",
          "paymentDetails.method",
          "paymentDetails.reference",
          "paymentDetails.amount",
          "paymentDetails.date",
        ]
      ) expect(typeof d[k]).toBe("string");
    }
    expect(dict("es")["paymentDetails.method"]).not.toBe(
      dict("en")["paymentDetails.method"],
    );
  });

  test("REQ-1259 the receipt email and the paid-invoice email both print the block", () => {
    const receipt = read(
      "backend/src/paperwork/domain/coordinators/confirm-payment/mod.ts",
    );
    const invoice = read(
      "backend/src/paperwork/domain/coordinators/send-paperwork-email/mod.ts",
    );
    expect(receipt).toContain("paymentDetailsEmailHtml(");
    expect(invoice).toContain("paymentDetailsEmailHtml(");
  });
});
