/**
 * Invoice card rules shared by islands/InvoicesPage.tsx (REQ-407, demo-loop
 * cycle 2 m30 / p13-f): the card's short date and which secondary actions
 * sit beside the stage CTA.
 */
import { type Lang, tFor } from "./i18n.ts";
import { cardFieldPatch } from "./customer-card-edit.ts";

export type CardStage =
  | "scheduled"
  | "overdue"
  | "out"
  | "claimed"
  | "drafting"
  | "paid"
  | "void"; // REQ-627: a voided invoice stays listed, as Cancelled

const SHORT_MONTH = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function monthLabel(idx: number, lang: Lang): string {
  return tFor(lang, `invoicesPage.month.${SHORT_MONTH[idx].toLowerCase()}`);
}

/** The card's short date: en "Nov 19" this year, "Jan 5, 2027" otherwise;
 *  es day-first "19 nov" / "5 ene 2027" (REQ-495, demo cycle 3 m17 — the
 *  same order as the receivables header's formatShortDate). */
export function cardDate(
  iso: string | undefined,
  now: Date,
  lang: Lang,
): string {
  if (!iso) return "—";
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  if (Number.isNaN(d.getTime())) return iso;
  const sameYear = d.getFullYear() === now.getFullYear();
  const month = monthLabel(d.getMonth(), lang);
  if (lang === "es") {
    return sameYear
      ? `${d.getDate()} ${month}`
      : `${d.getDate()} ${month} ${d.getFullYear()}`;
  }
  return sameYear
    ? `${month} ${d.getDate()}`
    : `${month} ${d.getDate()}, ${d.getFullYear()}`;
}

/**
 * REQ-018 lets the contractor say "Payment received" on anything still owed.
 * An out card's stage CTA already IS that (invoicesPage.cta.outReceived), so
 * only an overdue card — whose CTA is "Nudge" — carries the extra button
 * (m30: the out card read "Payment received / Open / Payment received").
 */
export function hasSecondaryPaymentReceived(stage: CardStage): boolean {
  return stage === "overdue";
}

/** "We'll remind you on Nov 26 to send it" (REQ-697 — nothing sends a
 *  scheduled invoice by itself) — the same short date as the due dates (p13-f). */
export function scheduledSubline(
  scheduledFor: string | undefined,
  now: Date,
  lang: Lang,
): string {
  return tFor(lang, "invoicesPage.subline.scheduled", {
    date: cardDate(scheduledFor, now, lang),
  });
}

/**
 * REQ-489 (demo-loop cycle 3, p8-pair1-d): where "Payment received" takes the
 * contractor. Already on /invoices → open the detail IN PLACE (the island
 * sets its openId and replaces the URL with this one, keeping the other
 * params); from any other page → navigate to the /invoices deep link
 * REQ-018 honours.
 */
export function paymentReceivedTarget(
  currentHref: string,
  invoiceId: string,
): { inPlace: boolean; url: string } {
  const here = new URL(currentHref);
  const onInvoices = here.pathname.replace(/\/+$/, "") === "/invoices";
  if (!onInvoices) {
    const q = new URLSearchParams({ open: invoiceId, pay: "1" });
    return { inPlace: false, url: `/invoices?${q}` };
  }
  here.searchParams.set("open", invoiceId);
  here.searchParams.set("pay", "1");
  here.searchParams.delete("edit"); // REQ-1244: one mode per link
  here.hash = "";
  return { inPlace: true, url: here.pathname + here.search };
}

/**
 * REQ-1244 (REQ-1243: "need to be able to edit any object in this
 * application"): where a card's Edit takes the owner — the same shape as
 * `paymentReceivedTarget`. On /invoices the detail opens IN PLACE in edit
 * mode; from any other page it is the /invoices deep link.
 */
export function invoiceEditTarget(
  currentHref: string,
  invoiceId: string,
): { inPlace: boolean; url: string } {
  const here = new URL(currentHref);
  const onInvoices = here.pathname.replace(/\/+$/, "") === "/invoices";
  if (!onInvoices) {
    const q = new URLSearchParams({ open: invoiceId, edit: "1" });
    return { inPlace: false, url: `/invoices?${q}` };
  }
  here.searchParams.delete("pay");
  here.searchParams.set("open", invoiceId);
  here.searchParams.set("edit", "1");
  here.hash = "";
  return { inPlace: true, url: here.pathname + here.search };
}

/**
 * REQ-1244: the mode the detail panel starts in, read from its link —
 * `pay=1` (REQ-018) wins over `edit=1`; a cancelled invoice is never edited.
 */
export function detailStartMode(
  search: string,
  voided: boolean,
): "pay" | "edit" | "none" {
  const q = new URLSearchParams(search);
  if (q.get("pay") === "1") return "pay";
  if (q.get("edit") === "1" && !voided) return "edit";
  return "none";
}

/** REQ-1244: every card carries Edit on its front, except a cancelled one. */
export function cardHasEdit(stage: CardStage): boolean {
  return stage !== "void";
}

