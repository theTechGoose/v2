/**
 * REQ-1181 — the shared demo account's sign-in code on /verify-internal: how the email step hands
 * "this address is the demo; its code has N digits" to the code step, and how the code step reads
 * it. Pure. The number is only how many boxes to draw — the code itself is checked by the backend
 * (POST /demo-account/sign-in), so a made-up `?demo=` opens nothing.
 */

/** the fewest and the most boxes a demo code can have (the backend's rule: 4 to 8 digits) */
export const DEMO_CODE_MIN = 4;
export const DEMO_CODE_MAX = 8;

/** the query the email step adds for a demo address: "&demo=4"; "" for every other address */
export function demoCodeQuery(
  sent: { demo?: boolean; codeLength?: number } | null | undefined,
): string {
  const n = demoCodeLength(sent?.demo ? String(sent.codeLength ?? "") : null);
  return n ? `&demo=${n}` : "";
}

/** `?demo=` as the code step reads it: the number of boxes, or null when the page is the ordinary six-digit one */
export function demoCodeLength(
  param: string | null | undefined,
): number | null {
  if (!param || !/^\d$/.test(param.trim())) return null;
  const n = Number(param.trim());
  return n >= DEMO_CODE_MIN && n <= DEMO_CODE_MAX ? n : null;
}
