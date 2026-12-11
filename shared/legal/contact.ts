/**
 * REQ-044 — the business's public contact details, in ONE place.
 *
 * "change the number everywhere on the site to 855-362-8666. add the phone
 * number to the footer on every page as well as the address." Every page
 * that prints the support number or the mailing address (the site footer,
 * the two landings, /contact, the dashboard "Call support" CTA) reads these,
 * so the number is spelled out nowhere else in the site source (pinned by
 * jest/unit/support-contact.test.ts). Pure data, no imports.
 */

/** The toll-free support line, as dialled. */
export const SUPPORT_PHONE_E164 = "+18553628666";
/** The toll-free support line, as printed — the client's own format. */
export const SUPPORT_PHONE_DISPLAY = "855-362-8666";
/** The `href` of every "call us" link. */
export const SUPPORT_PHONE_HREF = `tel:${SUPPORT_PHONE_E164}`;

/** REQ-1194 — the mailing address in its parts, for the Organization structured
 *  data (schema.org PostalAddress). BUSINESS_ADDRESS is built from these, so
 *  the two can never say different things. */
export const BUSINESS_ADDRESS_PARTS = {
  street: "4505 Socastee Blvd",
  city: "Myrtle Beach",
  region: "SC",
  postalCode: "29588",
  country: "US",
} as const;

/** The business mailing address — the same one the legal documents carry
 *  (REQ-043 amendment). */
export const BUSINESS_ADDRESS =
  `${BUSINESS_ADDRESS_PARTS.street}, ${BUSINESS_ADDRESS_PARTS.city}, ${BUSINESS_ADDRESS_PARTS.region} ${BUSINESS_ADDRESS_PARTS.postalCode}`;

/**
 * REQ-1274 — the address on a map: what the printed address links to, so a person looking for
 * where DocuMonster is finds it (and the ads' FindLocation has its moment).
 */
export const BUSINESS_MAP_HREF =
  `https://www.google.com/maps/search/?api=1&query=${
    encodeURIComponent(BUSINESS_ADDRESS)
  }`;

/** REQ-1190 — the team's inbox, the address the landing pages print. */
export const SUPPORT_EMAIL = "hello@documonster.com";
