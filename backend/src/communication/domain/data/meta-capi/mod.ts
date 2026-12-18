import { Injectable } from "#danet/core";
import { onRealDeploy } from "@core/business/real-deploy/mod.ts";
import {
  type CapiEvent,
  capiEvent,
  type CapiEventInput,
  capiEventsUrl,
  type CapiLeadInput,
  type CapiWho,
} from "@communication/domain/business/meta-capi/mod.ts";
import { pixelDatasetId, type PixelEvent } from "#meta-pixel/pixel.ts";

export type { CapiEventInput, CapiLeadInput };

/** REQ-1274 — who and where a shared PixelEvent happened; its time defaults to now */
export type CapiTrackInput = Omit<CapiWho, "eventTimeMs"> & {
  eventTimeMs?: number;
};

export interface CapiResult {
  ok: boolean;
  /** "real": Meta was called; "fake": kept in memory (the gate, a dev box); "off": not configured */
  mode: "real" | "fake" | "off";
  reason?: string;
}

/** Meta answers in well under a second; the form's reply never waits longer than this for it */
const TIMEOUT_MS = 4000;

/**
 * REQ-1211 — MetaCapi: the server's copy of a conversion, sent to Meta's Conversions API
 * (`POST https://graph.facebook.com/<data set>/events`), so a Lead the browser's pixel could not
 * report (an ad blocker, a tracking-protection browser, a tab closed on the thank-you) still
 * counts, and one both reported counts once (the same event name and id — see the business half).
 *
 * Configuration:
 *   - META_CAPI_TOKEN      the data set's Conversions API access token (Events Manager → the data
 *                          set → Settings → Conversions API → Generate access token). A secret:
 *                          only ever in the deploy's environment.
 *   - META_PIXEL_ID        optional — the data set, when it is not the production one the page's
 *                          pixel runs on (shared/meta-pixel PROD_PIXEL_ID); the retired one is
 *                          ignored here as it is there, so the browser and the server always
 *                          report to the same data set.
 *   - META_CAPI_TEST_CODE  optional — Events Manager's "Test events" code: while it is set every
 *                          event ALSO shows in that tab. It still counts — Meta: "Events sent with
 *                          test_event_code are not dropped. They flow into Events Manager and are
 *                          used for targeting and ads measurement purposes." For a dry run only;
 *                          take it off the deploy afterwards.
 *   - META_GRAPH_VERSION   optional — pin a Graph API version ("v21.0"); unversioned otherwise.
 *
 * Off the real deploy (REQ-318: the gate, a dev box, a pin run on fakes) nothing leaves: the event
 * is built and kept in memory (`sent`). On the real deploy without a token nothing is sent and the
 * answer says so — the site runs, the browser's pixel still reports. It never throws, never logs
 * the token, and never holds the request longer than a few seconds: a conversion that could not be
 * reported is not a reason to fail a lead.
 */
@Injectable()
export class MetaCapi {
  /** Test seams (Danet's DI cannot resolve plain constructor params; tests never steer the env) */
  fetchOverride: typeof fetch | null = null;
  tokenOverride: string | null = null;
  datasetOverride: string | null = null;
  testCodeOverride: string | null = null;
  realOverride: boolean | null = null;
  /** the fake's record: what would have gone to Meta (bounded) */
  sent: CapiEvent[] = [];

  /** REQ-1211 — the Lead: `send` with the name Lead */
  lead(input: CapiLeadInput): Promise<CapiResult> {
    return this.send({ ...input, eventName: "Lead" });
  }

  /**
   * REQ-1274 — a shared builder's event (shared/meta-pixel) as it is: its name, its id, its params
   * as the event's custom data (over the caller's own custom keys), with who and where.
   */
  track(event: PixelEvent, who: CapiTrackInput): Promise<CapiResult> {
    return this.send({
      ...who,
      eventTimeMs: who.eventTimeMs ?? Date.now(),
      eventName: event.name,
      eventId: event.eventId,
      custom: { ...(who.custom ?? {}), ...(event.params ?? {}) },
    });
  }

  /** REQ-1274 — any standard event, with exactly the Lead's behaviour; never throws */
  async send(input: CapiEventInput): Promise<CapiResult> {
    // REQ-1286 — a conversion from a browser the team uses is not an ad's: never sent, never kept
    if (input.internal === true) {
      return { ok: false, mode: "off", reason: "internal" };
    }
    let event: CapiEvent;
    try {
      event = await capiEvent(input);
    } catch (err) {
      return {
        ok: false,
        mode: "off",
        reason: `build_failed: ${(err as Error).name}`,
      };
    }
    const real = this.realOverride ?? onRealDeploy();
    if (!real) {
      this.sent.push(event);
      if (this.sent.length > 200) this.sent.shift();
      return { ok: true, mode: "fake" };
    }
    const token = (this.tokenOverride ?? Deno.env.get("META_CAPI_TOKEN") ?? "")
      .trim();
    if (!token) return { ok: false, mode: "off", reason: "no_token" };
    const dataset = this.datasetOverride ??
      pixelDatasetId({ META_PIXEL_ID: Deno.env.get("META_PIXEL_ID") });
    const base = capiEventsUrl(dataset, Deno.env.get("META_GRAPH_VERSION"));
    if (!base) return { ok: false, mode: "off", reason: "no_dataset" };
    const testCode =
      (this.testCodeOverride ?? Deno.env.get("META_CAPI_TEST_CODE") ?? "")
        .trim();
    const scrub = (s: string) => s.split(token).join("[token]").slice(0, 300);
    try {
      const res = await (this.fetchOverride ?? fetch)(
        `${base}?access_token=${encodeURIComponent(token)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            data: [event],
            ...(testCode ? { test_event_code: testCode } : {}),
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      const text = await res.text();
      if (!res.ok) {
        const reason = `meta_${res.status}: ${scrub(text)}`;
        console.warn(
          `[meta-capi] ${event.event_name} ${event.event_id} refused — ${reason}`,
        );
        return { ok: false, mode: "real", reason };
      }
      let received = 0;
      try {
        received = Number(
          (JSON.parse(text) as { events_received?: unknown }).events_received,
        ) || 0;
      } catch {
        // not JSON: nothing was confirmed
      }
      if (received < 1) {
        console.warn(
          `[meta-capi] ${event.event_name} ${event.event_id} — Meta received none`,
        );
        return { ok: false, mode: "real", reason: "meta_received_none" };
      }
      return { ok: true, mode: "real" };
    } catch (err) {
      const reason = `network: ${scrub(String((err as Error).message ?? err))}`;
      console.warn(
        `[meta-capi] ${event.event_name} ${event.event_id} not sent — ${reason}`,
      );
      return { ok: false, mode: "real", reason };
    }
  }
}
