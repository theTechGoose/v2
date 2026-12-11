/**
 * REQ-1255 — an "other payment link" is edited in place (Settings → Custom button): the row's
 * Edit opens its name and URL; Save sends the whole list through the same PUT the card already
 * uses, the edited link keeping its id, place and on/off. The rules are Add link's own
 * (`checkPayLinks`, shared/payments/pay-links.ts), named by the same words.
 */
import { checkPayLinks } from "../../shared/payments/pay-links.ts";

export interface EditablePayLink {
  id: string;
  name: string;
  url: string;
  enabled?: boolean;
}

export interface PayLinkDraft {
  name: string;
  url: string;
}

/** the list with link `id`'s name and URL replaced (trimmed); the list passed in is not changed */
export function replacePayLink<T extends EditablePayLink>(
  links: readonly T[],
  id: string,
  draft: PayLinkDraft,
): T[] {
  return links.map((l) =>
    l.id === id ? { ...l, name: draft.name.trim(), url: draft.url.trim() } : l
  );
}

/** the Add-link error key the edit breaks, or null when it may be saved */
export function payLinkEditError(
  links: readonly EditablePayLink[],
  id: string,
  draft: PayLinkDraft,
): string | null {
  const checked = checkPayLinks(replacePayLink(links, id, draft));
  return checked.ok ? null : `settings.payLinks.err.${checked.reason}`;
}
