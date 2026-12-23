"use client";

import { useRef, useState, type PointerEvent } from "react";
import { count } from "../../lib/plural";
import { cn } from "../../lib/cn";
import { Dialog } from "../dialog";
import { paths } from "../icon-paths";
import { PathIcon, StarGlyph } from "../icons";
import { SegmentedControl } from "../ui/fields";
import { ProgressBar } from "../ui/feedback";
import type { awakeningStats } from "../../features/collection/stats";

export function ViewSwitcher({
  view,
  large,
  onView,
}: {
  view: "grid" | "codex";
  large: boolean;
  onView: (view: "grid" | "codex") => void;
}) {
  return (
    <SegmentedControl
      variant="view"
      label="Collection view"
      value={view}
      options={[
        {
          value: "grid",
          label: "Grid",
          hideLabel: !large,
          icon: <PathIcon d={paths.grid} size={17} />,
        },
        {
          value: "codex",
          label: "Codex",
          hideLabel: !large,
          icon: <PathIcon d={paths.book} size={17} />,
        },
      ]}
      onChange={onView}
    />
  );
}

export type StageStat = {
  key: string;
  label: string;
  full: string;
  owned: number;
  total: number;
};

/**
 * Progress summary. On mobile it is one line. Otherwise four blocks that adapt to their own width:
 * two columns up to 1040px (so the style values never crowd or overlap) and four columns beyond it.
 * Every number comes from the real catalog and the player's collection.
 */
