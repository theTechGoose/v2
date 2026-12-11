/**
 * REQ-1230 — "add invoice activity, they want to know if their customer viewed their email
 * (invoice)". The owner's invoice detail lists what happened on the invoice, oldest first:
 * each email and text about it (sent, or not and why), when the customer opened its link and
 * how often, an open "says they paid", each payment — and "Not opened yet" while the customer
 * has it and never looked. Read from GET /api/invoices/:id/activity; re-read when the invoice's
 * state changes (`refreshKey`). Styles: static/quotes.css (.inv-activity).
 */
import { useEffect, useState } from "preact/hooks";
import { type Lang, tFor } from "../lib/i18n.ts";
import { fmtMoneyExact } from "../lib/format.ts";
import { activityPaymentEditable } from "../lib/activity-payment-edit.ts"; // REQ-1263
import {
  type ActivityEvent,
  isDayOnly,
} from "../../shared/documents/invoice-activity.ts";

/** PaymentMethod → the "paid <phrase>" words /invoices already uses */
const METHOD_KEY: Record<string, string> = {
  ach: "invoicesPage.method.ach",
  card: "invoicesPage.method.card",
  cash: "invoicesPage.method.cash",
  cashapp: "invoicesPage.method.cashApp",
  check: "invoicesPage.method.check",
  other: "invoicesPage.method.other",
  paypal: "invoicesPage.method.paypal",
  venmo: "invoicesPage.method.venmo",
  zelle: "invoicesPage.method.zelle",
};
/** an outbox reason code → the outbox page's own words for it */
const WHY_KEY: Record<string, string> = {
  invalid: "outbox.why.invalid",
  fictional: "outbox.why.fictional",
  notMobile: "outbox.why.notMobile",
  optedOut: "outbox.why.optedOut",
  other: "outbox.why.other",
};

/**
 * "Dec 10 · 2:14 PM" — or the day alone, "Dec 10", for a moment that has no time of day (REQ-1230
 * REVISION 2: a payment dated by hand; read as a timestamp it would be the evening before).
 */
function when(iso: string, lang: Lang): string {
  const locale = lang === "es" ? "es-MX" : "en-US";
  if (isDayOnly(iso)) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(locale, { month: "short", day: "numeric" });
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString(locale, { month: "short", day: "numeric" })} · ${
    d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
  }`;
}

function words(e: ActivityEvent, lang: Lang): { main: string; sub?: string } {
  const channel = e.channel === "text" ? "text" : "email";
  const money = {
    amount: fmtMoneyExact(e.amountCents ?? 0),
    method: tFor(lang, METHOD_KEY[e.method ?? ""] ?? METHOD_KEY.other),
  };
  switch (e.kind) {
    case "sent":
    case "reminder":
    case "receipt":
      return { main: tFor(lang, `invoiceActivity.${e.kind}.${channel}`, { to: e.to ?? "—" }) };
    case "not_sent": {
      const why = e.reasonCode === "missing"
        ? `outbox.why.missing.${channel}`
        : WHY_KEY[e.reasonCode ?? ""];
      return {
        main: tFor(lang, `invoiceActivity.notSent.${channel}`, { to: e.to ?? "—" }),
        ...(why ? { sub: tFor(lang, why) } : {}),
      };
    }
    case "opened":
      return {
        main: tFor(lang, "invoiceActivity.opened"),
        ...((e.count ?? 1) > 1 && e.lastAt
          ? {
            sub: tFor(lang, "invoiceActivity.openedMore", {
              count: String(e.count),
              when: when(e.lastAt, lang),
            }),
          }
          : {}),
      };
    case "not_opened":
      return {
        main: tFor(lang, "invoiceActivity.notOpened"),
        sub: tFor(lang, "invoiceActivity.notOpenedHint"),
      };
    case "claimed":
      return { main: tFor(lang, "invoiceActivity.claimed", money) };
    case "payment":
      return { main: tFor(lang, "invoiceActivity.payment", money) };
  }
}

/**
 * The rows themselves, oldest first — shared by the invoice detail and, since REQ-1242, the
 * customer's page (islands/CustomerWorkspace.tsx), which shows them under each of her invoices.
 */
export function ActivityRows(
  { events, lang, onEditPayment }: {
    events: ActivityEvent[];
    lang: Lang;
    /** REQ-1263: given, each payment's row shows Edit and hands its event over */
    onEditPayment?: (e: ActivityEvent) => void;
  },
) {
  return (
    <ol class="inv-activity__list">
      {events.map((e, i) => {
        const w = words(e, lang);
        return (
          <li
            key={`${e.kind}-${e.at ?? "now"}-${i}`}
            class={`inv-activity__row inv-activity__row--${e.kind}`}
            data-kind={e.kind}
          >
            <span class="inv-activity__dot" aria-hidden="true" />
            <span class="inv-activity__what">
              {w.main}
              {
                /* REQ-1263: a payment is edited from the invoice it sits on */
                onEditPayment && activityPaymentEditable(e) && (
                  <button
                    type="button"
                    class="inv-activity__edit"
                    data-cy="invoice-activity-payment-edit"
                    data-payment-id={e.paymentId}
                    aria-label={tFor(lang, "invoiceActivity.editPaymentAria")}
                    onClick={() => onEditPayment(e)}
                  >
                    {tFor(lang, "invoiceActivity.editPayment")}
                  </button>
                )
              }
              {w.sub && <span class="inv-activity__sub">{w.sub}</span>}
            </span>
            {e.at && (
              <time class="inv-activity__when" dateTime={e.at}>
                {when(e.at, lang)}
              </time>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function InvoiceActivity(
  { invoiceId, lang, refreshKey, onEditPayment }: {
    invoiceId: string;
    lang: Lang;
    /** changes when the invoice's state does: the list is read again */
    refreshKey?: string;
    /** REQ-1263: opens the payment's edit form */
    onEditPayment?: (e: ActivityEvent) => void;
  },
) {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/invoices/${encodeURIComponent(invoiceId)}/activity`, {
      credentials: "include",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (alive && b && Array.isArray(b.events)) setEvents(b.events);
      })
      .catch(() => {/* the detail works without its history */});
    return () => {
      alive = false;
    };
  }, [invoiceId, refreshKey]);
  if (!events || events.length === 0) return null;
  return (
    <div class="inv-activity" data-cy="invoice-activity">
      <div class="inv-activity__title">{tFor(lang, "invoiceActivity.title")}</div>
      <ActivityRows
        events={events}
        lang={lang}
        onEditPayment={onEditPayment}
      />
    </div>
  );
}
