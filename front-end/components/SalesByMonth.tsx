/**
 * REQ-1216 — /reports' "Sales by month". Client issue sheet, 2026-12-02:
 * "Reports, Alex wants to know how much he sold on November, automatically in
 * total."
 *
 * A highlighted month (its Sold total, the invoices issued, Collected) over a
 * twelve-row table of the picked year; a row click highlights that month, the
 * year chips switch years (only years with data). The picked month rides in
 * the URL (`?month=2026-11`). Rendered inside the ReportsPage island.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { type Lang, tFor } from "../lib/i18n.ts";
import { fmtMoneyExact } from "../lib/format.ts";
import {
  parseMonthParam,
  pickMonth,
  reportsClient,
  type SalesByMonth as Data,
  type SalesMonth,
} from "../clients/reports.ts";

const MONTH_KEYS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function monthName(lang: Lang, key: string): string {
  const i = Number(key.slice(5, 7)) - 1;
  return cap(tFor(lang, `date.month.${MONTH_KEYS[i] ?? "january"}`));
}

/** "Nov" / "Nov" — the narrow-screen label */
function monthShort(lang: Lang, key: string): string {
  return monthName(lang, key).slice(0, 3);
}

function writeUrlMonth(month: string) {
  if (typeof globalThis.history === "undefined") return;
  const url = new URL(globalThis.location.href);
  if (url.searchParams.get("month") === month) return;
  url.searchParams.set("month", month);
  globalThis.history.replaceState(null, "", url.pathname + url.search);
}

interface Props {
  lang: Lang;
  initialMonth?: string | null;
}

