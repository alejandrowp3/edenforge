import { z } from "zod";
import { limits } from "./limits.ts";
import { hasInvalidText } from "./text.ts";

export const videoId = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
export const videoSchema = z.strictObject({
  id: videoId,
  start: z.number().int().min(0).max(limits.videoStart).optional(),
  note: z
    .string()
    .trim()
    .min(1)
    .max(limits.videoNote)
    .refine((value) => !hasInvalidText(value), "Invalid text encoding.")
    .optional(),
});
export type VideoReference = z.infer<typeof videoSchema>;
export const videosSchema = z
  .array(videoSchema)
  .max(limits.videos)
  .transform((videos) =>
    videos.filter(
      (v, index) => videos.findIndex((other) => other.id === v.id) === index,
    ),
  );

function seconds(input: string): number | null {
  const text = input.trim().toLowerCase();
  let result: number;
  if (/^\d+s?$/.test(text)) result = Number(text.replace(/s$/, ""));
  else if (/^\d+(?::[0-5]\d){1,2}$/.test(text))
    result = text.split(":").reduce((n, part) => n * 60 + Number(part), 0);
  else {
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
    if (!m || (!m[1] && !m[2] && !m[3])) return null;
    result =
      Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
  }
  return Number.isSafeInteger(result) &&
    result >= 0 &&
    result <= limits.videoStart
    ? result
    : null;
}

/** Start-time text (`90`, `1:30`, `1:02:03`, `1m30s`) as whole seconds within the limit, or null. */
export const parseStartTime = seconds;

export type VideoParseResult =
  | { ok: true; video: VideoReference; warning?: "timestamp-ignored" }
  | { ok: false; code: "video-invalid" };

/** Accept a URL only, never HTML; no network request is made. */
export function parseYouTubeReference(
  input: string,
  options: { startOverride?: string | number } = {},
): VideoParseResult {
  const raw = input.trim();
  if (raw.length > 2048 || /[<>\u0000-\u001f\u007f]/.test(raw))
    return { ok: false, code: "video-invalid" };
  // URL normalizes default ports away, so reject an explicit port before parsing.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(raw)?.[1];
  if (!authority || authority.includes(":") || authority.includes("@"))
    return { ok: false, code: "video-invalid" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, code: "video-invalid" };
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port
  )
    return { ok: false, code: "video-invalid" };
  const host = url.hostname;
  let id: string | null = null;
  if (host === "youtu.be")
    id = /^\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  else if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) {
    if (url.pathname === "/watch" && url.searchParams.getAll("v").length === 1)
      id = url.searchParams.get("v");
    else
      id =
        /^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})\/?$/.exec(
          url.pathname,
        )?.[1] ?? null;
  } else if (
    host === "youtube-nocookie.com" ||
    host === "www.youtube-nocookie.com"
  )
    // D-S2-1 §22.2 item 9: exactly these two hosts, and only the /embed/<id> path. No other nocookie host.
    id = /^\/embed\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  if (!videoId.safeParse(id).success)
    return { ok: false, code: "video-invalid" };
  const stamp =
    options.startOverride !== undefined
      ? String(options.startOverride)
      : (url.searchParams.get("t") ?? url.searchParams.get("start"));
  const start =
    stamp === null || stamp === undefined || stamp.trim() === ""
      ? null
      : seconds(stamp);
  return {
    ok: true,
    video: { id: id!, ...(start !== null ? { start } : {}) },
    ...(stamp != null && stamp.trim() !== "" && start === null
      ? { warning: "timestamp-ignored" as const }
      : {}),
  };
}
