/**
 * REQ-081/090/108 — the demo booking on /landing2. REQ-108 (Raphael, 2026-10-21, the launch
 * checklist): "Visitors must select a specific day and time, rather than a morning or afternoon
 * window. Offer available times between 8 a.m. and 8 p.m. Eastern Time. Do not allow same-day
 * bookings. The earliest available date must be tomorrow. Collect their name, phone number, and
 * email address. … Ensure the team receives all submitted information, including the selected
 * demo date and time." What a booking is, read strictly from the page's POST — a name, a cell, an
 * email, a day from tomorrow (Eastern) within the window, a time the page offers, the consent on
 * record — and the two messages it produces: the person's text ("Te confirmamos por texto") and
 * the team's email with the date, the time and the consent on it. REQ-117 (Raphael, 2026-10-21:
 * "call me should be there but clicking the button then implements what we asked for"): REQ-090's
 * call with just a cell — a call as soon as possible, no name, no email, no day, no time — is a
 * booking again beside the demo; REQ-108 had taken "replace the current callback wording" for
 * "remove the callback". REQ-1172 (Raphael, 2026-11-25, the November 2026 creative brief): a third
 * booking beside them — /landing4's Monster Assist demo request: the three qualifying answers
 * asked before the contact details, then the name, the business, the cell and the email ("Do not
 * require a corporate email domain"), no day and no time — the team contacts the person. The team's
 * email carries the business, the answers and the form's fit. Pure: no I/O, no env; the controller
 * does the sending.
 */
import { normalizePhone } from "@users/domain/business/normalize-phone/mod.ts";
import { attributionLabel, type LeadOrigin, leadOriginLabel, leadOriginOf } from "#lead-origin/mod.ts";
import { SUPPORT_PHONE_DISPLAY } from "#legal/contact.ts";
import { ASSIST_LABELS_EN, ASSIST_QUESTIONS, type AssistAnswers, assistAnswersOf, assistLeadFit, assistTradeOtherOf } from "#assist-lead/mod.ts";
import {
  DEMO_DAY_WINDOW,
  DEMO_TIMES,
  demoDateOf,
  demoDayLabel,
  demoEarliestDay,
  type DemoLang,
  demoTime,
  demoTimeLabel,
} from "#demo-booking/mod.ts";

export { DEMO_TIMES, demoDayLabel, demoTimeLabel };
export type { DemoLang };

/** REQ-117 — a demo on a day and a time, or a call as soon as possible with just a cell;
 *  REQ-1172 — or a Monster Assist demo request: the qualifying answers and the contact details, no day */
export type DemoMode = "demo" | "call" | "assist";

export interface DemoRequest {
  mode: DemoMode;
  /** "" for a call */
  name: string;
  /** E.164 */
  phone: string;
  /** "" for a call */
  email: string;
  /** YYYY-MM-DD — tomorrow (Eastern) at the earliest, within DEMO_DAY_WINDOW days (REQ-102/108); "" for a call */
  day: string;
  /** HH:MM Eastern, one of DEMO_TIMES; "" for a call */
  time: string;
  lang: DemoLang;
  /** REQ-1172 — the business's name; an assist request only */
  business?: string;
  /** REQ-1172 — the three qualifying answers; an assist request only */
  qualify?: AssistAnswers;
  /** REQ-1285 — what the person typed beside Other on the trade question ("Impuestos y notaría");
   *  absent with any other trade or with nothing typed */
  tradeOther?: string;
  /** REQ-211 — the landing page the booking was made on and the ad that brought the person, when the page sent them */
  origin?: LeadOrigin;
  /** the consent box the person ticked — the one field never optional (TCPA / 10DLC) */
  consent: true;
}

const NAME_MAX = 120;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** a request the page should never have sent; `field` names the first bad one */
export class DemoRequestInvalid extends Error {
  constructor(readonly field: string, detail: string) {
    super(`demo-request invalid: ${field} — ${detail}`);
    this.name = "DemoRequestInvalid";
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

const DAY_MS = 86_400_000;

export function parseDemoRequest(
  input: unknown,
  now: Date = new Date(),
): DemoRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new DemoRequestInvalid("body", "not an object");
  }
  const b = input as Record<string, unknown>;

  if (b.consent !== true) {
    throw new DemoRequestInvalid("consent", "the box was not ticked");
  }

  // REQ-117 — a demo unless the page says a call; a call needs nothing but the cell and the box
  const modeRaw = b.mode === undefined ? "demo" : str(b.mode);
  if (modeRaw !== "demo" && modeRaw !== "call" && modeRaw !== "assist") {
    throw new DemoRequestInvalid("mode", `"${modeRaw}" is not demo, call or assist`);
  }
  const mode: DemoMode = modeRaw;

