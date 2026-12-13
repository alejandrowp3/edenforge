"use client";

import { useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { SealGlyph, StarGlyph } from "../icons";

export type Awakening = "available" | "unknown" | "unavailable";
/** Catalog tri-state: true = verified available, false = verified unavailable, undefined = not verified. */
export const awakeningOf = (stellar: boolean | undefined): Awakening =>
  stellar === true
    ? "available"
    : stellar === false
      ? "unavailable"
      : "unknown";

export const styleShort: Record<string, string> = {
  NS: "NS",
  AS: "AS",
  ES: "ES",
  AC: "Alter",
  "AC AS": "Alter AS",
};

/** Style code label. Another Style is gold, Extra Style has a gold-ink outline, others sit on the plate. */
export function StyleBadge({
  style,
  label,
  className,
}: {
  style: string;
  label: string;
  className?: string;
}) {
  const another = style === "AS" || style === "AC AS";
  return (
    <span
      title={label}
      className={cn(
        "inline-flex shrink-0 items-center rounded-[3px] px-1.5 py-[3px] font-sans text-[11px] font-semibold leading-none tracking-[0.04em]",
        another || style.startsWith("AC")
          ? "bg-primary-bottom text-on-primary"
          : style === "ES"
            ? "bg-raised text-gold-ink shadow-[inset_0_0_0_1px_var(--ef-gold-ink)]"
            : "bg-plate text-text",
        className,
      )}
    >
      <span aria-hidden="true">{styleShort[style] ?? style}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Replays a short confirmation only after a user press, never on first render. */
export function usePress() {
  const [presses, setPresses] = useState(0);
  return [presses, () => setPresses((n) => n + 1)] as const;
}

/**
 * Confirmation animations are plain CSS keyframes (see tailwind.css): hundreds of records render these controls,
 * so they must stay cheap. They only run after a press, and reduced motion neutralizes them globally.
 */
export function SealPop({
  presses,
  owned,
  size,
  tone,
}: {
  presses: number;
  owned: boolean;
  size: number;
  tone?: "owned" | "current";
}) {
  return (
    <span
      key={presses}
      className={cn("inline-flex", presses > 0 && owned && "animate-ef-seal")}
    >
      <SealGlyph owned={owned} size={size} tone={tone} />
    </span>
  );
}

export function StarPop({
  presses,
  awakened,
  size,
  dashed,
  className,
}: {
  presses: number;
  awakened: boolean;
  size: number;
  dashed: boolean;
  className?: string;
}) {
  const play = presses > 0 && awakened;
  return (
    <>
      {play && (
        <span
          key={"ring" + presses}
          aria-hidden="true"
          className="animate-ef-ring pointer-events-none absolute left-1/2 top-1/2 -ml-[13px] -mt-[13px] size-[26px] rounded-full border-[1.5px] border-sa opacity-0"
        />
      )}
      <span
        key={presses}
        className={cn("relative inline-flex", play && "animate-ef-pop")}
      >
        <StarGlyph
          size={size}
          filled={awakened}
          dashed={dashed}
          className={className}
        />
      </span>
    </>
  );
}

type Common = { label: string; onToggle: () => void; className?: string };

/** Compact split chip: ownership button (seal + style label) beside the star segment. */
export function OwnershipChipButton({
  owned,
  label,
  onToggle,
  badge,
}: Common & { owned: boolean; badge: ReactNode }) {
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
        "flex items-center gap-[7px] border-0 bg-transparent pl-[9px] pr-[11px] font-sans text-[13.5px] font-semibold tracking-[0.02em] whitespace-nowrap transition-transform duration-instant active:scale-[0.96]",
        owned ? "text-owned-ink" : "text-missing-ink",
      )}
    >
      <SealPop presses={presses} owned={owned} size={18} />
      {badge}
    </button>
  );
}

