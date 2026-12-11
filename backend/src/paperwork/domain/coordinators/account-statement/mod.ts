/**
 * REQ-1214 — "Access to print account statements for their clients."
 *
 * BuildAccountStatement reads one customer's invoices and payments (the
 * owner's only) and hands them to the pure `buildAccountStatement`; the
 * language is the customer's document language (the outbound rule:
 * the customer's own language, else the account's default, inside the
 * languages the account sends in). RenderStatementPdf draws that statement on
 * US Letter with the print invoice's letterhead and window address
 * (REQ-629's helpers), paginating long histories with the table header
 * repeated and "Page n of N" on every page. No persistence.
 */
import { Injectable } from "#danet/core";
import {
  PDFDocument,
  type PDFFont,
  type PDFPage,
  rgb,
  StandardFonts,
} from "#pdf-lib";
import { type Lang, t } from "@core/i18n/mod.ts";
import { CustomerStore } from "@crm/domain/data/customer-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { PaymentStore } from "@paperwork/domain/data/payment-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { BusinessIdentityStore } from "@profile/domain/data/business-identity-store/mod.ts";
import { BusinessAddressStore } from "@profile/domain/data/business-address-store/mod.ts";
import { LoadBusinessLogo } from "@paperwork/domain/coordinators/load-business-logo/mod.ts";
import { winAnsiSafeDeep } from "@paperwork/domain/business/pdf-text/mod.ts";
import {
  type AccountStatement,
  buildAccountStatement,
} from "@paperwork/domain/business/account-statement/mod.ts";
import {
  type Biz,
  drawLetterhead,
  drawWindowAddress,
  fmtDate,
  fmtUSD,
  loadPrintBusiness,
  PAGE,
  wrap,
} from "@paperwork/domain/coordinators/render-invoice-print-pdf/mod.ts";
import { resolveCommsLanguage } from "#quote-flow/comms-language.ts";
import { docNumberOf } from "#documents/numbering.ts";

export class StatementCustomerNotFound extends Error {}

export interface StatementCustomer {
  id: string;
  name: string;
  number?: string;
  businessName?: string;
  address?: string;
}

export type CustomerStatement = AccountStatement & {
  customer: StatementCustomer;
  /** the language the PDF is drawn in */
  lang: Lang;
};

@Injectable()
export class BuildAccountStatement {
  constructor(
    private customers: CustomerStore,
    private invoices: InvoiceStore,
    private payments: PaymentStore,
    private identity: BusinessIdentityStore,
  ) {}

  async run(
    userId: string,
    customerId: string,
    period: { from?: string; to: string },
  ): Promise<CustomerStatement> {
    const c = await this.customers.getOwned(customerId, userId).catch(() =>
      null
    );
    if (!c || c.deletedAt) throw new StatementCustomerNotFound(customerId);
    const [invoices, payments, ident] = await Promise.all([
      this.invoices.listByUser(userId),
      // every payment, charged back too — the pure function leaves those out
      this.payments.listByUserAll(userId),
      this.identity.get(userId).catch(() => null),
    ]);
    const mine = invoices
      .filter((i) => i.customerId === customerId)
      .map((i) => ({ ...i, number: docNumberOf(i) }));
    const ids = new Set(mine.map((i) => i.id));
    const statement = buildAccountStatement({
      ...period,
      invoices: mine,
      payments: payments.filter((p) => ids.has(p.invoiceId)),
    });
    const lang: Lang = resolveCommsLanguage({
      customerLanguage: c.language,
      identityCommsLanguage: ident?.commsLanguage,
      sendLanguages: ident?.commsLanguages,
    });
    return {
      customer: {
        id: c.id,
        name: c.name,
        ...(c.number ? { number: c.number } : {}),
        ...(c.businessName ? { businessName: c.businessName } : {}),
        ...(c.address ? { address: c.address } : {}),
      },
      lang,
      ...statement,
    };
  }
}

const INK = rgb(0, 0, 0);
const SOFT = rgb(0.33, 0.33, 0.33);
const RULE = rgb(0.6, 0.6, 0.6);
const M = 54;

const METHOD_KEY: Record<string, string> = {
  cash: "paymentMethod.cash",
  check: "paymentMethod.check",
  ach: "paymentMethod.ach",
  card: "paymentMethod.card",
  venmo: "paymentMethod.venmo",
  zelle: "paymentMethod.zelle",
  cashapp: "paymentMethod.cashApp",
  paypal: "paymentMethod.paypal",
  other: "paymentMethod.other",
  marked_paid: "statementPdf.markedPaid",
};
export function methodLabel(lang: Lang, method: string | undefined): string {
  const key = METHOD_KEY[method ?? ""];
  return key ? t(lang, key) : (method ?? "");
}

@Injectable()
export class RenderStatementPdf {
  constructor(
    private users: UserStore,
    private identity: BusinessIdentityStore,
    private addresses: BusinessAddressStore,
    private logos: LoadBusinessLogo,
  ) {}

