/**
 * REQ-1219 — the Venmo button works whichever way the business gave its
 * Venmo: an @username, the phone number or the email on the account. The
 * client's sheet (12/7/26): "Make payments via Venmo, is not working." —
 * "Fix it". Reproduced 2026-12-10: a business whose Venmo is a phone number
 * (the sign-up wizard asks for "your Venmo @username, phone number or email")
 * got the button `https://venmo.com/5125550108?txn=pay&amount=65.00&note=INV-001`,
 * which Venmo answers with 404 (it reads the digits as a username); a
 * formatted phone, an email or an account.venmo.com profile link got no
 * button at all. Venmo's own router `https://account.venmo.com/?txn=pay&recipients=<phone|email>`
 * answers a phone with `307 venmo://paycharge/?…&recipients=…` (the app
 * opens on the payment) and a desktop with `307 …/payment-link?…` ("Sign in
 * to pay 5125550108 $65.00 … INV-001") — asked of Venmo 2026-12-10 with
 * iPhone, Android and desktop browsers.
 */
import * as fs from "fs";
import * as path from "path";
import {
  payButtons,
  venmoPayUrl,
  venmoRecipient,
  venmoUsername,
} from "../../shared/payments/pay-links";
import { paymentHandleError } from "../../shared/quote-flow/business-fields";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1219 what a saved Venmo is", () => {
  test("a phone number, however it was typed, is a phone recipient of ten digits", () => {
    for (
      const typed of [
        "5125550108",
        "512-555-0108",
        "(512) 555-0108",
        "512.555.0108",
        "+1 512 555 0108",
        "1-512-555-0108",
        " +15125550108 ",
      ]
    ) {
      expect(venmoRecipient(typed)).toEqual({
        kind: "phone",
        value: "5125550108",
      });
    }
  });

  test("an email is an email recipient", () => {
    expect(venmoRecipient(" Alex@AlexLawn.example ")).toEqual({
      kind: "email",
      value: "Alex@AlexLawn.example",
    });
  });

  test("a username — bare, with @, or as a profile link on venmo.com or account.venmo.com", () => {
    for (
      const typed of [
        "@alex-lawn",
        "alex-lawn",
        "venmo.com/alex-lawn",
        "https://venmo.com/u/alex-lawn",
        "https://account.venmo.com/u/alex-lawn",
        "https://www.venmo.com/alex-lawn?utm_source=share",
      ]
    ) {
      expect(venmoRecipient(typed)).toEqual({
        kind: "user",
        value: "alex-lawn",
      });
    }
  });

  test("the 'My QR code' share link (venmo.com/code?user_id=…) names no one we can pay: never a username called 'code'", () => {
    const shared =
      "https://venmo.com/code?user_id=1234567890123456789&created=1765300000";
    expect(venmoRecipient(shared)).toBeNull();
    expect(venmoUsername(shared)).toBeNull();
    expect(venmoPayUrl(shared, 6500, "INV-001")).toBeNull();
  });

  test("an explicit @ keeps digits a username; bare digits that are no phone number are nothing", () => {
    expect(venmoRecipient("@5125550108")).toEqual({
      kind: "user",
      value: "5125550108",
    });
    expect(venmoRecipient("12345")).toBeNull();
  });

  test("what Venmo could not take is nothing: a name with a space, a dot in a username, blank", () => {
    expect(venmoRecipient("Alex Lawn")).toBeNull();
    expect(venmoRecipient("@alex.lawn")).toBeNull();
    expect(venmoRecipient("555-0108")).toBeNull();
    expect(venmoRecipient("")).toBeNull();
    expect(venmoRecipient(undefined)).toBeNull();
  });

  test("a phone number is not a username", () => {
    expect(venmoUsername("5125550108")).toBeNull();
    expect(venmoUsername("512-555-0108")).toBeNull();
    expect(venmoUsername("@alex-lawn")).toBe("alex-lawn");
    // digits that are not a US phone number stay a username
    expect(venmoUsername("user2024")).toBe("user2024");
  });
});

describe("REQ-1219 the pay link", () => {
  test("a phone number pays through Venmo's router with recipients=, never venmo.com/<digits>", () => {
    const url = venmoPayUrl("512-555-0108", 6500, "INV-001");
    expect(url).toBe(
      "https://account.venmo.com/?txn=pay&recipients=5125550108&amount=65.00&note=INV-001",
    );
    expect(venmoPayUrl("5125550108", 6500, "INV-001")).toBe(url);
    expect(url).not.toMatch(/venmo\.com\/\d/);
  });

  test("an email pays the same way, encoded", () => {
    expect(venmoPayUrl("alex@alexlawn.example", 6500, "INV 7")).toBe(
      "https://account.venmo.com/?txn=pay&recipients=alex%40alexlawn.example&amount=65.00&note=INV%207",
    );
  });

  test("a username keeps the link that already worked (REQ-630)", () => {
    expect(venmoPayUrl("@alex-lawn", 6500, "INV-001")).toBe(
      "https://venmo.com/alex-lawn?txn=pay&amount=65.00&note=INV-001",
    );
    expect(venmoPayUrl("https://account.venmo.com/u/alex-lawn", 6500)).toBe(
      "https://venmo.com/alex-lawn?txn=pay&amount=65.00",
    );
  });

  test("no amount, no note: the link still names who to pay", () => {
    expect(venmoPayUrl("5125550108")).toBe(
      "https://account.venmo.com/?txn=pay&recipients=5125550108",
    );
  });

  test("the public invoice draws a Venmo BUTTON for a phone-number Venmo, a copy row only for what cannot be linked", () => {
    const phone = payButtons(
      [{ method: "venmo", handle: "(512) 555-0108" }],
      { amountCents: 6500, note: "INV-001" },
    );
    expect(phone).toHaveLength(1);
    expect(phone[0].kind).toBe("link");
    expect((phone[0] as { href: string }).href).toBe(
      "https://account.venmo.com/?txn=pay&recipients=5125550108&amount=65.00&note=INV-001",
    );
    const name = payButtons([{ method: "venmo", handle: "Alex Lawn" }], {
      amountCents: 6500,
    });
    expect(name[0].kind).toBe("copy");
  });
});

describe("REQ-1219 the sign-up wizard and the link agree", () => {
  test("every Venmo the wizard accepts gets a pay link", () => {
    for (
      const typed of [
        "@alex-lawn",
        "5125550108",
        "(512) 555-0108",
        "512-555-0108",
        "+1 512 555 0108",
        "alex@alexlawn.example",
      ]
    ) {
      expect(paymentHandleError("venmo", typed)).toBeNull();
      expect(venmoPayUrl(typed, 6500, "INV-001")).not.toBeNull();
    }
  });
});

describe("REQ-1219 Settings refuses a Venmo it cannot link", () => {
  test("the payment card checks the Venmo handle with the shared rule before saving", () => {
    const src = read("front-end/islands/SettingsPage.tsx");
    expect(src).toMatch(/venmoRecipient\(/);
    expect(src).toMatch(/settings\.pay\.venmoInvalid/);
  });

  test("both languages carry the message", () => {
    for (const lang of ["en", "es"]) {
      const dict = JSON.parse(read(`lang/${lang}.json`));
      expect(typeof dict["settings.pay.venmoInvalid"]).toBe("string");
    }
  });
});