/**
 * REQ-1244: bring the edit form on screen after a card's Edit opened the
 * detail (the panel renders above the hero; `.content` is the scroller on
 * desktop — the `revealPayForm` pattern). Returns false when not mounted.
 */
export function revealEditForm(root: ParentNode): boolean {
  const form = root.querySelector<HTMLElement>("[data-cy=invoice-edit-form]");
  if (!form) return false;
  form.scrollIntoView({ block: "start", behavior: "auto" });
  clearTopbar(form);
  form.querySelector<HTMLElement>("input, select, textarea")?.focus({
    preventScroll: true,
  });
  return true;
}

/**
 * REQ-477 (demo-loop cycle 3, M31): which cards carry the outlined
 * "Send a nudge" beside the stage CTA. A claimed card asks first (REQ-250);
 * an out card — sent, not yet overdue — sends straight away, so a contractor
 * can remind a client before the cadence's first rung. An overdue card's
 * stage CTA already IS the nudge, so it gets no second one.
 */
export function hasNudgeButton(stage: CardStage): boolean {
  return stage === "claimed" || stage === "out";
}

/** yyyy-mm-dd + n days (UTC calendar arithmetic) */
function addDaysIso(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** whole days from `a` to `b` (yyyy-mm-dd), or null when either is no date */
function daysBetween(a?: string, b?: string): number | null {
  if (!a || !b) return null;
  const from = Date.parse(a.slice(0, 10) + "T00:00:00Z");
  const to = Date.parse(b.slice(0, 10) + "T00:00:00Z");
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

/**
 * REQ-554 (demo-loop cycle 4, m52): "Send now" issues a scheduled invoice
 * TODAY, so its dates follow — issued today, due today + its days to pay.
 * Those are its `netDays` when on file, else the span its schedule had
 * (scheduledFor → dueDate: a milestone placeholder is due 7 days after its
 * slot). Never due before it is issued. With neither, only the issue date.
 */
export function sendNowDates(
  inv: { netDays?: number; scheduledFor?: string; dueDate?: string },
  todayIso: string,
): { issuedDate: string; dueDate?: string } {
  const span = typeof inv.netDays === "number"
    ? inv.netDays
    : daysBetween(inv.scheduledFor, inv.dueDate);
  if (span === null) return { issuedDate: todayIso };
  return {
    issuedDate: todayIso,
    dueDate: addDaysIso(todayIso, Math.max(0, span)),
  };
}

/**
 * REQ-554 (m52): a half-delivered send is two facts — the channel that went
 * (good news, shown green) and the one that failed (shown red) — not one
 * sentence in the failure red.
 */
export function partialSendParts(
  lang: Lang,
  failedChannel: "email" | "text",
  reason: string,
): { went: string; failed: string } {
  return failedChannel === "text"
    ? {
      went: tFor(lang, "invoicesPage.send.wentEmail"),
      failed: tFor(lang, "invoicesPage.send.failedText", { reason }),
    }
    : {
      went: tFor(lang, "invoicesPage.send.wentText"),
      failed: tFor(lang, "invoicesPage.send.failedEmail", { reason }),
    };
}

/**
 * REQ-1244: on a phone the app's top bar is sticky inside the window (91 px
 * tall at 390 px), so a form scrolled to "block: start" lands UNDER it and
 * its first field is hidden. After the first scroll, measure the real
 * overlap and scroll again with that much margin. Nothing to do where the
 * bar is outside the scroller (desktop) — the overlap is then zero.
 */
export function clearTopbar(form: HTMLElement): void {
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || typeof form.getBoundingClientRect !== "function") return;
  const bar = doc.querySelector<HTMLElement>("header.topbar");
  if (!bar) return;
  const pos = getComputedStyle(bar).position;
  if (pos !== "sticky" && pos !== "fixed") return;
  const over = bar.getBoundingClientRect().bottom -
    form.getBoundingClientRect().top;
  if (over <= 0) return;
  form.style.scrollMarginTop = `${Math.ceil(over) + 12}px`;
  form.scrollIntoView({ block: "start", behavior: "auto" });
}

/**
 * REQ-552 (demo-loop cycle 4, m25): bring the "Payment received" form on
 * screen after a card opens the detail in pay mode. The window is not the
 * scroller on desktop (`.app` is fixed-height overflow:hidden, `.content`
 * scrolls), so `window.scrollTo` is a no-op there — scrollIntoView walks up
 * to whichever ancestor scrolls (the QuotesPage panel pattern). The first
 * method button gets focus so the form reads as opened (and keyboard users
 * land in it). Returns false when the form is not mounted.
 */
export function revealPayForm(root: ParentNode): boolean {
  const form = root.querySelector<HTMLElement>("[data-cy=pay-received-form]");
  if (!form) return false;
  form.scrollIntoView({ block: "start", behavior: "auto" });
  clearTopbar(form); // REQ-1244: on a phone the sticky top bar covered its top
  form.querySelector<HTMLElement>("button[data-cy^=pay-method-]")?.focus({
    preventScroll: true,
  });
  return true;
}

/**
 * REQ-695 (demo-loop cycle 5, m55): the card's inline "Add email or phone"
 * after a send found no contact on file. One field: an "@" makes it an
 * email, anything else a phone — checked with the customer card's own rule
 * (`cardFieldPatch`, REQ-600). It is saved where the send endpoints read
 * it: the linked customer (PUT /api/customers/:id), else the invoice's own
 * bill-to (PUT /api/invoices/:id, keeping the rest of the bill-to).
 * `channel` is the one the saved contact can be sent on.
 */
export function contactFixRequest(
  raw: string,
  target: {
    invoiceId: string;
    customerId?: string | null;
    billTo?: Record<string, unknown> | null;
  },
):
  | { url: string; body: Record<string, unknown>; channel: "email" | "text" }
  | { error: string } {
  const value = (raw ?? "").trim();
  if (!value) return { error: "invoicesPage.send.addContactInvalid" };
  const channel = value.includes("@") ? "email" : "text";
  const checked = cardFieldPatch(
    channel === "email" ? "email" : "phone",
    value,
  );
  if ("error" in checked) return { error: checked.error };
  if (target.customerId) {
    return {
      url: `/api/customers/${encodeURIComponent(target.customerId)}`,
      body: checked.patch,
      channel,
    };
  }
  return {
    url: `/api/invoices/${encodeURIComponent(target.invoiceId)}`,
    body: { billTo: { ...(target.billTo ?? {}), ...checked.patch } },
    channel,
  };
}

/**
 * REQ-706 (demo-loop cycle 5, p18-9a): the invoice detail header names the
 * client once — never "Linda Morales" over "Linda Morales · INV-001".
 * REQ-906 (A2Z, 2026-11-16: "que el nombre del cliente se vea más grande"):
 * the client is ALWAYS the title; the sub-line is "job · ref" when there is
 * a job name, else just the ref.
 */
export function detailTitle(
  inv: { jobName?: string; client: string; invoiceRef: string },
): { title: string; sub: string } {
  const job = inv.jobName?.trim();
  return {
    title: inv.client,
    sub: job ? `${job} · ${inv.invoiceRef}` : inv.invoiceRef,
  };
}

/** REQ-702 (demo-loop cycle 5, m21): what the stage action does. */
export type StageActionKind = "sendNow" | "finishSend" | "remind";

/**
 * REQ-702 (m21): the detail panel's stage action — the same dispatch the
 * card's CTA runs. A scheduled invoice can be sent now, a draft finished and
 * sent, and anything out or overdue reminded. Claimed and paid have none
 * (Payment received / the receipt already cover them).
 */
export function detailStageAction(
  stage: CardStage,
): { kind: StageActionKind; labelKey: string } | null {
  if (stage === "scheduled") {
    return { kind: "sendNow", labelKey: "invoicesPage.cta.scheduled" };
  }
  if (stage === "drafting") {
    return { kind: "finishSend", labelKey: "invoicesPage.cta.drafting" };
  }
  if (stage === "out" || stage === "overdue") {
    return { kind: "remind", labelKey: "invoicesPage.detail.sendReminder" };
  }
  return null;
}

/** REQ-702 (m21): "Marisol Ortega · INV-001" — who and which, for the card
 *  back (the panel already shows the same line). Blank parts are skipped. */
export function invoiceWhoLine(
  inv: { client?: string; invoiceRef?: string },
): string {
  return [inv.client, inv.invoiceRef]
    .map((s) => (s ?? "").trim())
    .filter(Boolean)
    .join(" · ");
}

/**
 * Is this invoice still a draft? "draft" is the status the server writes; the
 * older spellings and a status-less, never-issued, unpaid row count too, and
 * so does an old "pending" row that was never issued.
 *
 * REQ-1272 — never an invoice with money on it or one that went out: a
 * part-paid invoice's status IS "pending" (the server sets it when a partial
 * payment is recorded), so the old "pending and no issue date" rule showed a
 * sent, part-paid invoice as a draft with "Finish + send".
 */
export function invoiceIsDraft(
  inv: {
    status?: string | null;
    issuedDate?: string | null;
    paidAt?: string | null;
    sentAt?: string | null;
    paidCents?: number | null;
  },
): boolean {
  const status = (inv.status ?? "").toLowerCase();
  if (status === "draft" || status === "drafting" || status === "drafted") {
    return true;
  }
  // No status string AND no issuedDate AND not paid → still being prepped.
  if (!status && !inv.issuedDate && !inv.paidAt) return true;
  // Pending, never issued, never sent, nothing received → also a draft.
  if (
    status === "pending" && !inv.issuedDate && !inv.sentAt &&
    !((inv.paidCents ?? 0) > 0)
  ) return true;
  return false;
}