export function CompletionSummary({
  owned,
  total,
  companionsDone,
  companions,
  awakening,
  showAwakening = true,
  awakeningUnknown = false,
  stages,
  percent,
  compact,
}: {
  owned: number;
  total: number;
  companionsDone: number;
  companions: number;
  awakening: ReturnType<typeof awakeningStats>;
  showAwakening?: boolean;
  awakeningUnknown?: boolean;
  stages: StageStat[];
  percent: number;
  compact: boolean;
}) {
  if (compact) {
    // Mobile: the approved two-column card, big number with progress on the left and Stellar Awakening on the right.
    return (
      <section
        aria-label="Progress"
        className="relative overflow-hidden rounded-[14px] border border-border bg-surface px-4 py-3.5 shadow-ef-1"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-[50px] -top-[70px] size-[220px] rounded-full border border-border-deco opacity-25"
        />
        <div className="relative grid grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] items-center gap-x-3.5">
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="font-sans text-[12.5px] font-medium text-text-3">
              Forms owned
            </span>
            <div className="flex items-baseline gap-1.5">
              <span className="font-sans text-[28px] leading-none tabular-nums font-medium">
                {owned}
              </span>
              <span className="font-sans text-[13px] text-text-3">
                / {total}
              </span>
              <span className="ml-auto font-sans text-[13px] font-semibold tabular-nums text-owned-ink">
                {percent}%
              </span>
            </div>
            <ProgressBar
              marker
              value={percent}
              label={`${owned} of ${count(total, "form")} owned`}
            />
            <span className="font-sans text-[12px] text-text-3">
              {companionsDone}/{companions} companions complete
            </span>
          </div>
          <div className="flex min-w-0 flex-col gap-1 border-l border-border pl-3.5">
            {showAwakening ? (
              <>
                <span className="flex items-center gap-[5px] font-sans text-[12.5px] font-medium text-text-3">
                  <StarGlyph size={12} filled className="text-sa" />
                  Stellar Awakening
                </span>
                <div className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="font-sans text-[28px] leading-none tabular-nums font-medium">
                    {awakening.awakenedVerified}
                  </span>
                  <span className="font-sans text-[13px] text-text-3">
                    / {awakening.verifiedEligible} in the catalog
                  </span>
                </div>
                {awakening.awakenedUnconfirmed > 0 && (
                  <span className="font-sans text-[12px] text-text-3">
                    +{awakening.awakenedUnconfirmed} not listed
                  </span>
                )}
                <span className="font-sans text-[12px] text-text-3">
                  The catalog is still being completed
                </span>
                <span className="sr-only">
                  {awakening.awakenedVerified} of{" "}
                  {count(awakening.verifiedEligible, "form")} listed as
                  Stellar-eligible awakened. No eligibility is listed yet for{" "}
                  {count(awakening.unconfirmedForms, "form")}.
                </span>
              </>
            ) : (
              <span className="font-sans text-[13px] text-text-3">
                {awakeningUnknown
                  ? "Awakening totals unavailable for this link"
                  : "Stellar Awakening not shared"}
              </span>
            )}
          </div>
        </div>
      </section>
    );
  }
  const divider = "@[660px]:border-l @[660px]:border-border @[660px]:pl-3";
  return (
    <section
      aria-label="Progress"
      className="@container relative overflow-hidden rounded-[14px] border border-border bg-surface px-5 py-4 shadow-ef-1"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-[60px] -top-20 size-[260px] rounded-full border border-border-deco opacity-25"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-[30px] -top-[50px] size-[200px] rounded-full border border-dashed border-border-deco opacity-25"
      />
      <div className="relative grid grid-cols-2 items-center gap-x-4 gap-y-2 @[660px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.15fr)_minmax(12.25rem,1.6fr)]">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="font-sans text-[13px] font-medium text-text-3">
            Forms owned
          </span>
          <div className="flex items-baseline gap-1.5">
            <span className="font-sans text-[30px] leading-none tabular-nums font-medium">
              {owned}
            </span>
            <span className="font-sans text-[13.5px] text-text-3">
              / {total}
            </span>
            <span className="ml-auto font-sans text-[13.5px] font-semibold tabular-nums text-owned-ink">
              {percent}%
            </span>
          </div>
          <ProgressBar
            marker
            value={percent}
            label={`${owned} of ${count(total, "form")} owned`}
          />
        </div>
        <div className={cn("flex min-w-0 flex-col gap-1.5", divider)}>
          <span className="font-sans text-[13px] font-medium text-text-3">
            Companions complete
          </span>
          <div className="flex items-baseline gap-1.5">
            <span className="font-sans text-[28px] leading-none tabular-nums font-medium">
              {companionsDone}
            </span>
            <span className="font-sans text-[13.5px] text-text-3">
              / {companions}
            </span>
          </div>
        </div>
        {showAwakening ? (
          <div
            className={cn("flex min-w-0 flex-col gap-1.5", divider)}
            title={`No Stellar eligibility is listed yet for ${count(awakening.unconfirmedForms, "form")}. They are not counted as available or unavailable.`}
          >
            <span className="flex items-center gap-[5px] font-sans text-[13px] font-medium text-text-3">
              <StarGlyph size={12} filled className="text-sa" />
              Stellar Awakening
            </span>
            <div className="flex flex-wrap items-baseline gap-x-1.5">
              <span className="font-sans text-[28px] leading-none tabular-nums font-medium">
                {awakening.awakenedVerified}
              </span>
              <span className="font-sans text-[13.5px] text-text-3">
                / {awakening.verifiedEligible} in the catalog
              </span>
            </div>
            {awakening.awakenedUnconfirmed > 0 && (
              <span className="font-sans text-[12.5px] text-text-3">
                +{awakening.awakenedUnconfirmed} recorded, not listed
              </span>
            )}
            {awakening.awakenedUnavailable > 0 && (
              <span className="font-sans text-[12.5px] text-text-3">
                +{awakening.awakenedUnavailable} on forms marked unavailable
              </span>
            )}
            <span className="font-sans text-[12.5px] text-text-3">
              The catalog is still being completed
            </span>
            <span className="sr-only">
              {awakening.awakenedVerified} of{" "}
              {count(awakening.verifiedEligible, "form")} listed as
              Stellar-eligible awakened. No eligibility is listed yet for{" "}
              {count(awakening.unconfirmedForms, "form")}.
            </span>
          </div>
        ) : (
          <div className={cn("text-sm text-text-3", divider)}>
            {awakeningUnknown
              ? "Awakening totals unavailable for this link"
              : "Stellar Awakening not shared"}
          </div>
        )}
        <div
          className={cn("grid min-w-0 grid-cols-4 gap-x-3 gap-y-1", divider)}
        >
          {stages.map((stage) => (
            <div
              key={stage.key}
              title={stage.full}
              className="flex min-w-0 flex-col gap-1.5"
            >
              <span className="font-serif text-[12px] font-semibold tracking-[0.06em] text-text-3">
                {stage.label}
              </span>
              <span className="whitespace-nowrap font-sans text-[13.5px] font-semibold tabular-nums">
                {stage.owned}/{stage.total}
              </span>
              <div className="h-[3px] overflow-hidden rounded-[2px] bg-secondary">
                <div
                  className="h-full bg-owned opacity-75 transition-[width] duration-slower ease-standard"
                  style={{
                    width: `${stage.total ? (stage.owned / stage.total) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export const letterId = (letter: string) =>
  `letter-${letter === "#" ? "other" : letter}`;
export const alphabet = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
export const alphabetRailWidth = "w-[26px] sm:w-[30px]";

/** Sticky serif section letter with a gold rule and a count of companions. On touch it opens the letter sheet. */
export function LetterHeading({
  letter,
  meta,
  top,
  touch,
  onOpenSheet,
}: {
  letter: string;
  meta: string;
  top: number;
  touch: boolean;
  onOpenSheet: () => void;
}) {
  return (
    <h2
      id={letterId(letter)}
      data-sec-heading={letter}
      tabIndex={-1}
      style={{ top }}
      className="sticky z-[3] m-0 bg-[color-mix(in_oklab,var(--ef-canvas)_92%,transparent)] outline-none"
    >
      <button
        type="button"
        onClick={touch ? onOpenSheet : undefined}
        aria-label={`Section ${letter}, ${meta}.${touch ? " Open letter index." : ""}`}
        className={cn(
          "flex min-h-10 w-full items-center gap-3 py-1 text-left",
          touch ? "cursor-pointer" : "cursor-default",
        )}
      >
        <span className="min-w-[22px] font-serif text-[24px] leading-none text-gold-ink sm:text-[28px]">
          {letter}
        </span>
        <span
          aria-hidden="true"
          className="h-px flex-1 bg-linear-to-r from-border-deco to-transparent opacity-60"
        />
        <span className="whitespace-nowrap font-sans text-[13px] font-medium text-text-3">
          {meta}
        </span>
      </button>
    </h2>
  );
}

/** Sticky alphabetical index. Letters without records are disabled, not hidden. Dragging scrubs on touch. */
export function AlphabetRail({
  available,
  current,
  top,
  onJump,
}: {
  available: Set<string>;
  current: string;
  top: number;
  /** `direct` moves at once (scrubbing); the default lets the gallery choose how to travel. */
  onJump: (letter: string, mode?: "direct") => void;
}) {
  const rail = useRef<HTMLElement>(null);
  const [scrub, setScrub] = useState<string | null>(null);
  /**
   * A touch press on the rail. It jumps when the finger lifts (a tap) or as soon as it slides to another letter
   * (scrubbing, which moves at once). The click the browser sends after the press would jump a second time: it is
   * ignored, so one press asks for one jump. Mouse and keyboard use the letters' own click.
   */
  const press = useRef<{ moved: boolean; upAt?: number } | null>(null);
  const letterAt = (event: PointerEvent) => {
    const box = rail.current?.getBoundingClientRect();
    if (!box) return null;
    const index = Math.floor(
      ((event.clientY - box.top) / box.height) * alphabet.length,
    );
    return alphabet[Math.max(0, Math.min(alphabet.length - 1, index))];
  };
  const shown = scrub ?? current;
  return (
    <>
      <nav
        ref={rail}
        aria-label="Alphabetical index"
        style={{ top }}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse") return;
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Capture is optional.
          }
          const letter = letterAt(event);
          if (letter) {
            press.current = { moved: false };
            setScrub(letter);
          }
        }}
        onPointerMove={(event) => {
          if (!scrub || !press.current) return;
          const letter = letterAt(event);
          if (letter && letter !== scrub) {
            press.current.moved = true;
            setScrub(letter);
            if (available.has(letter)) onJump(letter, "direct");
          }
        }}
        onPointerUp={(event) => {
          if (
            press.current &&
            !press.current.moved &&
            scrub &&
            available.has(scrub)
          )
            onJump(scrub);
          if (press.current) press.current.upAt = event.timeStamp;
          setScrub(null);
        }}
        onPointerCancel={() => {
          press.current = null;
          setScrub(null);
        }}
        onClickCapture={(event) => {
          // The click that ends a touch press: the press already jumped. A mouse or keyboard click always goes through.
          const ended = press.current?.upAt;
          press.current = null;
          const kind = (event.nativeEvent as globalThis.PointerEvent)
            .pointerType;
          const fromPress =
            kind === "touch" ||
            kind === "pen" ||
            (!kind &&
              ended !== undefined &&
              event.timeStamp - ended < 800 &&
              event.detail > 0);
          if (ended === undefined || !fromPress) return;
          event.stopPropagation();
          event.preventDefault();
        }}
        className={cn(
          "sticky flex flex-none touch-none select-none flex-col items-center rounded-full bg-[color-mix(in_oklab,var(--ef-surface)_70%,transparent)] py-1",
          alphabetRailWidth,
        )}
      >
        {alphabet.map((letter) => {
          const enabled = available.has(letter);
          return (
            <button
              key={letter}
              type="button"
              disabled={!enabled}
              aria-label={`Jump to ${letter}`}
              onClick={() => onJump(letter)}
              className={cn(
                "grid h-[17px] w-[22px] place-items-center rounded-full p-0 font-sans text-[11px] font-semibold leading-none sm:h-5 sm:text-[12px]",
                !enabled
                  ? "text-[color-mix(in_oklab,var(--ef-text-3)_45%,transparent)]"
                  : letter === shown
                    ? "ef-selected"
                    : "text-gold-ink",
              )}
            >
              {letter}
            </button>
          );
        })}
      </nav>
      {scrub && available.has(scrub) && (
        <div
          aria-hidden="true"
          className="fixed right-14 top-[40%] z-30 grid size-16 place-items-center rounded-lg border border-border-deco bg-raised font-serif text-[34px] text-gold-ink shadow-ef-3"
        >
          {scrub}
        </div>
      )}
    </>
  );
}

/** Six-column letter grid shown from a section heading on touch layouts. */
export function LetterSheet({
  available,
  current,
  onJump,
  onClose,
}: {
  available: Set<string>;
  current: string;
  onJump: (letter: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Jump to letter" narrow onClose={onClose}>
      <div className="grid grid-cols-6 gap-1.5">
        {alphabet.map((letter) => (
          <button
            key={letter}
            type="button"
            disabled={!available.has(letter)}
            onClick={() => {
              onClose();
              window.setTimeout(() => onJump(letter), 0);
            }}
            className={cn(
              "h-12 rounded-md border bg-surface font-serif text-[19px]",
              letter === current ? "border-selected-border" : "border-border",
              available.has(letter) ? "text-text" : "text-text-3 opacity-45",
            )}
          >
            {letter}
          </button>
        ))}
      </div>
    </Dialog>
  );
}
