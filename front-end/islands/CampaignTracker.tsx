import { useEffect } from "preact/hooks";
import {
  type EventParams,
  trackCampaignEvent,
  type TrackTarget,
  videoMilestones,
} from "../../shared/campaign-events/mod.ts";
import { captureAttribution } from "../lib/attribution.ts";
import type { Lang } from "../lib/lang.ts";

/**
 * REQ-1209 / REQ-1210 — the campaign page's tracker (routes/try-monster-assist.tsx mounts one).
 * It paints nothing. Once the page is running it:
 *
 *  - keeps the campaign the visit arrived with (lib/attribution.ts captureAttribution — the UTM
 *    parameters and the click ids on the URL), so the form's post carries it whatever the visitor
 *    opens in between;
 *  - reports a click on a call to action (`data-ev="cta"`: where it is — its own or its section's
 *    `data-ev-loc` — and its text) and a click on a phone link (any `tel:`);
 *  - reports the overview video's start, each quarter it crosses and its end, once each per page
 *    view (REQ-1208) — listened for on the document in the capture phase, since a media element's
 *    events do not bubble;
 *  - closes the phone's menu once a link in it is followed (REQ-1205), so it never stays over the
 *    section the visitor asked for.
 *
 * The form reports its own events (islands/Landing4Lead.tsx). One event is one name with one
 * trigger (shared/campaign-events); this only says when.
 */
export default function CampaignTracker(
  { variant, lang }: {
    /** what every event of this page says it came from: "try-monster-assist" */
    variant: string;
    lang: Lang;
  },
) {
  useEffect(() => {
    captureAttribution();
    const w = globalThis as unknown as TrackTarget;
    const context: EventParams = { page_variant: variant, page_lang: lang };

    const onClick = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.("a, button");
      if (!el) return;
      const menu = el.closest("details[data-tma-menu]") as
        | HTMLDetailsElement
        | null;
      if (menu && el.tagName === "A") menu.open = false;
      const href = el.getAttribute("href") ?? "";
      const where = el.closest("[data-ev-loc]")?.getAttribute("data-ev-loc") ??
        "";
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(
        0,
        80,
      );
      const params = { click_location: where, click_text: text };
      if (href.startsWith("tel:")) {
        trackCampaignEvent("phone_click", params, w, context);
      } else if (el.getAttribute("data-ev") === "cta") {
        trackCampaignEvent("cta_click", params, w, context);
      }
    };

    /** per video element: how far it was last seen, and what was already said */
    const seen = new WeakMap<
      HTMLVideoElement,
      { pct: number; started: boolean; ended: boolean }
    >();
    const stateOf = (v: HTMLVideoElement) => {
      let s = seen.get(v);
      if (!s) seen.set(v, s = { pct: 0, started: false, ended: false });
      return s;
    };
    const videoOf = (e: Event): HTMLVideoElement | null => {
      const v = e.target as HTMLVideoElement | null;
      return v && v.tagName === "VIDEO" && v.closest?.('[data-cy="tma-video"]')
        ? v
        : null;
    };
    const progress = (v: HTMLVideoElement, pct: number) => {
      const s = stateOf(v);
      for (const m of videoMilestones(s.pct, pct)) {
        trackCampaignEvent("video_progress", { video_percent: m }, w, context);
      }
      if (pct > s.pct) s.pct = pct;
    };
    const onPlay = (e: Event) => {
      const v = videoOf(e);
      if (!v) return;
      const s = stateOf(v);
      if (s.started) return;
      s.started = true;
      trackCampaignEvent("video_start", {}, w, context);
    };
    const onTime = (e: Event) => {
      const v = videoOf(e);
      if (!v || !(v.duration > 0)) return;
      progress(v, (v.currentTime / v.duration) * 100);
    };
    const onEnded = (e: Event) => {
      const v = videoOf(e);
      if (!v) return;
      const s = stateOf(v);
      if (s.ended) return;
      s.ended = true;
      // a short video's last reading can stop short of a quarter: the end has crossed them all
      progress(v, 100);
      trackCampaignEvent("video_complete", {}, w, context);
    };

    document.addEventListener("click", onClick, true);
    document.addEventListener("play", onPlay, true);
    document.addEventListener("timeupdate", onTime, true);
    document.addEventListener("ended", onEnded, true);
    document.documentElement.setAttribute("data-campaign-tracker", variant);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("play", onPlay, true);
      document.removeEventListener("timeupdate", onTime, true);
      document.removeEventListener("ended", onEnded, true);
    };
  }, []);
  return null;
}