  async run(userId: string, s: CustomerStatement): Promise<Uint8Array> {
    const pdf = await PDFDocument.create();
    const lang = s.lang;
    const { biz } = await loadPrintBusiness(
      {
        users: this.users,
        identity: this.identity,
        addresses: this.addresses,
        logos: this.logos,
      },
      userId,
      pdf,
      () => lang,
      (l) => `${t(l, "statementPdf.title")} · ${s.customer.name}`,
    );
    const reg = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    drawStatement(pdf, winAnsiSafeDeep(s), biz, reg, bold);
    return await pdf.save();
  }
}

function drawStatement(
  pdf: PDFDocument,
  s: CustomerStatement,
  biz: Biz,
  reg: PDFFont,
  bold: PDFFont,
) {
  const { W, H } = PAGE;
  const lang = s.lang;
  const R = W - M;
  const pages: PDFPage[] = [];
  let page = pdf.addPage([W, H]);
  pages.push(page);
  const text = (
    str: string,
    x: number,
    y: number,
    o: { size?: number; font?: PDFFont; color?: typeof INK; right?: boolean } =
      {},
  ) => {
    const size = o.size ?? 10;
    const font = o.font ?? reg;
    const xx = o.right ? x - font.widthOfTextAtSize(str, size) : x;
    page.drawText(str, { x: xx, y, size, font, color: o.color ?? INK });
  };
  const clip = (str: string, font: PDFFont, size: number, max: number) => {
    if (font.widthOfTextAtSize(str, size) <= max) return str;
    let out = str;
    while (out.length > 1 && font.widthOfTextAtSize(out + "…", size) > max) {
      out = out.slice(0, -1);
    }
    return out + "…";
  };
  const title = t(lang, "statementPdf.title");
  const period = t(lang, "statementPdf.period", {
    from: fmtDate(s.from, lang),
    to: fmtDate(s.to, lang),
  });

  // ---- header: letterhead (left), the statement block (right), the window
  drawLetterhead(page, biz, reg, bold);
  text(title, R, H - 58, { size: 22, font: bold, right: true });
  text(period, R, H - 76, { size: 10, font: bold, right: true });
  if (s.customer.number) {
    text(
      t(lang, "statementPdf.customerNumber", { number: s.customer.number }),
      R,
      H - 92,
      { size: 9, color: SOFT, right: true },
    );
  }
  text(t(lang, "statementPdf.amountDue").toUpperCase(), R, H - 122, {
    size: 8,
    font: bold,
    color: SOFT,
    right: true,
  });
  text(fmtUSD(s.closingCents), R, H - 142, {
    size: 18,
    font: bold,
    right: true,
  });
  drawWindowAddress(page, s.customer, reg, bold);

  // ---- the table: Date | Activity | Charges | Payments | Balance
  const X_DATE = M;
  const X_ACT = M + 74;
  const X_CHG = R - 170;
  const X_PAY = R - 90;
  const X_BAL = R;
  const ACT_W = X_CHG - 70 - X_ACT;
  let y = H - 262;
  const rule = (yy: number) =>
    page.drawLine({
      start: { x: M, y: yy },
      end: { x: R, y: yy },
      thickness: 0.6,
      color: RULE,
    });
  const header = () => {
    const h = (str: string, x: number, right = false) =>
      text(str.toUpperCase(), x, y, {
        size: 8,
        font: bold,
        color: SOFT,
        right,
      });
    h(t(lang, "statementPdf.date"), X_DATE);
    h(t(lang, "statementPdf.activity"), X_ACT);
    h(t(lang, "statementPdf.charges"), X_CHG, true);
    h(t(lang, "statementPdf.payments"), X_PAY, true);
    h(t(lang, "statementPdf.balance"), X_BAL, true);
    y -= 6;
    rule(y);
    y -= 14;
  };
  const newPage = () => {
    page = pdf.addPage([W, H]);
    pages.push(page);
    y = H - 54;
    text(
      t(lang, "statementPdf.continued", { name: s.customer.name, period }),
      M,
      y,
      { size: 9, font: bold, color: SOFT },
    );
    y -= 24;
    header();
  };
  const need = (h: number) => {
    if (y - h < 64) newPage();
  };
  const row = (
    date: string,
    lines: string[],
    charge: string,
    payment: string,
    balance: string,
    o: { bold?: boolean } = {},
  ) => {
    need(lines.length * 12 + 4);
    const f = o.bold ? bold : reg;
    text(date, X_DATE, y, { size: 9.5, font: f });
    for (const [i, l] of lines.entries()) {
      text(l, X_ACT, y - i * 12, {
        size: i === 0 ? 9.5 : 8.5,
        font: i === 0 ? f : reg,
        color: i === 0 ? INK : SOFT,
      });
    }
    if (charge) text(charge, X_CHG, y, { size: 9.5, font: f, right: true });
    if (payment) text(payment, X_PAY, y, { size: 9.5, font: f, right: true });
    text(balance, X_BAL, y, { size: 9.5, font: f, right: true });
    y -= lines.length * 12 + 4;
  };

  header();
  row(
    fmtDate(s.from, lang),
    [t(lang, "statementPdf.opening")],
    "",
    "",
    fmtUSD(s.openingCents),
    { bold: true },
  );
  if (!s.rows.length) {
    text(t(lang, "statementPdf.noActivity"), X_ACT, y, {
      size: 9.5,
      color: SOFT,
    });
    y -= 16;
  }
  for (const r of s.rows) {
    if (r.kind === "charge") {
      const first = t(lang, "statementPdf.invoice", {
        number: r.invoiceNumber,
      });
      const lines = [clip(first, reg, 9.5, ACT_W)];
      if (r.description) {
        // at most two lines of the job's name; a longer one ends in "…"
        const d = wrap(r.description, reg, 8.5, ACT_W);
        lines.push(...d.slice(0, 1));
        if (d.length > 1) {
          lines.push(clip(d.slice(1).join(" "), reg, 8.5, ACT_W));
        }
      }
      row(
        fmtDate(r.date, lang),
        lines,
        fmtUSD(r.amountCents),
        "",
        fmtUSD(r.balanceCents),
      );
    } else {
      const first = t(lang, "statementPdf.payment", {
        method: methodLabel(lang, r.method),
      });
      const detail = [
        t(lang, "statementPdf.forInvoice", { number: r.invoiceNumber }),
        r.reference
          ? t(lang, "statementPdf.reference", { reference: r.reference })
          : "",
      ].filter(Boolean).join(" · ");
      row(
        fmtDate(r.date, lang),
        [clip(first, reg, 9.5, ACT_W), clip(detail, reg, 8.5, ACT_W)],
        "",
        fmtUSD(r.amountCents),
        fmtUSD(r.balanceCents),
      );
    }
  }

  // ---- totals: charges, payments, the amount due
  {
    const totals: Array<[string, string, boolean]> = [
      [t(lang, "statementPdf.opening"), fmtUSD(s.openingCents), false],
      [t(lang, "statementPdf.charges"), fmtUSD(s.chargesCents), false],
      [t(lang, "statementPdf.payments"), `-${fmtUSD(s.paymentsCents)}`, false],
      [t(lang, "statementPdf.amountDue"), fmtUSD(s.closingCents), true],
    ];
    need(totals.length * 15 + 16);
    y -= 6;
    page.drawLine({
      start: { x: R - 220, y: y + 10 },
      end: { x: R, y: y + 10 },
      thickness: 0.6,
      color: RULE,
    });
    for (const [label, value, strong] of totals) {
      text(label, R - 220, y, { size: 10, font: strong ? bold : reg });
      text(value, R, y, { size: 10, font: strong ? bold : reg, right: true });
      y -= 15;
    }
    y -= 10;
  }

  // ---- aging of what is still open as of `to`
  {
    const a = s.aging;
    const cells: Array<[string, number]> = [
      [t(lang, "statementPdf.agingCurrent"), a.currentCents],
      [t(lang, "statementPdf.aging1to30"), a.days1to30Cents],
      [t(lang, "statementPdf.aging31to60"), a.days31to60Cents],
      [t(lang, "statementPdf.aging61to90"), a.days61to90Cents],
      [t(lang, "statementPdf.aging90plus"), a.days90plusCents],
    ];
    const boxH = 46;
    need(boxH + 24);
    text(
      t(lang, "statementPdf.agingTitle", { date: fmtDate(s.to, lang) }),
      M,
      y,
      { size: 9, font: bold },
    );
    y -= 8;
    const top = y;
    const cw = (R - M) / cells.length;
    page.drawRectangle({
      x: M,
      y: top - boxH,
      width: R - M,
      height: boxH,
      borderColor: INK,
      borderWidth: 0.8,
    });
    for (const [i, [label, cents]] of cells.entries()) {
      const cx = M + i * cw;
      if (i > 0) {
        page.drawLine({
          start: { x: cx, y: top },
          end: { x: cx, y: top - boxH },
          thickness: 0.6,
          color: RULE,
        });
      }
      const center = (str: string, yy: number, size: number, font: PDFFont) =>
        text(str, cx + cw / 2 - font.widthOfTextAtSize(str, size) / 2, yy, {
          size,
          font,
          color: font === bold ? INK : SOFT,
        });
      center(clip(label, reg, 8, cw - 8), top - 16, 8, reg);
      center(fmtUSD(cents), top - 34, 11, bold);
    }
    y = top - boxH - 12;
  }

  // ---- footers: "Statement · Page 1 of 2"
  for (const [i, p] of pages.entries()) {
    const str = t(lang, "statementPdf.page", {
      page: i + 1,
      pages: pages.length,
    });
    const w = reg.widthOfTextAtSize(str, 8);
    p.drawText(str, { x: (W - w) / 2, y: 30, size: 8, font: reg, color: SOFT });
  }
}
