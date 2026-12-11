/**
 * REQ-143 — /field/batches: the office pulls the completed, un-invoiced tasks of
 * a date range into one DRAFT invoice per customer (REQ-142), reviews the
 * drafts as cards, ticks the ones to send, and sends. Earlier batches are listed
 * below. Invoices themselves are the existing feature (REQ-137) — a card only
 * links to that invoice (REQ-162); since REQ-790 the link opens the
 * customer-facing page /i/<id> in a new tab — what the customer would see —
 * never the invoices list. Nothing else is edited here: REQ-810 lets a DRAFT
 * leave the batch ("Remove from batch", confirmed inline in its card) and a
 * draft's line leave its invoice (the line's ×) — each frees its tasks, and the
 * page updates in place from the batch the server answers. REQ-1237 deletes
 * the whole open batch; REQ-1260 puts the same Delete batch on every row of
 * "Earlier batches", so an earlier batch is deleted without opening it first.
 *
 * REQ-1249 — a DRAFT's line shows "Edit": its description and price, saved in
 * place (the totals follow). A sent invoice stays read-only here, and its "Open
 * invoice" goes to the owner's own invoice in its edit form, not /i/<id>.
 *
 * Ported from a2z/web/lotes.html (minus the demo driver and the inline line
 * editor, which belongs to the invoices page).
 */
import { Fragment } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
  type BatchInvoice,
  type BatchView,
  fieldClient,
  type PullSummary,
} from "../clients/field.ts";
import FieldHead from "../components/FieldHead.tsx";
import { ApiError } from "../lib/api.ts";
import { customerFixHref } from "../lib/customer-card-edit.ts";
import { I, ICN } from "../lib/dash-icons.tsx";
import { fmtMoneyExact, shiftIso, todayIso } from "../lib/field.ts";
import {
  batchCounts,
  batchDeleteAsk,
  batchDeletedFlash,
  defaultBatchChecks,
  describeSend,
  lineKey,
  openAfterDelete,
  pluralParens,
  replaceBatch,
  type SendFailureLine,
} from "../lib/field-batches.ts";
import { langSignal, t, tn, type Vars } from "../lib/i18n.ts";
import {
  batchInvoiceHref,
  type LineEditForm,
  lineEditForm,
  lineEditPayload,
  lineEditProblem,
} from "../lib/field-batch-line-edit.ts"; // REQ-1249
import type { FieldBatchesSeed } from "../lib/field-ssr.ts";

/** "{n} invoice(s)" → "1 invoice" / "3 invoices" (the lang files carry the "(s)") */
function tp(key: string, vars: Vars): string {
  return pluralParens(t(key, vars), Number(vars.n));
}

const KNOWN_STATUS = new Set([
  "draft",
  "sent",
  "paid",
  "void",
  "claimed",
  "scheduled",
]);

function statusLabel(status: string): string {
  return KNOWN_STATUS.has(status) ? t(`field.lt.status.${status}`) : status;
}

function statusChip(status: string): string {
  if (status === "paid") return "chip chip--green";
  if (status === "sent") return "chip chip--teal";
  if (status === "void") return "chip chip--muted";
  return "chip";
}

/** "Oct 12, 2026" / "12 oct 2026" */
function fmtD(iso: string, lang: "en" | "es"): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString(lang === "es" ? "es-MX" : "en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const b = e.body as { error?: string; message?: string } | null;
    if (b && typeof b === "object") {
      if (typeof b.error === "string" && b.error) return b.error;
      if (typeof b.message === "string" && b.message) return b.message;
    }
  }
  return t("field.common.error");
}

const batchTotal = (b: BatchView) =>
  b.invoices.filter((i) => i.status !== "void").reduce(
    (s, i) => s + i.amount,
    0,
  );

/** the past batches as listed: only those with invoices, newest first */
const pastBatches = (all: BatchView[]) =>
  all.filter((b) => b.invoices.length > 0)
    .sort((a, b) => b.from.localeCompare(a.from));

