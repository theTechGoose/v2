/**
 * REQ-1227 — the client's sheet (12/2/2026): "Venmo, Zelle, or Check, they
 * want confirmation if they paid." Reproduced 2026-12-10: a customer who taps
 * "I sent it" on the invoice link put only a bell in the app — no text, no
 * email — so the owner learned of it when he next opened DocuMonster. The
 * rule for WHEN the owner is told (the public route is open to anyone holding
 * the link, so it must not be a way to text him over and over).
 */
import * as fs from "fs";
import * as path from "path";
import { CLAIM_ALERT_QUIET_MS, claimAlertDue } from "../../shared/payments/claim-alert";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const now = Date.parse("2026-12-10T18:00:00.000Z");
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const venmo = { method: "venmo", amountCents: 6500, reference: "@ana-t" };

describe("REQ-1227 when the owner is told a customer says they paid", () => {
  test("the first claim on an invoice: told", () => {
    expect(claimAlertDue({ before: { status: "sent" }, claim: venmo, now })).toBe(true);
    expect(claimAlertDue({ before: { status: "overdue" }, claim: venmo, now })).toBe(true);
  });

  test("the same claim sent again (a double tap, a reload): not told twice", () => {
    const before = {
      status: "claimed",
      paymentIntent: { method: "venmo", amount: 6500, reference: "@ana-t" },
      claimAlertedAt: ago(1),
    };
    expect(claimAlertDue({ before, claim: venmo, now })).toBe(false);
    // …however long ago, and also for a claim made before alerts existed
    expect(claimAlertDue({ before: { ...before, claimAlertedAt: ago(600) }, claim: venmo, now })).toBe(false);
    expect(claimAlertDue({ before: { ...before, claimAlertedAt: undefined }, claim: venmo, now })).toBe(false);
  });

  test("an open claim that changes (other method, other reference): told again, but at most once per quiet window", () => {
    const before = {
      status: "claimed",
      paymentIntent: { method: "venmo", amount: 6500, reference: "@ana-t" },
      claimAlertedAt: ago(2),
    };
    const zelle = { method: "zelle", amountCents: 6500 };
    expect(CLAIM_ALERT_QUIET_MS).toBe(10 * 60_000);
    expect(claimAlertDue({ before, claim: zelle, now })).toBe(false);
    expect(claimAlertDue({ before, claim: { ...venmo, reference: "other" }, now })).toBe(false);
    expect(claimAlertDue({ before: { ...before, claimAlertedAt: ago(10) }, claim: zelle, now })).toBe(true);
    // a changed claim on an invoice claimed before alerts existed: told
    expect(claimAlertDue({ before: { ...before, claimAlertedAt: undefined }, claim: zelle, now })).toBe(true);
  });

  test("once the owner answered (Didn't get it, or a confirmed part payment) the next claim is news, whatever the clock says", () => {
    expect(
      claimAlertDue({ before: { status: "sent", claimAlertedAt: ago(1) }, claim: venmo, now }),
    ).toBe(true);
    expect(
      claimAlertDue({ before: { status: "partial", claimAlertedAt: ago(1) }, claim: venmo, now }),
    ).toBe(true);
  });
});

describe("REQ-1227 wiring", () => {
  test("the public claim route decides with the rule, stamps the invoice and runs the alert", () => {
    const src = read("backend/src/paperwork/entrypoints/public-controller/mod.ts");
    expect(src).toMatch(/claimAlertDue\(/);
    expect(src).toMatch(/claimAlertedAt/);
    expect(src).toMatch(/this\.claimAlert\.run\(/);
  });

  test("the stamp is the server's: an invoice edit cannot set or clear it", () => {
    const src = read("backend/src/paperwork/entrypoints/invoice-controller/mod.ts");
    expect(src).toMatch(/delete patch\.claimAlertedAt/);
  });

  test("the alert's words exist in both languages", () => {
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      for (
        const key of [
          "claimAlert.sms",
          "claimAlert.ref",
          "claimAlert.email.subject",
          "claimAlert.email.headline",
          "claimAlert.email.body",
          "claimAlert.email.cta",
        ]
      ) {
        expect(typeof dict[key]).toBe("string");
      }
      expect(dict["claimAlert.sms"]).toMatch(/\{name\}.*\{amount\}.*\{method\}.*\{doc\}.*\{url\}/);
    }
  });
});
