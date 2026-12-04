"use client";

import { type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertTriangle, CheckCircle2, Info, XCircle, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { t } from "../../lib/motion";
import { Button, IconButton } from "./button";

const tones = {
  info: { icon: Info, box: "bg-info-tint text-info border-info/30" },
  success: {
    icon: CheckCircle2,
    box: "bg-success-tint text-success border-success/30",
  },
  warning: {
    icon: AlertTriangle,
    box: "bg-warning-tint text-warning border-warning/30",
  },
  error: { icon: XCircle, box: "bg-error-tint text-error border-error/30" },
} as const;

/** Persistent inline message. Errors use role="alert"; others are polite status text. */
export function InlineNotice({
  tone = "info",
  title,
  children,
  actions,
  onDismiss,
  className,
}: {
  tone?: keyof typeof tones;
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const { icon: Icon, box } = tones[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex gap-3 rounded-lg border p-3 font-sans text-small",
        box,
        className,
      )}
    >
      <Icon aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 text-text">
        {title && <p className="font-semibold">{title}</p>}
        {children && (
          <div className="text-text-2 [overflow-wrap:anywhere]">{children}</div>
        )}
        {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
      </div>
      {onDismiss && (
        <IconButton
          label="Dismiss"
          onClick={onDismiss}
          className="-m-2 size-10 shrink-0"
        >
          <X size={16} />
        </IconButton>
      )}
    </div>
  );
}

export type ToastMessage = {
  id: number;
  message: string;
  tone?: "success" | "error";
  action?: { label: string; run: () => void };
};

/** One toast at a time, above the safe area. The region is always mounted so announcements are reliable. */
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
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-[calc(1rem+var(--ef-safe-bottom))]"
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
              "pointer-events-auto flex w-full max-w-md items-center gap-2 rounded-lg border bg-raised py-1.5 pl-4 pr-1.5 font-sans text-small text-text shadow-ef-3",
              toast.tone === "error" ? "border-error" : "border-border-deco",
            )}
          >
            <span className="min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]">
              {toast.message}
            </span>
            {toast.action && (
              <Button
                variant="tertiary"
                className="min-h-11 shrink-0 font-bold"
                onClick={() => toast.action?.run()}
              >
                {toast.action.label}
              </Button>
            )}
            <IconButton
              label="Dismiss notification"
              onClick={onDismiss}
              className="size-10"
            >
              <X size={16} />
            </IconButton>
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
}: {
  value: number;
  label: string;
  className?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className={cn(
        "h-1.5 overflow-hidden rounded-full bg-secondary",
        className,
      )}
    >
      <motion.div
        className="h-full origin-left rounded-full bg-owned"
        initial={false}
        animate={{ scaleX: value / 100 }}
        transition={t(reduced).progress}
      />
    </div>
  );
}

export function Badge({
  tone = "neutral",
  children,
  title,
  className,
}: {
  tone?: "neutral" | "gold" | "owned" | "sa";
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  const toneClass = {
    neutral: "border-border-control text-text-2 bg-surface",
    gold: "border-border-deco text-gold-ink bg-surface",
    owned: "border-owned text-owned-ink bg-owned-tint",
    sa: "border-transparent text-sa-ink bg-sa-tint",
  }[tone];
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center rounded-xs border px-1.5 py-[3px] font-sans text-badge font-bold uppercase leading-none",
        toneClass,
        className,
      )}
    >
      {children}
    </span>
  );
}
