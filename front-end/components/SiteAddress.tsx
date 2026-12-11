/**
 * REQ-1274 — DocuMonster's address, as a link that opens it on a map. Every page that prints the
 * address (the site footer, the landing pages' own footers, the company pages) prints it through
 * this, so a click on it is the ads' FindLocation (`data-px-location`, read by the site-wide
 * events script — shared/meta-pixel/standard-events.ts). It reads exactly as the plain address
 * did: the surrounding text's colour, no underline; a new tab, so the page stays where it was.
 */
import {
  BUSINESS_ADDRESS,
  BUSINESS_MAP_HREF,
} from "../../shared/legal/contact.ts";

export function SiteAddressLink() {
  return (
    <a
      href={BUSINESS_MAP_HREF}
      data-px-location=""
      target="_blank"
      rel="noopener noreferrer"
      style="color:inherit;text-decoration:none"
    >
      {BUSINESS_ADDRESS}
    </a>
  );
}