export function StarSegment({
  awakened,
  availability,
  label,
  onToggle,
}: Common & { awakened: boolean; availability: Awakening }) {
  const [presses, press] = usePress();
  const unknown = availability === "unknown" && !awakened;
  const unverified = awakened && availability !== "available";
  return (
    <button
      type="button"
      aria-label={
        label +
        (awakened && availability !== "available"
          ? availability === "unavailable"
            ? " (recorded, catalog lists none)"
            : " (recorded, not confirmed)"
          : "")
      }
      aria-pressed={awakened}
      onClick={() => {
        press();
        onToggle();
      }}
      className={cn(
        "relative grid w-10 place-items-center border-0 border-l border-border transition-transform duration-instant active:scale-[0.94] lg:w-[34px]",
        awakened && !unverified ? "bg-sa-tint" : "bg-transparent",
      )}
    >
      <span
        className={
          unknown || unverified
            ? "text-unknown-ink"
            : awakened
              ? "text-sa"
              : "text-sa-ink"
        }
      >
        <StarPop
          presses={presses}
          awakened={awakened && !unverified}
          size={17}
          dashed={unknown || unverified}
        />
      </span>
      {(unknown || unverified) && (
        <span
          aria-hidden="true"
          className="absolute right-1 top-[3px] font-sans text-[10px] font-semibold text-unknown-ink"
        >
          ?
        </span>
      )}
    </button>
  );
}

/** Comfortable form card: full-width Owned / Not owned button. */
export function OwnershipButton({
  owned,
  label,
  onToggle,
}: Common & { owned: boolean }) {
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
        "flex h-11 min-w-0 flex-1 items-center justify-center gap-[6px] whitespace-nowrap rounded-sm border px-1.5 font-sans text-[14px] font-semibold transition-[background-color,color,transform] duration-fast ease-out active:scale-[0.97] lg:h-[38px]",
        owned
          ? "border-owned bg-owned text-on-owned"
          : "border-dashed border-border-control bg-surface text-text",
      )}
    >
      <SealPop presses={presses} owned={owned} size={16} tone="current" />
      {owned ? "Owned" : "Not owned"}
    </button>
  );
}

export function AwakenButton({
  awakened,
  availability,
  label,
  onToggle,
}: Common & { awakened: boolean; availability: Awakening }) {
  const [presses, press] = usePress();
  const unknown = availability === "unknown" && !awakened;
  const unverified = awakened && availability !== "available";
  return (
    <button
      type="button"
      aria-label={
        label +
        (awakened && availability !== "available"
          ? availability === "unavailable"
            ? " (recorded, catalog lists none)"
            : " (recorded, not confirmed)"
          : "")
      }
      aria-pressed={awakened}
      onClick={() => {
        press();
        onToggle();
      }}
      className={cn(
        "relative flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border px-1.5 font-sans text-[14px] font-semibold transition-[background-color,color,transform] duration-fast ease-out active:scale-[0.97] lg:h-[38px]",
        awakened && !unverified
          ? "border-sa bg-sa text-on-sa"
          : cn(
              "bg-surface",
              unknown || unverified
                ? "border-dashed border-border-control text-unknown-ink"
                : "border-border-control text-sa-ink",
            ),
      )}
    >
      <StarPop
        presses={presses}
        awakened={awakened && !unverified}
        size={15}
        dashed={false}
      />
      {unverified ? "Recorded" : awakened ? "Awakened" : "Awaken"}
      {(unknown || unverified) && (
        <span aria-hidden="true" className="font-semibold">
          ?
        </span>
      )}
    </button>
  );
}

/** Well shown when the catalog does not confirm Stellar Awakening for a form. */
export function NoSa({ unverified = false }: { unverified?: boolean }) {
  return (
    <span
      title={
        unverified
          ? "Stellar Awakening is not verified for this form yet"
          : "This form has no Stellar Awakening"
      }
      className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-sm bg-secondary font-sans text-[13px] font-medium text-text-3 lg:h-[38px]"
    >
      {unverified ? "SA not verified" : "No SA"}
    </span>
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
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-sans text-[12.5px] font-medium text-text-2">
      {observed?.length ? (
        <span title="Ranks seen in the catalog">
          <span className="text-text-3">Catalog </span>
          {observed.join(" · ")}★
        </span>
      ) : null}
      {recorded !== undefined && (
        <span className="font-semibold text-sa-ink" title="Rank you recorded">
          <span className="font-medium text-text-3">Yours </span>
          {recorded}★
        </span>
      )}
    </span>
  );
}
