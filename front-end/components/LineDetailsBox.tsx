/**
 * REQ-1221 — a service line's own description box, under the service picker
 * in New invoice and Edit invoice. Picking a service fills it with the
 * catalogue's text; what is typed here is this invoice's alone (the
 * catalogue never changes). Empty = the line has no description.
 */
import { type Lang, tFor } from "../lib/i18n.ts";
import { LINE_DETAILS_MAX } from "../../shared/documents/line-details.ts";

export default function LineDetailsBox(
  { value, lang, disabled, onInput, ...rest }: {
    value: string;
    lang: Lang;
    disabled?: boolean;
    onInput: (text: string) => void;
    "data-cy"?: string;
  },
) {
  return (
    <textarea
      class="line-details-box"
      rows={2}
      maxLength={LINE_DETAILS_MAX}
      data-cy={rest["data-cy"]}
      aria-label={tFor(lang, "serviceLines.details")}
      placeholder={tFor(lang, "serviceLines.detailsPlaceholder")}
      value={value}
      disabled={disabled}
      onInput={(e) => onInput((e.target as HTMLTextAreaElement).value)}
    />
  );
}
