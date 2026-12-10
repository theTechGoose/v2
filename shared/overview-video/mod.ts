/**
 * REQ-1208 — the DocuMonster / Nobel meeting of 2026-12-07: "The team agreed to embed an overview
 * video featuring real people directly beneath the primary landing page form." — and the launch
 * task list: "Place the finished overview video near the top of the landing page. Ensure the video
 * scales correctly across screen sizes. … This task depends on completion of the overview video."
 *
 * The campaign page's overview video, said once. The list is EMPTY until the video is final (Hans
 * records it with the team and Kurt edits it; Nobel reviews it): the page then shows no video
 * section at all — never a placeholder, never a draft. Publishing it is one entry here per
 * language: the file under front-end/static, its poster frame, its pixel size (the section keeps
 * that shape at every width) and its caption tracks ("captions are included"). A language without
 * a video of its own shows the other language's, whose captions carry it.
 */
export type VideoLang = "es" | "en";

export interface OverviewVideoCaption {
  /** a WebVTT file under front-end/static */
  src: string;
  /** the track's language: "es", "en" */
  srclang: string;
  /** the name in the player's captions menu */
  label: string;
}

export interface OverviewVideo {
  /** an .mp4 (H.264 + AAC) under front-end/static */
  src: string;
  /** the frame shown before it plays */
  poster: string;
  /** the video's own pixel size — the section keeps this shape */
  width: number;
  height: number;
  captions: OverviewVideoCaption[];
}

/** nothing is published until the video is final */
export const OVERVIEW_VIDEOS: Partial<Record<VideoLang, OverviewVideo>> = {};

/** the language's video, else the other language's, else none */
export function overviewVideoFor(
  lang: VideoLang,
  videos: Partial<Record<VideoLang, OverviewVideo>> = OVERVIEW_VIDEOS,
): OverviewVideo | null {
  return videos[lang] ?? videos[lang === "es" ? "en" : "es"] ?? null;
}
