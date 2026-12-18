/**
 * REQ-1172 — Raphael, 2026-11-25, the November 2026 creative brief (v2/creative-nov-2026, page 5):
 * "3 QUESTIONS BEFORE CONTACT DETAILS TO QUALIFY LEAD" and "Counting Qualified Leads: A reachable
 * owner/administrator with a supported active business, a real document need in the next 30 days,
 * buying influence and an understanding of the price. The form helps identify fit; human follow-up
 * confirms it."
 *
 * The three questions /landing4's demo request asks before the contact details, as ids: the
 * person's role in the business, what the business does, when the next quote or invoice is needed.
 * The page words them from its dictionary (`landing4.q.<question>.<option>`, the brief's Spanish);
 * the team's email words them in English from here. And the form's fit, as the brief counts it.
 * Shared: the island (front-end/islands/Landing4Lead.tsx) and the parser
 * (backend demo-request) both read this one file. Pure.
 *
 * REQ-1183 — Raphael, 2026-12-01: "landing 4 is currently for painters etc... we need to make it
 * generic." The page is for every trade, so the question about what the business does lists the
 * whole field instead of the brief's three trades (painting or drywall, remodeling, flooring or
 * tile), and no answer to it counts against the lead: it tells the team who they are calling.
 * REQ-1185 — the field is a row of trades, one button each (ASSIST_TRADES).
 */
export const ASSIST_ROLES = ["owner", "admin", "other"] as const;
/**
 * REQ-1185 — Hans, on the recorded call of 2026-11-28 (16:55), at this question: "it should
 * probably just have a bunch of trades there. Like it should have HVAC, plumbing, electrical,
 * because it's just buttons, right? … you can have like 10. If you did HVAC, plumbing, mechanical,
 * framing, painting, landscaping, cleaning, roofing … flooring, remodel, and then you could have
 * like other, and then other is just other." The trades, in the order he named them.
 */
export const ASSIST_TRADES = [
  "hvac",
  "plumbing",
  "electrical",
  "mechanical",
  "framing",
  "painting",
  "landscaping",
  "cleaning",
  "roofing",
  "flooring",
  "remodeling",
  "other",
] as const;
export const ASSIST_TIMINGS = ["week", "month", "later", "info"] as const;

export type AssistRole = typeof ASSIST_ROLES[number];
export type AssistTrade = typeof ASSIST_TRADES[number];
export type AssistTiming = typeof ASSIST_TIMINGS[number];
export type AssistQuestionId = "role" | "trade" | "timing";

/**
 * An option the trade question had before and has no more. A page opened before a release still
 * posts it; it is read as the option that holds it now, so a request sent from a tab left open is
 * not refused. REQ-1185 — for a day (REQ-1183) the question had four grouped options; three of
 * them are options still (landscaping, plumbing, other) and "construction or remodeling" is read
 * as remodeling. The three it had before that — painting, remodeling, flooring — are options again.
 */
export const ASSIST_TRADES_BEFORE: Readonly<Record<string, AssistTrade>> = {
  construction: "remodeling",
};

/** one answer to each of the three questions */
export interface AssistAnswers {
  role: AssistRole;
  trade: AssistTrade;
  timing: AssistTiming;
}

/** the three questions in the brief's order, each with its options in the brief's order */
export const ASSIST_QUESTIONS: readonly {
  id: AssistQuestionId;
  options: readonly string[];
}[] = [
  { id: "role", options: ASSIST_ROLES },
  { id: "trade", options: ASSIST_TRADES },
  { id: "timing", options: ASSIST_TIMINGS },
];

/** the team's wording: each question as a row label, each option as its value */
export const ASSIST_LABELS_EN: Record<
  AssistQuestionId,
  { q: string; options: Record<string, string> }
> = {
  role: {
    q: "Role in the business",
    options: {
      owner: "Owner or co-owner",
      admin: "Handles the administration",
      other: "Another role",
    },
  },
  trade: {
    q: "What the business does",
    options: {
      hvac: "HVAC",
      plumbing: "Plumbing",
      electrical: "Electrical",
      mechanical: "Mechanical",
      framing: "Framing",
      painting: "Painting",
      landscaping: "Landscaping",
      cleaning: "Cleaning",
      roofing: "Roofing",
      flooring: "Flooring",
      remodeling: "Remodeling",
      other: "Other",
    },
  },
  timing: {
    q: "Next quote or invoice",
    options: {
      week: "This week",
      month: "In the next 30 days",
      later: "Later on",
      info: "Only looking for information",
    },
  },
};

/**
 * An answer read strictly: one of the question's options, or undefined. REQ-1183 — an option the
 * trade question used to have is read as the one that holds it now.
 */
export function assistOption(
  id: AssistQuestionId,
  value: unknown,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  const q = ASSIST_QUESTIONS.find((x) => x.id === id);
  if (!q) return undefined;
  if (q.options.includes(v)) return v;
  return id === "trade" && Object.hasOwn(ASSIST_TRADES_BEFORE, v)
    ? ASSIST_TRADES_BEFORE[v]
    : undefined;
}

/**
 * REQ-1285 — the DocuMonster / Nobel meeting notes of 2026-12-16: "Fix the missing input box: for
 * the other option on the website's qualifying questions so visitors can type in a description of
 * their business." The trade question ends in Other, and a person who taps it says what the
 * business is in a box under the buttons. Their own words, so read leniently (as a draft is,
 * REQ-1188): only beside Other, trimmed, every run of spaces, line breaks and control characters
 * one space, cut to this length — and never a reason to refuse a request: nothing typed is "".
 */
export const ASSIST_TRADE_OTHER_MAX = 80;

export function assistTradeOtherOf(trade: unknown, value: unknown): string {
  if (trade !== "other" || typeof value !== "string") return "";
  return value
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ")
    .trim()
    .slice(0, ASSIST_TRADE_OTHER_MAX)
    .trim();
}

/** the three answers out of a form's post; the first question without one of its options is named */
export function assistAnswersOf(
  input: Record<string, unknown>,
): { ok: true; answers: AssistAnswers } | {
  ok: false;
  field: AssistQuestionId;
} {
  const out: Record<string, string> = {};
  for (const q of ASSIST_QUESTIONS) {
    const v = assistOption(q.id, input[q.id]);
    if (!v) return { ok: false, field: q.id };
    out[q.id] = v;
  }
  return { ok: true, answers: out as unknown as AssistAnswers };
}

/**
 * The form's fit, as the brief counts a qualified lead: an owner or an administrator (the person
 * who decides) and a document needed within 30 days. `misses` names every reason it is not. The
 * form only identifies fit — "human follow-up confirms it". REQ-1183 — what the business does is
 * no part of it: the page is for every trade, so "another service" is as much a lead as a painter.
 */
export function assistLeadFit(
  a: AssistAnswers,
): { fit: boolean; misses: string[] } {
  const misses: string[] = [];
  if (a.role === "other") misses.push("not an owner or administrator");
  if (a.timing !== "week" && a.timing !== "month") {
    misses.push("no document needed in the next 30 days");
  }
  return { fit: misses.length === 0, misses };
}
