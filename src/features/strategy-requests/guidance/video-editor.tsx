"use client";

import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { AlertTriangle, ExternalLink, Trash2 } from "lucide-react";
import { cn } from "../../../lib/cn";
import { Button, IconButton, buttonClass } from "../../../components/ui/button";
import { limits } from "../limits.ts";
import type { VideoReference } from "../video.ts";
import { formatStart, watchUrl } from "../video-embed.ts";
import {
  addVideo,
  canAddVideo,
  removeVideo,
  setVideoNote,
  setVideoStart,
  videoEditorValidity,
  type VideoEditorValidity,
} from "./video-operations.ts";

const control =
  "h-11 w-full min-w-0 rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text placeholder:text-text-3 disabled:opacity-60 aria-[invalid=true]:border-error focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const label = "font-serif text-[13.5px] font-semibold text-text";
const hint = "font-sans text-[13px] text-text-2";
const errorText =
  "flex items-start gap-1.5 font-sans text-[13px] font-medium text-error";
const START_HINT = "m:ss or h:mm:ss, up to 11:59:59";

function without<T>(record: Record<string, T>, key: string) {
  const next = { ...record };
  delete next[key];
  return next;
}

const messages = {
  invalid: "That is not a supported YouTube link.",
  duplicate: "This video is already attached.",
  pending: "Add this link, or clear the field, before sending.",
} as const;

/**
 * Read by the parent at the moment it sends (P8-B gate B). It answers from
 * what the person has typed so far, updated in the input handlers themselves,
 * so a change made just before a click or a key press is never missed the way
 * an effect-reported validity could be.
 */
export type VideoEditorHandle = {
  /** The editor as it is now, for this list. Shows the problem beside its field and focuses it. */
  check(videos: readonly VideoReference[]): VideoEditorValidity;
  /** The same answer, without showing or focusing anything. */
  peek(videos: readonly VideoReference[]): VideoEditorValidity;
};

/**
 * Video attachments for a request or a proposal (approved design): each attached video shows its description and
 * start time as editable fields, a YouTube link and Remove; below, "Paste a YouTube link" with Add until the limit.
 * Controlled: `onChange` always receives a list valid for `videosSchema`. Nothing is loaded from YouTube here; the
 * player stays in `VideoCard`, behind an explicit Play. Typed start text that does not parse stays in the field with
 * an error and the stored start is left unchanged; `onValidityChange` reports that, and a typed link that was never
 * added, so the parent can refuse to send (see docs/strategy-requests-p8.md, "Video editor validity"). Local state
 * (typed link, start text) belongs to this instance: give the editor a new React `key` to load another proposal.
 */
