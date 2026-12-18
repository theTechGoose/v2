/**
 * REQ-1188 — the team's email about a demo request that was started and never sent (Hans,
 * 2026-11-28: "no matter what they put in that, we need to capture that information whether they
 * hit send or not"): who, how to reach them, what they answered, and where they stopped — "are
 * they filling out their name and phone number? And then that's when they stop". It says plainly
 * that the form was NOT sent: the consent box on the page is a consent only when the request is
 * sent, so nothing was agreed to and the person is called, never texted. Pure.
 */
import { ASSIST_LABELS_EN, type AssistQuestionId } from "#assist-lead/mod.ts";
import { leadOriginLabel } from "#lead-origin/mod.ts";
import { draftReach, draftStop, type LeadDraft } from "#lead-draft/mod.ts";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

const EASTERN = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
/** "Dec 1, 9:42 PM Eastern" */
export function easternTime(iso: string): string {
  const at = Date.parse(iso);
  // newer ICU puts a narrow no-break space before AM/PM; a mail reads the same with a plain one
  return Number.isNaN(at) ? iso : `${EASTERN.format(new Date(at)).replace(/\u202f/g, " ")} Eastern`;
}

const answered = (q: AssistQuestionId, value: string): string => (value ? ASSIST_LABELS_EN[q].options[value] ?? value : "not answered");

export function leadDraftTeamEmail(d: LeadDraft): { subject: string; htmlBody: string } {
  const row = (label: string, value: string) => `<p><strong>${label}:</strong> ${value ? escapeHtml(value) : "—"}</p>`;
  const from = leadOriginLabel(d.origin);
  const reach = draftReach(d);
  const stop = draftStop(d);
  const who = [d.name || "No name", d.business].filter(Boolean).join(" · ");
  return {
    subject: `[assist · not sent] ${who} — stopped at ${stop}`,
    htmlBody: [
      `<h2>A Monster Assist demo request was started${from ? ` on ${escapeHtml(from)}` : ""} and not sent</h2>`,
      `<p><strong>The form was not sent.</strong> The person agreed to nothing — the consent box counts only on a sent request — so call them; do not text.</p>`,
      row("Stopped at", stop),
      row("Page", from),
      row("Name", d.name),
      row("Business", d.business),
      row("Phone", reach.phone ? `${d.phone} (${reach.phone})` : d.phone ? `${d.phone} (not a full number)` : ""),
      row("Email", reach.email ?? (d.email ? `${d.email} (not a full address)` : "")),
      row(ASSIST_LABELS_EN.role.q, answered("role", d.role)),
      // REQ-1285 — beside Other, what the person said the business is
      row(ASSIST_LABELS_EN.trade.q, answered("trade", d.trade) + (d.tradeOther ? ` — ${d.tradeOther}` : "")),
      row(ASSIST_LABELS_EN.timing.q, answered("timing", d.timing)),
      row("Language", d.lang === "es" ? "Spanish" : "English"),
      row("Started", easternTime(d.firstAt)),
      row("Last change", easternTime(d.lastAt)),
    ].join("\n"),
  };
}
