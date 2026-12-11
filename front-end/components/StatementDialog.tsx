/**
 * REQ-1214 — "Access to print account statements for their clients." The
 * customer page's Statement dialog: pick a period (This month, Last month,
 * This year, All time, or your own From/To), see the four totals the
 * statement will carry (opening balance, charges, payments, amount due), and
 * Print statement opens the PDF in a new tab, where the browser's own Print
 * button prints it. It opens on All time when something still owed was billed
 * before this year, otherwise on This year. A customer with no invoices gets
 * an empty state instead of a blank statement.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { type Lang, tFor } from "../lib/i18n.ts";
import Backdrop from "./Backdrop.tsx";
import {
  type CustomerStatement,
  customerWorkspaceClient,
} from "../clients/customer-workspace.ts";
import {
  defaultPreset,
  localToday,
  presetPeriod,
  STATEMENT_PRESETS,
  statementPdfUrl,
  type StatementPeriod,
  type StatementPreset,
} from "../lib/statement-period.ts";

interface Props {
  customerId: string;
  customerName: string;
  lang: Lang;
  onClose: () => void;
}

const money = (cents: number, lang: Lang) =>
  new Intl.NumberFormat(lang === "es" ? "es-US" : "en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);

type Load =
  /** while a new period loads, the last numbers stay on screen, dimmed */
  | { state: "loading"; s?: CustomerStatement }
  | { state: "failed" }
  | { state: "empty" }
  | { state: "ready"; s: CustomerStatement };