  // a call needs nothing but the cell; a demo and an assist request collect the name and the email
  const name = str(b.name);
  if (mode !== "call" && !name) throw new DemoRequestInvalid("name", "empty");
  if (name.length > NAME_MAX) {
    throw new DemoRequestInvalid("name", `over ${NAME_MAX} characters`);
  }

  let phone: string;
  try {
    phone = normalizePhone(str(b.phone));
  } catch (e) {
    throw new DemoRequestInvalid(
      "phone",
      e instanceof Error ? e.message : String(e),
    );
  }
  if (!/^\+\d{10,15}$/.test(phone)) {
    throw new DemoRequestInvalid("phone", "not a dialable number");
  }

  // REQ-108 — the email is collected for a demo, never optional; a call has none (REQ-117)
  const email = str(b.email);
  // REQ-1172 — an assist request collects it too; the shape of an address is the only rule ("Do
  // not require a corporate email domain")
  if (mode !== "call" && !email) throw new DemoRequestInvalid("email", "empty");
  if (email && !EMAIL_RE.test(email)) {
    throw new DemoRequestInvalid("email", "not an address");
  }

  // REQ-1172 — the business's name and one answer to each of the three questions, each by name
  let business: string | undefined;
  let qualify: AssistAnswers | undefined;
  let tradeOther = "";
  if (mode === "assist") {
    business = str(b.business);
    if (!business) throw new DemoRequestInvalid("business", "empty");
    if (business.length > NAME_MAX) {
      throw new DemoRequestInvalid("business", `over ${NAME_MAX} characters`);
    }
    const read = assistAnswersOf(b);
    if (!read.ok) {
      throw new DemoRequestInvalid(read.field, "not one of the question's options");
    }
    qualify = read.answers;
    // REQ-1285 — the person's own words beside Other: kept when there are any, never refused
    tradeOther = assistTradeOtherOf(qualify.trade, b.tradeOther);
  }

  const day = str(b.day);
  const time = str(b.time);
  if (mode !== "demo") {
    // REQ-117 — a call is as soon as possible: it carries no day and no time; REQ-1172 — nor does
    // an assist request: the team contacts the person
    if (day) throw new DemoRequestInvalid("day", `${mode === "call" ? "a call" : "an assist request"} carries no day`);
    if (time) throw new DemoRequestInvalid("time", `${mode === "call" ? "a call" : "an assist request"} carries no time`);
  } else {
    const date = demoDateOf(day);
    if (!date) {
      throw new DemoRequestInvalid("day", `"${day}" is not a YYYY-MM-DD date`);
    }
    // REQ-108 — never today: tomorrow in Eastern is the earliest, whatever the hour
    const earliest = demoDateOf(demoEarliestDay(now))!;
    if (date.getTime() < earliest.getTime()) {
      throw new DemoRequestInvalid("day", `before ${demoEarliestDay(now)}, the earliest day (tomorrow, Eastern)`);
    }
    if (date.getTime() > earliest.getTime() + (DEMO_DAY_WINDOW - 1) * DAY_MS) {
      throw new DemoRequestInvalid("day", `past ${DEMO_DAY_WINDOW} days out`);
    }
    if (!demoTime(time)) {
      throw new DemoRequestInvalid(
        "time",
        `"${time}" is not one of the offered times (8:00 AM to 7:30 PM Eastern, every half hour)`,
      );
    }
  }

  const lang = b.lang === undefined ? "es" : str(b.lang);
  if (lang !== "es" && lang !== "en") {
    throw new DemoRequestInvalid("lang", `"${lang}" is not es or en`);
  }

  // REQ-211 — read leniently: junk here is dropped, never a refused booking
  const origin = leadOriginOf(b);
  return {
    mode,
    name,
    phone,
    email,
    day,
    time,
    lang,
    consent: true,
    ...(business ? { business } : {}),
    ...(qualify ? { qualify } : {}),
    ...(tradeOther ? { tradeOther } : {}),
    ...(origin ? { origin } : {}),
  };
}

const MODE_LABEL: Record<DemoLang, Record<DemoMode, string>> = {
  es: { demo: "Demo de 15 min", call: "Llamada", assist: "Demostración de Monster Assist" },
  en: { demo: "15-min demo", call: "Phone call", assist: "Monster Assist demo" },
};
/** REQ-117 — when a call happens: as soon as the team can */
const ASAP_LABEL: Record<DemoLang, string> = { es: "lo antes posible", en: "as soon as possible" };
/** REQ-1172 — when an assist request is answered: the team contacts the person; no time is promised
 *  (the brief: "do not imply an unverified turnaround time") */
const CONTACT_LABEL: Record<DemoLang, string> = { es: "nuestro equipo te contactará", en: "our team will contact you" };

