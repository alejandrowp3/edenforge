"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { motion, useReducedMotion } from "motion/react";
import { X } from "lucide-react";
import { cn } from "../lib/cn";
import { useIsMedium } from "../lib/hooks";
import { t } from "../lib/motion";

export type DialogPlacement = "auto" | "bottom" | "right" | "sheet";

/**
 * Modal built on the native <dialog>: focus trap, Esc, inert background and focus return come from the platform.
 * `auto` is a centred dialog from 640px and a bottom sheet below it; `right` is the filter drawer.
 * `sheet` is a 440px side panel from 640px and a 92%-high bottom sheet below it. It has no padding of its own:
 * the caller lays out a scrolling body and a pinned footer, and the title takes focus when it opens.
 * Mounting opens it. Closing plays the exit motion first, then calls onClose.
 */
export function Dialog({
  title,
  eyebrow,
  children,
  onClose,
  onCloseStart,
  placement = "auto",
  narrow = false,
  wide = false,
  steady = false,
  closeDisabled = false,
  hero,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  onCloseStart?: () => void;
  placement?: DialogPlacement;
  narrow?: boolean;
  wide?: boolean;
  /** Always as tall as it can be, for a search whose results come and go: the window does not move while typing. */
  steady?: boolean;
  closeDisabled?: boolean;
  /** Full-bleed presentation beside (wide) or above (narrow) the content, such as a character's artwork. */
  hero?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const reduced = useReducedMotion() ?? false;
  const medium = useIsMedium();
  const [leaving, setLeaving] = useState(false);
  const closing = useRef(false);
  const pressedOutside = useRef(false);
  const sheet = placement === "sheet";
  const focusTitle = useRef(sheet);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const kind =
    placement === "right" || (sheet && medium)
      ? "right"
      : placement === "bottom" || !medium
        ? "bottom"
        : "center";

  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    if (focusTitle.current) titleRef.current?.focus({ preventScroll: true });
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);

  const requestClose = useCallback(() => {
    if (closing.current || closeDisabled) return;
    closing.current = true;
    onCloseStart?.();
    setLeaving(true);
  }, [closeDisabled, onCloseStart]);

  const offscreen =
    kind === "bottom"
      ? { y: "105%" }
      : kind === "right"
        ? { x: "105%" }
        : { y: 8, scale: 0.98 };
  const shown = { x: 0, y: 0, scale: 1, opacity: 1 };
  const transition = leaving
    ? t(reduced).dialogOut
    : kind === "center"
      ? t(reduced).dialogIn
      : t(reduced).sheet;

  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        // React passes the Escape of a dialog opened inside this one up to here as well.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        requestClose();
      }}
      onMouseDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // Selecting text and letting go outside is not a press outside.
        if (event.target === event.currentTarget && pressedOutside.current)
          requestClose();
      }}
      className="fixed inset-0 m-0 size-full max-h-none max-w-none overflow-visible bg-transparent p-0 text-text backdrop:bg-overlay"
    >
      <div
        className={cn(
          "pointer-events-none flex size-full",
          kind === "center" && "items-center justify-center p-6",
          kind === "bottom" && "items-end justify-center",
          kind === "right" && "justify-end",
        )}
      >
        <motion.div
          initial={{ ...(reduced ? {} : offscreen), opacity: 0 }}
          animate={
            leaving ? { ...(reduced ? {} : offscreen), opacity: 0 } : shown
          }
          transition={transition}
          onAnimationComplete={() => {
            if (leaving) onClose();
          }}
          className={cn(
            "ef-sheet pointer-events-auto flex flex-col bg-raised shadow-ef-3",
            sheet ? "overflow-hidden" : "overflow-y-auto",
            hero &&
              !sheet &&
              (kind === "center"
                ? "max-h-[calc(100%-3rem)] w-full max-w-[880px] flex-row gap-0 overflow-hidden rounded-lg border border-border p-0"
                : "max-h-[94%] w-full max-w-[640px] gap-0 overflow-hidden rounded-t-xl p-0"),
            !hero &&
              kind === "center" &&
              cn(
                "max-h-[calc(100%-3rem)] w-full gap-[18px] rounded-lg border border-border p-7",
                // The room for the scrollbar stays too, so a short list is not wider than a long one.
                steady && "h-full [scrollbar-gutter:stable]",
                wide
                  ? "max-w-[960px]"
                  : narrow
                    ? "max-w-[380px]"
                    : "max-w-[520px]",
              ),
            !hero &&
              kind === "bottom" &&
              (sheet
                ? "h-[92%] w-full max-w-[640px] gap-0 rounded-t-xl bg-canvas pt-2"
                : cn(
                    "max-h-[90%] w-full max-w-[640px] gap-[18px] rounded-t-xl px-5 pb-[calc(1.25rem+var(--ef-safe-bottom))] pt-2",
                    steady && "h-full",
                  )),
            !hero &&
              kind === "right" &&
              (sheet
                ? "h-full w-[440px] max-w-full gap-0 border-l border-border bg-canvas"
                : "h-full w-[360px] max-w-full gap-5 border-l border-border p-6"),
          )}
        >
          {hero && !sheet && (
            <div
              className={cn(
                "relative shrink-0",
                kind === "center"
                  ? "w-[46%] min-h-[460px]"
                  : "h-[min(46dvh,340px)] w-full",
              )}
            >
              {hero}
            </div>
          )}
          <div
            className={
              hero && !sheet
                ? cn(
                    "flex min-h-0 min-w-0 flex-1 flex-col gap-[18px] overflow-y-auto",
                    kind === "center"
                      ? "p-7"
                      : "px-5 pb-[calc(1.25rem+var(--ef-safe-bottom))] pt-4",
                  )
                : "contents"
            }
          >
            {kind === "bottom" && !hero && (
              <span
                aria-hidden="true"
                className="-mb-1 h-1 w-10 shrink-0 self-center rounded-[2px] bg-border-control"
              />
            )}
            <div
              className={cn(
                "flex items-center justify-between gap-3",
                sheet && "flex-none py-2 pl-[18px] pr-2",
              )}
            >
              <div className="min-w-0">
                {eyebrow && (
                  <p className="mb-2 font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
                    {eyebrow}
                  </p>
                )}
                <h2
                  id={id}
                  ref={titleRef}
                  tabIndex={sheet ? -1 : undefined}
                  className={cn(
                    sheet && "outline-none",
                    "text-text [text-wrap:balance]",
                    eyebrow ? "text-[24px] leading-[1.2]" : "text-[22px]",
                  )}
                >
                  {title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close dialog"
                title="Close"
                onClick={requestClose}
                disabled={closeDisabled}
                className={cn(
                  "grid size-11 shrink-0 place-items-center rounded-md text-text-2 hover:bg-secondary",
                  !sheet && "-mr-2.5",
                )}
              >
                <X size={20} strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>
            {children}
          </div>
        </motion.div>
      </div>
    </dialog>
  );
}
