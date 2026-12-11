/**
 * REQ-921 — services are the only thing a business offers. Every line on a
 * new invoice, an invoice being edited and a repeat visit is a row of
 * "service (picked from the Services catalogue) + price"; "+" adds a row,
 * "−" removes one. Pure helpers here; the islands wire them.
 */

/** a catalogue row as the islands see it (TaskType's shape, trimmed) */
export interface CatalogService {
  id: string;
  name: string;
  /** REQ-1221: what the service is (the catalogue's text) — a picked line starts with it */
  description?: string;
  archived?: true;
}

/** one row of the service-line editor, as typed */
export interface ServiceRow {
  /** the picked catalogue id; "" = nothing picked yet */
  serviceId: string;
  /** the name the row bills under — the picked service's name, or a line's
   *  existing description (an invoice line saved before REQ-921) */
  name: string;
  /** REQ-1221: this line's own description — the picked service's, then
   *  whatever the owner makes of it for this invoice ("" = none) */
  details: string;
  /** the price as typed, in dollars */
  price: string;
}

export const emptyServiceRow = (): ServiceRow => ({
  serviceId: "",
  name: "",
  details: "",
  price: "",
});

/** the dropdown's choices: live services, A→Z. `keep` names a service that
 *  must stay listed (the row's own pick, even if archived since). */
export function serviceChoices(
  catalog: readonly CatalogService[],
  keep?: string,
): CatalogService[] {
  return catalog
    .filter((s) => !s.archived || s.id === keep)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** a row after the dropdown picked `serviceId` — the name follows the pick,
 *  and (REQ-1221) so does the description: the catalogue's text, trimmed */
export function pickService(
  row: ServiceRow,
  serviceId: string,
  catalog: readonly CatalogService[],
): ServiceRow {
  const s = catalog.find((c) => c.id === serviceId);
  return s
    ? {
      ...row,
      serviceId: s.id,
      name: s.name,
      details: (s.description ?? "").trim(),
    }
    : { ...row, serviceId: "", name: "", details: "" };
}

/** REQ-1221: the row with its description changed for this invoice — a new
 *  row; the catalogue and every other row are never touched */
export function setRowDetails(row: ServiceRow, details: string): ServiceRow {
  return { ...row, details };
}

/** dollars as typed → cents (0 for blank / junk) */
function cents(price: string): number {
  const n = Number(String(price).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** rows → invoice line items: one of each service at its price, each with
 *  its own description when it has one (REQ-1221) */
export function serviceRowsToLines(
  rows: readonly ServiceRow[],
): Array<
  { description: string; details?: string; quantity: number; price: number }
> {
  return rows
    .filter((r) => r.name.trim())
    .map((r) => {
      const details = (r.details ?? "").trim();
      return {
        description: r.name.trim(),
        ...(details ? { details } : {}),
        quantity: 1,
        price: cents(r.price),
      };
    });
}

/** the row-level problem, as an i18n key — null when every row bills */
export function serviceRowsError(
  rows: readonly ServiceRow[],
): "serviceLines.err.pick" | "serviceLines.err.price" | null {
  for (const r of rows) {
    if (!r.name.trim()) return "serviceLines.err.pick";
    if (!(cents(r.price) > 0)) return "serviceLines.err.price";
  }
  return null;
}

/** the invoice's name when the form no longer asks for one: the services
 *  billed, in order, each once ("Lawn mowing, Edging") */
export function jobNameFromServices(rows: readonly ServiceRow[]): string {
  const names: string[] = [];
  for (const r of rows) {
    const n = r.name.trim();
    if (n && !names.includes(n)) names.push(n);
  }
  return names.join(", ");
}
