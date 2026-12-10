import { limits } from "../limits.ts";
import {
  parseStartTime,
  parseYouTubeReference,
  type VideoReference,
} from "../video.ts";

/**
 * Pure edits over the P1 `VideoReference[]` (request and proposal videos share the shape). The list stays valid for
 * `videosSchema` after every edit: unique ids, at most `limits.videos`, a blank note stored as absent.
 */
export type AddVideoResult =
  | { ok: true; videos: VideoReference[]; warning?: "timestamp-ignored" }
  | { ok: false; error: "invalid" | "duplicate" | "limit" };

export const canAddVideo = (videos: readonly VideoReference[]) =>
  videos.length < limits.videos;

export function addVideo(
  videos: readonly VideoReference[],
  input: string,
): AddVideoResult {
  if (!canAddVideo(videos)) return { ok: false, error: "limit" };
  const parsed = parseYouTubeReference(input);
  if (!parsed.ok) return { ok: false, error: "invalid" };
  if (videos.some((v) => v.id === parsed.video.id))
    return { ok: false, error: "duplicate" };
  return {
    ok: true,
    videos: [...videos, parsed.video],
    ...(parsed.warning ? { warning: parsed.warning } : {}),
  };
}

export const removeVideo = (videos: readonly VideoReference[], index: number) =>
  videos.filter((_, i) => i !== index);

export function moveVideo(
  videos: readonly VideoReference[],
  from: number,
  to: number,
): VideoReference[] {
  const next = videos.slice();
  if (from === to || to < 0 || to >= next.length || !next[from]) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** A note that is blank after trimming is removed, because the schema rejects an empty note. Capped, not trimmed. */
export function setVideoNote(
  videos: readonly VideoReference[],
  index: number,
  note: string,
): VideoReference[] {
  return videos.map((video, i) => {
    if (i !== index) return video;
    const { note: _old, ...rest } = video;
    void _old;
    return note.trim() === ""
      ? rest
      : { ...rest, note: note.slice(0, limits.videoNote) };
  });
}

/**
 * Applies a typed start time. Blank means "from the beginning" (no `start`). Unparseable or out-of-range text returns
 * `ok: false` and the list unchanged, so the caller keeps the person's text and shows the error.
 */
export function setVideoStart(
  videos: readonly VideoReference[],
  index: number,
  text: string,
): { ok: boolean; videos: VideoReference[] } {
  const video = videos[index];
  if (!video) return { ok: false, videos: videos.slice() };
  const { start: _old, ...rest } = video;
  void _old;
  if (text.trim() === "")
    return { ok: true, videos: videos.map((v, i) => (i === index ? rest : v)) };
  const seconds = parseStartTime(text);
  if (seconds === null) return { ok: false, videos: videos.slice() };
  const next = seconds === 0 ? rest : { ...rest, start: seconds };
  return { ok: true, videos: videos.map((v, i) => (i === index ? next : v)) };
}

/**
 * What the video editor shows that its `videos` value does not contain yet. A parent form must not send while
 * `valid` is false: an invalid start field still shows its text while the list keeps the previous valid start, and a
 * typed link that was never added is not in the list at all.
 */
export type VideoEditorValidity = {
  valid: boolean;
  /** 1-based numbers of the videos whose start field holds text that does not parse. */
  invalidStarts: number[];
  /** "Paste a YouTube link" holds text that has not been added. */
  pendingLink: boolean;
};

export function videoEditorValidity(
  videos: readonly VideoReference[],
  invalidStartById: Readonly<Record<string, boolean>>,
  pendingInput: string,
): VideoEditorValidity {
  // Only videos still in the list count: a removed or replaced video has no field on screen.
  const invalidStarts = videos.flatMap((video, i) =>
    invalidStartById[video.id] === true ? [i + 1] : [],
  );
  const pendingLink = pendingInput.trim() !== "";
  return {
    valid: !invalidStarts.length && !pendingLink,
    invalidStarts,
    pendingLink,
  };
}
