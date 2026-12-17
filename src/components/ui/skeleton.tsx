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
    <div aria-busy="true" className={cn("ef-skeleton", className)}>
      <p role="status" className="sr-only">
        {message}
      </p>
      <div aria-hidden="true" className="contents">
        {children}
      </div>
    </div>
  );
}

/**
 * A shared link before access is confirmed. Deliberately neutral: a heading line and one sheet, the same for every
 * link, so no count, size or kind of private content can be read from the placeholder. Decorative; the page keeps its
 * own status line.
 */
export function SharedViewSkeleton() {
  return (
    <div aria-hidden="true" className="ef-skeleton mt-4 grid gap-3">
      <Bone kind="line" className="w-[min(300px,70%)] text-[30px]" />
      <Bone kind="line" className="w-[min(200px,50%)] text-[14px]" />
      <Bone kind="plate" className="mt-1 h-[min(46vh,340px)] rounded-lg" />
    </div>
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
    <span data-bone={kind} className={cn("ef-bone", className)} style={style}>
      {/* Every bone shares one delay and duration, so the sweeps move together. Measured in
          Chrome: staggered delays kept a style pass and a commit on the main
          thread every frame; one shared timing stays on the compositor. An outline
          is an empty frame and carries no light. */}
      {kind !== "outline" && <span className="ef-sheen" />}
    </span>
  );
}
