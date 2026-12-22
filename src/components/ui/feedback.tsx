"use client";

import { type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, XCircle, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { t } from "../../lib/motion";

const tones = {
  info: {
    icon: Info,
    box: "bg-info-tint border-[color-mix(in_oklab,var(--ef-info)_35%,transparent)]",
    ink: "text-info",
  },
  success: {
    icon: CheckCircle2,
    box: "bg-success-tint border-[color-mix(in_oklab,var(--ef-success)_35%,transparent)]",
    ink: "text-success",
  },
  warning: {
    icon: AlertTriangle,
    box: "bg-warning-tint border-[color-mix(in_oklab,var(--ef-warning)_45%,transparent)]",
    ink: "text-warning",
  },
  error: {
    icon: XCircle,
    box: "bg-error-tint border-[color-mix(in_oklab,var(--ef-error)_45%,transparent)]",
    ink: "text-error",
  },
} as const;

/** Persistent inline message. Errors use role="alert"; others are polite status text. */
export function InlineNotice({
  tone = "info",
  title,
  children,
  actions,
  onDismiss,
  className,
  live = true,
}: {
  tone?: keyof typeof tones;
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?: () => void;
  className?: string;
  /** Set false for a repeat of a message that is already announced elsewhere on the page. */
  live?: boolean;
}) {
  const { icon: Icon, box, ink } = tones[tone];
  return (
    <div
      role={live ? (tone === "error" ? "alert" : "status") : undefined}
      className={cn(
        "flex flex-wrap items-start gap-3 rounded-md border px-4 py-3.5 font-sans",
        box,
        className,
      )}
    >
      <Icon
        aria-hidden="true"
        size={20}
        strokeWidth={1.9}
        className={cn("mt-px shrink-0", ink)}
      />
      <div className="flex min-w-[min(100%,15rem)] flex-1 flex-col gap-[3px]">
        {title && (
          <strong className="text-[15px] font-semibold text-text">
            {title}
          </strong>
        )}
        {children && (
          <div className="text-[14px] text-text-2 [overflow-wrap:anywhere]">
            {children}
          </div>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="-m-1 grid size-10 shrink-0 place-items-center rounded-sm text-text-2 hover:bg-secondary"
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export type ToastMessage = {
  id: number;
  message: string;
  pending?: boolean;
  tone?: "success" | "error";
  action?: { label: string; run: () => void };
};

/** One toast at a time. Inverted surface, sits above the bottom navigation on touch layouts. */
export function ToastRegion({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(84px+var(--ef-safe-bottom))] z-[70] grid grid-cols-1 items-end justify-items-center px-4 lg:bottom-6"
    >
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: reduced ? 0 : 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduced ? 0 : 8 }}
            transition={t(reduced).toast}
            className={cn(
              "ef-notice pointer-events-auto col-start-1 row-start-1 flex max-w-full items-center gap-3 rounded-md py-2 pl-4 pr-2 font-sans text-[14px] font-medium shadow-ef-3",
              toast.tone === "error"
                ? "bg-error text-on-error"
                : "bg-text text-canvas",
            )}
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {toast.message}
            </span>
            {toast.action ? (
              <button
                type="button"
                onClick={() => toast.action?.run()}
                className="flex h-9 shrink-0 items-center rounded-sm px-2.5 font-semibold text-canvas underline underline-offset-4 hover:bg-white/10"
              >
                {toast.action.label}
              </button>
            ) : (
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={onDismiss}
                className="grid size-9 shrink-0 place-items-center rounded-sm opacity-80 hover:bg-white/10"
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function ProgressBar({
  value,
  label,
  className,
  height = 4,
  marker = false,
}: {
  value: number;
  label: string;
  className?: string;
  height?: number;
  /** A small gold diamond rides the end of the fill. */
  marker?: boolean;
}) {
  const reduced = useReducedMotion() ?? false;
  const bar = (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      style={{ height }}
      className={cn("overflow-hidden rounded-[2px] bg-secondary", className)}
    >
      <motion.div
        className="h-full origin-left bg-owned"
        initial={false}
        animate={{ scaleX: value / 100 }}
        transition={t(reduced).progress}
      />
    </div>
  );
  if (!marker) return bar;
  return (
    <div className="relative flex items-center">
      <div className="min-w-0 flex-1">{bar}</div>
      <motion.span
        aria-hidden="true"
        className="absolute top-1/2 size-[9px] -translate-x-1/2 -translate-y-1/2 rotate-45 bg-gold shadow-[0_0_0_2px_var(--ef-surface)]"
        initial={false}
        animate={{ left: `${Math.min(100, Math.max(0, value))}%` }}
        transition={t(reduced).progress}
      />
    </div>
  );
}

/** ALTER, NEW and similar small labels. `solid` is the inverted dark label used for Alter identities. */
export function Badge({
  tone = "solid",
  children,
  title,
  className,
}: {
  tone?: "solid" | "outline" | "gold";
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex shrink-0 items-center rounded-[3px] px-1.5 py-[3px] font-sans text-[11px] font-semibold leading-none tracking-[0.06em]",
        tone === "solid" && "bg-text text-canvas",
        tone === "outline" &&
          "border border-gold-ink px-[5px] py-0.5 tracking-[0.04em] text-gold-ink",
        tone === "gold" && "border border-border-deco text-gold-ink",
        className,
      )}
    >
      {children}
    </span>
  );
}
