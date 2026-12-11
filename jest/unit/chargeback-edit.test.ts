/**
 * REQ-1268 (part of REQ-1243, "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — a chargeback's fee and
 * reason can be corrected. The pure half lives in
 * front-end/lib/chargeback-edit.ts: the form starts from the recorded fee and
 * reason; Save checks the fee with the chargeback modal's own rule and sends
 * both (a blank reason clears it). A charged-back card on /payments carries
 * Edit beside Undo; the dialog has one solid Save and a ghost Cancel and, on
 * a processor's payment, says what stays locked and why. Both languages.
 */
import * as fs from "fs";
import * as path from "path";
import {
  chargebackEditInitial,
  chargebackEditPatch,
  chargebackLockNote,
} from "../../front-end/lib/chargeback-edit";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const dict = (l: string) =>
  JSON.parse(read(`lang/${l}.json`)) as Record<string, string>;

describe("REQ-1268 editing a chargeback", () => {
  test("REQ-1268 the form starts from the recorded fee (dollars) and reason", () => {
    expect(
      chargebackEditInitial({
        reversedAt: "2026-12-10T00:00:00.000Z",
        reversedFeeCents: 3500,
        reversedReason: "Check bounced",
      }),
    ).toEqual({ fee: "35.00", reason: "Check bounced" });
    expect(
      chargebackEditInitial({ reversedAt: "2026-12-10T00:00:00.000Z" }),
    ).toEqual({ fee: "0.00", reason: "" });
  });

  test("REQ-1268 Save sends the fee in cents and the reason (blank clears it); a bad fee is refused with the modal's words", () => {
    expect(chargebackEditPatch({ fee: "$1,250.5", reason: " NSF " })).toEqual({
      ok: true,
      patch: { feeCents: 125050, reason: "NSF" },
    });
    expect(chargebackEditPatch({ fee: "", reason: "" })).toEqual({
      ok: true,
      patch: { feeCents: 0, reason: "" },
    });
    expect(chargebackEditPatch({ fee: "-3", reason: "" })).toEqual({
      ok: false,
      errKey: "paymentsPage.chargeback.feeInvalid",
    });
    expect(chargebackEditPatch({ fee: "abc", reason: "" }).ok).toBe(false);
  });

  test("REQ-1268 a processor's payment says what stays locked and why; a hand-recorded one says nothing", () => {
    expect(chargebackLockNote({ processor: "stripe" })).toBe(
      "paymentEdit.chargeback.processor.stripe",
    );
    expect(chargebackLockNote({ processor: "square" })).toBe(
      "paymentEdit.chargeback.processor.square",
    );
    expect(
      chargebackLockNote({ method: "card", reference: "pi_3AbCdEf" }),
    ).toBe("paymentEdit.chargeback.processor.stripe");
    expect(chargebackLockNote({ method: "check", reference: "1043" })).toBe(
      null,
    );
  });

  test("REQ-1268 wiring: a charged-back card carries Edit; the dialog PUTs /payments/:id/chargeback with one solid Save and a ghost Cancel", () => {
    const page = read("front-end/islands/PaymentsPage.tsx");
    expect(page).toMatch(/data-cy="pay-card-chargeback-edit"/);
    expect(page).toMatch(/<ChargebackEditDialog/);
    const dialog = read("front-end/components/ChargebackEditDialog.tsx");
    for (
      const cy of [
        "cb-edit-form",
        "cb-edit-fee",
        "cb-edit-reason",
        "cb-edit-save",
        "cb-edit-cancel",
        "cb-edit-locked",
      ]
    ) {
      expect(dialog).toContain(`data-cy="${cy}"`);
    }
    expect(dialog).toMatch(/paymentsClient\.editChargeback\(/);
    const client = read("front-end/clients/payments.ts");
    expect(client).toMatch(/api\.put<Payment>\(`\/payments\/\$\{id\}\/chargeback`/);
    // the Save is the one solid button; Cancel has no fill and no border
    const save = dialog.slice(dialog.indexOf('data-cy="cb-edit-save"'));
    expect(save.slice(0, 400)).toMatch(/background:\$\{GREEN\}/);
    const cancel = dialog.slice(dialog.indexOf('data-cy="cb-edit-cancel"'));
    expect(cancel.slice(0, 400)).toMatch(/background:none;border:0/);
  });

  test("REQ-1268 the words exist in English and Spanish; the card's control reads Edit / Editar", () => {
    const en = dict("en"), es = dict("es");
    expect([en["paymentEdit.edit"], es["paymentEdit.edit"]]).toEqual([
      "Edit",
      "Editar",
    ]);
    for (
      const k of [
        "paymentEdit.chargeback.title",
        "paymentEdit.chargeback.aria",
        "paymentEdit.chargeback.explain",
        "paymentEdit.chargeback.failed",
        "paymentEdit.chargeback.processor.stripe",
        "paymentEdit.chargeback.processor.square",
      ]
    ) {
      expect([k, typeof en[k], typeof es[k]]).toEqual([k, "string", "string"]);
      expect(en[k]).not.toEqual(es[k]);
    }
  });
});
