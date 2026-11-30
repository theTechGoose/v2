// REQ-1181 — the shared demo account's sign-in code on /verify-internal: the email step hands
// "this address is the demo; its code has N digits" to the code step, which draws N boxes. The
// number is only a number of boxes: a made-up `?demo=` opens nothing (the backend checks the code).
import { demoCodeLength, demoCodeQuery } from "../../front-end/lib/demo-code.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

describe("REQ-1181 the demo code step", () => {
  test("the email step adds &demo=N only for the demo address", () => {
    expect(demoCodeQuery({ demo: true, codeLength: 4 })).toBe("&demo=4");
    expect(demoCodeQuery({ demo: true, codeLength: 8 })).toBe("&demo=8");
    expect(demoCodeQuery({ sent: true } as never)).toBe("");
    expect(demoCodeQuery({ demo: false, codeLength: 4 })).toBe("");
    expect(demoCodeQuery(null)).toBe("");
    // a length the code boxes cannot be is no demo at all
    expect(demoCodeQuery({ demo: true, codeLength: 3 })).toBe("");
    expect(demoCodeQuery({ demo: true, codeLength: 12 })).toBe("");
    expect(demoCodeQuery({ demo: true })).toBe("");
  });

  test("the code step reads ?demo= as a number of boxes between four and eight, else the ordinary six-digit page", () => {
    expect(demoCodeLength("4")).toBe(4);
    expect(demoCodeLength("8")).toBe(8);
    for (const no of [null, undefined, "", "0", "3", "9", "44", "four", "4x", "-4", "4.5"]) {
      expect(demoCodeLength(no as string | null)).toBeNull();
    }
  });

  test("wiring: the email form passes the answer on, the code page reads it, the code widget signs in through the demo's own door and offers no resend", () => {
    const form = read("front-end/islands/LoginInternalForm.tsx");
    expect(form).toMatch(/demoCodeQuery\(sent\)/);
    const page = read("front-end/routes/verify-internal.tsx");
    expect(page).toMatch(/demoCodeLength\(url\.searchParams\.get\("demo"\)\)/);
    expect(page).toMatch(/demoSlots=\{demoSlots \?\? undefined\}/);
    const widget = read("front-end/islands/CodeInput.tsx");
    expect(widget).toMatch(/const SLOT_COUNT = demo \? demoSlots : 6;/);
    expect(widget).toMatch(/verifyClient\.demoSignIn\(\{ email, code: finalCode \}\)/);
    expect(widget).toMatch(/\{demo \? null : \(\s*<button type="button" onClick=\{resend\}/);
    expect(read("front-end/clients/verify.ts")).toMatch(/"\/demo-account\/sign-in"/);
  });
});

describe("REQ-1182 the DEMO bar", () => {
  test("it is mounted for every signed-in page, asks the account's status, stays away while a super admin is acting, and makes room for itself", () => {
    const app = read("front-end/routes/_app.tsx");
    expect(app).toMatch(/\{hasSession \? <DemoAccountBar \/> : null\}/);
    const bar = read("front-end/islands/DemoAccountBar.tsx");
    expect(bar).toMatch(/demoAccountClient\.status\(\)/);
    expect(bar).toMatch(/!who\?\.impersonating/);
    expect(bar).toMatch(/setBannerRoom\(root, body, node\.getBoundingClientRect\(\)\.height\)/);
    expect(bar).toMatch(/clearBannerRoom\(root, body\)/);
    expect(bar).toMatch(/data-demo-skip/);
    // reset asks first, then runs, then lands on the dashboard of the restored demo
    expect(bar).toMatch(/demoAccountClient\.reset\(\)/);
    expect(bar).toMatch(/location\.href = "\/dashboard"/);
  });

  test("its words exist in both languages, and say the same thing: nothing is sent or charged", () => {
    const en = JSON.parse(read("lang/en.json"));
    const es = JSON.parse(read("lang/es.json"));
    const keys = ["badge", "notice", "reset", "resetAsk", "resetYes", "resetNo", "resetting", "resetFailed"].map((k) => `demoAccount.${k}`);
    for (const k of [...keys, "verifyInternal.demoH1", "verifyInternal.demoLede"]) {
      expect(typeof en[k]).toBe("string");
      expect(typeof es[k]).toBe("string");
      expect(en[k].length).toBeGreaterThan(0);
      expect(es[k].length).toBeGreaterThan(0);
    }
    expect(en["demoAccount.badge"]).toBe("DEMO");
    expect(es["demoAccount.badge"]).toBe("DEMO");
    expect(en["demoAccount.notice"]).toMatch(/nothing here is sent or charged/);
    expect(es["demoAccount.notice"]).toMatch(/nada se envía ni se cobra/);
    expect(en["verifyInternal.demoLede"]).toContain("{n}");
    expect(es["verifyInternal.demoLede"]).toContain("{n}");
  });
});
