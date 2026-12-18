/**
 * REQ-080 — the Meta Pixel on the ad funnel (Raphael, 2026-10-15: "i want
 * to do facebook adverts here, need a tracking pixel to track conversions").
 *
 * `<MetaPixel>` is rendered once, in the app shell's <head>, and paints
 * nothing unless the page is one of the funnel's (shared/meta-pixel/pixel.ts
 * isPixelPage) and a loader is configured: Meta's on the real deploy with
 * META_PIXEL_ID set, the app's own fake when DENO_DEPLOY is unset, nothing
 * on the real deploy without an id.
 *
 * `<MetaPixelEvent>` is what a funnel page puts in its <Head> for the one
 * conversion that page is: Lead on the code page; AddPaymentInfo, Purchase
 * and Subscribe where the receipt lands; StartTrial where a first pick of
 * Monster Free comes back (REQ-1274 — CompleteRegistration is the app's
 * first landing past setup, handed to the shell as `events`).
 */
import {
  isPixelPage,
  pixelBootScript,
  pixelConfig,
  type PixelEvent,
  pixelEventScript,
  pixelLoadOf,
  pixelNoscriptSrc,
} from "../../shared/meta-pixel/pixel.ts";
import {
  autoEventsConfig,
  pixelAutoEventsScript,
} from "../../shared/meta-pixel/standard-events.ts";

const CONFIG = typeof Deno !== "undefined"
  ? pixelConfig({
    META_PIXEL_ID: Deno.env.get("META_PIXEL_ID"),
    DENO_DEPLOY: Deno.env.get("DENO_DEPLOY"),
    DENO_DEPLOYMENT_ID: Deno.env.get("DENO_DEPLOYMENT_ID"),
  })
  : null;

/** REQ-1289 — when Meta's library loads: as the snippet runs, or (the deploy's switch) at the
 *  visitor's first touch, key or scroll */
const LOAD = typeof Deno !== "undefined"
  ? pixelLoadOf({ META_PIXEL_LOAD: Deno.env.get("META_PIXEL_LOAD") })
  : "now";

/**
 * REQ-1274 — `events`: what a page OUTSIDE the funnel says this one load is (the dashboard's
 * registration landing, routes/dashboard/_middleware.ts). The pixel then loads for that load
 * alone, quietly — Meta's own collection of button clicks and page metadata is off on a page of
 * the app — fires those events, and runs no site-wide script. A funnel page gets the snippet, the
 * site-wide events script (shared/meta-pixel/standard-events.ts: ViewContent, AddToCart,
 * InitiateCheckout, Contact, FindLocation, Search) and any `events` after them.
 */
export default function MetaPixel(
  { path, events }: { path: string; events?: readonly PixelEvent[] },
) {
  const funnel = isPixelPage(path);
  const due = events ?? [];
  if (!CONFIG || (!funnel && due.length === 0)) return null;
  return (
    <>
      <script
        data-meta-pixel-boot={CONFIG.mode}
        // Server-built snippet (the loader url and the id come from env, never from a request).
        // deno-lint-ignore react-no-danger
        dangerouslySetInnerHTML={{
          __html: pixelBootScript(CONFIG, { quiet: !funnel, load: LOAD }),
        }}
      />
      {funnel
        ? (
          <script
            data-meta-pixel-auto=""
            // Server-built: the page's path (JSON, `<` escaped), the plans' prices, the house's links.
            // deno-lint-ignore react-no-danger
            dangerouslySetInnerHTML={{
              __html: pixelAutoEventsScript(autoEventsConfig(path)),
            }}
          />
        )
        : null}
      {due.map((event) => <MetaPixelEvent key={event.eventId} event={event} />)}
      {CONFIG.mode === "real"
        ? (
          <noscript>
            <img
              height="1"
              width="1"
              style="display:none"
              alt=""
              src={pixelNoscriptSrc(CONFIG.id)}
            />
          </noscript>
        )
        : null}
    </>
  );
}

export function MetaPixelEvent({ event }: { event: PixelEvent }) {
  return (
    <script
      data-meta-pixel-event={event.name}
      // Server-built from the event's name, id and numbers — no user text.
      // deno-lint-ignore react-no-danger
      dangerouslySetInnerHTML={{ __html: pixelEventScript(event) }}
    />
  );
}
