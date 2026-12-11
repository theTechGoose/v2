/**
 * REQ-1257 — a saved satellite measurement is edited, not re-made: it has a name (the address
 * when none was given), its card's control reads Edit, and while one is being edited, Locate on
 * a new address moves THAT measurement (starting another is its own button). Pure rules.
 */
import {
  distanceM,
  type LatLng,
  type RoofFacet,
} from "../../shared/roof-geometry/mod.ts";

interface Named {
  name?: string;
  address: string;
}

/** the card's title: the measurement's name, else its address */
export function roofCardTitle(m: Named): string {
  return (m.name ?? "").trim() || m.address;
}

/** the line under the title: the address, when the title is a name of its own */
export function roofCardSub(m: Named): string | null {
  return roofCardTitle(m) === m.address ? null : m.address;
}

/** what the name box holds when a measurement opens: empty when its name is just its address */
export function roofNameField(m: Named): string {
  const n = (m.name ?? "").trim();
  return n === m.address ? "" : n;
}

export interface RoofForm {
  name: string;
  address: string;
  lat: number;
  lng: number;
  facets: RoofFacet[];
  wastePct: number;
  note?: string;
}

/** the POST/PUT body: the name trimmed ("" → the address stands in), the note dropped when blank */
export function roofBody(f: RoofForm) {
  return {
    name: f.name.trim(),
    address: f.address,
    lat: f.lat,
    lng: f.lng,
    facets: f.facets,
    wastePct: f.wastePct,
    note: (f.note ?? "").trim() || undefined,
  };
}

/**
 * After Locate finds a point: a measurement being edited STAYS the one being edited (saving
 * updates it at the new address); its sections stay while the new point is inside half the
 * window of the old one, and go when it is farther (they would be on another roof). With
 * nothing being edited Locate starts fresh, as it always did.
 */
export function afterLocate(s: {
  editingId: string | null;
  center: LatLng | null;
  next: LatLng;
  windowM: number;
  facets: RoofFacet[];
}): { editingId: string | null; facets: RoofFacet[] } {
  if (!s.editingId) return { editingId: null, facets: [] };
  const near = s.center !== null &&
    distanceM(s.center, s.next) <= s.windowM / 2;
  return { editingId: s.editingId, facets: near ? s.facets : [] };
}
