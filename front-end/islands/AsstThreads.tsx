import { useEffect, useRef, useState } from "preact/hooks";
import { I, ICN } from "../lib/dash-icons.tsx";
import { assistantClient, type Conversation } from "../clients/assistant.ts";
import { type Lang, langSignal, tFor } from "../lib/i18n.ts";
import { threadTitle } from "../../shared/quote-flow/thread-title.ts";
import { localizedPreview } from "../../shared/quote-flow/chat-i18n.ts"; // REQ-589
import {
  threadChip,
  type ThreadChipKind,
} from "../../shared/quote-flow/chat-header.ts";
import { startPoll } from "../lib/poll.ts";
import { threadNameError } from "../lib/thread-name.ts"; // REQ-1269
import { clearDockRoom, setDockRoom } from "../lib/threads-dock-room.ts"; // REQ-724
import {
  applyThreadTurn,
  latestThreadStatus,
  listNeedsRefresh,
  listStatusFor,
  serverDisagreement,
  THREAD_SERVER_INVOICE_EVENT,
  THREAD_SERVER_STATUS_EVENT,
  THREAD_STATUS_EVENT,
  THREAD_TURN_EVENT,
  type ThreadInvoiceDetail,
  type ThreadStatusDetail,
  type ThreadTurnDetail,
} from "../lib/thread-status-sync.ts";

interface Props {
  initialThreads: Conversation[];
  activeId?: string;
  lang?: Lang;
}

