/**
 * REQ-1254 — Settings edits the business's legal name and its license number (shown on the
 * Business identity card; saved by PUT /profile/identity like the fields beside them, on blur).
 * Pure: what one box's blur should save — nothing when unchanged, the trimmed value, "" to
 * clear — or the box's own error key when the value is over the server's cap.
 */
export const LEGAL_NAME_MAX = 200;
export const LICENSE_MAX = 100;

export type LegalField = "legalName" | "businessLicense";

export type LegalFieldResult =
  | { patch: Partial<Record<LegalField, string>> }
  | { error: string }
  | null;

export function legalFieldPatch(
  field: LegalField,
  typed: string,
  saved: string | undefined,
): LegalFieldResult {
  const next = typed.trim();
  if (next === (saved ?? "").trim()) return null;
  const max = field === "legalName" ? LEGAL_NAME_MAX : LICENSE_MAX;
  if (next.length > max) {
    return {
      error: field === "legalName"
        ? "settings.legalNameTooLong"
        : "settings.licenseTooLong",
    };
  }
  return { patch: { [field]: next } };
}