export default function SalesByMonth({ lang, initialMonth }: Props) {
  const [data, setData] = useState<Data | null>(null);
  const [picked, setPicked] = useState<string | null>(
    parseMonthParam(initialMonth),
  );
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const load = async (year: number | undefined, wanted: string | null) => {
    const mine = ++seq.current;
    try {
      const d = await reportsClient.salesByMonth(year);
      if (mine !== seq.current) return;
      const m = pickMonth(d, wanted);
      setData(d);
      setPicked(m);
      setFailed(false);
      if (d.years.length > 0) writeUrlMonth(m);
    } catch {
      if (mine === seq.current) setFailed(true);
    }
  };

  useEffect(() => {
    const fromUrl = parseMonthParam(
      new URL(globalThis.location.href).searchParams.get("month"),
    ) ?? parseMonthParam(initialMonth);
    load(fromUrl ? Number(fromUrl.slice(0, 4)) : undefined, fromUrl);
  }, []);

  const choose = (m: SalesMonth) => {
    setPicked(m.month);
    writeUrlMonth(m.month);
  };

  const head = (
    <div class="rp__head rs__head">
      <h2 class="rp__title">{tFor(lang, "reportsPage.sales.title")}</h2>
    </div>
  );

  if (failed) {
    return (
      <section class="rp__step rs" data-cy="sales-by-month">
        {head}
        <p role="alert" class="rp__err" data-cy="sales-error">
          {tFor(lang, "reportsPage.sales.error")}
        </p>
      </section>
    );
  }
  if (!data) {
    return (
      <section
        class="rp__step rs"
        data-cy="sales-by-month"
        aria-busy="true"
      >
        {head}
        <p class="rp__range" data-cy="sales-loading">
          {tFor(lang, "reportsPage.sales.loading")}
        </p>
      </section>
    );
  }
  if (data.years.length === 0) {
    return (
      <section class="rp__step rs" data-cy="sales-by-month">
        {head}
        <div class="rs__empty" data-cy="sales-empty">
          <div class="rs__empty-title">
            {tFor(lang, "reportsPage.sales.emptyTitle")}
          </div>
          <p>{tFor(lang, "reportsPage.sales.empty")}</p>
        </div>
      </section>
    );
  }

  const cur = data.months.find((m) => m.month === picked) ??
    data.months[data.months.length - 1];
  const countKey = cur.invoiceCount === 1
    ? "reportsPage.sales.invoiceCount.one"
    : "reportsPage.sales.invoiceCount.other";

  return (
    <section
      class="rp__step rs"
      data-cy="sales-by-month"
      data-month={cur.month}
    >
      {head}
      <p class="rs__lead">{tFor(lang, "reportsPage.sales.lead")}</p>

      <div class="rs__hero" data-cy="sales-hero" aria-live="polite">
        <h3 class="rs__month" data-cy="sales-month-name">
          {tFor(lang, "reportsPage.sales.monthYear", {
            month: monthName(lang, cur.month),
            year: cur.month.slice(0, 4),
          })}
        </h3>
        <div class="rs__figs">
          <div class="rs__fig rs__fig--sold">
            <div class="rs__fig-lbl">
              {tFor(lang, "reportsPage.sales.sold")}
            </div>
            <div class="rs__fig-val" data-cy="sales-sold">
              {fmtMoneyExact(cur.invoicedCents)}
            </div>
            <div class="rs__fig-sub" data-cy="sales-count">
              {tFor(lang, countKey, { n: cur.invoiceCount })}
            </div>
          </div>
          <div class="rs__fig rs__fig--coll">
            <div class="rs__fig-lbl">
              {tFor(lang, "reportsPage.sales.collected")}
            </div>
            <div class="rs__fig-val" data-cy="sales-collected">
              {fmtMoneyExact(cur.collectedCents)}
            </div>
            <div class="rs__fig-sub">
              {tFor(lang, "reportsPage.sales.collectedHint")}
            </div>
          </div>
        </div>
        <p class="rs__note">{tFor(lang, "reportsPage.sales.soldHint")}</p>
      </div>

      <div class="rs__bar">
        <span class="rs__bar-lbl" id="rs-year-lbl">
          {tFor(lang, "reportsPage.sales.yearLabel")}
        </span>
        <div class="rp__chips" role="group" aria-labelledby="rs-year-lbl">
          {data.years.map((y) => (
            <button
              key={y}
              type="button"
              data-cy={`sales-year-${y}`}
              aria-pressed={y === data.year}
              class={"rp__chip" + (y === data.year ? " rp__chip--on" : "")}
              onClick={() => {
                if (y !== data.year) load(y, null);
              }}
            >
              {y}
            </button>
          ))}
        </div>
      </div>

      <div class="rs__scroll">
        <table class="rs__table" data-cy="sales-table">
          <caption class="rs__cap">
            {tFor(lang, "reportsPage.sales.caption", { year: data.year })}
          </caption>
          <thead>
            <tr>
              <th scope="col">{tFor(lang, "reportsPage.sales.month")}</th>
              <th scope="col" class="rs__num">
                {tFor(lang, "reportsPage.sales.invoices")}
              </th>
              <th scope="col" class="rs__num">
                {tFor(lang, "reportsPage.sales.sold")}
              </th>
              <th scope="col" class="rs__num">
                {tFor(lang, "reportsPage.sales.collected")}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.months.map((m) => {
              const on = m.month === cur.month;
              const empty = m.invoiceCount === 0 && m.paymentCount === 0;
              return (
                <tr
                  key={m.month}
                  data-cy={`sales-row-${m.month}`}
                  class={"rs__row" + (on ? " rs__row--on" : "") +
                    (empty ? " rs__row--empty" : "")}
                  onClick={() => choose(m)}
                >
                  <th scope="row">
                    <button
                      type="button"
                      class="rs__pick"
                      aria-pressed={on}
                      onClick={(e) => {
                        e.stopPropagation();
                        choose(m);
                      }}
                    >
                      <span class="rs__mfull">{monthName(lang, m.month)}</span>
                      <span class="rs__mshort" aria-hidden="true">
                        {monthShort(lang, m.month)}
                      </span>
                    </button>
                  </th>
                  <td class="rs__num">{m.invoiceCount}</td>
                  <td class="rs__num">{fmtMoneyExact(m.invoicedCents)}</td>
                  <td class="rs__num">{fmtMoneyExact(m.collectedCents)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr data-cy="sales-total-row">
              <th scope="row">
                {tFor(lang, "reportsPage.sales.yearTotal", { year: data.year })}
              </th>
              <td class="rs__num">{data.totals.invoiceCount}</td>
              <td class="rs__num">
                {fmtMoneyExact(data.totals.invoicedCents)}
              </td>
              <td class="rs__num">
                {fmtMoneyExact(data.totals.collectedCents)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
