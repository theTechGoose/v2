import { useEffect, useState } from "preact/hooks";
// NW-34 (REQ-012): ONE as-you-type phone mask, shared with every customer input.
import { formatPhoneInput } from "../../shared/quote-flow/format-helpers.ts";
import { langSignal } from "../lib/lang.ts";
import { t } from "../lib/i18n.ts";
import { landingClient } from "../clients/landing.ts";
import { ApiError } from "../lib/api.ts";
import { stashDevCode } from "../lib/dev-code.ts";
import {
  rejoinTarget,
  signedInNow,
  watchLoginRejoin,
} from "../lib/login-rejoin.ts";

/**
 * LoginForm — the clean, login-branded phone entry used by /login
 * (roadmap p.13). Reuses the exact same OTP flow as the landing contact
 * form: send a code, then hand off to /verify for the 6-digit step.
 *
 * REQ-1200 — `mode="signup"` is the same form on /signup (the pricing buttons' page): the first
 * code a number verifies makes its account (VerifyOtp finds or creates the user), so signing up is
 * this very flow; only the helper line and the hand-off's origin differ (/verify's Edit link
 * returns to /signup).
 */

function toE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+")) return "+" + digits;
  if (digits.length === 10) return "+1" + digits;
  return "+" + digits;
}

export default function LoginForm(
  { mode }: { mode?: "signup" } = {},
) {
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const lang = langSignal.value;

  // REQ-879 (demo-loop cycle dm5, m3) — this page was rendered with no session, so it runs no
  // demo code. When she comes back to it after signing in again in another tab (the shared
  // cookie is live), it goes on to ?next= (or the dashboard): that page has the session, mounts
  // the demo overlay and claims the stage.
  useEffect(() =>
    watchLoginRejoin({
      win: globalThis,
      doc: document,
      signedIn: () => signedInNow(),
      go: (to) => globalThis.location.replace(to),
      target: rejoinTarget(globalThis.location.search),
    }), []);

  async function onSubmit(e: Event) {
    e.preventDefault();
    setErr(null);
    const e164 = toE164(phone);
    if (e164.replace(/\D/g, "").length < 10) {
      setErr(t("loginForm.phoneIncomplete"));
      return;
    }
    setSubmitting(true);
    try {
      const sent = await landingClient.sendOtp({
        phoneNumber: e164,
        language: lang,
      });
      stashDevCode(e164, sent.devCode); // REQ-082 — /verify shows it on the fakes
      // REQ-351: /verify's Edit returns to the page the code was sent from
      globalThis.location.href = mode === "signup"
        ? `/verify?phone=${encodeURIComponent(e164)}&lang=${lang}&from=signup`
        : `/verify?phone=${encodeURIComponent(e164)}&lang=${lang}&from=login`;
    } catch (error) {
      const msg = error instanceof ApiError
        ? `${error.status}`
        : t("loginForm.sendFailed");
      setErr(`Error: ${msg}`);
    } finally {
      setSubmitting(false);
    }
  }

  const inputStyle =
    "width:100%;box-sizing:border-box;padding:18px 16px;border:2px solid var(--border,#d8dcd5);border-radius:14px;font:inherit;font-weight:800;font-size:22px;letter-spacing:0.02em;text-align:center;background:#fff;color:var(--fg)";

  return (
    <form
      onSubmit={onSubmit}
      style="display:flex;flex-direction:column;gap:14px;text-align:left"
    >
      <label style="display:block">
        <span style="display:block;font-size:13px;font-weight:700;color:var(--fg-muted,#6b7560);margin-bottom:6px">
          {t("loginForm.phoneLabel")}
        </span>
        <input
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          autoFocus
          value={formatPhoneInput(phone)}
          onInput={(e) => setPhone((e.target as HTMLInputElement).value)}
          placeholder={t("loginForm.phonePlaceholder")}
          required
          style={inputStyle}
        />
      </label>
      {err
        ? (
          <p style="color:#a83b3b;font-size:14px;margin:0" role="alert">
            {err}
          </p>
        )
        : null}
      <button
        type="submit"
        disabled={submitting}
        style="appearance:none;border:0;border-radius:12px;padding:14px 18px;background:var(--brand-green,#519843);color:#fff;font:inherit;font-weight:800;font-size:16px;cursor:pointer"
      >
        {submitting ? "…" : t("loginForm.submit")}
      </button>
      <p style="color:var(--fg-muted,#6b7560);font-size:13px;margin:2px 0 0;text-align:center">
        {mode === "signup" ? t("signupForm.helper") : t("loginForm.helper")}
      </p>
    </form>
  );
}
