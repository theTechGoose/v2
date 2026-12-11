/**
 * REQ-1239 — "Make the screen bigger so they can see the letters": the person's own text size
 * (Settings → Text size). One rule for the backend's PUT /me validation, the Settings picker
 * and the app shell.
 *
 * - "normal" (the default — an unset record is normal): the app as designed.
 * - "large": every letter 15% bigger.
 * - "larger": every letter 30% bigger.
 *
 * Only the letters grow (front-end/static/text-size.js multiplies font sizes); boxes, maps and
 * click positions stay where they are, so nothing that is drawn or dragged moves.
 */
export const TEXT_SIZES = ["normal", "large", "larger"] as const;
export type TextSize = typeof TEXT_SIZES[number];

/** how much bigger each size makes the letters (text-size.js carries the same numbers) */
export const TEXT_SIZE_SCALE: Record<TextSize, number> = {
  normal: 1,
  large: 1.15,
  larger: 1.3,
};

export function isTextSize(v: unknown): v is TextSize {
  return typeof v === "string" &&
    (TEXT_SIZES as readonly string[]).includes(v);
}

/** the person's own setting: the actor's while acting (never the owner's); unset/bad → "normal" */
export function textSizeOf(
  u?: {
    textSize?: unknown;
    actor?: { textSize?: unknown } | null;
  } | null,
): TextSize {
  if (!u) return "normal";
  const v = u.actor ? u.actor.textSize : u.textSize;
  return isTextSize(v) ? v : "normal";
}

/**
 * Where the app shell writes the person's size: `<meta name="pm-text-size" content="…">` in the
 * head (not an attribute on `<html>`/`<body>`: REQ-812 and REQ-183 pin those two tags).
 */
export const TEXT_SIZE_META = "pm-text-size";

/** the pages a customer reads (invoice, quote, change order, signing, paying) keep their own size */
const CUSTOMER_PAGES = ["/i/", "/q/", "/co/", "/sign/", "/pay/", "/s/"];

/** does this page follow the person's text size? The app's own pages do. */
export function textSizeAppliesTo(pathname: string): boolean {
  return !CUSTOMER_PAGES.some((p) => pathname.startsWith(p));
}