/** what the person booked, as a line: "Demo de 15 min · Mar 20 Oct · 10:30 AM (hora del Este)", "Llamada · lo antes posible",
 *  or "Demostración de Monster Assist · nuestro equipo te contactará" */
export function demoSummary(req: DemoRequest): string {
  const when = req.mode === "call"
    ? ASAP_LABEL[req.lang]
    : req.mode === "assist"
    ? CONTACT_LABEL[req.lang]
    : `${demoDayLabel(req.day, req.lang)} · ${demoTimeLabel(req.time, req.lang)}`;
  return `${MODE_LABEL[req.lang][req.mode]} · ${when}`;
}

/** the confirmation text, in the person's language, by name when there is one (a call has none, REQ-117) */
export function demoConfirmationSms(req: DemoRequest): string {
  const summary = demoSummary(req);
  const who = req.name ? `, ${req.name}` : "";
  // REQ-1172 — an assist request is thanked the way the page thanks it: the team will contact them
  if (req.mode === "assist") {
    return req.lang === "es"
      ? `DocuMonster: gracias por tu interés en Monster Assist${who}. Nuestro equipo te contactará para mostrarte cómo funciona el servicio. ¿Preguntas? Llámanos o escríbenos al ${SUPPORT_PHONE_DISPLAY}.`
      : `DocuMonster: thank you for your interest in Monster Assist${who}. Our team will contact you to show you how the service works. Questions? Call or text us at ${SUPPORT_PHONE_DISPLAY}.`;
  }
  return req.lang === "es"
    ? `DocuMonster: ¡listo${who}! Te llamamos — ${summary}. ¿Cambios? Llámanos o escríbenos al ${SUPPORT_PHONE_DISPLAY}.`
    : `DocuMonster: you're booked${who}! We'll call you — ${summary}. Changes? Call or text us at ${SUPPORT_PHONE_DISPLAY}.`;
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] as string,
  );
}

/** the team's email: every field of the booking, the date and the time — or as soon as possible for a call (REQ-117) — the consent on record, the person's language, nothing hidden */
export function demoTeamEmail(
  req: DemoRequest,
): { subject: string; htmlBody: string } {
  const row = (label: string, value: string) =>
    `<p><strong>${label}:</strong> ${value ? escapeHtml(value) : "—"}</p>`;
  const time = `${demoTime(req.time)?.label ?? req.time} Eastern`;
  const from = leadOriginLabel(req.origin); // REQ-211 — the page it came from, when known
  const campaign = attributionLabel(req.origin?.utm); // REQ-1210 — the campaign the visit was tagged with, when it was
  const heading = `<h2>New ${MODE_LABEL.en[req.mode]} request${from ? ` from ${escapeHtml(from)}` : ""}</h2>`;
  // REQ-1172 — an assist request: nothing scheduled; the business, the three answers and the form's fit
  if (req.mode === "assist" && req.qualify) {
    const answers = req.qualify;
    const { fit, misses } = assistLeadFit(answers);
    return {
      subject: `[assist] ${req.name} · ${req.business ?? ""} — form fit: ${fit ? "yes" : "no"}`,
      htmlBody: [
        heading,
        row("Page", from),
        row("Campaign", campaign),
        row("When", "not scheduled — the team contacts them"),
        row("Name", req.name),
        row("Business", req.business ?? ""),
        row("Phone", req.phone),
        row("Email", req.email),
        // REQ-1285 — beside Other, what the person said the business is
        ...ASSIST_QUESTIONS.map((q) =>
          row(ASSIST_LABELS_EN[q.id].q, ASSIST_LABELS_EN[q.id].options[answers[q.id]] + (q.id === "trade" && req.tradeOther ? ` — ${req.tradeOther}` : ""))
        ),
        row("Form fit", fit ? "yes — follow-up confirms it" : `no — ${misses.join("; ")}`),
        row("Consent", "yes — the box on the page, ticked by the person"),
        row("Language", req.lang === "es" ? "Spanish" : "English"),
      ].join("\n"),
    };
  }
  const when = req.mode === "call" ? ASAP_LABEL.en : `${demoDayLabel(req.day, "en")} (${req.day}) · ${time}`;
  const subject = `[${req.mode}] ${req.name || req.phone} — ${req.mode === "call" ? ASAP_LABEL.en : `${req.day} ${time}`}`;
  const htmlBody = [
    heading,
    row("Page", from),
    row("Campaign", campaign),
    row("When", when),
    row("Name", req.name),
    row("Phone", req.phone),
    row("Email", req.email),
    row("Consent", "yes — the box on the page, ticked by the person"),
    row("Language", req.lang === "es" ? "Spanish" : "English"),
  ].join("\n");
  return { subject, htmlBody };
}