export function VideoAttachmentsEditor({
  videos,
  onChange,
  disabled = false,
  owner = "proposal",
  onValidityChange,
  handle,
}: {
  videos: readonly VideoReference[];
  onChange: (videos: VideoReference[]) => void;
  disabled?: boolean;
  /** Used in the limit message: "Three videos is the most a proposal can hold." */
  owner?: "proposal" | "request";
  /** Called on mount and whenever the validity changes. Send only while `valid` is true. */
  onValidityChange?: (validity: VideoEditorValidity) => void;
  /** Synchronous validity for a parent that sends (see `VideoEditorHandle`). */
  handle?: Ref<VideoEditorHandle>;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);
  const [input, setInput] = useState("");
  const [error, setError] = useState<keyof typeof messages>();
  const [notice, setNotice] = useState("");
  // Start text being typed, by video id (ids are unique in the list), and which of them do not parse.
  const [startText, setStartText] = useState<Record<string, string>>({});
  const [startInvalid, setStartInvalid] = useState<Record<string, boolean>>({});
  // The same two facts, written in the handlers as they happen (see VideoEditorHandle).
  const typedLink = useRef("");
  const invalidStarts = useRef<Record<string, boolean>>({});
  const setTypedLink = (value: string) => {
    typedLink.current = value;
    setInput(value);
  };
  const markStart = (videoId: string, invalid: boolean | undefined) => {
    invalidStarts.current =
      invalid === undefined
        ? without(invalidStarts.current, videoId)
        : { ...invalidStarts.current, [videoId]: invalid };
    setStartInvalid(invalidStarts.current);
  };
  const now = (list: readonly VideoReference[]) =>
    videoEditorValidity(
      list,
      invalidStarts.current,
      canAddVideo(list) ? typedLink.current : "",
    );
  useImperativeHandle(handle, () => ({
    peek: now,
    check(list) {
      const result = now(list);
      if (result.pendingLink) {
        setError("pending");
        root.current
          ?.querySelector<HTMLElement>(`#${CSS.escape(`${id}-url`)}`)
          ?.focus();
      } else if (result.invalidStarts.length)
        root.current
          ?.querySelector<HTMLElement>(
            `[data-video-start="${result.invalidStarts[0]! - 1}"]`,
          )
          ?.focus();
      return result;
    },
  }));

  const full = !canAddVideo(videos);
  // A link left in the field is unresolved only while the field is shown (below the limit).
  const validity = videoEditorValidity(videos, startInvalid, full ? "" : input);
  const report = useRef(onValidityChange);
  useEffect(() => {
    report.current = onValidityChange;
  });
  const validityKey = JSON.stringify(validity);
  useEffect(() => {
    report.current?.(JSON.parse(validityKey) as VideoEditorValidity);
  }, [validityKey]);

  useEffect(() => {
    const selector = focusNext.current;
    if (!selector) return;
    focusNext.current = null;
    root.current?.querySelector<HTMLElement>(selector)?.focus();
  });

  const add = () => {
    const result = addVideo(videos, input);
    if (!result.ok) {
      if (result.error !== "limit") setError(result.error);
      focusNext.current = `#${CSS.escape(`${id}-url`)}`;
      return;
    }
    setTypedLink("");
    setError(undefined);
    setNotice(
      result.warning === "timestamp-ignored"
        ? "Video added. Its timestamp was not recognised, so it starts from the beginning."
        : "Video added.",
    );
    focusNext.current = `[data-video-note="${result.videos.length - 1}"]`;
    onChange(result.videos);
  };

  const remove = (index: number) => {
    const video = videos[index]!;
    setStartText((all) => without(all, video.id));
    markStart(video.id, undefined);
    setNotice(`Video ${index + 1} removed.`);
    focusNext.current = `#${CSS.escape(`${id}-url`)}`;
    onChange(removeVideo(videos, index));
  };

  const editStart = (index: number, text: string) => {
    const video = videos[index]!;
    setStartText((all) => ({ ...all, [video.id]: text }));
    const result = setVideoStart(videos, index, text);
    markStart(video.id, !result.ok);
    if (result.ok) onChange(result.videos);
  };

  return (
    <div
      ref={root}
      data-video-editor-valid={validity.valid}
      role="group"
      aria-labelledby={`${id}-heading`}
      className="flex min-w-0 flex-col gap-2.5"
    >
      <span id={`${id}-heading`} className={label}>
        Videos{" "}
        <span className="font-normal text-text-3">
          (optional · up to {limits.videos})
        </span>
      </span>

      {videos.length > 0 && (
        <ol className="flex min-w-0 flex-col gap-2.5">
          {videos.map((video, index) => {
            const n = index + 1;
            const text =
              startText[video.id] ??
              (video.start ? formatStart(video.start) : "");
            const invalid = startInvalid[video.id] === true;
            return (
              <li
                key={video.id}
                data-video={video.id}
                className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface p-3 sm:p-3.5"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-1">
                    <span className="font-serif text-[15px] font-semibold text-text">
                      Video {n}
                    </span>
                    <span className="font-sans text-[13px] text-text-3 [overflow-wrap:anywhere]">
                      youtube.com · starts at{" "}
                      <span className="font-numeric">
                        {formatStart(video.start ?? 0)}
                      </span>
                    </span>
                  </div>
                  <a
                    href={watchUrl(video)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open video ${n} on YouTube (opens in a new tab)`}
                    className={buttonClass("tertiary", "px-2.5 text-[14px]")}
                  >
                    <ExternalLink aria-hidden="true" size={15} />
                    YouTube
                  </a>
                  <IconButton
                    label={`Remove video ${n}`}
                    data-video-remove
                    disabled={disabled}
                    onClick={() => remove(index)}
                  >
                    <Trash2 aria-hidden="true" size={18} />
                  </IconButton>
                </div>
                <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <label htmlFor={`${id}-note-${index}`} className={label}>
                      Description{" "}
                      <span className="font-normal text-text-3">
                        (optional)
                      </span>
                      <span className="sr-only"> for video {n}</span>
                    </label>
                    <input
                      id={`${id}-note-${index}`}
                      data-video-note={index}
                      type="text"
                      value={video.note ?? ""}
                      maxLength={limits.videoNote}
                      disabled={disabled}
                      placeholder="What should people notice?"
                      onChange={(event) =>
                        onChange(
                          setVideoNote(videos, index, event.target.value),
                        )
                      }
                      className={control}
                    />
                  </div>
                  <div className="flex w-full flex-col gap-1.5 sm:w-[200px]">
                    <label htmlFor={`${id}-start-${index}`} className={label}>
                      Starts at<span className="sr-only"> for video {n}</span>
                    </label>
                    <input
                      id={`${id}-start-${index}`}
                      data-video-start={index}
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={text}
                      disabled={disabled}
                      placeholder="0:00"
                      aria-invalid={invalid || undefined}
                      aria-describedby={`${id}-start-hint-${index}`}
                      onChange={(event) => editStart(index, event.target.value)}
                      onBlur={() => {
                        // Once valid, show the normalized form (90 → 1:30).
                        if (!invalid)
                          setStartText((all) => without(all, video.id));
                      }}
                      className={control}
                    />
                    <span
                      id={`${id}-start-hint-${index}`}
                      className={invalid ? errorText : hint}
                    >
                      {invalid && (
                        <AlertTriangle
                          aria-hidden="true"
                          size={15}
                          className="mt-px shrink-0"
                        />
                      )}
                      {invalid ? `Use ${START_HINT}.` : START_HINT}
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {full ? (
        <p className={hint}>Three videos is the most a {owner} can hold.</p>
      ) : (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-url`} className={label}>
            Paste a YouTube link
          </label>
          <div className="flex min-w-0 gap-2">
            <input
              id={`${id}-url`}
              type="url"
              inputMode="url"
              autoComplete="off"
              value={input}
              disabled={disabled}
              placeholder="https://youtu.be/…"
              aria-invalid={error ? true : undefined}
              aria-describedby={cn(
                `${id}-url-hint`,
                error && `${id}-url-error`,
              )}
              onChange={(event) => {
                setTypedLink(event.target.value);
                if (error) setError(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                }
              }}
              className={cn(control, "flex-1")}
            />
            <Button
              disabled={disabled || input.trim() === ""}
              onClick={add}
              data-video-add
            >
              Add<span className="sr-only"> video</span>
            </Button>
          </div>
          <span id={`${id}-url-hint`} className={hint}>
            Standard links, youtu.be and timestamps work. Only the video ID is
            saved, never embed code.
          </span>
          {error && (
            <span id={`${id}-url-error`} role="alert" className={errorText}>
              <AlertTriangle
                aria-hidden="true"
                size={15}
                className="mt-px shrink-0"
              />
              {messages[error]}
            </span>
          )}
        </div>
      )}
      <p role="status" className="sr-only">
        {notice}
      </p>
    </div>
  );
}
