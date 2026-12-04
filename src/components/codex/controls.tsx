"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "../../lib/cn";
import { t } from "../../lib/motion";
import { Badge } from "../ui/feedback";
import { SealGlyph, StarGlyph } from "../icons";

export type Awakening = "available" | "unknown" | "unavailable";
/** Catalog tri-state: true = verified available, false = verified unavailable, undefined = unknown. */
export const awakeningOf = (stellar: boolean | undefined): Awakening =>
  stellar === true
    ? "available"
    : stellar === false
      ? "unavailable"
      : "unknown";

export function StyleBadge({ style, label }: { style: string; label: string }) {
  return (
    <Badge tone="neutral" title={label}>
      <span aria-hidden="true">{style}</span>
      <span className="sr-only">{label}</span>
    </Badge>
  );
}

/** Increments on each press so the confirmation motion only plays for user actions, never on first render. */
function usePress() {
  const [presses, setPresses] = useState(0);
  return [presses, () => setPresses((n) => n + 1)] as const;
}

export function OwnershipToggle({
  owned,
  label,
  onToggle,
  variant = "block",
  badge,
  className,
}: {
  owned: boolean;
  /** Full accessible name, e.g. "Ownership for Aisha · Normal Style". */
  label: string;
  onToggle: () => void;
  variant?: "block" | "chip";
  /** Visible style code shown inside the chip variant. */
  badge?: string;
  className?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  const [presses, press] = usePress();
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={owned}
      onClick={() => {
        press();
        onToggle();
      }}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-1.5 border-[1.5px] font-sans text-label font-semibold transition-colors duration-fast active:scale-[0.97]",
        owned
          ? "border-owned bg-owned-tint text-owned-ink"
          : "border-dashed border-missing-border text-missing-ink hover:bg-secondary",
        variant === "block"
          ? "w-full rounded-md px-3"
          : "rounded-l-md border-r-0 px-2.5",
        className,
      )}
    >
      <motion.span
        key={presses}
        initial={presses ? { scale: reduced ? 1 : 0.6, opacity: 0.4 } : false}
        animate={{ scale: 1, opacity: 1 }}
        transition={t(reduced).saPop}
        className="inline-flex"
      >
        <SealGlyph owned={owned} size={variant === "chip" ? 18 : 20} />
      </motion.span>
      {variant === "chip" ? (
        <span
          aria-hidden="true"
          className="text-badge font-bold tracking-[0.04em]"
        >
          {badge}
        </span>
      ) : (
        <span aria-hidden="true">{owned ? "Owned" : "Add"}</span>
      )}
    </button>
  );
}

export function AwakeningToggle({
  awakened,
  availability,
  label,
  onToggle,
  variant = "block",
  className,
}: {
  awakened: boolean;
  availability: Awakening;
  /** Full accessible name, e.g. "Stellar Awakening for Aisha · Normal Style". */
  label: string;
  onToggle: () => void;
  variant?: "block" | "chip" | "corner";
  className?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  const [presses, press] = usePress();
  // Verified-unavailable forms offer no control, unless a recorded awakening must stay clearable.
  if (availability === "unavailable" && !awakened) {
    if (variant !== "block") return null;
    return (
      <span className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-dashed border-border px-3 font-sans text-label text-unknown-ink">
        No SA
      </span>
    );
  }
  const unknown = availability === "unknown";
  return (
    <button
      type="button"
      aria-label={
        label + (unknown && !awakened ? " (eligibility not verified)" : "")
      }
      aria-pressed={awakened}
      onClick={() => {
        press();
        onToggle();
      }}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 font-sans text-label font-semibold transition-colors duration-fast active:scale-[0.97]",
        awakened ? "bg-sa-tint text-sa-ink" : "text-text-2 hover:bg-secondary",
        variant === "block" &&
          cn(
            "min-h-11 w-full rounded-md border-[1.5px] px-3",
            awakened ? "border-sa" : "border-border-control",
          ),
        variant === "chip" &&
          cn(
            "min-h-11 min-w-11 rounded-r-md border-[1.5px] px-2",
            awakened ? "border-sa" : "border-dashed border-border-control",
          ),
        variant === "corner" &&
          cn(
            "size-11 rounded-tl-lg rounded-br-md border-l border-t",
            awakened ? "border-sa bg-sa" : "border-border-control bg-plate",
          ),
        variant === "corner" && awakened && "text-on-sa",
        className,
      )}
    >
      <motion.span
        key={presses}
        initial={presses ? { scale: reduced ? 1 : 0.5, opacity: 0.4 } : false}
        animate={{ scale: 1, opacity: 1 }}
        transition={t(reduced).saPop}
        className="relative inline-flex"
      >
        <StarGlyph
          size={variant === "corner" ? 22 : 18}
          filled={awakened}
          dashed={unknown && !awakened}
        />
        {unknown && !awakened && (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 font-sans text-[10px] font-bold leading-none text-unknown-ink"
          >
            ?
          </span>
        )}
      </motion.span>
      {variant === "block" && (
        <span aria-hidden="true">{awakened ? "Awakened" : "Awaken"}</span>
      )}
    </button>
  );
}

/** Catalog ranks observed in the game data, distinct from the rank the player recorded. */
export function RarityStars({
  observed,
  recorded,
}: {
  observed?: number[];
  recorded?: number;
}) {
  if (!observed?.length && recorded === undefined) return null;
  const range = observed?.length ? observed.join(" · ") + "★" : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-0.5 font-sans text-meta text-text-2">
      {range && (
        <span title="Ranks seen in the catalog">
          <span className="text-text-3">Catalog </span>
          {range}
        </span>
      )}
      {recorded !== undefined && (
        <span className="font-semibold text-sa-ink" title="Rank you recorded">
          <span className="font-medium text-text-3">Yours </span>
          {recorded}★
        </span>
      )}
    </span>
  );
}