/** REQ-1249 — the open Edit form of one draft line */
interface LineEdit {
  invoiceId: string;
  index: number;
  form: LineEditForm;
  bad: "text" | "price" | null;
  err: string | null;
  busy: boolean;
}

/** REQ-730 (demo c2-p13-p) — `seed`: the batches read by the route on the SSR side; the first HTML carries them, not "Loading…" */
export default function FieldBatchesPage(
  { seed }: { seed?: FieldBatchesSeed | null } = {},
) {
  const lang = langSignal.value;
  const seeded = seed ? pastBatches(seed.batches) : null;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [batches, setBatches] = useState<BatchView[]>(seeded ?? []);
  const [current, setCurrent] = useState<BatchView | null>(
    seeded?.[0] ?? null,
  );
  const [summary, setSummary] = useState<PullSummary | null>(null);
  const [flash, setFlash] = useState("");
  const [error, setError] = useState<string | null>(null);
  // REQ-401: a send's failures, each with its fix (demo M30)
  const [failures, setFailures] = useState<SendFailureLine[]>([]);
  /** a send refused with 409 because of a $0 line — offer "Send anyway" */
  const [zeroBlocked, setZeroBlocked] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(() =>
    defaultBatchChecks(seeded?.[0] ?? null, new Set())
  );
  const [busy, setBusy] = useState<"pull" | "send" | null>(null);
  // REQ-810: the card whose removal is running ("<invoiceId>" or "<invoiceId>:<line>"), its inline ask, its error
  const [removing, setRemoving] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  // REQ-1237: Delete batch — asked first, then busy. REQ-1260: asked for ANY
  // batch, where the control was pressed — on the open batch ("open") or on
  // its row of the list ("row"); `deleting` is the batch being deleted.
  const [askDelete, setAskDelete] = useState<
    { id: string; at: "open" | "row" } | null
  >(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  // REQ-1260: what a delete from the list did (or why it was refused), said in the list
  const [pastFlash, setPastFlash] = useState("");
  const [pastError, setPastError] = useState<string | null>(null);
  const [cardError, setCardError] = useState<
    { id: string; text: string } | null
  >(
    null,
  );
  const [loading, setLoading] = useState(!seed);
  // REQ-1249 — the draft line whose Edit form is open
  const [lineEdit, setLineEdit] = useState<LineEdit | null>(null);

  // Default range: the last two weeks. Resolved in an effect — the browser's
  // day, not the server's.
  useEffect(() => {
    const today = todayIso();
    setFrom(shiftIso(today, -14));
    setTo(today);
  }, []);

  async function load(keepId?: string): Promise<BatchView[]> {
    const rows = pastBatches(await fieldClient.batches());
    setBatches(rows);
    if (keepId) {
      const found = rows.find((b) => b.id === keepId);
      if (found) setCurrent(found);
    }
    return rows;
  }

  useEffect(() => {
    if (seed) return; // REQ-730 — seeded on the server: no client fetch on mount
    load()
      .then((rows) => {
        const first = rows[0] ?? null;
        setCurrent((c) => c ?? first);
        // REQ-608 (demo m47): a reload ticks the drafts, as the pull did
        setChecked((c) => defaultBatchChecks(first, c));
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
  }, []);

  async function pull() {
    if (busy || !from || !to) return;
    setBusy("pull");
    setPastFlash("");
    setError(null);
    setFailures([]);
    setZeroBlocked(false);
    try {
      const r = await fieldClient.pull(from, to);
      setSummary(r.summary);
      if (r.invoices.length) {
        setFlash(
          tp("field.lt.pulled", {
            n: r.invoices.length,
            lines: r.invoices.reduce(
              (s, i) => s + (i.lineItems?.length ?? 0),
              0,
            ),
          }),
        );
        setChecked(
          new Set(
            r.invoices.filter((i) => i.status === "draft").map((i) => i.id),
          ),
        );
        setCurrent(r);
        await load(r.id);
      } else {
        setFlash(t("field.lt.nothing"));
        setChecked(new Set());
        await load();
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function send(allowZero: boolean) {
    if (busy || !current || checked.size === 0) return;
    setBusy("send");
    setPastFlash("");
    setError(null);
    setFailures([]);
    try {
      const r = await fieldClient.send(current.id, [...checked], allowZero);
      setZeroBlocked(false);
      // REQ-401 (demo M30): "each client got theirs" only when something went out
      const told = describeSend(r, current.invoices, t);
      setFlash(told.flash);
      setFailures(told.failures);
      setChecked(new Set());
      setCurrent(r.batch);
      await load(r.batch.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setZeroBlocked(true);
        setError(`${errorMessage(e)} — ${t("field.lt.zeroConfirm")}`);
      } else {
        setError(errorMessage(e));
      }
    } finally {
      setBusy(null);
    }
  }

  /** REQ-810: the batch as the server now has it — the open batch, the list (a batch left empty drops off it), the ticks */
  function applyBatch(b: BatchView) {
    setCurrent(b);
    setBatches((all) => pastBatches(replaceBatch(all, b)));
    setChecked((prev) =>
      new Set([...prev].filter((id) => b.invoiceIds.includes(id)))
    );
    setZeroBlocked(false);
  }

  /** REQ-810: a refused removal — said in the card; a stale row shows the invoice as it is now */
  function removalFailed(invoiceId: string, e: unknown) {
    const body = e instanceof ApiError
      ? e.body as
        | { code?: string; detail?: { invoice?: BatchInvoice } }
        | null
      : null;
    const fresh = body?.detail?.invoice;
    if (fresh && current) {
      applyBatch({
        ...current,
        invoices: current.invoices.map((i) => i.id === fresh.id ? fresh : i),
      });
    }
    const text = body?.code === "stale_line"
      ? t("field.lt.stale")
      : body?.code === "not_draft"
      ? t("field.lt.notDraft")
      : errorMessage(e);
    setCardError({ id: invoiceId, text });
  }

  async function removeInvoice(inv: BatchInvoice) {
    if (!current || removing) return;
    setRemoving(inv.id);
    setCardError(null);
    setError(null);
    try {
      const b = await fieldClient.removeInvoice(current.id, inv.id);
      setAsking(null);
      applyBatch(b);
      setFlash(t("field.lt.removed"));
    } catch (e) {
      removalFailed(inv.id, e);
    } finally {
      setRemoving(null);
    }
  }

  /** the open batch after batch `id` left the list — REQ-1260: it stays as it was unless it was the one deleted */
  function reopenAfter(rows: BatchView[], id: string) {
    const next = openAfterDelete(rows, current, id);
    setAskDelete(null);
    setCurrent(next.open);
    if (!next.moved) return;
    setSummary(null);
    setFailures([]);
    setZeroBlocked(false);
    setAsking(null);
    setCardError(null);
    setChecked(defaultBatchChecks(next.open, new Set()));
  }

  /** REQ-1237: delete a batch — its drafts go (their visits can be billed
   *  again), invoices already sent stay in Invoices. REQ-1260: ANY batch, by
   *  its id — the open one from its own button ("open"), or any batch from
   *  its row of the list ("row"); what happened is said where it was asked */
  async function deleteBatch(b: BatchView, at: "open" | "row") {
    if (deleting) return;
    setDeleting(b.id);
    setError(null);
    setPastError(null);
    try {
      const r = await fieldClient.deleteBatch(b.id);
      reopenAfter(await load(), b.id);
      const told = batchDeletedFlash(r, t);
      setFlash(at === "open" ? told : "");
      setPastFlash(at === "row" ? told : "");
    } catch (e) {
      if (at === "row") setPastError(errorMessage(e));
      else setError(errorMessage(e));
      // already deleted somewhere else: it leaves this page too
      if (e instanceof ApiError && e.status === 404) {
        const rows = await load().catch(() => null);
        if (rows) reopenAfter(rows, b.id);
      }
    } finally {
      setDeleting(null);
    }
  }

  /** REQ-1260: ask before deleting batch `b`, where its control was pressed */
  function askToDelete(b: BatchView, at: "open" | "row") {
    setAskDelete({ id: b.id, at });
    setFlash("");
    setPastFlash("");
    setPastError(null);
  }

  async function removeLine(inv: BatchInvoice, index: number) {
    const line = inv.lineItems?.[index];
    if (!current || removing || !line) return;
    setRemoving(`${inv.id}:${index}`);
    setCardError(null);
    setError(null);
    try {
      const b = await fieldClient.removeLine(
        current.id,
        inv.id,
        index,
        lineKey(line),
      );
      applyBatch(b);
      setFlash(
        b.invoiceIds.includes(inv.id)
          ? t("field.lt.lineRemoved")
          : t("field.lt.removed"),
      );
    } catch (e) {
      removalFailed(inv.id, e);
    } finally {
      setRemoving(null);
    }
  }

  /** REQ-1249 — save the open line's description and price; the batch answered replaces the page's */
  async function saveLine(inv: BatchInvoice) {
    const ed = lineEdit;
    const line = ed ? inv.lineItems?.[ed.index] : undefined;
    if (!current || !ed || ed.invoiceId !== inv.id || !line || ed.busy) return;
    const problem = lineEditProblem(ed.form);
    if (problem) {
      setLineEdit({ ...ed, bad: problem.field, err: t(problem.key) });
      return;
    }
    setLineEdit({ ...ed, busy: true, err: null, bad: null });
    setCardError(null);
    setError(null);
    try {
      const b = await fieldClient.editLine(
        current.id,
        inv.id,
        ed.index,
        lineEditPayload(ed.form, line),
      );
      setLineEdit(null);
      applyBatch(b);
      setFlash(t("field.lt.lineSaved"));
    } catch (e) {
      const code = e instanceof ApiError
        ? (e.body as { code?: string } | null)?.code
        : undefined;
      if (code === "stale_line" || code === "not_draft") {
        setLineEdit(null);
        removalFailed(inv.id, e);
      } else {
        setLineEdit((f) => f && { ...f, busy: false, err: errorMessage(e) });
      }
    }
  }

  function openBatch(b: BatchView) {
    if (deleting) return;
    setLineEdit(null);
    setCurrent(b);
    setSummary(null);
    setFlash("");
    setError(null);
    setFailures([]);
    setZeroBlocked(false);
    setAsking(null);
    setAskDelete(null);
    setPastFlash("");
    setPastError(null);
    setCardError(null);
    setChecked(defaultBatchChecks(b, new Set())); // REQ-608 — its drafts, ticked
  }

  function toggle(id: string, on: boolean) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    setZeroBlocked(false);
  }

  const drafts = current
    ? current.invoices.filter((i) => i.status === "draft")
    : [];
  const allChecked = drafts.length > 0 &&
    drafts.every((i) => checked.has(i.id));

  return (
    <>
      <FieldHead
        eyebrow={t("field.lt.eyebrow")}
        title={t("field.lt.title")}
        sub={t("field.lt.sub")}
      />

      <div class="panel">
        <div class="row">
          <label class="field">
            {t("field.lt.from")}
            <input
              type="date"
              data-cy="lt-from"
              value={from}
              onInput={(e) => setFrom((e.target as HTMLInputElement).value)}
            />
          </label>
          <label class="field">
            {t("field.lt.to")}
            <input
              type="date"
              data-cy="lt-to"
              value={to}
              onInput={(e) => setTo((e.target as HTMLInputElement).value)}
            />
          </label>
          <button
            type="button"
            class="btn btn--pink"
            data-cy="lt-pull"
            disabled={busy !== null || !from || !to}
            onClick={pull}
          >
            <I d={ICN.batch} size={14} />
            {busy === "pull" ? t("field.common.loading") : t("field.lt.pull")}
          </button>
        </div>
        {flash && (
          <div
            class="chip chip--green"
            data-cy="lt-flash"
            style="margin-top:12px"
          >
            {flash}
          </div>
        )}
        {summary && (
          <div class="hint" data-cy="lt-summary" style="margin-top:8px">
            {t("field.lt.summary", {
              pullable: summary.pullable,
              skipped: summary.skipped,
              deferred: summary.deferred,
              open: summary.open,
              already: summary.alreadyInvoiced,
            })}
            {summary.zeroPriced > 0 && (
              <>
                {" · "}
                <span class="chip chip--pink">
                  {t("field.lt.zero", { n: summary.zeroPriced })}
                </span>
              </>
            )}
          </div>
        )}
        {error && <p class="alert">{error}</p>}
        {failures.map((f, i) => (
          <p class="alert" data-cy="lt-send-failure" key={i}>
            {f.text}
            {f.fix && (
              <>
                {" "}
                {/* REQ-600 (cycle 4, M5): straight to that customer's card */}
                <a
                  class="link"
                  href={customerFixHref(f.customerId)}
                  data-cy="lt-send-fix"
                >
                  {f.fix}
                </a>
              </>
            )}
          </p>
        ))}
      </div>

      {current && (
        <div class="panel" data-cy="lt-open-batch" data-id={current.id}>
          {/* REQ-1237: on a phone the row wraps — Select all and Send ran past the edge */}
          <h3 class="panel__title panel__title--wrap">
            {t("field.lt.batch")} {fmtD(current.from, lang)} →{" "}
            {fmtD(current.to, lang)}{" "}
            <span class="count" data-cy="lt-count">
              {tp("field.lt.invoices", { n: current.invoices.length })}
            </span>
            <span style="flex:1"></span>
            {drafts.length > 0 && (
              <>
                <label style="font-size:13px;font-weight:600;display:flex;gap:6px;align-items:center">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    onChange={(e) => {
                      const on = (e.target as HTMLInputElement).checked;
                      setChecked(
                        new Set(
                          on
                            ? drafts.map((i) => i.id)
                            : [],
                        ),
                      );
                      setZeroBlocked(false);
                    }}
                  />
                  {t("field.lt.selectAll")}
                </label>
                <button
                  type="button"
                  class="btn btn--green btn--sm"
                  data-cy="lt-send"
                  disabled={busy !== null || checked.size === 0}
                  onClick={() => send(false)}
                >
                  <I d={ICN.send} size={13} />
                  {t("field.lt.send")}
                </button>
                {zeroBlocked && (
                  <button
                    type="button"
                    class="btn btn--pink btn--sm"
                    data-cy="lt-send-zero"
                    disabled={busy !== null || checked.size === 0}
                    onClick={() => send(true)}
                  >
                    <I d={ICN.send} size={13} />
                    {t("field.lt.sendAnyway")}
                  </button>
                )}
              </>
            )}
          </h3>
          <div class="hint" style="margin-bottom:10px">
            {t("field.lt.noteHint")} ·{" "}
            <b data-cy="lt-batch-total">
              {t("field.lt.total")}: {fmtMoneyExact(batchTotal(current))}
            </b>
          </div>
          {/* REQ-1237: the whole batch can be deleted — the question says what goes and what stays */}
          <div class="lt-delete">
            {askDelete?.at === "open" && askDelete.id === current.id
              ? (
                <span class="inv__ask" data-cy="lt-delete-ask" role="alert">
                  <span>{batchDeleteAsk(current.invoices, t)}</span>
                  <button
                    type="button"
                    class="btn btn--danger btn--sm"
                    data-cy="lt-delete-confirm"
                    aria-busy={deleting === current.id}
                    disabled={deleting !== null}
                    onClick={() => deleteBatch(current, "open")}
                  >
                    {deleting === current.id
                      ? t("field.common.loading")
                      : t("field.lt.deleteYes")}
                  </button>
                  <button
                    type="button"
                    class="btn btn--ghost btn--sm"
                    data-cy="lt-delete-cancel"
                    disabled={deleting !== null}
                    onClick={() =>
                      setAskDelete(null)}
                  >
                    {t("field.common.cancel")}
                  </button>
                </span>
              )
              : (
                <button
                  type="button"
                  class="btn btn--ghost btn--sm inv__remove"
                  data-cy="lt-delete"
                  disabled={busy !== null || removing !== null ||
                    deleting !== null}
                  onClick={() => askToDelete(current, "open")}
                >
                  <I d={ICN.trash} size={12} /> {t("field.lt.deleteBatch")}
                </button>
              )}
          </div>
          {current.invoices.length === 0 && (
            <div class="hint" data-cy="lt-empty">
              {t("field.lt.emptyBatch")}
            </div>
          )}
          {current.invoices.map((inv) => (
            <InvoiceCard
              key={inv.id}
              inv={inv}
              checked={checked.has(inv.id)}
              onToggle={(on) => toggle(inv.id, on)}
              removing={removing}
              asking={asking === inv.id}
              error={cardError?.id === inv.id ? cardError.text : null}
              onAsk={(on) => {
                setAsking(on ? inv.id : null);
                setCardError(null);
              }}
              onRemove={() => removeInvoice(inv)}
              onRemoveLine={(i) => removeLine(inv, i)}
              lineEdit={lineEdit?.invoiceId === inv.id ? lineEdit : null}
              onEditLine={(i) => {
                const l = inv.lineItems?.[i];
                if (!l) return;
                setCardError(null);
                setLineEdit({
                  invoiceId: inv.id,
                  index: i,
                  form: lineEditForm(l),
                  bad: null,
                  err: null,
                  busy: false,
                });
              }}
              onLineChange={(p) =>
                setLineEdit((f) =>
                  f && { ...f, form: { ...f.form, ...p }, bad: null, err: null }
                )}
              onLineSave={() => saveLine(inv)}
              onLineCancel={() => setLineEdit(null)}
            />
          ))}
        </div>
      )}

      <div class="panel">
        <h3 class="panel__title">{t("field.lt.past")}</h3>
        {/* REQ-1260: what a delete from the list did, said in the list */}
        {pastFlash && (
          <div
            class="chip chip--green lt-past__note"
            data-cy="lt-past-flash"
            role="status"
          >
            {pastFlash}
          </div>
        )}
        {pastError && (
          <p class="alert" data-cy="lt-past-error" role="alert">{pastError}</p>
        )}
        {loading
          ? <div class="hint">{t("field.common.loading")}</div>
          : batches.length
          ? (
            <table class="table lt-past">
              <tbody>
                {batches.map((b) => (
                  <Fragment key={b.id}>
                    <tr
                      class={`lt-past__row${
                        askDelete?.at === "row" && askDelete.id === b.id
                          ? " lt-past__row--asking"
                          : ""
                      }`}
                      data-cy="lt-past"
                      data-id={b.id}
                      style={`cursor:pointer${
                        current?.id === b.id ? ";font-weight:700" : ""
                      }`}
                      onClick={() => openBatch(b)}
                    >
                      <td>{fmtD(b.from, lang)} → {fmtD(b.to, lang)}</td>
                      <td>
                        {batchCounts(b.invoices, tn)}
                      </td>
                      <td class="money">{fmtMoneyExact(batchTotal(b))}</td>
                      {/* REQ-1260: every batch is deleted from its own row — the press never opens the row */}
                      <td class="lt-past__del">
                        <button
                          type="button"
                          class="btn btn--ghost btn--sm inv__remove"
                          data-cy="lt-past-delete"
                          aria-label={t("field.lt.deleteBatch")}
                          title={t("field.lt.deleteBatch")}
                          disabled={busy !== null || removing !== null ||
                            deleting !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            askToDelete(b, "row");
                          }}
                        >
                          <I d={ICN.trash} size={12} />
                          <span class="lt-past__del-word">
                            {t("field.lt.deleteBatch")}
                          </span>
                        </button>
                      </td>
                    </tr>
                    {askDelete?.at === "row" && askDelete.id === b.id && (
                      <tr class="lt-past__ask">
                        <td colSpan={4}>
                          <span
                            class="inv__ask"
                            data-cy="lt-past-delete-ask"
                            role="alert"
                          >
                            <span>{batchDeleteAsk(b.invoices, t)}</span>
                            <button
                              type="button"
                              class="btn btn--danger btn--sm"
                              data-cy="lt-past-delete-confirm"
                              aria-busy={deleting === b.id}
                              disabled={deleting !== null}
                              onClick={() => deleteBatch(b, "row")}
                            >
                              {deleting === b.id
                                ? t("field.common.loading")
                                : t("field.lt.deleteYes")}
                            </button>
                            <button
                              type="button"
                              class="btn btn--ghost btn--sm"
                              data-cy="lt-past-delete-cancel"
                              disabled={deleting !== null}
                              onClick={() => setAskDelete(null)}
                            >
                              {t("field.common.cancel")}
                            </button>
                          </span>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          )
          : <div class="hint">{t("field.lt.noPast")}</div>}
      </div>
    </>
  );
}

function InvoiceCard(
  {
    inv,
    checked,
    onToggle,
    removing,
    asking,
    error,
    onAsk,
    onRemove,
    onRemoveLine,
    lineEdit,
    onEditLine,
    onLineChange,
    onLineSave,
    onLineCancel,
  }: {
    inv: BatchInvoice;
    checked: boolean;
    onToggle: (on: boolean) => void;
    /** REQ-810: the removal running on the page ("<invoiceId>" or "<invoiceId>:<line>"), if any */
    removing: string | null;
    asking: boolean;
    error: string | null;
    onAsk: (on: boolean) => void;
    onRemove: () => void;
    onRemoveLine: (index: number) => void;
    /** REQ-1249: this card's open line form, if any, and its handlers */
    lineEdit: LineEdit | null;
    onEditLine: (index: number) => void;
    onLineChange: (p: Partial<LineEditForm>) => void;
    onLineSave: () => void;
    onLineCancel: () => void;
  },
) {
  const draft = inv.status === "draft";
  const lines = inv.lineItems ?? [];

  return (
    <div
      class={`inv${draft ? "" : " inv--sent"}`}
      data-cy="lt-invoice"
      data-id={inv.id}
    >
      <div class="inv__head">
        {draft && (
          <input
            type="checkbox"
            data-cy="lt-check"
            checked={checked}
            onChange={(e) => onToggle((e.target as HTMLInputElement).checked)}
          />
        )}
        <span class="inv__client">{inv.customerName}</span>
        <span class={statusChip(inv.status)}>{statusLabel(inv.status)}</span>
        {draft && inv.zeroLines > 0 && (
          <span class="chip chip--pink">
            {t("field.lt.zero", { n: inv.zeroLines })}
          </span>
        )}
        <span class="inv__total" data-cy="lt-inv-total">
          {fmtMoneyExact(inv.amount)}
        </span>
      </div>
      <div class="inv__line">
        {lines.map((l, i) => {
          const open = draft && lineEdit?.index === i ? lineEdit : null;
          return (
            <div
              key={`${i}:${l.taskId ?? l.description}`}
              class={`inv__row${open ? " inv__row--edit" : ""}`}
              data-cy="lt-line"
            >
              {open
                ? (
                  /* REQ-1249 — the line's words and price, saved in place */
                  <form
                    class="lt-line-form"
                    data-cy="lt-line-form"
                    noValidate
                    onSubmit={(e) => {
                      e.preventDefault();
                      onLineSave();
                    }}
                  >
                    <span class="hint">{l.description}</span>
                    <span class="lt-line-form__boxes">
                      <label class="field lt-line-form__text">
                        <span>{t("field.lt.lineText")}</span>
                        <input
                          type="text"
                          data-cy="lt-line-text"
                          aria-invalid={open.bad === "text" || undefined}
                          value={open.form.text}
                          onInput={(e) =>
                            onLineChange({
                              text: (e.currentTarget as HTMLInputElement).value,
                            })}
                        />
                      </label>
                      <label class="field lt-line-form__price">
                        <span>{t("field.lt.linePrice")}</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          inputMode="decimal"
                          data-cy="lt-line-price"
                          aria-invalid={open.bad === "price" || undefined}
                          value={open.form.price}
                          onInput={(e) =>
                            onLineChange({
                              price:
                                (e.currentTarget as HTMLInputElement).value,
                            })}
                        />
                      </label>
                    </span>
                    {open.err && (
                      <p
                        class="alert"
                        role="alert"
                        data-cy="lt-line-error"
                        style="margin:0"
                      >
                        {open.err}
                      </p>
                    )}
                    <span class="tk-edit__actions">
                      <button
                        type="submit"
                        class="btn btn--green btn--sm"
                        data-cy="lt-line-save"
                        aria-busy={open.busy}
                        disabled={open.busy}
                      >
                        {open.busy
                          ? t("field.common.loading")
                          : t("field.common.save")}
                      </button>
                      <button
                        type="button"
                        class="btn btn--sm edit-cancel"
                        data-cy="lt-line-cancel"
                        disabled={open.busy}
                        onClick={onLineCancel}
                      >
                        {t("field.common.cancel")}
                      </button>
                    </span>
                  </form>
                )
                : (
                  <>
                    <span>{l.description} — {fmtMoneyExact(l.price)}</span>
                    {draft && (
                      <span class="inv__row-actions">
                        <button
                          type="button"
                          class="btn btn--ghost btn--sm"
                          data-cy="lt-line-edit"
                          aria-label={t("field.lt.editLineLabel")}
                          title={t("field.lt.editLineLabel")}
                          disabled={removing !== null || !!lineEdit?.busy}
                          onClick={() => onEditLine(i)}
                        >
                          <I d={ICN.pencil} size={12} />{" "}
                          {t("field.lt.editLine")}
                        </button>
                        <button
                          type="button"
                          class="inv__x"
                          data-cy="lt-line-remove"
                          aria-label={t("field.lt.removeLine")}
                          title={t("field.lt.removeLine")}
                          aria-busy={removing === `${inv.id}:${i}`}
                          disabled={removing !== null}
                          onClick={() => onRemoveLine(i)}
                        >
                          {removing === `${inv.id}:${i}`
                            ? (
                              <span class="inv__spin" aria-hidden="true">
                                …
                              </span>
                            )
                            : <I d={ICN.x} size={12} />}
                        </button>
                      </span>
                    )}
                  </>
                )}
            </div>
          );
        })}
        {/* REQ-1249 — a sent invoice is changed in Invoices, never here */}
        {!draft && (
          <span class="hint lt-readonly" data-cy="lt-sent-readonly">
            {t("field.lt.sentReadOnly")}
          </span>
        )}
        {/* REQ-790: a draft opens the customer's preview in a new tab; REQ-1249: a sent one, the owner's editable invoice */}
        <a
          href={batchInvoiceHref(inv)}
          {...(draft ? { target: "_blank", rel: "noopener noreferrer" } : {})}
          data-cy="lt-open"
          style="display:inline-flex;align-items:center;gap:6px;margin-top:8px;font-weight:700;color:var(--brand-teal)"
        >
          <I d={ICN.invoice} size={13} />
          {t("field.lt.openInvoice")}
        </a>
      </div>
      {draft && (
        <div class="inv__actions">
          {asking
            ? (
              <span class="inv__ask" data-cy="lt-remove-ask">
                <span>{t("field.lt.removeAsk")}</span>
                <button
                  type="button"
                  class="btn btn--danger btn--sm"
                  data-cy="lt-remove-confirm"
                  aria-busy={removing === inv.id}
                  disabled={removing !== null}
                  onClick={onRemove}
                >
                  {removing === inv.id
                    ? t("field.common.loading")
                    : t("field.lt.removeYes")}
                </button>
                <button
                  type="button"
                  class="btn btn--ghost btn--sm"
                  data-cy="lt-remove-cancel"
                  disabled={removing === inv.id}
                  onClick={() => onAsk(false)}
                >
                  {t("field.common.cancel")}
                </button>
              </span>
            )
            : (
              <button
                type="button"
                class="btn btn--ghost btn--sm inv__remove"
                data-cy="lt-remove"
                disabled={removing !== null}
                onClick={() => onAsk(true)}
              >
                <I d={ICN.trash} size={12} /> {t("field.lt.removeFromBatch")}
              </button>
            )}
        </div>
      )}
      {error && (
        <p class="alert" data-cy="lt-card-error" role="alert">{error}</p>
      )}
    </div>
  );
}
