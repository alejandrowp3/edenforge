import { videoSchema, type VideoReference } from "./video.ts";

/**
 * D-S2-1 (docs/strategy-requests-technical-plan.md §22): every URL and iframe attribute is rebuilt here from a
 * validated reference. Nothing in this module touches the network or the DOM.
 */
export const embedOrigin = "https://www.youtube-nocookie.com";
export const embedFrame = {
  /** Error 153 regression guard: without this the player refuses to play under the page's `no-referrer` policy. */
  referrerPolicy: "origin",
  sandbox:
    "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox",
  allow: "fullscreen",
  loading: "lazy",
} as const;

/** Parse again at the boundary so a component never renders an unvalidated reference. */
export function validVideo(input: unknown): VideoReference | null {
  const parsed = videoSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

/** `start` is the only query parameter. Zero or absent means no parameter. */
export function embedUrl(video: VideoReference): string {
  const start = video.start ? `?start=${video.start}` : "";
  return `${embedOrigin}/embed/${video.id}${start}`;
}

export function watchUrl(video: VideoReference): string {
  const start = video.start ? `&t=${video.start}s` : "";
  return `https://www.youtube.com/watch?v=${video.id}${start}`;
}

/** 75 → "1:15", 3725 → "1:02:05". */
export function formatStart(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
