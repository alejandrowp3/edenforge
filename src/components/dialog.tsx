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
import { t } from "../lib/motion";
import { IconButton } from "./ui/button";

export type DialogPlacement = "center" | "bottom" | "right";

/**
 * Modal built on the native <dialog>: focus trap, Esc, inert background and focus return come from the platform.
 * Mounting opens it. Closing plays the exit motion first, then calls onClose.
 */
export function Dialog({
  title,
  children,
  onClose,
  placement = "center",
  serif = true,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  placement?: DialogPlacement;
  /** Important dialogs use serif titles and body copy. */
  serif?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const reduced = useReducedMotion() ?? false;
  const [leaving, setLeaving] = useState(false);
  const closing = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);

  const requestClose = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setLeaving(true);
  }, []);

  const offscreen =
    placement === "bottom"
      ? { y: "100%" }
      : placement === "right"
        ? { x: "100%" }
        : { y: 12, scale: 0.98 };
  const shown = { x: 0, y: 0, scale: 1, opacity: 1 };
  const transition = leaving
    ? t(reduced).dialogOut
    : placement === "center"
      ? t(reduced).dialogIn
      : t(reduced).sheet;

  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
      className={cn(
        "m-0 max-h-none max-w-none overflow-visible bg-transparent p-0 text-text backdrop:bg-overlay",
        "fixed inset-0 size-full",
      )}
    >
      <div
        className={cn(
          "pointer-events-none flex size-full",
          placement === "center" &&
            "items-end justify-center md:items-center md:p-6",
          placement === "bottom" && "items-end justify-center",
          placement === "right" && "justify-end",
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
            "pointer-events-auto flex max-h-[calc(100dvh-0.5rem)] w-full flex-col overflow-hidden border-border-deco bg-raised shadow-ef-3",
            placement === "center" &&
              "max-w-[520px] rounded-t-xl border border-b-0 md:rounded-xl md:border-b",
            placement === "bottom" &&
              "max-w-[640px] rounded-t-xl border border-b-0",
            placement === "right" && "h-dvh max-h-none max-w-[360px] border-l",
          )}
        >
          <div className="flex items-start justify-between gap-2 px-5 pb-1 pt-4">
            <h2
              id={id}
              className={cn(
                "text-h2 font-semibold text-text [text-wrap:balance]",
                serif ? "font-serif" : "font-sans",
              )}
            >
              {title}
            </h2>
            <IconButton
              label="Close dialog"
              onClick={requestClose}
              className="-mr-2 -mt-1.5"
            >
              <X size={19} />
            </IconButton>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[calc(1.25rem+var(--ef-safe-bottom))] pt-1 font-sans text-body">
            {children}
          </div>
        </motion.div>
      </div>
    </dialog>
  );
}
