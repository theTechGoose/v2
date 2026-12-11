/**
 * REQ-192 — /field/timesheet. A week at a time: each worker's shifts, total and anomalies; the
 * week's punch log (voided ones struck through) with Void (a reason) and Add (a whole shift —
 * in + out — or a single in/out, with a reason). Data: clients/timeclock.ts; the workers from
 * clients/field.ts. Strings: ts.*.
 * REQ-1247 — Edit on every punch row (and on a shift row: its two punches): time, type, worker,
 * note, and why; the punch keeps an edit trail and its row says "edited".
 */
import { useEffect, useState } from "preact/hooks";
import { fieldClient, type FieldWorker } from "../clients/field.ts";
import {
  fmtDuration,
  localWeek,
  type Punch,
  type PunchType,
  type Report,
  timeclockClient,
} from "../clients/timeclock.ts";
import Backdrop from "../components/Backdrop.tsx";
import FieldHead from "../components/FieldHead.tsx";
import { ApiError } from "../lib/api.ts";
import { type Lang, langSignal, t } from "../lib/i18n.ts";
import { onlyWorker, workerFromSearch } from "../lib/timesheet-filter.ts";
import {
  lastEdit,
  type PunchDraft,
  punchDraft,
  punchEditBody,
  shiftSaveOrder,
} from "../lib/punch-edit.ts"; // REQ-1247

type AddType = PunchType | "shift";

const locale = (lang: Lang) => lang === "es" ? "es-MX" : "en-US";
const fmtTime = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleTimeString(locale(lang), {
    hour: "numeric",
    minute: "2-digit",
  });
