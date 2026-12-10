import type { OverviewVideo } from "../../shared/overview-video/mod.ts";

/**
 * REQ-1208 — the DocuMonster / Nobel meeting of 2026-12-07: "The team agreed to embed an overview
 * video featuring real people directly beneath the primary landing page form." The launch task
 * list: "Place the finished overview video near the top of the landing page. Ensure the video
 * scales correctly across screen sizes. Test playback on desktop and mobile devices."
 *
 * The campaign page's second section, straight under the form. A real <video>: the browser's own
 * controls, the poster frame until it is played, only its metadata fetched before that (the page's
 * first screen is not slowed by it), inline on a phone (`playsInline` — no forced full screen),
 * its caption tracks offered, and never started by the page: the visitor starts it, which is also
 * the moment the "video_start" event means (islands/CampaignTracker.tsx listens). The frame keeps
 * the video's own shape at every width (aspect-ratio from its pixel size), so nothing jumps when
 * it loads. No video published (shared/overview-video) — no section.
 */
export default function OverviewVideoSection(
  { video, heading, aria }: {
    video: OverviewVideo | null;
    heading: string;
    aria: string;
  },
) {
  if (!video) return null;
  return (
    <section class="tma-video" data-cy="tma-video" aria-label={aria}>
      <h2 class="l2-h tma-video__h">{heading}</h2>
      <div
        class="tma-video__frame"
        style={`aspect-ratio:${video.width} / ${video.height}`}
      >
        <video
          class="tma-video__el"
          data-cy="tma-video-el"
          controls
          playsInline
          preload="metadata"
          poster={video.poster}
          width={video.width}
          height={video.height}
        >
          <source src={video.src} type="video/mp4" />
          {video.captions.map((c, i) => (
            <track
              key={c.src}
              kind="captions"
              src={c.src}
              srclang={c.srclang}
              label={c.label}
              default={i === 0}
            />
          ))}
        </video>
      </div>
    </section>
  );
}
