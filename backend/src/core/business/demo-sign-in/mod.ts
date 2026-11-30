/**
 * REQ-1181 — how the demo account signs in.
 *
 * Hans, 2026-11-28: "the Marvel demo account … probably the hello@documonster.com with password
 * 1984". His brief: "Use 1984 only if the isolated demo environment permits it. If the existing
 * authentication rules require a stronger password, flag that for us rather than weakening
 * platform-wide rules."
 *
 * The product has no passwords: an address signs in with a code mailed to it. The demo address
 * signs in with one fixed code instead — nothing is mailed, the team shares it — and that is the
 * whole exception: the rule for every other address is untouched. What makes a four-digit code
 * acceptable is REQ-1180, not this file: the account behind it holds only fiction and can reach
 * nobody (no mail, no text, no charge, no CRM).
 *
 * Pure: the env is a parameter. Not secrets — the deploy's defaults are the code's own, so a
 * release needs no env change (and `DEMO_ACCOUNT_EMAIL=off` switches the demo sign-in off).
 */
import type { EnvReader } from "@core/business/real-deploy/mod.ts";

export const DEMO_ACCOUNT_EMAIL_DEFAULT = "hello@documonster.com";
export const DEMO_ACCOUNT_CODE_DEFAULT = "1984";

const norm = (email: string) => email.trim().toLowerCase();

/** the demo's sign-in address, normalized; "" when the demo sign-in is switched off */
export function demoAccountEmail(env: EnvReader = Deno.env): string {
  const set = env.get("DEMO_ACCOUNT_EMAIL");
  if (set === undefined || !set.trim()) return DEMO_ACCOUNT_EMAIL_DEFAULT;
  const v = norm(set);
  return v === "off" ? "" : v;
}

/** the demo's sign-in code: 4 to 8 digits (what the code boxes can take), else the default */
export function demoAccountCode(env: EnvReader = Deno.env): string {
  const set = env.get("DEMO_ACCOUNT_CODE")?.trim() ?? "";
  return /^\d{4,8}$/.test(set) ? set : DEMO_ACCOUNT_CODE_DEFAULT;
}

export function isDemoSignInEmail(
  email: string,
  env: EnvReader = Deno.env,
): boolean {
  const demo = demoAccountEmail(env);
  return demo !== "" && norm(email) === demo;
}

/** the typed code against the demo's, compared in constant time; never true while the demo sign-in is off */
export function demoCodeMatches(
  code: string,
  env: EnvReader = Deno.env,
): boolean {
  if (demoAccountEmail(env) === "") return false;
  const want = demoAccountCode(env);
  const got = code.trim();
  let diff = want.length ^ got.length;
  for (let i = 0; i < want.length; i++) {
    diff |= want.charCodeAt(i) ^ (got.charCodeAt(i) || 0);
  }
  return diff === 0;
}