export default function StatementDialog(
  { customerId, customerName, lang, onClose }: Props,
) {
  const today = useRef(localToday()).current;
  const [preset, setPreset] = useState<StatementPreset | "custom" | null>(
    null,
  );
  const [period, setPeriod] = useState<StatementPeriod>({ to: today });
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const seq = useRef(0);

  async function fetchPeriod(p: StatementPeriod) {
    const mine = ++seq.current;
    setLoad((l) => ({
      state: "loading",
      s: l.state === "ready" || l.state === "loading" ? l.s : undefined,
    }));
    try {
      const s = await customerWorkspaceClient.statement(customerId, p);
      if (mine === seq.current) setLoad({ state: "ready", s });
    } catch {
      if (mine === seq.current) setLoad({ state: "failed" });
    }
  }

  // open: all time first — it says whether there is anything at all and how old the open balance is
  useEffect(() => {
    const mine = ++seq.current;
    (async () => {
      try {
        const all = await customerWorkspaceClient.statement(customerId, {
          to: today,
        });
        if (mine !== seq.current) return;
        if (!all.everInvoiced) return setLoad({ state: "empty" });
        const pick = defaultPreset(all.oldestOpenDate, today);
        setPreset(pick);
        if (pick === "allTime") return setLoad({ state: "ready", s: all });
        const p = presetPeriod(pick, today);
        setPeriod(p);
        await fetchPeriod(p);
      } catch {
        if (mine === seq.current) setLoad({ state: "failed" });
      }
    })();
  }, [customerId]);

  function pickPreset(p: StatementPreset) {
    const next = presetPeriod(p, today);
    setPreset(p);
    setPeriod(next);
    void fetchPeriod(next);
  }

  function setDate(which: "from" | "to", value: string) {
    const next: StatementPeriod = { ...period, [which]: value || undefined };
    if (!next.to) next.to = today;
    // All time's start, once the user edits the end, becomes the start on screen
    if (which === "to" && !period.from && load.state === "ready") {
      next.from = load.s.from;
    }
    setPreset("custom");
    setPeriod(next);
    if (!next.from || next.from <= next.to) void fetchPeriod(next);
  }

  const badPeriod = !!period.from && period.from > period.to;
  const ready = load.state === "ready" && !badPeriod;
  const shown =
    !badPeriod && (load.state === "ready" || load.state === "loading")
      ? load.s
      : undefined;
  const shownFrom = period.from ??
    (load.state === "ready" ? load.s.from : "");
  const pdfUrl = ready
    ? statementPdfUrl(customerId, { from: load.s.from, to: load.s.to })
    : undefined;

  const total = (key: string, cy: string, cents: number | undefined) => (
    <div class={`cws-stmt__total cws-stmt__total--${cy}`}>
      <span class="cws-stmt__lbl">{tFor(lang, key)}</span>
      <span class="cws-stmt__val" data-cy={`stmt-${cy}`}>
        {cents === undefined ? "—" : money(cents, lang)}
      </span>
    </div>
  );

  return (
    <Backdrop onClose={onClose} class="cws-scrim">
      <section
        class="cws-sheet cws-stmt"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cws-stmt-title"
        data-cy="cws-statement-dialog"
        data-state={badPeriod ? "invalid" : load.state}
        data-period={load.state === "ready"
          ? `${load.s.from}..${load.s.to}`
          : ""}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="cws-stmt-title">{tFor(lang, "customerWs.stmt.title")}</h2>
        {load.state === "empty"
          ? (
            <p class="cws-stmt__empty" data-cy="stmt-empty">
              {tFor(lang, "customerWs.stmt.empty", { name: customerName })}
            </p>
          )
          : (
            <>
              <p class="cws-stmt__lead">
                {tFor(lang, "customerWs.stmt.lead", { name: customerName })}
              </p>
              <div
                class="cws-stmt__presets"
                role="group"
                aria-label={tFor(lang, "customerWs.stmt.presets")}
              >
                {STATEMENT_PRESETS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    class="cws-stmt__chip"
                    aria-pressed={preset === p}
                    data-cy={`stmt-preset-${p}`}
                    onClick={() => pickPreset(p)}
                  >
                    {tFor(lang, `customerWs.stmt.preset.${p}`)}
                  </button>
                ))}
              </div>
              <div class="cws-stmt__dates">
                <label class="cws-field">
                  {tFor(lang, "customerWs.stmt.from")}
                  <input
                    type="date"
                    data-cy="stmt-from"
                    value={shownFrom}
                    max={period.to}
                    onChange={(e) =>
                      setDate(
                        "from",
                        (e.currentTarget as HTMLInputElement).value,
                      )}
                  />
                </label>
                <label class="cws-field">
                  {tFor(lang, "customerWs.stmt.to")}
                  <input
                    type="date"
                    data-cy="stmt-to"
                    value={period.to}
                    onChange={(e) =>
                      setDate(
                        "to",
                        (e.currentTarget as HTMLInputElement).value,
                      )}
                  />
                </label>
              </div>
              {badPeriod && (
                <p class="cws-stmt__err" role="alert" data-cy="stmt-bad-period">
                  {tFor(lang, "customerWs.stmt.badPeriod")}
                </p>
              )}
              {load.state === "failed" && (
                <p class="cws-stmt__err" role="alert">
                  {tFor(lang, "customerWs.stmt.failed")}
                </p>
              )}
              <div
                class="cws-stmt__totals"
                data-cy="stmt-totals"
                aria-busy={load.state === "loading"}
              >
                {total(
                  "customerWs.stmt.opening",
                  "opening",
                  shown?.openingCents,
                )}
                {total(
                  "customerWs.stmt.charges",
                  "charges",
                  shown?.chargesCents,
                )}
                {total(
                  "customerWs.stmt.payments",
                  "payments",
                  shown?.paymentsCents,
                )}
                {total(
                  "customerWs.stmt.due",
                  "due",
                  shown?.closingCents,
                )}
              </div>
              {ready && (
                <p class="cws-stmt__note">
                  {tFor(lang, "customerWs.stmt.lang", {
                    lang: tFor(lang, `customerWs.stmt.lang.${load.s.lang}`),
                  })}
                </p>
              )}
            </>
          )}
        <div class="cws-stmt__actions">
          <button
            type="button"
            class="cws-btn cws-btn--ghost"
            data-cy="stmt-cancel"
            onClick={onClose}
          >
            {tFor(lang, "customerWs.stmt.cancel")}
          </button>
          {load.state !== "empty" && (
            <a
              class="cws-btn cws-btn--primary"
              data-cy="stmt-print"
              href={pdfUrl}
              target="_blank"
              rel="noopener"
              aria-disabled={!pdfUrl}
              onClick={(e) => {
                if (!pdfUrl) e.preventDefault();
              }}
            >
              {tFor(lang, "customerWs.stmt.print")}
            </a>
          )}
        </div>
      </section>
    </Backdrop>
  );
}
