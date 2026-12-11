/**
 * REQ-1252 — editing a team member on /admins (pure): the form pre-filled from the invite, the
 * invite's own checks (the rule the API applies: shared/person-name inviteName, a ten-digit
 * phone), and what Save sends to PUT /me/admins/:id.
 */
import { inviteName } from "../../shared/person-name/mod.ts";

export interface MemberForm {
  name: string;
  /** what the box shows: digits, at most 10 */
  phone: string;
}

/** a US cell's ten digits, however it is written ("+1 (512) 555-1601" → "5125551601") */
export function tenDigits(raw: string): string {
  const d = raw.replace(/\D/g, "");
  return (d.length === 11 && d.startsWith("1") ? d.slice(1) : d).slice(0, 10);
}

/** the form as the invite left it */
export function memberForm(
  a: { name?: string; phoneNumber: string },
): MemberForm {
  return { name: a.name ?? "", phone: tenDigits(a.phoneNumber) };
}

/** what is wrong, box by box, as dictionary keys (the invite form's words) */
export function memberProblems(
  f: MemberForm,
): { name?: string; phone?: string } {
  const out: { name?: string; phone?: string } = {};
  if (inviteName(f.name) === null) out.name = "admins.err.name_required";
  if (tenDigits(f.phone).length !== 10) out.phone = "admins.err.bad_phone";
  return out;
}

/** the PUT body */
export function memberPayload(
  f: MemberForm,
): { name: string; phoneNumber: string } {
  return {
    name: inviteName(f.name) ?? f.name.trim(),
    phoneNumber: tenDigits(f.phone),
  };
}

/** a new number (the sign-in identity) — not just a name fix */
export function phoneChanged(
  a: { phoneNumber: string },
  f: MemberForm,
): boolean {
  return tenDigits(a.phoneNumber) !== tenDigits(f.phone);
}
