/**
 * REQ-1218 — an invoice being written does not vanish on a click outside its
 * box. The client's sheet (12/2/2026): "When working on an invoice, if they
 * click outside of the box, the invoice disappears and they have start all
 * over again." Reproduced 2026-12-10: New invoice, a client picked, one click
 * on the dim area — the form unmounted and reopened empty. Root cause: the
 * dialog's <Backdrop onClose> closed on any deliberate outside click whether
 * or not anything had been entered (the New customer form already had the
 * guard, REQ-300; the invoice form never got it).
 */
import * as fs from "fs";
import * as path from "path";
import { createBackdropGuard } from "../../front-end/lib/backdrop-dismiss";
import {
  EMPTY_BILL_TO,
  newInvoiceDirty,
  type NewInvoiceDraft,
} from "../../shared/documents/invoice-form";
import { emptyCustomerForm } from "../../shared/customer-form/mod";
import { emptyServiceRow } from "../../shared/documents/service-lines";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const clean = (): NewInvoiceDraft => ({
  clientSel: "",
  presetClient: "",
  newClient: emptyCustomerForm(),
  lines: [emptyServiceRow()],
  note: "",
  amount: "",
  discount: "",
  discountReason: "",
  taxRate: "",
  serviceFrom: "",
  serviceTo: "",
  scheduledFor: "",
  typed: false,
});

describe("REQ-1218 what counts as an invoice being written", () => {
  test("the form as it opens is not dirty — from the invoices page, or with the client already chosen", () => {
    expect(newInvoiceDirty(clean())).toBe(false);
    expect(
      newInvoiceDirty({ ...clean(), clientSel: "c-1", presetClient: "c-1" }),
    ).toBe(false);
    // a quote-drawn bill opens with no rows at all
    expect(newInvoiceDirty({ ...clean(), lines: [] })).toBe(false);
  });

  test("a client picked, or another one than the page chose, makes it dirty", () => {
    expect(newInvoiceDirty({ ...clean(), clientSel: "c-1" })).toBe(true);
    expect(
      newInvoiceDirty({ ...clean(), clientSel: "c-2", presetClient: "c-1" }),
    ).toBe(true);
  });

  test("a service picked or a price typed on any row makes it dirty", () => {
    expect(
      newInvoiceDirty({
        ...clean(),
        lines: [{ serviceId: "s-1", name: "Gutter cleaning", price: "" }],
      }),
    ).toBe(true);
    expect(
      newInvoiceDirty({
        ...clean(),
        lines: [emptyServiceRow(), { serviceId: "", name: "", price: "85" }],
      }),
    ).toBe(true);
  });

  test("each typed field makes it dirty on its own", () => {
    const fields: Array<Partial<NewInvoiceDraft>> = [
      { note: "Second coat" },
      { amount: "450" },
      { discount: "25" },
      { discountReason: "Neighbour" },
      { taxRate: "8.25" },
      { serviceFrom: "2026-12-01" },
      { serviceTo: "2026-12-03" },
      { scheduledFor: "2026-12-20" },
      { newClient: { ...emptyCustomerForm(), name: "Karen Davis" } },
      { typed: true },
    ];
    for (const f of fields) {
      expect(newInvoiceDirty({ ...clean(), ...f })).toBe(true);
    }
  });

  test("blank space is not writing", () => {
    expect(newInvoiceDirty({ ...clean(), note: "   ", amount: " " })).toBe(
      false,
    );
  });

  test("EMPTY_BILL_TO is still exported for the form", () => {
    expect(EMPTY_BILL_TO.name).toBe("");
  });
});

describe("REQ-1218 the backdrop keeps a dirty dialog", () => {
  const backdrop = { id: "backdrop" };
  function setup(dirty: boolean) {
    let t = 1_000;
    let closed = 0;
    let kept = 0;
    const guard = createBackdropGuard(() => closed++, () => t, 300, {
      dirty: () => dirty,
      onKept: () => kept++,
    });
    const clickOutside = () => {
      guard.onPointerDown({ target: backdrop, currentTarget: backdrop });
      guard.onClick({ target: backdrop, currentTarget: backdrop, detail: 1 });
    };
    return {
      advance: (ms: number) => (t += ms),
      clickOutside,
      closed: () => closed,
      kept: () => kept,
    };
  }

  test("a deliberate outside click on a dirty dialog does not close it, and says it was kept", () => {
    const s = setup(true);
    s.advance(1_000);
    s.clickOutside();
    expect(s.closed()).toBe(0);
    expect(s.kept()).toBe(1);
  });

  test("the same click on a clean dialog still closes it (REQ-354 stands)", () => {
    const s = setup(false);
    s.advance(1_000);
    s.clickOutside();
    expect(s.closed()).toBe(1);
    expect(s.kept()).toBe(0);
  });

  test("a click inside the open grace is still nothing at all: not a close, not a 'kept'", () => {
    const s = setup(true);
    s.advance(100);
    s.clickOutside();
    expect(s.closed()).toBe(0);
    expect(s.kept()).toBe(0);
  });
});

describe("REQ-1218 the invoice dialogs are wired to the guard", () => {
  test("New invoice passes its dirty state to the Backdrop and shows the kept line", () => {
    const src = read("front-end/islands/InvoicesPage.tsx");
    expect(src).toMatch(/newInvoiceDirty\(/);
    // onClose and style stay first (REQ-618 reads them in that order); dirty follows
    expect(src).toMatch(/<Backdrop\s+onClose=[^\n]*\n\s*style="[^"]*"\s+dirty=\{dirty\}\s+onKept=/);
    expect(src).toMatch(/data-cy="new-invoice-kept"/);
  });

  test("Mark as paid and the send sheet keep a typed reference / contact", () => {
    expect(read("front-end/components/MarkPaidDialog.tsx")).toMatch(
      /<Backdrop\s+dirty=\{/,
    );
    expect(read("front-end/components/QuoteSendDialog.tsx")).toMatch(
      /<Backdrop[\s\S]{0,120}dirty=\{/,
    );
  });

  test("both languages carry the kept line", () => {
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      expect(typeof dict["invoicesPage.new.kept"]).toBe("string");
      expect(dict["invoicesPage.new.kept"].length).toBeGreaterThan(10);
    }
  });
});
