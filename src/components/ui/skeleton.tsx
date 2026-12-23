import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * A region waiting for content. The message is the only thing announced: every placeholder inside is decorative.
 * Placeholders take the geometry of the content they stand for (see `docs/design-system.md` › Loading).
 */
export function LoadingRegion({
  message,
  className,
  children,
}: {
  message: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("ef-skeleton", className)}>
      {/* Outside the busy part: some screen readers hold back what is announced from inside one. */}
      <p role="status" className="sr-only">
        {message}
      </p>
      {/* Inert as well as hidden: it holds real buttons and fields, and none of them does anything yet. */}
      <div aria-busy="true" aria-hidden="true" inert className="contents">
        {children}
      </div>
    </div>
  );
}

/**
 * Content whose shape is not known yet: a list that may be empty, a request, a link. One sealed sheet, the same every
 * time, with what is being waited for written on it. It draws no rows, so it cannot suggest how many there are, or that
 * there are any. The caption is the region's own message, already announced: here it is only drawn.
 */
export function SealedSheet({
  slim = false,
  className,
  children,
}: {
  /** One band as tall as a row, for a list whose answer is often a single line. */
  slim?: boolean;
  className?: string;
  children: string;
}) {
  if (slim)
    return (
      <div data-slim="" className={cn("ef-sealed", className)}>
        <Bone kind="plate" className="size-9 rounded-full" />
        <span className="font-serif text-[15px] leading-tight text-text-2">
          {children}
        </span>
      </div>
    );
  return (
    <div className={cn("ef-sealed", className)}>
      <span className="ef-rings">
        <Bone kind="plate" className="size-[84px] rounded-full" />
      </span>
      <span className="flex items-center gap-3 text-gold">
        <span className="h-px w-14 bg-current opacity-50" />
        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
          <path d="M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1-2.1 7.4-2.1-7.4L2.5 12l7.4-2.1z" />
        </svg>
        <span className="h-px w-14 bg-current opacity-50" />
      </span>
      <span className="font-serif text-[17px] leading-tight text-text-2">
        {children}
      </span>
    </div>
  );
}

/** A sealed sheet that announces itself. */
export function SealedRegion({
  message,
  slim,
  className,
}: {
  message: string;
  slim?: boolean;
  className?: string;
}) {
  return (
    <LoadingRegion message={message}>
      <SealedSheet slim={slim} className={className}>
        {message}
      </SealedSheet>
    </LoadingRegion>
  );
}

/**
 * A shared link before access is confirmed. Deliberately neutral: the banner every shared page opens with, sealed, and
 * one sheet under it. It is the same for every link, valid or not, so no count, size or private content can be read
 * from it. Only the banner's height follows the page: a team stands taller than a request.
 */
export function SharedViewSkeleton({
  message,
  tall = false,
}: {
  message: string;
  tall?: boolean;
}) {
  return (
    <LoadingRegion message={message} className="flex-1">
      <SealedSheet
        className={cn(
          "rounded-none border-x-0 border-t-0",
          tall ? "h-[250px] md:h-[550px]" : "h-[322px] md:h-[339px]",
        )}
      >
        {message}
      </SealedSheet>
      <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-3 px-3.5 pt-6 md:px-6 md:pt-8">
        <Bone kind="line" className="w-[min(220px,60%)] text-[22px]" />
        <Bone className="h-[min(34vh,260px)] rounded-lg opacity-50" />
      </div>
    </LoadingRegion>
  );
}

/**
 * One placeholder. `line` is a text line: its box is the line's height, the tinted bar inside is shorter, so a
 * placeholder paragraph is exactly as tall as the text it stands for. `plate` is a large surface (portrait, seat,
 * panel). Lines, blocks and plates all carry the passing light together. `outline` is a
 * control whose frame is known before its label.
 */
export function Bone({
  kind = "block",
  className,
  style,
}: {
  kind?: "block" | "line" | "plate" | "outline";
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      data-bone={kind}
      // A frame has the notched gold rule of the fields and choices it stands for.
      className={cn("ef-bone", kind === "outline" && "ef-field", className)}
      style={style}
    >
      {/* Every bone shares one delay and duration, so the sweeps move together. Measured in
          Chrome: staggered delays kept a style pass and a commit on the main
          thread every frame; one shared timing stays on the compositor. An outline
          is an empty frame and carries no light. */}
      {kind !== "outline" && <span className="ef-sheen" />}
    </span>
  );
}