const POLL_MS = 8_000;
/** REQ-424 (cycle 2, p2) — the slowest an idle assistant re-reads its threads */
const IDLE_POLL_MAX_MS = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export default function AsstThreads(
  { initialThreads, activeId }: Props,
) {
  // Self-source the live UI language so this island re-renders when the
  // language flips (SettingsPage), rather than freezing on the SSR seed.
  const lang = langSignal.value;
  const [threads, setThreads] = useState<Conversation[]>(initialThreads);
  // REQ-369 (demo m2): the open chat's live status for its thread — that
  // row shows it, so the row and the chat header never disagree.
  const [live, setLive] = useState<ThreadStatusDetail | null>(null);
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const liveRef = useRef(live);
  liveRef.current = live;
  // Roadmap p.4: QuickBooks-style minimize for the conversation list. We
  // toggle a class on the parent .asst grid so its first column narrows to a
  // rail, and a class on the aside so the inner content collapses to icons.
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof globalThis.localStorage === "undefined") return false;
    return globalThis.localStorage.getItem("pm:threads-collapsed") === "1";
  });
  // P-22: below 880px the conversation column is display:none, and the
  // 390px hamburger only ever opened the nav rail — so past conversations
  // were unreachable on a phone. The conversation list now rides ALONG WITH
  // that drawer: it mirrors the sidebar's own `sb--open` state (rather than
  // listening to `pm:sb-toggle` independently, which opened two competing
  // overlays) and docks into the bottom of the drawer's column, so one
  // hamburger tap yields ONE panel: nav links on top, conversations below.
  const [mobileOpen, setMobileOpen] = useState(false);
  const asideRef = useRef<HTMLElement | null>(null);
  // Cypress hook (data-cy) is only attached after hydration so a test can
  // never click the toggle before its listener is live.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // REQ-1269 — the row being renamed in place (null = none), its typed name and its error
  const [renaming, setRenaming] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);

  function startRename(c: Conversation) {
    setRenaming(c.id);
    setNameDraft(c.name ?? titleFor(c, lang));
    setNameErr(null);
  }

  /** REQ-1269 — keep the name on the thread record (PUT /agents/conversations/:id); "" clears it */
  async function saveName(e: Event, id: string) {
    e.preventDefault();
    if (savingName) return;
    const key = threadNameError(nameDraft);
    if (key) {
      setNameErr(tFor(lang, key));
      return;
    }
    setSavingName(true);
    try {
      const saved = await assistantClient.rename(id, nameDraft.trim());
      const next = threadsRef.current.map((t) => {
        if (t.id !== id) return t;
        const { name: _old, ...rest } = t;
        return saved.name ? { ...rest, name: saved.name } : rest;
      });
      threadsRef.current = next;
      setThreads(next);
      setRenaming(null);
      setNameErr(null);
      // REQ-1277: the open conversation's header follows its row
      globalThis.dispatchEvent(
        new CustomEvent("pm:asst-thread-renamed", {
          detail: { id, name: saved.name ?? "" },
        }),
      );
    } catch (x) {
      setNameErr(
        x instanceof Error && x.message
          ? x.message
          : tFor(lang, "asstThreads.rename.tooLong"),
      );
    } finally {
      setSavingName(false);
    }
  }

  useEffect(() => {
    if (typeof document === "undefined") return;
    const sb = document.querySelector(".sb");
    if (!sb) return;
    // The drawer's open state is the single source of truth: it opens on the
    // hamburger and closes on the hamburger, the backdrop, or a nav tap — the
    // dock follows it in every one of those cases with no second listener.
    const sync = () =>
      setMobileOpen(
        sb.classList.contains("sb--open") &&
          typeof globalThis.innerWidth === "number" &&
          globalThis.innerWidth <= 880,
      );
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(sb, { attributes: true, attributeFilter: ["class"] });
    globalThis.addEventListener("resize", sync);
    return () => {
      mo.disconnect();
      globalThis.removeEventListener("resize", sync);
    };
  }, []);

  // REQ-724 (cycle 5, M27): the dock is fixed over the drawer's column, so
  // the drawer must leave room for it or its foot (Settings, Worker view,
  // Log out) sits under the conversations. Publish the dock's measured
  // height on .sb while docked; the stylesheet pads the drawer by it.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sb = document.querySelector<HTMLElement>(".sb");
    const dock = asideRef.current;
    if (!sb || !dock) return;
    if (!mobileOpen) {
      clearDockRoom(sb);
      return;
    }
    const measure = () => setDockRoom(sb, dock.getBoundingClientRect().height);
    measure();
    const ro = typeof ResizeObserver === "function"
      ? new ResizeObserver(measure)
      : null;
    ro?.observe(dock);
    return () => {
      ro?.disconnect();
      clearDockRoom(sb);
    };
  }, [mobileOpen]);

  useEffect(() => {
    const parent = asideRef.current?.parentElement;
    if (parent) parent.classList.toggle("asst--threads-collapsed", collapsed);
  }, [collapsed]);

  function toggleCollapsed() {
    const next = !collapsed;
    try {
      globalThis.localStorage?.setItem(
        "pm:threads-collapsed",
        next ? "1" : "0",
      );
    } catch { /* SSR-safe */ }
    // Flip the parent grid class synchronously (the effect above also keeps
    // it in sync for the initial-mount case) so the panel's measured width
    // shrinks in the same frame as the toggle instead of one effect-tick
    // later.
    const parent = asideRef.current?.parentElement;
    if (parent) parent.classList.toggle("asst--threads-collapsed", next);
    setCollapsed(next);
  }

  // Live-refresh: poll so a customer accept (which flips hasUnreadEvent +
  // bumps updatedAt server-side) shows up here without a hard reload. One
  // sync on mount in case SSR's snapshot is already stale. REQ-221: the
  // shared scheduler skips hidden tabs, and
  // catches up once when the tab is shown again.
  useEffect(() => {
    let cancelled = false;
    async function refresh() {
      try {
        const next = await assistantClient.conversations(50);
        if (cancelled) return;
        setThreads(next);
        // REQ-369: the server names the open thread differently (the
        // customer signed on the public page while the chat sat open) —
        // hand it back so the chat re-reads its quote and both move.
        const open = liveRef.current;
        // REQ-700 (cycle 5, m20): the open thread's bill as the server's row
        // names it now — the chat header follows the list chip.
        const openId = open?.conversationId ?? activeId;
        const openRow = openId ? next.find((r) => r.id === openId) : undefined;
        if (openRow) {
          globalThis.dispatchEvent(
            new CustomEvent<ThreadInvoiceDetail>(THREAD_SERVER_INVOICE_EVENT, {
              detail: {
                conversationId: openRow.id,
                invoiceStatus: openRow.invoiceStatus ?? null,
              },
            }),
          );
        }
        const server = serverDisagreement(next, open);
        if (open && server) {
          globalThis.dispatchEvent(
            new CustomEvent<ThreadStatusDetail>(THREAD_SERVER_STATUS_EVENT, {
              detail: { conversationId: open.conversationId, status: server },
            }),
          );
        }
      } catch {
        // Stay on the last good list rather than blanking the sidebar
        // on a transient network blip.
      }
    }
    const stop = startPoll(refresh, POLL_MS, {
      immediate: true,
      idleMaxMs: IDLE_POLL_MAX_MS,
    });
    // REQ-369 (demo m2): the open chat pushes its thread's status the moment
    // it changes. Its row shows it at once; the list refreshes now — not at
    // the next poll — when its row is missing (a thread just started) or
    // the server's status is behind. A hidden tab waits for the poll.
    let soon: ReturnType<typeof setTimeout> | undefined;
    function showLive(d: ThreadStatusDetail | null | undefined) {
      if (!d?.conversationId || !d.status) return;
      liveRef.current = d;
      setLive(d);
      if (!listNeedsRefresh(threadsRef.current, d)) return;
      if (typeof document !== "undefined" && document.hidden) return;
      clearTimeout(soon);
      soon = setTimeout(refresh, 300);
    }
    const onStatus = (e: Event) =>
      showLive((e as CustomEvent<ThreadStatusDetail>).detail);
    globalThis.addEventListener(THREAD_STATUS_EVENT, onStatus);
    // REQ-442 (demo-loop cycle 3, M22): the thread's first turn named it —
    // show its title now, not at the next poll. REQ-580 (cycle 4, p4-p2d /
    // p4-p7b): every landed turn (draft note, wizard answer, chat turn)
    // carries the server's new title / preview — patch the row at once, then
    // re-read soon after (a thread just minted isn't in the list yet).
    const onTurn = (e: Event) => {
      const turn = (e as CustomEvent<ThreadTurnDetail>).detail;
      if (turn?.conversationId) {
        const patched = applyThreadTurn(threadsRef.current, turn);
        if (patched !== threadsRef.current) {
          threadsRef.current = patched;
          setThreads(patched);
        }
      }
      if (typeof document !== "undefined" && document.hidden) return;
      clearTimeout(soon);
      soon = setTimeout(refresh, 300);
    };
    globalThis.addEventListener(THREAD_TURN_EVENT, onTurn);
    // The chat may have hydrated (and pushed) before this list did.
    showLive(latestThreadStatus());
    return () => {
      cancelled = true;
      stop();
      clearTimeout(soon);
      globalThis.removeEventListener(THREAD_STATUS_EVENT, onStatus);
      globalThis.removeEventListener(THREAD_TURN_EVENT, onTurn);
    };
  }, []);

  const sorted = [...threads].sort((a, b) =>
    tsOf(b.updatedAt) - tsOf(a.updatedAt)
  );
  const groups = groupByRecency(sorted, lang);
  const total = threads.length;

  return (
    <>
      <aside
        ref={asideRef}
        class={`threads ${collapsed ? "threads--collapsed" : ""}${
          mobileOpen ? " threads--dock" : ""
        }`}
        // Docked into the BOTTOM of the drawer's own 260px column (never a
        // full-width sheet, and never with a backdrop of its own): the nav
        // links keep the top of the panel and stay tappable, so one tap
        // reveals navigation AND conversation history. Inline so it beats the
        // `.asst .threads { display:none }` phone rule without a second
        // source of truth in the stylesheet. REQ-379: it ends above the demo
        // pill's band (--demo-pill-h, 0 when no demo), like the drawer.
        style={mobileOpen
          ? "display:flex;position:fixed;left:0;width:260px;right:auto;bottom:var(--demo-pill-h, 0px);top:auto;max-height:42vh;z-index:61;border-radius:14px 14px 0 0;background:#fff;box-shadow:0 -10px 24px rgba(0,0,0,0.28)"
          : undefined}
      >
        <div class="threads__head">
          <button
            type="button"
            class="threads__toggle"
            // Same QuickBooks pattern as the sidebar (roadmap p9): one physical
            // button — collapse arrow when open, hamburger when collapsed.
            data-cy={mounted
              ? (collapsed ? "asst-threads-expand" : "asst-threads-collapse")
              : undefined}
            onClick={toggleCollapsed}
            aria-label={collapsed
              ? tFor(lang, "asstThreads.expandConversations")
              : tFor(lang, "asstThreads.collapseConversations")}
            title={collapsed
              ? tFor(lang, "asstThreads.expand")
              : tFor(lang, "asstThreads.collapse")}
          >
            <I
              d={collapsed
                ? (
                  <>
                    <path d="M3 6h18M3 12h18M3 18h18" />
                  </>
                )
                : (
                  <>
                    {/* QuickBooks-style hamburger + collapse arrow */}
                    <path d="M3 6h13M3 12h13M3 18h13" />
                    <path d="M21 9l-3 3 3 3" />
                  </>
                )}
              size={16}
            />
          </button>
          <h3 class="threads__title">
            {tFor(lang, "asstThreads.conversations")}
          </h3>
          <span class="threads__count">{total}</span>
        </div>
        <a
          href="/assistant"
          class="threads__new"
          style="text-decoration:none"
          title={tFor(lang, "asstThreads.newConversation")}
        >
          <I d={ICN.plus} size={14} sw={2.5} />
          <span class="threads__new-label">
            {tFor(lang, "asstThreads.newConversation")}
          </span>
        </a>
        <div class="threads__list">
          {groups.length === 0
            ? (
              <div class="threads__empty">
                {tFor(lang, "asstThreads.empty")}
              </div>
            )
            : groups.map((group) => (
              <div key={group.label}>
                <div class="threads__group-label">{group.label}</div>
                {group.items.map((c) => {
                  const chip = chipFor(c, live, lang);
                  const title = titleFor(c, lang);
                  // REQ-1269 — the row renamed in place: its name box, Save, Cancel
                  if (renaming === c.id) {
                    return (
                      <form
                        key={c.id}
                        class="thread-rename"
                        data-cy="asst-thread-rename"
                        data-id={c.id}
                        onSubmit={(e) => saveName(e, c.id)}
                      >
                        <input
                          class="thread-rename__input"
                          data-cy="asst-thread-name"
                          value={nameDraft}
                          maxLength={120}
                          autoFocus
                          aria-label={tFor(lang, "asstThreads.rename.label")}
                          aria-invalid={nameErr ? "true" : undefined}
                          onInput={(e) => {
                            setNameDraft((e.target as HTMLInputElement).value);
                            setNameErr(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setRenaming(null);
                          }}
                        />
                        {nameErr && (
                          <p
                            class="thread-rename__err"
                            role="alert"
                            data-cy="asst-thread-name-err"
                          >
                            {nameErr}
                          </p>
                        )}
                        <div class="thread-rename__actions">
                          <button
                            type="button"
                            class="thread-rename__cancel"
                            data-cy="asst-thread-cancel"
                            disabled={savingName}
                            onClick={() => setRenaming(null)}
                          >
                            {tFor(lang, "asstThreads.rename.cancel")}
                          </button>
                          <button
                            type="submit"
                            class="thread-rename__save"
                            data-cy="asst-thread-save"
                            disabled={savingName}
                          >
                            {tFor(lang, "asstThreads.rename.save")}
                          </button>
                        </div>
                      </form>
                    );
                  }
                  return (
                    <div
                      key={c.id}
                      class="thread-row"
                      data-cy="asst-thread"
                      data-id={c.id}
                    >
                      <a
                        href={`/assistant/${c.id}`}
                        class={`thread ${
                          c.id === activeId ? "thread--active" : ""
                        } ${c.hasUnreadEvent ? "thread--unread" : ""}`}
                        style="text-decoration:none;text-align:left;width:100%;display:block"
                      >
                        <div class="thread__head">
                          {c.hasUnreadEvent
                            ? (
                              <span
                                class="thread__unread-dot"
                                aria-label={tFor(lang, "asstThreads.newEvent")}
                              />
                            )
                            : null}
                          <span
                            class="thread__client"
                            data-cy="asst-thread-title"
                          >
                            {title}
                          </span>
                          <span class="thread__time">
                            {fmtTime(c.updatedAt, lang)}
                          </span>
                        </div>
                        <div class="thread__preview">
                          {/* REQ-589 (cycle 4, M15): in the live language. */}
                          {localizedPreview(c, lang, tFor) ?? "—"}
                        </div>
                        {chip && (
                          <div class="thread__chips">
                            <span
                              class={`thread__chip thread__chip--${chip.kind}`}
                            >
                              {chip.label}
                            </span>
                          </div>
                        )}
                      </a>
                      {/* REQ-1269 — Edit, in words, on every row: renames it in place */}
                      <button
                        type="button"
                        class="thread-row__edit"
                        data-cy="asst-thread-edit"
                        aria-label={tFor(lang, "asstThreads.rename.editAria", {
                          name: title,
                        })}
                        onClick={() => startRename(c)}
                      >
                        {tFor(lang, "asstThreads.edit")}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
        </div>
      </aside>
    </>
  );
}

function titleFor(c: Conversation, lang: Lang): string {
  // UX-14: name the thread by what it is about — "«job» · «customer»" —
  // through the one shared derivation, never a wall of "Nueva conversación".
  // REQ-1269: a name the person gave the thread comes first
  return threadTitle(
    {
      name: c.name,
      jobName: c.jobName,
      customerName: c.customerName,
      title: c.title,
    },
    lang,
  );
}

/**
 * REQ-369 (demo-loop cycle 1, demo issue m2): the row's chip is the thread's
 * ONE status — the chat header's words (`threadChip` over `threadStatus`,
 * applied by the server to the quote row), the open chat's live status on
 * its own row, and the bill on top once it is out. It used to read the
 * denormalized conv.quoteStatus / currentPhase, which the customer's public
 * accept never touched ("Quote sent" under "Quote accepted", "Terms").
 */
function chipFor(
  c: Conversation,
  live: ThreadStatusDetail | null,
  lang: Lang,
): { kind: ThreadChipKind; label: string } | null {
  // REQ-385 (cycle 2, m6): a thread with no quote has no chip.
  const chip = threadChip(listStatusFor(c, live), c.invoiceStatus);
  return chip ? { kind: chip.kind, label: tFor(lang, chip.key) } : null;
}

function tsOf(iso: string): number {
  if (!iso) return 0;
  // ISO-8601 string is the normal shape.
  const parsed = Date.parse(iso);
  if (Number.isFinite(parsed)) return parsed;
  // Fallback: a numeric epoch delivered as a string. Disambiguate seconds vs
  // milliseconds by magnitude (10-digit ≈ seconds, 13-digit ≈ ms) so a
  // seconds-epoch value doesn't render as 1970 → bogus "Nd ago".
  const n = Number(iso);
  if (Number.isFinite(n) && n > 0) return n < 1e12 ? n * 1000 : n;
  return 0;
}

const WEEKDAY_KEYS = [
  "asstThreads.weekday.sun",
  "asstThreads.weekday.mon",
  "asstThreads.weekday.tue",
  "asstThreads.weekday.wed",
  "asstThreads.weekday.thu",
  "asstThreads.weekday.fri",
  "asstThreads.weekday.sat",
];

function fmtTime(iso: string, lang: Lang): string {
  const t = tsOf(iso);
  if (!t) return "";
  const diff = Date.now() - t;
  if (diff < 60_000) return tFor(lang, "asstThreads.justNow");
  if (diff < HOUR) return `${Math.floor(diff / 60_000)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < 7 * DAY) return tFor(lang, WEEKDAY_KEYS[new Date(t).getDay()]);
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function groupByRecency(
  convs: Conversation[],
  lang: Lang,
): { label: string; items: Conversation[] }[] {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const yesterdayStart = todayStart.getTime() - DAY;
  const weekStart = todayStart.getTime() - 7 * DAY;

  const today: Conversation[] = [];
  const yesterday: Conversation[] = [];
  const week: Conversation[] = [];
  const older: Conversation[] = [];
  for (const c of convs) {
    const t = tsOf(c.updatedAt);
    if (t >= todayStart.getTime()) today.push(c);
    else if (t >= yesterdayStart) yesterday.push(c);
    else if (t >= weekStart) week.push(c);
    else older.push(c);
  }

  return [
    { label: tFor(lang, "asstThreads.group.today"), items: today },
    { label: tFor(lang, "asstThreads.group.yesterday"), items: yesterday },
    { label: tFor(lang, "asstThreads.group.thisWeek"), items: week },
    { label: tFor(lang, "asstThreads.group.earlier"), items: older },
  ].filter((g) => g.items.length > 0);
}
