import { useEffect, useState } from "preact/hooks";
import { langSignal, t } from "../lib/i18n.ts";
import { adminClient, type LeadDraftReport } from "../clients/admin.ts";

/**
 * REQ-1188 — the admin page's "Demo form" card (Hans, 2026-11-28: "that way we can sort of
 * understand what's going on. Like, are they filling out their name and phone number? And then
 * that's when they stop because they're like, Jesus, you're asking too much information").
 *
 * What the landing page's demo request captured as it was typed over the last 30 days: how many
 * people got how far — each question, the contact details, each field, sent — and the latest
 * drafts with where each one stopped. Read from `GET /lead-draft/report`, the super admin's alone:
 * for anyone else, and before it has loaded, the card is not there.
 */
const card =
  "background:#fff;border:1px solid var(--border,#e2e6dd);border-radius:14px;padding:18px;margin:0 auto 18px;width:100%;max-width:980px;box-sizing:border-box";
const th =
  "text-align:left;padding:8px 10px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--fg-muted,#6b7268);border-bottom:1px solid var(--border,#e2e6dd);white-space:nowrap";
const td =
  "padding:8px 10px;border-bottom:1px solid var(--border,#eef0ea);vertical-align:top;font-size:14px";
/** a count and its share: never broken over two lines */
const num = `${td};text-align:right;white-space:nowrap`;

/** the funnel's rows, in the order a person meets them */
const STEPS = [
  "started",
  "role",
  "trade",
  "timing",
  "contact",
  "name",
  "business",
  "phone",
  "email",
  "sent",
] as const;

const FIELDS = ["name", "business", "phone", "email"] as const;

/**
 * Where a draft stopped, in the page's language: the question it reached, or — on the contact
 * details — which of the four fields were filled and which were left empty.
 */
function stopOf(d: LeadDraftReport["drafts"][number]): string {
  if (d.furthest < 4) {
    return t(`adminDrafts.stop.q${Math.max(1, Math.min(3, d.furthest))}`);
  }
  const named = (fs: readonly string[]) =>
    fs.map((f) => t(`adminDrafts.field.${f}`)).join(", ");
  const filled = FIELDS.filter((f) => d[f] !== "");
  const empty = FIELDS.filter((f) => d[f] === "");
  const at = t("adminDrafts.stop.contact");
  if (empty.length === 0) return `${at}: ${t("adminDrafts.stop.all")}`;
  if (filled.length === 0) return `${at}: ${t("adminDrafts.stop.none")}`;
  return `${at}: ${t("adminDrafts.stop.filled", { list: named(filled) })}; ${
    t("adminDrafts.stop.empty", { list: named(empty) })
  }`;
}

function when(iso: string, lang: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return iso;
  return new Intl.DateTimeFormat(lang === "es" ? "es-US" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(at));
}

export default function LeadDraftsCard() {
  const [report, setReport] = useState<LeadDraftReport | null>(null);
  const lang = langSignal.value;

  useEffect(() => {
    let alive = true;
    adminClient.leadDrafts().then((r) => {
      if (alive) setReport(r);
    }).catch(() => {
      // not a super admin, or the report could not be read: no card
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!report) return null;
  const f = report.funnel;
  const of = (n: number) =>
    f.started > 0 ? `${Math.round((n / f.started) * 100)}%` : "—";
  return (
    <section style={card} data-cy="adm-drafts">
      <h2 style="margin:0 0 4px;font-size:18px">{t("adminDrafts.title")}</h2>
      <p style="margin:0 0 14px;color:var(--fg-muted,#6b7268);font-size:14px">
        {t("adminDrafts.sub", { days: report.days })}
      </p>
      {f.started === 0
        ? (
          <p style="margin:0" data-cy="adm-drafts-empty">
            {t("adminDrafts.empty")}
          </p>
        )
        : (
          <>
            <div style="overflow-x:auto">
              <table
                style="border-collapse:collapse;width:100%;max-width:520px"
                data-cy="adm-drafts-funnel"
              >
                <tbody>
                  {STEPS.map((k) => (
                    <tr key={k} data-step={k}>
                      <td style={td}>{t(`adminDrafts.step.${k}`)}</td>
                      <td style={`${num};font-weight:700`}>
                        {f[k]}
                      </td>
                      <td style={`${num};color:var(--fg-muted,#6b7268)`}>
                        {of(f[k])}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3 style="margin:18px 0 6px;font-size:15px">
              {t("adminDrafts.latest")}
            </h3>
            <div style="overflow-x:auto">
              {/* five columns need their width: a phone scrolls the list sideways inside the card */}
              <table
                style="border-collapse:collapse;width:100%;min-width:760px"
                data-cy="adm-drafts-list"
              >
                <thead>
                  <tr>
                    <th style={th}>{t("adminDrafts.col.when")}</th>
                    <th style={th}>{t("adminDrafts.col.who")}</th>
                    <th style={th}>{t("adminDrafts.col.reach")}</th>
                    <th style={th}>{t("adminDrafts.col.stop")}</th>
                    <th style={th}>{t("adminDrafts.col.page")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.drafts.map((d) => (
                    <tr key={d.id} data-cy="adm-draft" data-state={d.state}>
                      <td style={`${td};white-space:nowrap`}>
                        {when(d.lastAt, lang)}
                      </td>
                      <td style={td}>
                        <strong>{d.name || "—"}</strong>
                        {d.business ? <div>{d.business}</div> : null}
                      </td>
                      <td style={`${td};white-space:nowrap`}>
                        {d.phone ? <div>{d.phone}</div> : null}
                        {d.email ? <div>{d.email}</div> : null}
                        {!d.phone && !d.email ? "—" : null}
                      </td>
                      <td style={td}>
                        {d.state === "sent"
                          ? t("adminDrafts.state.sent")
                          : stopOf(d)}
                        {d.state === "told"
                          ? (
                            <div style="color:var(--fg-muted,#6b7268);font-size:12px">
                              {t("adminDrafts.state.told")}
                            </div>
                          )
                          : null}
                      </td>
                      <td style={td}>{d.page || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
    </section>
  );
}
