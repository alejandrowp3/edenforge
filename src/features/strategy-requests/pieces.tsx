"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { statusLabel, type RequestStatus } from "./format";

const statusTone: Record<RequestStatus, string> = {
  open: "bg-success-tint text-success",
  closed: "bg-secondary text-text-2",
  expired: "bg-warning-tint text-warning",
};

/** State is never colour alone: the pill always carries its word. */
export function StatePill({
  status,
  className,
}: {
  status: RequestStatus;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[12.5px] font-semibold",
        statusTone[status],
        className,
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {statusLabel[status]}
    </span>
  );
}

/** A quiet count or label chip, for proposal counts and snapshot versions. */
export function Chip({
  children,
  tone = "quiet",
}: {
  children: React.ReactNode;
  tone?: "quiet" | "warning";
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-sans text-[12.5px]",
        tone === "warning"
          ? "bg-warning-tint text-warning"
          : "bg-secondary text-text-2",
      )}
    >
      {children}
    </span>
  );
}

/**
 * One disclosure control. Off is described as "unknown", never as an absence
 * of the thing: a visitor learns nothing about a value that is not shared.
 */
export function DisclosureSwitch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-start gap-3 rounded-md border border-border-control bg-surface p-3 text-left transition-colors duration-fast hover:bg-secondary disabled:opacity-45"
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex h-6 w-10 shrink-0 items-center rounded-full p-[3px] transition-colors duration-fast",
          checked ? "bg-border-deco" : "bg-border-control",
        )}
      >
        <span
          className={cn(
            "size-[18px] rounded-full bg-surface shadow-ef-1 transition-transform duration-fast",
            checked && "translate-x-4",
          )}
        />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-sans text-[15px] font-semibold text-text">
          {label}
        </span>
        <span className="font-sans text-[13px] text-text-2">{description}</span>
      </span>
    </button>
  );
}

const canShare = () =>
  typeof navigator !== "undefined" && typeof navigator.share === "function";
/** Mounted-only, so the server render never depends on the platform. */
const subscribeNothing = () => () => {};
const useMounted = () =>
  useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );

/**
 * The owner's current link with Copy, and native sharing where the platform
 * offers it. Copy is always present, so a refused or missing share sheet and an
 * insecure context both still leave a working way to take the link.
 */
export function LinkField({
  url,
  title,
  onMessage,
}: {
  url: string;
  title: string;
  onMessage?: (message: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number>(undefined);
  const share = useMounted() && canShare();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const announce = (message: string) => {
    onMessage?.(message);
    window.clearTimeout(timer.current);
    setCopied(true);
    timer.current = window.setTimeout(() => setCopied(false), 2400);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      announce("Link copied.");
    } catch {
      onMessage?.("Copying was blocked. Select the link and copy it manually.");
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-stretch gap-2 rounded-md border border-border-control bg-sunken p-1.5">
        <span className="min-w-0 flex-1 self-center overflow-x-auto whitespace-nowrap px-1.5 font-mono text-[13px] text-text-2">
          {url}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          icon={
            copied ? (
              <Check size={16} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Copy size={16} strokeWidth={1.9} aria-hidden="true" />
            )
          }
          onClick={() => void copy()}
        >
          {copied ? "Copied" : "Copy link"}
        </Button>
        {share && (
          <Button
            variant="tertiary"
            icon={<Share2 size={16} strokeWidth={1.9} aria-hidden="true" />}
            onClick={() => {
              navigator
                .share({ title, url })
                .then(() => onMessage?.("Link shared."))
                .catch(() => {
                  /* Dismissing the sheet is not a failure worth reporting. */
                });
            }}
          >
            Share
          </Button>
        )}
      </div>
    </div>
  );
}

/** The scrolling body and pinned footer a `sheet` dialog expects. */
export function SheetBody({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-[18px] pb-5 pt-1">
      {children}
    </div>
  );
}
export function SheetFooter({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-none flex-wrap justify-end gap-2 border-t border-border bg-raised px-[18px] py-3 pb-[calc(0.75rem+var(--ef-safe-bottom))]">
      {children}
    </div>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-sans text-[12px] font-semibold uppercase tracking-[0.14em] text-text-3">
      {children}
    </span>
  );
}

/** A bordered group used for the link, the snapshot and the manage actions. */
export function Card({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-border bg-surface p-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
