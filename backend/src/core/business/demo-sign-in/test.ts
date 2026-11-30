// REQ-1181 — Hans, 2026-11-28 20:36: "This is the Marvel demo account that we will use that should
// be tight probably the hello@documonster.com with password 1984". His brief: "Use 1984 only if
// the isolated demo environment permits it. If the existing authentication rules require a
// stronger password, flag that for us rather than weakening platform-wide rules." The product has
// no passwords: an email signs in with a code. The demo address signs in with ONE fixed code; the
// rule for every other address is untouched.
import { assertEquals } from "#std/assert";
import {
  demoAccountCode,
  demoAccountEmail,
  demoCodeMatches,
  isDemoSignInEmail,
} from "./mod.ts";

const env = (vars: Record<string, string>) => ({ get: (k: string) => vars[k] });

Deno.test("REQ-1181 the demo sign-in is hello@documonster.com with the code 1984, with nothing configured", () => {
  assertEquals(demoAccountEmail(env({})), "hello@documonster.com");
  assertEquals(demoAccountCode(env({})), "1984");
});

Deno.test("REQ-1181 isDemoSignInEmail — the demo address in any case or spacing, and no other address", () => {
  const e = env({});
  for (
    const yes of [
      "hello@documonster.com",
      "  Hello@DocuMonster.com ",
      "HELLO@DOCUMONSTER.COM",
    ]
  ) assertEquals(isDemoSignInEmail(yes, e), true, yes);
  for (
    const no of [
      "",
      "hello@documonster.co",
      "hello+1@documonster.com",
      "admin@documonster.com",
      "hans@documonster.com",
      "hello@documonster.com.evil.test",
    ]
  ) assertEquals(isDemoSignInEmail(no, e), false, no);
});

Deno.test("REQ-1181 demoCodeMatches — only the exact code; a code-entry box's spaces are forgiven, nothing else", () => {
  const e = env({});
  assertEquals(demoCodeMatches("1984", e), true);
  assertEquals(demoCodeMatches(" 1984 ", e), true);
  for (const no of ["", "198", "19840", "001984", "1985", "000000", "abcd"]) {
    assertEquals(demoCodeMatches(no, e), false, no);
  }
});

Deno.test("REQ-1181 the deploy can move the demo to another address or code, or switch the demo sign-in off", () => {
  const moved = env({
    DEMO_ACCOUNT_EMAIL: " Demo@DocuMonster.com ",
    DEMO_ACCOUNT_CODE: "2468",
  });
  assertEquals(demoAccountEmail(moved), "demo@documonster.com");
  assertEquals(isDemoSignInEmail("demo@documonster.com", moved), true);
  assertEquals(isDemoSignInEmail("hello@documonster.com", moved), false);
  assertEquals(demoCodeMatches("2468", moved), true);
  assertEquals(demoCodeMatches("1984", moved), false);

  const off = env({ DEMO_ACCOUNT_EMAIL: "off" });
  assertEquals(demoAccountEmail(off), "");
  assertEquals(isDemoSignInEmail("hello@documonster.com", off), false);
  assertEquals(isDemoSignInEmail("", off), false);
  assertEquals(
    demoCodeMatches("1984", off),
    false,
    "no demo address, no demo code",
  );
});

Deno.test("REQ-1181 a code that is not 4 to 8 digits is not a demo code: the default stands", () => {
  for (const bad of ["12", "abcd", "123456789", ""]) {
    assertEquals(demoAccountCode(env({ DEMO_ACCOUNT_CODE: bad })), "1984", bad);
  }
});
