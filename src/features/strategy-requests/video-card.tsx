"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ExternalLink, Play, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { buttonClass } from "../../components/ui/button";
import {
  embedFrame,
  embedUrl,
  formatStart,
  validVideo,
  watchUrl,
} from "./video-embed";

/**
 * Click-to-load YouTube card (D-S2-1). Before Play the page makes no request to YouTube or Google: no thumbnail,
 * no preconnect, no iframe. The iframe exists only while `playing` and disappears on Close and on unmount.
 * Whether the video can actually play is decided inside YouTube's document and cannot be observed from here,
 * so the external link is always visible.
 */
export function VideoCard({
  video,
  label,
  className,
}: {
  /** Validated again here; an invalid reference renders an unavailable card without any link. */
  video: unknown;
  /** Accessible name prefix, for example "Video 2". Defaults to "Video". */
  label?: string;
  className?: string;
}) {
  const ref = validVideo(video);
  // Consent belongs to one video and start time: the key is what the person pressed Play on.
  const key = ref ? `${ref.id}:${ref.start ?? 0}` : null;
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  // A different video or timestamp (or an invalid one) revokes consent during render, so the old iframe is never
  // committed for the new reference, and returning to the earlier video does not resume it.
  if (playingKey !== null && playingKey !== key) setPlayingKey(null);
  const playing = playingKey !== null && playingKey === key;
  const playRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const wasPlaying = useRef(false);
  const noteId = useId();
  const discloseId = useId();

  // Closing unmounts the focused Close button, so focus is returned to Play after the commit.
  // Focus also returns when consent is revoked by a prop change and the focused control disappeared.
  useEffect(() => {
    const lost = wasPlaying.current && !playing;
    wasPlaying.current = playing;
    if (!lost) return;
    const focusLost = document.activeElement === document.body;
    if (restoreFocus.current || focusLost) playRef.current?.focus();
    restoreFocus.current = false;
  }, [playing]);

  const name = label ?? "Video";
  if (!ref)
    return (
      <div
        className={cn(
          "rounded-md border border-border bg-surface p-4 font-sans text-[14px] text-text-2",
          className,
        )}
      >
        {name} is unavailable: the reference is not valid.
      </div>
    );

  const at = ref.start ? ` from ${formatStart(ref.start)}` : "";
  return (
    <section
      aria-label={`${name}${at}`}
      className={cn(
        "min-w-0 rounded-md border border-border bg-surface font-sans",
        className,
      )}
    >
      {playing ? (
        <div className="aspect-video w-full overflow-hidden rounded-t-md bg-sunken">
          <iframe
            title={`${name} player (YouTube)`}
            src={embedUrl(ref)}
            referrerPolicy={embedFrame.referrerPolicy}
            sandbox={embedFrame.sandbox}
            allow={embedFrame.allow}
            loading={embedFrame.loading}
            className="size-full border-0"
          />
        </div>
      ) : (
        <div className="flex min-h-36 flex-col items-start justify-center gap-3 rounded-t-md bg-sunken p-4">
          <button
            ref={playRef}
            type="button"
            onClick={() => setPlayingKey(key)}
            aria-describedby={discloseId}
            className={buttonClass("secondary", "w-full sm:w-auto")}
          >
            <Play aria-hidden="true" size={16} />
            Play video{at}
          </button>
          <p
            id={discloseId}
            className="font-sans text-[13px] leading-snug text-text-2"
          >
            Playing connects your browser to YouTube and Google and tells them
            this site’s address (not the page path). Nothing is loaded until you
            press Play.
          </p>
        </div>
      )}
      <div className="flex flex-col gap-2 p-3">
        {ref.note ? (
          <p
            id={noteId}
            className="text-[14px] leading-snug text-text [overflow-wrap:anywhere]"
          >
            {ref.note}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {playing ? (
            <button
              type="button"
              onClick={() => {
                restoreFocus.current = true;
                setPlayingKey(null);
              }}
              className={buttonClass("secondary", "w-full sm:w-auto")}
            >
              <X aria-hidden="true" size={16} />
              Close player
            </button>
          ) : null}
          <a
            href={watchUrl(ref)}
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby={ref.note ? noteId : undefined}
            className={buttonClass("tertiary", "w-full sm:w-auto")}
          >
            <ExternalLink aria-hidden="true" size={16} />
            Open on YouTube
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </div>
      </div>
    </section>
  );
}