const fmtDayOf = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleDateString(locale(lang), {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
const fmtWhen = (iso: string, lang: Lang) =>
  `${fmtDayOf(iso, lang)} ${fmtTime(iso, lang)}`;
const fmtRange = (from: string, to: string, lang: Lang) => {
  const last = new Date(new Date(to).getTime() - 1);
  const o: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" };
  return `${new Date(from).toLocaleDateString(locale(lang), o)} – ${
    last.toLocaleDateString(locale(lang), o)
  }`;
};
/** a datetime-local value for an instant, in the browser's zone */
const toLocalInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${
    p(d.getHours())
  }:${p(d.getMinutes())}`;
};

function friendly(e: unknown): string {
  if (e instanceof ApiError) {
    const code = e.body && typeof e.body === "object"
      ? String((e.body as { code?: unknown }).code ?? "")
      : "";
    const known: Record<string, string> = {
      same_as_prev: t("ts.err.same_as_prev"),
      same_as_next: t("ts.err.same_as_next"),
      out_without_in: t("ts.err.out_without_in"),
      in_the_future: t("ts.err.in_the_future"),
      punch_exists_at_time: t("ts.err.punch_exists_at_time"),
      overlaps: t("ts.err.overlaps"),
      invalid_range: t("ts.err.invalid_range"),
      reason_required: t("ts.err.reason_required"),
      already_voided: t("ts.err.already_voided"),
      punch_voided: t("ts.err.punch_voided"), // REQ-1247
    };
    return known[code] ?? e.message;
  }
  return t("field.common.offline");
}

export default function TimesheetPage() {
  const lang = langSignal.value;
  const [weeks, setWeeks] = useState(0);
  const [report, setReport] = useState<Report | null>(null);
  const [punches, setPunches] = useState<Punch[]>([]);
  const [workers, setWorkers] = useState<FieldWorker[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(
    null,
  );
  const [add, setAdd] = useState({
    workerId: "",
    type: "shift" as AddType,
    at: toLocalInput(new Date()),
    end: toLocalInput(new Date()),
    reason: "",
  });
  /** REQ-1247 — the Edit form: one punch, or a shift's two; why it changed */
  const [editing, setEditing] = useState<
    {
      shift: boolean;
      drafts: PunchDraft[];
      reason: string;
      err: string;
      saving: boolean;
    } | null
  >(null);
  const win = localWeek(new Date(), weeks);
  // REQ-786 (demo dv1) — ?worker=<id> (a worker row's Hours link) narrows the week to them
  const [only, setOnly] = useState<string | null>(null);
  useEffect(() => {
    setOnly(workerFromSearch(location.search));
  }, []);
  const shown = onlyWorker(report, punches, only);
  function showAll() {
    setOnly(null);
    history.replaceState(null, "", location.pathname);
  }

  async function load() {
    try {
      const [r, p, w] = await Promise.all([
        timeclockClient.report(win.from, win.to),
        timeclockClient.punches(win.from, win.to),
        fieldClient.workers(),
      ]);
      setReport(r);
      setPunches(p);
      setWorkers(w);
      const pick = workerFromSearch(location.search);
      setAdd((a) =>
        a.workerId || !w.length
          ? a
          : { ...a, workerId: w.find((x) => x.id === pick)?.id ?? w[0].id }
      );
      setErr("");
    } catch (e) {
      setErr(friendly(e));
    }
  }
  useEffect(() => {
    load();
  }, [weeks]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setErr("");
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setErr(friendly(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitAdd(e: Event) {
    e.preventDefault();
    const at = new Date(add.at), end = new Date(add.end);
    if (
      Number.isNaN(at.getTime()) ||
      (add.type === "shift" && Number.isNaN(end.getTime()))
    ) return;
    const reason = add.reason.trim();
    const ok = await run(() =>
      add.type === "shift"
        ? timeclockClient.shift({
          workerId: add.workerId,
          start: at.toISOString(),
          end: end.toISOString(),
          reason,
        })
        : timeclockClient.manual({
          workerId: add.workerId,
          type: add.type,
          at: at.toISOString(),
          reason,
        })
    );
    if (ok) setAdd((a) => ({ ...a, reason: "" }));
  }

  const punchById = (id: string | null) =>
    id ? punches.find((p) => p.id === id) ?? null : null;

  /** REQ-1247 — Edit on a punch row, or on a shift row (its in and its out) */
  function openEdit(list: (Punch | null)[], shift: boolean) {
    const drafts = list.filter((p): p is Punch => !!p && !p.voided).map((p) =>
      punchDraft(p, (iso) => toLocalInput(new Date(iso)))
    );
    if (!drafts.length) return;
    setVoiding(null);
    setEditing({ shift, drafts, reason: "", err: "", saving: false });
  }

  function patchDraft(id: string, p: Partial<PunchDraft>) {
    setEditing((e) =>
      e
        ? {
          ...e,
          err: "",
          drafts: e.drafts.map((d) => (d.id === id ? { ...d, ...p } : d)),
        }
        : e
    );
  }

  async function submitEdit(e: Event) {
    e.preventDefault();
    if (!editing || editing.saving) return;
    const reason = editing.reason.trim();
    if (!reason) {
      setEditing({ ...editing, err: t("ts.err.reason_required") });
      return;
    }
    const changes = editing.drafts.map((d) => {
      const p = punchById(d.id)!;
      return { d, p, body: p ? punchEditBody(d, p, reason) : null };
    }).filter((c) => c.body);
    if (!changes.length) {
      setEditing({ ...editing, err: t("ts.err.nothing_changed") });
      return;
    }
    // a shift's punches go in the order that keeps in/out alternating at every step
    const inD = editing.drafts.find((d) => punchById(d.id)?.type === "in");
    const outD = editing.drafts.find((d) => punchById(d.id)?.type === "out");
    const order = editing.shift && inD && outD
      ? shiftSaveOrder(inD, outD, punchById(outD.id)!)
      : editing.drafts.map((d) => d.id);
    changes.sort((a, b) => order.indexOf(a.d.id) - order.indexOf(b.d.id));
    setEditing({ ...editing, saving: true, err: "" });
    try {
      for (const c of changes) await timeclockClient.edit(c.d.id, c.body!);
      setEditing(null);
      await load();
    } catch (err) {
      setEditing((cur) =>
        cur ? { ...cur, saving: false, err: friendly(err) } : cur
      );
      await load();
    }
  }

  const nameOf = (id: string) =>
    workers.find((w) => w.id === id)?.name ?? report?.workers.find((r) =>
      r.worker.id === id
    )?.worker.name ?? "—";

  return (
    <div data-cy="ts-page">
      <FieldHead
        eyebrow={t("ts.eyebrow", { range: fmtRange(win.from, win.to, lang) })}
        title={t("ts.title")}
        sub={t("ts.sub")}
      >
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            data-cy="ts-prev"
            onClick={() => setWeeks(weeks - 1)}
          >
            ← {t("ts.prevWeek")}
          </button>
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            data-cy="ts-this"
            disabled={weeks === 0}
            onClick={() => setWeeks(0)}
          >
            {t("ts.thisWeek")}
          </button>
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            data-cy="ts-next"
            disabled={weeks >= 0}
            onClick={() => setWeeks(weeks + 1)}
          >
            {t("ts.nextWeek")} →
          </button>
        </div>
      </FieldHead>

      {err && (
        <div
          class="chip chip--pink"
          data-cy="ts-error"
          style="margin-bottom:12px"
        >
          {err}
        </div>
      )}

      {only && (
        <div style="margin-bottom:12px">
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            data-cy="ts-all-workers"
            onClick={showAll}
          >
            ← {t("ts.allWorkers")}
          </button>
        </div>
      )}

      {report && report.workers.length === 0 && (
        <div class="panel" data-cy="ts-empty">{t("ts.empty")}</div>
      )}

      {shown.report?.workers.map((row) => (
        <div
          class="panel"
          key={row.worker.id}
          data-cy="ts-worker"
          data-worker={row.worker.id}
        >
          <h3 class="panel__title">
            <span data-cy="ts-worker-name">{row.worker.name}</span>
            <span class="count" data-cy="ts-worker-total">
              {t("ts.total")} {fmtDuration(row.totalMs)}
            </span>
            {row.anomalies.map((a) => (
              <span
                class="chip chip--amber"
                key={a.punchId}
                data-cy="ts-anomaly"
                title={fmtWhen(a.at, lang)}
              >
                {t(`ts.anomaly.${a.kind}`)} · {fmtWhen(a.at, lang)}
              </span>
            ))}
          </h3>
          {row.shifts.length === 0
            ? (
              <div style="color:var(--fg-muted);font-size:13px">
                {t("ts.noShifts")}
              </div>
            )
            : (
              <table class="table table--stack" style="width:100%">
                <thead>
                  <tr>
                    <th>{t("ts.day")}</th>
                    <th>{t("ts.in")}</th>
                    <th>{t("ts.out")}</th>
                    <th style="text-align:right">{t("ts.hours")}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {row.shifts.map((s) => (
                    <tr
                      key={s.inPunchId}
                      data-cy="ts-shift"
                      data-open={s.open ? "1" : "0"}
                    >
                      <td>{fmtDayOf(s.start, lang)}</td>
                      <td data-label={t("ts.in")}>{fmtTime(s.start, lang)}</td>
                      <td data-label={t("ts.out")}>
                        {s.end
                          ? fmtTime(s.end, lang)
                          : s.open
                          ? t("clock.open")
                          : (
                            <span class="chip chip--amber">
                              {t("ts.anomaly.missing_out")}
                            </span>
                          )}
                      </td>
                      <td style="text-align:right" data-label={t("ts.hours")}>
                        {s.durationMs === null
                          ? "—"
                          : fmtDuration(s.durationMs)}
                      </td>
                      {/* REQ-1247 — the shift's punches, edited together */}
                      <td
                        class="table__actions"
                        style="text-align:right;width:1%"
                      >
                        <button
                          type="button"
                          class="btn btn--ghost btn--sm"
                          data-cy="ts-shift-edit"
                          disabled={busy}
                          onClick={() =>
                            openEdit(
                              [
                                punchById(s.inPunchId),
                                punchById(s.outPunchId),
                              ],
                              true,
                            )}
                        >
                          {t("ts.edit")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
        </div>
      ))}

      <div class="panel" data-cy="ts-add-panel">
        <h3 class="panel__title">{t("ts.add")}</h3>
        <form
          class="row"
          style="flex-wrap:wrap;align-items:flex-end"
          onSubmit={submitAdd}
        >
          <label class="field" style="flex:1 1 160px">
            {t("ts.worker")}
            <select
              data-cy="ts-add-worker"
              value={add.workerId}
              onChange={(e) =>
                setAdd({
                  ...add,
                  workerId: (e.currentTarget as HTMLSelectElement).value,
                })}
            >
              {workers.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </label>
          <label class="field" style="flex:0 0 170px">
            {t("ts.type")}
            <select
              data-cy="ts-add-type"
              value={add.type}
              onChange={(e) =>
                setAdd({
                  ...add,
                  type: (e.currentTarget as HTMLSelectElement).value as AddType,
                })}
            >
              <option value="shift">{t("ts.shift")}</option>
              <option value="in">{t("ts.in")}</option>
              <option value="out">{t("ts.out")}</option>
            </select>
          </label>
          <label class="field" style="flex:0 0 220px">
            {add.type === "shift" ? t("ts.start") : t("ts.time")}
            <input
              type="datetime-local"
              data-cy="ts-add-at"
              value={add.at}
              onInput={(e) =>
                setAdd({
                  ...add,
                  at: (e.currentTarget as HTMLInputElement).value,
                })}
            />
          </label>
          {add.type === "shift" && (
            <label class="field" style="flex:0 0 220px">
              {t("ts.end")}
              <input
                type="datetime-local"
                data-cy="ts-add-end"
                value={add.end}
                onInput={(e) =>
                  setAdd({
                    ...add,
                    end: (e.currentTarget as HTMLInputElement).value,
                  })}
              />
            </label>
          )}
          <label class="field" style="flex:2 1 220px">
            {t("ts.reason")}
            <input
              type="text"
              data-cy="ts-add-reason"
              value={add.reason}
              maxLength={300}
              required
              onInput={(e) =>
                setAdd({
                  ...add,
                  reason: (e.currentTarget as HTMLInputElement).value,
                })}
            />
          </label>
          <button
            type="submit"
            class="btn btn--pink"
            data-cy="ts-add-ok"
            disabled={busy || !add.workerId || !add.reason.trim()}
          >
            {t("ts.addOk")}
          </button>
        </form>
      </div>

      <div class="panel" data-cy="ts-log-panel">
        <h3 class="panel__title">
          {t("ts.log")} <span class="count">{shown.punches.length}</span>
        </h3>
        {shown.punches.length === 0
          ? (
            <div style="color:var(--fg-muted);font-size:13px">
              {t("ts.noPunches")}
            </div>
          )
          : (
            <table class="table table--stack" style="width:100%">
              <thead>
                <tr>
                  <th>{t("ts.worker")}</th>
                  <th>{t("ts.type")}</th>
                  <th>{t("ts.time")}</th>
                  <th>{t("ts.note")}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {shown.punches.map((p) => (
                  <tr
                    key={p.id}
                    data-cy="ts-punch"
                    data-id={p.id}
                    data-voided={p.voided ? "1" : "0"}
                    data-type={p.type}
                    style={p.voided
                      ? "text-decoration:line-through;color:var(--fg-muted)"
                      : ""}
                  >
                    <td>{nameOf(p.workerId)}</td>
                    <td data-cy="ts-punch-type">
                      {p.type === "in" ? t("ts.in") : t("ts.out")}
                    </td>
                    <td>{fmtWhen(p.at, lang)}</td>
                    <td style="font-size:12.5px">
                      {p.source === "manual" && (
                        <span class="chip chip--teal" data-cy="ts-punch-manual">
                          {t("ts.manual")}
                        </span>
                      )}
                      {p.reason && ` ${p.reason}`}
                      {lastEdit(p) && (() => {
                        const e = lastEdit(p)!;
                        const line = t("ts.editedBy", {
                          name: e.by.name ?? "—",
                          when: fmtWhen(e.at, lang),
                          reason: e.reason,
                        });
                        return (
                          <div
                            class="ts-edited"
                            style="margin-top:4px;font-size:12px;color:var(--fg-muted)"
                          >
                            <span
                              class="chip chip--amber"
                              data-cy="ts-punch-edited"
                              title={line}
                            >
                              {t("ts.edited")}
                            </span>{" "}
                            <span data-cy="ts-punch-edit-trail">{line}</span>
                          </div>
                        );
                      })()}
                      {p.voided && (
                        <div data-cy="ts-punch-voided">
                          {t("ts.voided")}: {p.voided.reason}
                        </div>
                      )}
                    </td>
                    <td
                      class="table__actions"
                      style="text-align:right;width:1%"
                    >
                      {!p.voided && voiding?.id !== p.id && (
                        <span style="display:inline-flex;flex-wrap:wrap;justify-content:flex-end;gap:6px">
                          {/* REQ-1247 — the punch edited, with a trail; a voided one is not editable */}
                          <button
                            type="button"
                            class="btn btn--ghost btn--sm"
                            data-cy="ts-edit"
                            disabled={busy}
                            onClick={() => openEdit([p], false)}
                          >
                            {t("ts.edit")}
                          </button>
                          <button
                            type="button"
                            class="btn btn--ghost btn--sm"
                            data-cy="ts-void"
                            disabled={busy}
                            onClick={() => setVoiding({ id: p.id, reason: "" })}
                          >
                            {t("ts.void")}
                          </button>
                        </span>
                      )}
                      {voiding?.id === p.id && (
                        <span style="display:inline-flex;gap:6px;align-items:center">
                          <input
                            type="text"
                            data-cy="ts-void-reason"
                            placeholder={t("ts.voidReason")}
                            value={voiding.reason}
                            maxLength={300}
                            onInput={(e) =>
                              setVoiding({
                                id: p.id,
                                reason:
                                  (e.currentTarget as HTMLInputElement).value,
                              })}
                          />
                          <button
                            type="button"
                            class="btn btn--danger btn--sm"
                            data-cy="ts-void-ok"
                            disabled={busy || !voiding.reason.trim()}
                            onClick={async () => {
                              const ok = await run(() =>
                                timeclockClient.void(
                                  p.id,
                                  voiding.reason.trim(),
                                )
                              );
                              if (ok) setVoiding(null);
                            }}
                          >
                            {t("ts.void")}
                          </button>
                          <button
                            type="button"
                            class="btn btn--ghost btn--sm"
                            data-cy="ts-void-cancel"
                            onClick={() => setVoiding(null)}
                          >
                            {t("ts.cancel")}
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>

      {/* REQ-1247 — Edit: one punch, or a shift's in and out; why it changed */}
      {editing && (
        <Backdrop class="modal-bg" onClose={() => setEditing(null)}>
          <form
            class="modal"
            noValidate
            onSubmit={submitEdit}
            data-cy="ts-edit-form"
          >
            <div class="modal__head">
              <h2>{t(editing.shift ? "ts.editShiftTitle" : "ts.editTitle")}</h2>
            </div>
            {editing.drafts.map((d) => (
              <fieldset
                key={d.id}
                data-cy="ts-edit-punch"
                data-id={d.id}
                style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin:0;display:flex;flex-direction:column;gap:10px;min-width:0"
              >
                <div class="row">
                  <label class="field">
                    {t("ts.worker")}
                    <select
                      data-cy="ts-edit-worker"
                      value={d.workerId}
                      onChange={(e) =>
                        patchDraft(d.id, {
                          workerId:
                            (e.currentTarget as HTMLSelectElement).value,
                        })}
                    >
                      {workers.map((w) => (
                        <option key={w.id} value={w.id}>{w.name}</option>
                      ))}
                    </select>
                  </label>
                  <label class="field">
                    {t("ts.type")}
                    <select
                      data-cy="ts-edit-type"
                      value={d.type}
                      onChange={(e) =>
                        patchDraft(d.id, {
                          type: (e.currentTarget as HTMLSelectElement).value ===
                              "out"
                            ? "out"
                            : "in",
                        })}
                    >
                      <option value="in">{t("ts.in")}</option>
                      <option value="out">{t("ts.out")}</option>
                    </select>
                  </label>
                </div>
                <label class="field">
                  {t("ts.time")}
                  <input
                    type="datetime-local"
                    data-cy="ts-edit-at"
                    value={d.at}
                    onInput={(e) =>
                      patchDraft(d.id, {
                        at: (e.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </label>
                <label class="field">
                  {t("ts.note")}
                  <input
                    type="text"
                    data-cy="ts-edit-note"
                    maxLength={300}
                    value={d.note}
                    onInput={(e) =>
                      patchDraft(d.id, {
                        note: (e.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </label>
              </fieldset>
            ))}
            <label class="field">
              {t("ts.editReason")}
              <input
                type="text"
                data-cy="ts-edit-reason"
                maxLength={300}
                required
                value={editing.reason}
                onInput={(e) =>
                  setEditing({
                    ...editing,
                    err: "",
                    reason: (e.currentTarget as HTMLInputElement).value,
                  })}
              />
            </label>
            {editing.err && (
              <p class="alert" data-cy="ts-edit-error">{editing.err}</p>
            )}
            <div class="modal__foot">
              <button
                type="button"
                class="btn--cancel"
                data-cy="ts-edit-cancel"
                onClick={() => setEditing(null)}
              >
                {t("ts.cancel")}
              </button>
              <button
                type="submit"
                class="btn--submit"
                data-cy="ts-edit-save"
                disabled={editing.saving}
              >
                {editing.saving ? t("field.common.loading") : t("common.save")}
              </button>
            </div>
          </form>
        </Backdrop>
      )}
    </div>
  );
}
