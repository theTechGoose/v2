/**
 * DemoAccountBar (REQ-1182) — "Mark the account clearly as DEMO" and "a simple way to restore the
 * original demo after sales presentations" (Hans's brief, 2026-11-28). Mounted globally in
 * _app.tsx for requests that carry a session; it asks /demo-account/status and renders nothing for
 * every ordinary account.
 *
 * On the demo account it pins a slim bar to the top of the window: a DEMO chip, one line saying
 * nothing here is sent or charged, and "Reset demo" (asked once more before it runs, then the page
 * reloads on the dashboard of the restored demo).
 *
 * Like the impersonation banner (REQ-181) it makes room for itself: the shells are viewport-high
 * and do not scroll, so the bar publishes its height (`--banner-h`, lib/banner-room.ts) and the
 * shells subtract it. The two never share the window: while a super admin is acting as the demo
 * account the impersonation banner is the one bar (it already says whose account this is), and
 * this one stays away.
 *
 * `data-demo-skip`: demo MODE's mirror (REQ-153, staff guiding a customer's screen) never records it.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { markInternalBrowser } from "../../shared/meta-pixel/internal-traffic.ts"; // REQ-1286
import { demoAccountClient } from "../clients/demo-account.ts";
import { adminClient } from "../clients/admin.ts";
import { clearBannerRoom, setBannerRoom } from "../lib/banner-room.ts";
import { langSignal } from "../lib/lang.ts";
import { t } from "../lib/i18n.ts";

type Phase = "idle" | "asking" | "resetting" | "failed";

export default function DemoAccountBar() {
  const [shown, setShown] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [, force] = useState(0);
  const el = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    // drawn only after the status answers, in whatever language the page is in by then — and it
    // follows the page's EN | ES toggle like everything else (it never sets the language itself)
    const unsub = langSignal.subscribe(() => force((n) => n + 1));
    demoAccountClient.status()
      .then(async (s) => {
        if (!s.demo) return;
        // REQ-1286 — the shared demo account is the team's: this browser is marked internal
        markInternalBrowser(globalThis);
        // a super admin acting as the demo account: the impersonation banner is the one bar
        const who = await adminClient.whoami().catch(() => null);
        if (alive && !who?.impersonating) setShown(true);
      })
      .catch(() => {/* signed out / backend away — nothing to mark */});
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  // make room: publish the bar's height while it is on screen; release it when it goes
  useEffect(() => {
    const node = el.current;
    if (!shown || !node) return;
    const root = document.documentElement.style;
    const body = document.body.style;
    const measure = () =>
      setBannerRoom(root, body, node.getBoundingClientRect().height);
    measure();
    const ro = typeof ResizeObserver === "function"
      ? new ResizeObserver(measure)
      : null;
    ro?.observe(node);
    return () => {
      ro?.disconnect();
      clearBannerRoom(root, body);
    };
  }, [shown]);

  if (!shown) return null;

  async function reset() {
    setPhase("resetting");
    try {
      await demoAccountClient.reset();
      // the restored demo, from its front door — nothing of the page that was open is still true
      globalThis.location.href = "/dashboard";
    } catch {
      setPhase("failed");
    }
  }

  const busy = phase === "resetting";
  const asking = phase === "asking" || busy;
  const ghost =
    "padding:4px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.7);background:transparent;color:#fff;cursor:pointer;font:inherit;font-weight:700;white-space:nowrap";
  const solid =
    "padding:4px 12px;border-radius:8px;border:1px solid #F5C400;background:#F5C400;color:#0b2b33;cursor:pointer;font:inherit;font-weight:800;white-space:nowrap";
  const plain =
    "padding:4px 8px;border:0;background:transparent;color:#fff;cursor:pointer;font:inherit;font-weight:600;text-decoration:underline;white-space:nowrap";

  return (
    <div
      ref={el}
      data-demo-skip
      role="status"
      data-cy="demo-account-bar"
      style="position:fixed;top:0;left:0;right:0;z-index:9998;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap;padding:6px 14px;background:#144852;color:#fff;font-size:13px;line-height:1.35;font-family:inherit"
    >
      <strong
        data-cy="demo-account-badge"
        style="padding:1px 8px;border-radius:999px;background:#F5C400;color:#0b2b33;font-size:11px;letter-spacing:.08em;font-weight:800"
      >
        {t("demoAccount.badge")}
      </strong>
      <span data-cy="demo-account-notice">
        {asking
          ? t("demoAccount.resetAsk")
          : phase === "failed"
          ? t("demoAccount.resetFailed")
          : t("demoAccount.notice")}
      </span>
      {asking
        ? (
          <>
            <button
              type="button"
              data-cy="demo-account-reset-yes"
              style={solid}
              disabled={busy}
              onClick={reset}
            >
              {busy ? t("demoAccount.resetting") : t("demoAccount.resetYes")}
            </button>
            {busy ? null : (
              <button
                type="button"
                data-cy="demo-account-reset-no"
                style={plain}
                onClick={() => setPhase("idle")}
              >
                {t("demoAccount.resetNo")}
              </button>
            )}
          </>
        )
        : (
          <button
            type="button"
            data-cy="demo-account-reset"
            style={ghost}
            onClick={() => setPhase("asking")}
          >
            {t("demoAccount.reset")}
          </button>
        )}
    </div>
  );
}
