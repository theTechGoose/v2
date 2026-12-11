/**
 * REQ-143 — /field/assignments. Subscriptions grouped into zones, one worker per zone.
 * REQ-841 — a zone is staffed by CREWS too: each service on a visit goes to the first
 * crew on the zone that does it (a crew marked "covers every zone" counts on all);
 * the zone's worker stays the fallback for a service no crew does.
 *
 * Left: a Leaflet map (OSM tiles, loaded from the CDN at runtime — the page works
 * without it) with one circle marker per active subscription, coloured by zone.
 * Right: the zones — each with a staffing <select>, its subscriptions as rows that
 * drag to another zone (or move via the per-row "Move to…" select for touch), a pin
 * on hand-moved rows that un-pins on click — plus a workload strip, a worker filter
 * and "Re-group". Every write reloads the regions from the server.
 *
 * REQ-1251 — "Edit" on every zone: its name and colour. The name shows wherever the
 * zone does and survives "Re-group" while the zone does.
 *
 * Ported from a2z/web/asignaciones.html (demo driver dropped).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  type CrewView,
  fieldClient,
  type FieldWorker,
  type MapCenter,
  type RegionView,
  type SubscriptionView,
} from "../clients/field.ts";
import FieldHead from "../components/FieldHead.tsx";
import { assignmentsMapView, US_MAP_VIEW } from "../lib/field.ts";
import { ApiError } from "../lib/api.ts";
import { I, ICN } from "../lib/dash-icons.tsx";
import { langSignal, t } from "../lib/i18n.ts";
import type { FieldAssignmentsSeed } from "../lib/field-ssr.ts";
import {
  ZONE_COLORS,
  type ZoneEditForm,
  zoneEditForm,
  zoneEditPayload,
  zoneEditProblem,
} from "../lib/field-zone-edit.ts"; // REQ-1251

// ---- Leaflet, typed just as far as this page uses it ----
type LatLng = [number, number];
interface LLayer {
  addTo(target: LMap | LLayerGroup): LLayer;
  remove(): void;
  bindPopup(content: HTMLElement | string): LLayer;
}
interface LLayerGroup extends LLayer {
  clearLayers(): void;
}
interface LMap {
  setView(center: LatLng, zoom: number, opts?: { animate?: boolean }): LMap;
  fitBounds(bounds: LatLng[], opts?: { padding?: [number, number] }): LMap;
  remove(): void;
  invalidateSize(): void;
}
interface Leaflet {
  map(el: HTMLElement, opts?: { scrollWheelZoom?: boolean }): LMap;
  tileLayer(
    url: string,
    opts: { attribution: string; maxZoom?: number },
  ): LLayer;
  layerGroup(): LLayerGroup;
  circleMarker(
    at: LatLng,
    opts: {
      radius: number;
      color: string;
      weight: number;
      fillColor: string;
      fillOpacity: number;
    },
  ): LLayer;
  circle(
    at: LatLng,
    opts: {
      radius: number;
      color: string;
      weight: number;
      dashArray?: string;
      fillColor: string;
      fillOpacity: number;
    },
  ): LLayer;
  marker(at: LatLng, opts: { icon: unknown; interactive?: boolean }): LLayer;
  divIcon(opts: { className: string; html: HTMLElement | string }): unknown;
}

const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const LEAFLET_JS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTR =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

let leafletPromise: Promise<Leaflet | null> | null = null;

/** Inject Leaflet's css + js once; resolves to the global `L` or null when the CDN fails. */
function ensureLeaflet(): Promise<Leaflet | null> {
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve) => {
    if (typeof document === "undefined") return resolve(null);
    const g = globalThis as { L?: Leaflet };
    if (g.L) return resolve(g.L);
    if (!document.querySelector(`link[href="${LEAFLET_CSS}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = LEAFLET_CSS;
      document.head.appendChild(link);
    }
    const script = document.createElement("script");
    script.src = LEAFLET_JS;
    script.async = true;
    script.onload = () => resolve(g.L ?? null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });
  return leafletPromise;
}

function el(tag: string, text: string, style?: string): HTMLElement {
  const n = document.createElement(tag);
  n.textContent = text;
  if (style) n.setAttribute("style", style);
  return n;
}

function errMsg(e: unknown): string {
  if (e instanceof ApiError && e.body && typeof e.body === "object") {
    const b = e.body as { error?: unknown; message?: unknown };
    if (typeof b.error === "string") return b.error;
    if (typeof b.message === "string") return b.message;
  }
  return t("field.common.error");
}

interface Drag {
  sub: string;
  from: string;
}

/** REQ-730 (demo c2-p13-p) — `seed`: the zones + crew read by the route on the SSR side; the first HTML carries them, not "Loading…" */
export default function FieldAssignmentsPage(
  { seed }: { seed?: FieldAssignmentsSeed | null } = {},
) {
  const _lang = langSignal.value;
  const [regions, setRegions] = useState<RegionView[]>(seed?.regions ?? []);
  const [workers, setWorkers] = useState<FieldWorker[]>(seed?.workers ?? []);
  const [crews, setCrews] = useState<CrewView[]>(seed?.crews ?? []); // REQ-841
  const [loading, setLoading] = useState(!seed);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState<Drag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  // REQ-1251 — the zone whose Edit form is open
  const [zoneEdit, setZoneEdit] = useState<
    { id: string; form: ZoneEditForm; err: string | null } | null
  >(null);
  /** REQ-288 — the business's own place, for a map with no subscriptions on it */
  const [center, setCenter] = useState<MapCenter | null>(null);

  const mapEl = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LMap | null>(null);
  const layerRef = useRef<LLayerGroup | null>(null);
  const leafletRef = useRef<Leaflet | null>(null);
  const [mapReady, setMapReady] = useState(false);

  async function load() {
    try {
      const [r, w, c] = await Promise.all([
        fieldClient.regions(),
        fieldClient.workers(),
        fieldClient.crews().catch(() => [] as CrewView[]),
      ]);
      setRegions(r);
      setWorkers(w);
      setCrews(c);
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!seed) load(); // REQ-730 — seeded on the server: no client fetch on mount
    fieldClient.mapCenter().then(setCenter).catch(
      () => {/* the US view stands */},
    );
  }, []);

  // Leaflet: create the map once the CDN script is in; the zone list never waits for it.
  useEffect(() => {
    let cancelled = false;
    ensureLeaflet().then((L) => {
      if (cancelled) return;
      if (!L || !mapEl.current) {
        setMapFailed(true);
        return;
      }
      leafletRef.current = L;
      // REQ-288 — the whole US until the subscriptions or the business's place are known
      const map = L.map(mapEl.current, { scrollWheelZoom: false }).setView(
        [US_MAP_VIEW.lat, US_MAP_VIEW.lng],
        US_MAP_VIEW.zoom,
      );
      L.tileLayer(OSM_TILES, { attribution: OSM_ATTR, maxZoom: 18 }).addTo(map);
      mapRef.current = map;
      setMapReady(true);
    });
    return () => {
      cancelled = true;
      layerRef.current?.remove();
      layerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // Redraw the markers whenever the regions change.
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map || !mapReady) return;
    layerRef.current?.remove();
    const layer = L.layerGroup();
    layer.addTo(map);
    layerRef.current = layer;
    const pts: LatLng[] = [];
    for (const r of regions) {
      for (const s of r.subscriptions) {
        if (!Number.isFinite(s.lat) || !Number.isFinite(s.lng)) continue;
        pts.push([s.lat, s.lng]);
        const popup = document.createElement("div");
        popup.appendChild(el("b", s.customerName));
        popup.appendChild(document.createElement("br"));
        popup.appendChild(document.createTextNode(s.address));
        popup.appendChild(document.createElement("br"));
        popup.appendChild(
          el("span", r.name, `color:${r.color};font-weight:700`),
        );
        popup.appendChild(
          document.createTextNode(
            ` · ${r.worker ? r.worker.name : t("field.asg.noWorker")}`,
          ),
        );
        L.circleMarker([s.lat, s.lng], {
          radius: 9,
          color: "#fff",
          weight: 2,
          fillColor: r.color,
          fillOpacity: 0.95,
        })
          .bindPopup(popup).addTo(layer);
      }
      if (
        r.subscriptions.length && Number.isFinite(r.lat) &&
        Number.isFinite(r.lng)
      ) {
        L.circle([r.lat, r.lng], {
          radius: 3000,
          color: r.color,
          weight: 1.5,
          dashArray: "6 6",
          fillColor: r.color,
          fillOpacity: 0.06,
        }).addTo(layer);
        const label = el(
          "div",
          `${r.name}${r.worker ? ` · ${r.worker.name}` : ""}`,
          `transform:translate(-50%,-140%);white-space:nowrap;background:${r.color};color:#fff;font:800 11px var(--font-heading,Nunito,sans-serif);padding:3px 8px;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,.2)`,
        );
        L.marker([r.lat, r.lng], {
          icon: L.divIcon({ className: "", html: label }),
          interactive: false,
        }).addTo(layer);
      }
    }
    map.invalidateSize();
    const view = assignmentsMapView(pts, center);
    if ("fit" in view) map.fitBounds(view.fit, { padding: [30, 30] });
    else map.setView(view.center, view.zoom, { animate: false });
  }, [regions, mapReady, center]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  /** REQ-1251 — save the open zone's name and colour */
  async function saveZone(r: RegionView) {
    if (!zoneEdit || zoneEdit.id !== r.id || busy) return;
    const problem = zoneEditProblem(zoneEdit.form, r.id, regions);
    if (problem) {
      setZoneEdit({ ...zoneEdit, err: t(problem) });
      return;
    }
    const patch = zoneEditPayload(zoneEdit.form, r);
    if (!Object.keys(patch).length) {
      setZoneEdit(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await fieldClient.updateRegion(r.id, patch);
      setZoneEdit(null);
      setFlash(t("field.asg.zoneSaved"));
      await load();
    } catch (e) {
      const code = e instanceof ApiError
        ? (e.body as { code?: string } | null)?.code
        : undefined;
      setZoneEdit((f) =>
        f && {
          ...f,
          err: code === "zone_name_taken"
            ? t("field.asg.zoneNameTaken")
            : errMsg(e),
        }
      );
    } finally {
      setBusy(false);
    }
  }

  const wname = (w: { name: string; role?: string }) =>
    `${w.name}${w.role === "foreman" ? ` (${t("field.asg.foremanTag")})` : ""}`;

  const move = (subId: string, regionId: string) =>
    run(() => fieldClient.moveSubscription(subId, regionId));
  const staff = (regionId: string, workerId: string) =>
    run(() => fieldClient.staffRegion(regionId, workerId || null));
  const unpin = (subId: string) =>
    run(() => fieldClient.unpinSubscription(subId));
  const regroup = () =>
    run(async () => {
      const r = await fieldClient.regroup();
      setFlash(t("field.asg.regrouped", { n: r.regions }));
    });

  /** REQ-841 — the zone's crews, toggled one at a time */
  const toggleCrew = (r: RegionView, crewId: string) => {
    const cur = r.crewIds ?? [];
    const next = cur.includes(crewId)
      ? cur.filter((x) => x !== crewId)
      : [...cur, crewId];
    return run(() => fieldClient.staffRegionCrews(r.id, next));
  };
  /** REQ-841 — a staffed crew with nobody in it staffs nothing */
  const staffedCrews = crews.filter((c) => c.members.length > 0);
  const townCrew = staffedCrews.some((c) => c.coversAll);
  const isStaffed = (r: RegionView) =>
    !!r.workerId || townCrew ||
    (r.crewIds ?? []).some((id) => staffedCrews.some((c) => c.id === id));

  const unstaffed =
    regions.filter((r) => !isStaffed(r) && r.subscriptions.length).length;
  const visible = regions.filter((r) => !filter || r.workerId === filter);

  function onDrop(e: DragEvent, region: RegionView) {
    e.preventDefault();
    setOver(null);
    const sub = e.dataTransfer?.getData("text/plain") || dragging?.sub;
    const from = dragging?.from;
    setDragging(null);
    if (!sub || from === region.id) return;
    move(sub, region.id);
  }

  function rowOf(s: SubscriptionView, r: RegionView) {
    return (
      <div
        key={s.id}
        class={`rsub${dragging?.sub === s.id ? " rsub--drag" : ""}`}
        draggable
        data-cy="asg-sub"
        data-sub={s.id}
        onDragStart={(e) => {
          setDragging({ sub: s.id, from: r.id });
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", s.id);
          }
        }}
        onDragEnd={() => {
          setDragging(null);
          setOver(null);
        }}
      >
        <span class="rsub__name" title={s.customerName}>{s.customerName}</span>
        <span class="rsub__addr" title={s.address}>
          {s.address.split(",")[0]}
        </span>
        {s.pinned && (
          <button
            type="button"
            class="rsub__pin"
            data-cy="asg-unpin"
            title={t("field.asg.unpin")}
            aria-label={t("field.asg.unpin")}
            disabled={busy}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              unpin(s.id);
            }}
          >
            📌
          </button>
        )}
        <select
          class="rsub__move"
          data-cy="asg-move"
          title={t("field.asg.moveTo")}
          aria-label={t("field.asg.moveTo")}
          disabled={busy}
          value=""
          onMouseDown={(e) => e.stopPropagation()}
          onChange={(e) => {
            const v = (e.currentTarget as HTMLSelectElement).value;
            if (v) move(s.id, v);
          }}
        >
          <option value="">{t("field.asg.moveTo")}</option>
          {regions.filter((x) => x.id !== r.id).map((x) => (
            <option key={x.id} value={x.id}>{x.name}</option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <>
      <FieldHead
        eyebrow={t("field.asg.eyebrow", { n: regions.length })}
        title={t("field.asg.title")}
        sub={t("field.asg.sub")}
      >
        <select
          class="btn btn--ghost field-filter"
          data-cy="asg-filter"
          aria-label={t("field.asg.filter")}
          value={filter}
          onChange={(e) =>
            setFilter((e.currentTarget as HTMLSelectElement).value)}
        >
          <option value="">{t("field.asg.filter")}</option>
          {workers.map((w) => (
            <option key={w.id} value={w.id}>{wname(w)}</option>
          ))}
        </select>
        <button
          type="button"
          class="btn btn--ghost"
          data-cy="asg-regroup"
          disabled={busy}
          onClick={regroup}
        >
          <I d={ICN.repeat} size={14} /> {t("field.asg.regroup")}
        </button>
      </FieldHead>

      {flash && (
        <div class="chip chip--green" style="margin-bottom:10px">{flash}</div>
      )}
      {error && (
        <div class="alert" style="margin:0 0 10px" role="alert">{error}</div>
      )}
      {loading && (
        <div class="hint" style="margin-bottom:10px">
          {t("field.common.loading")}
        </div>
      )}
      {unstaffed > 0 && (
        <div
          class="alert"
          style="margin:0 0 10px"
          data-cy="asg-unstaffed-count"
        >
          {t(
            crews.length
              ? "field.asg.unstaffedCrews"
              : "field.asg.unstaffedCount",
            { n: unstaffed },
          )}
        </div>
      )}

      {crews.length > 0 && (
        <div class="workload" data-cy="asg-crew-load">
          {crews.map((c) => {
            const z = c.coversAll
              ? regions.length
              : regions.filter((r) => (r.crewIds ?? []).includes(c.id)).length;
            return (
              <span
                class="chip"
                key={c.id}
                style={`background:${c.color}22;color:${c.color}`}
              >
                <b>{c.name}</b> {t("field.asg.crewLoad", { zones: z })}
              </span>
            );
          })}
          <a class="hint" href="/field/workers" data-cy="asg-manage-crews">
            {t("field.asg.manageCrews")}
          </a>
        </div>
      )}

      {workers.length > 0 && (
        <div class="workload">
          {workers.map((w) => {
            const z = regions.filter((r) => r.workerId === w.id);
            return (
              <span class="chip" key={w.id} title={wname(w)}>
                <b>{w.name}</b> {t("field.asg.load", {
                  zones: z.length,
                  subs: z.reduce((n, r) => n + r.subscriptions.length, 0),
                })}
              </span>
            );
          })}
        </div>
      )}

      <div class="alay">
        <div class="alay__map">
          <div class="field-map" ref={mapEl} />
          {mapFailed && (
            <div class="hint" style="margin-top:8px">
              {t("field.asg.mapFailed")}
            </div>
          )}
        </div>
        <div>
          {visible.map((r) => (
            <div
              key={r.id}
              class={`region${over === r.id ? " region--over" : ""}`}
              data-cy="asg-region"
              data-region={r.id}
              style={`--rc:${r.color}`}
              onDragOver={(e) => {
                if (dragging && dragging.from !== r.id) {
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                  if (over !== r.id) setOver(r.id);
                }
              }}
              onDragLeave={() => {
                if (over === r.id) setOver(null);
              }}
              onDrop={(e) => onDrop(e, r)}
            >
              <div class="region__head">
                <span class="dot" style={`background:${r.color}`} />
                <span class="region__name">{r.name}</span>
                {zoneEdit?.id !== r.id && (
                  <button
                    type="button"
                    class="btn btn--ghost btn--sm"
                    data-cy="asg-region-edit"
                    disabled={busy}
                    onClick={() =>
                      setZoneEdit({
                        id: r.id,
                        form: zoneEditForm(r),
                        err: null,
                      })}
                  >
                    <I d={ICN.pencil} size={12} /> {t("field.asg.editZone")}
                  </button>
                )}
                <select
                  data-cy="asg-region-worker"
                  aria-label={r.name}
                  disabled={busy}
                  value={r.workerId ?? ""}
                  onChange={(e) =>
                    staff(r.id, (e.currentTarget as HTMLSelectElement).value)}
                >
                  <option value="">{t("field.asg.noWorker")}</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>{wname(w)}</option>
                  ))}
                </select>
              </div>
              {/* REQ-1251 — the zone's name and colour */}
              {zoneEdit?.id === r.id && (
                <form
                  class="zone-edit"
                  data-cy="asg-zone-form"
                  noValidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveZone(r);
                  }}
                >
                  <span class="tk-edit__title">
                    {t("field.asg.editZoneTitle")}
                  </span>
                  <label class="field">
                    <span>{t("field.asg.zoneName")}</span>
                    <input
                      type="text"
                      data-cy="asg-zone-name"
                      maxLength={120}
                      aria-invalid={!!zoneEdit.err || undefined}
                      value={zoneEdit.form.name}
                      onInput={(e) => {
                        const v = (e.currentTarget as HTMLInputElement).value;
                        setZoneEdit((f) =>
                          f && { ...f, form: { ...f.form, name: v }, err: null }
                        );
                      }}
                    />
                  </label>
                  <div class="field">
                    <span id={`zone-color-${r.id}`}>
                      {t("field.asg.zoneColor")}
                    </span>
                    <span
                      class="zone-edit__colors"
                      role="radiogroup"
                      aria-labelledby={`zone-color-${r.id}`}
                    >
                      {(ZONE_COLORS.includes(r.color.toLowerCase())
                        ? ZONE_COLORS
                        : [r.color.toLowerCase(), ...ZONE_COLORS]).map((c) => (
                          <button
                            type="button"
                            key={c}
                            role="radio"
                            class="zone-edit__swatch"
                            data-cy="asg-zone-color"
                            data-color={c}
                            aria-checked={zoneEdit.form.color.toLowerCase() ===
                              c}
                            aria-label={c}
                            title={c}
                            style={`background:${c}`}
                            onClick={() =>
                              setZoneEdit((f) =>
                                f && { ...f, form: { ...f.form, color: c } }
                              )}
                          />
                        ))}
                    </span>
                  </div>
                  <span class="hint">{t("field.asg.zoneKeepsName")}</span>
                  {zoneEdit.err && (
                    <p
                      class="alert"
                      role="alert"
                      data-cy="asg-zone-error"
                      style="margin:0"
                    >
                      {zoneEdit.err}
                    </p>
                  )}
                  <span class="tk-edit__actions">
                    <button
                      type="submit"
                      class="btn btn--green btn--sm"
                      data-cy="asg-zone-save"
                      disabled={busy}
                    >
                      {t("field.common.save")}
                    </button>
                    <button
                      type="button"
                      class="btn btn--sm edit-cancel"
                      data-cy="asg-zone-cancel"
                      onClick={() => setZoneEdit(null)}
                    >
                      {t("field.common.cancel")}
                    </button>
                  </span>
                </form>
              )}
              {/* REQ-841 — the crews on this zone, as toggles */}
              {crews.length > 0 && (
                <div
                  class="region__crews"
                  data-cy="asg-region-crews"
                  style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:0 0 8px"
                >
                  <span class="hint">{t("field.asg.crews")}</span>
                  {crews.map((c) => {
                    const on = (r.crewIds ?? []).includes(c.id);
                    return (
                      <label
                        key={c.id}
                        class="chip"
                        title={c.coversAll
                          ? t("field.crew.coversAll")
                          : undefined}
                        style={`cursor:pointer;display:inline-flex;align-items:center;gap:4px;${
                          on || c.coversAll
                            ? `background:${c.color}22;color:${c.color}`
                            : "opacity:.7"
                        }`}
                      >
                        <input
                          type="checkbox"
                          data-cy="asg-region-crew"
                          data-id={c.id}
                          checked={on || c.coversAll === true}
                          disabled={busy || c.coversAll === true}
                          onChange={() => toggleCrew(r, c.id)}
                        />
                        {c.name}
                      </label>
                    );
                  })}
                </div>
              )}
              {!isStaffed(r) && (
                <div
                  class="hint"
                  style="margin:-4px 0 8px;color:var(--pink-700)"
                  data-cy="asg-region-unstaffed"
                >
                  {t("field.asg.unstaffed")}
                </div>
              )}
              <div class="region__list">
                {r.subscriptions.map((s) => rowOf(s, r))}
                {r.subscriptions.length === 0 && (
                  <div class="region__empty">{t("field.asg.empty")}</div>
                )}
              </div>
            </div>
          ))}
          {!loading && visible.length === 0 && (
            <div class="panel hint">{t("field.asg.noRegions")}</div>
          )}
        </div>
      </div>
    </>
  );
}
