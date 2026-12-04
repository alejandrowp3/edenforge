"use client";

import { useRef, useState, type PointerEvent } from "react";
import { cn } from "../../lib/cn";
import { Dialog } from "../dialog";
import { paths } from "../icon-paths";
import { PathIcon, StarGlyph } from "../icons";
import { SegmentedControl, type SegmentOption } from "../ui/fields";
import { ProgressBar } from "../ui/feedback";

export type ViewChoice = "compact" | "comfortable" | "grid";

/** Compact · Comfortable · Grid on large screens; Codex · Grid as icons below `lg` (density moves into the filters). */
export function ViewSwitcher({
  view,
  density,
  large,
  onView,
  onDensity,
}: {
  view: "codex" | "grid";
  density: "compact" | "comfortable";
  large: boolean;
  onView: (view: "codex" | "grid") => void;
  onDensity: (density: "compact" | "comfortable") => void;
}) {
  if (large) {
    const options: SegmentOption<ViewChoice>[] = [
      {
        value: "compact",
        label: "Compact",
        icon: <PathIcon d={paths.list} size={17} />,
      },
      {
        value: "comfortable",
        label: "Comfortable",
        icon: <PathIcon d={paths.cards} size={17} />,
      },
      {
        value: "grid",
        label: "Grid",
        icon: <PathIcon d={paths.grid} size={17} />,
      },
    ];
    return (
      <SegmentedControl
        variant="view"
        label="Collection view"
        value={view === "grid" ? "grid" : density}
        options={options}
        onChange={(next) => {
          if (next === "grid") onView("grid");
          else {
            onView("codex");
            onDensity(next);
          }
        }}
      />
    );
  }
  return (
    <SegmentedControl
      variant="view"
      label="Collection view"
      value={view}
      options={[
        {
          value: "codex",
          label: "Codex",
          hideLabel: true,
          icon: <PathIcon d={paths.list} size={17} />,
        },
        {
          value: "grid",
          label: "Grid",
          hideLabel: true,
          icon: <PathIcon d={paths.grid} size={17} />,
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

/** Desktop strip with four blocks, or the one-line mobile summary. All numbers come from the real catalog and collection. */
export function CompletionSummary({
  owned,
  total,
  companionsDone,
  companions,
  awakened,
  verifiedEligible,
  unconfirmed,
  stages,
  percent,
  compact,
}: {
  owned: number;
  total: number;
  companionsDone: number;
  companions: number;
  awakened: number;
  verifiedEligible: number;
  unconfirmed: number;
  stages: StageStat[];
  percent: number;
  compact: boolean;
}) {
  if (compact) {
    return (
      <section aria-label="Progress" className="flex flex-col gap-[7px]">
        <div className="flex items-baseline gap-1.5">
          <span className="font-serif text-[24px] font-semibold leading-none tabular-nums">
            {owned}
          </span>
          <span className="font-sans text-[13px] text-text-3">
            / {total} forms
          </span>
          <span className="ml-auto font-sans text-[12.5px] font-medium tabular-nums text-text-2">
            {companionsDone}/{companions} complete · {awakened} awakened
          </span>
        </div>
        <ProgressBar
          value={percent}
          label={`${owned} of ${total} forms owned`}
        />
      </section>
    );
  }
  return (
    <section
      aria-label="Progress"
      className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)] items-end gap-6 rounded-lg border border-border bg-surface px-5 py-4 shadow-ef-1"
    >
      <div className="flex min-w-0 flex-col gap-2">
        <span className="font-sans text-[12.5px] font-medium text-text-3">
          Forms owned
        </span>
        <div className="flex items-baseline gap-1.5">
          <span className="font-serif text-[36px] font-semibold leading-none tabular-nums">
            {owned}
          </span>
          <span className="font-sans text-[13px] text-text-3">/ {total}</span>
          <span className="ml-auto font-sans text-[13px] font-semibold tabular-nums text-owned-ink">
            {percent}%
          </span>
        </div>
        <ProgressBar
          value={percent}
          label={`${owned} of ${total} forms owned`}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 border-l border-border pl-5">
        <span className="font-sans text-[12.5px] font-medium text-text-3">
          Companions complete
        </span>
        <div className="flex items-baseline gap-1.5">
          <span className="font-serif text-[26px] font-semibold leading-none tabular-nums">
            {companionsDone}
          </span>
          <span className="font-sans text-[13px] text-text-3">
            / {companions}
          </span>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 border-l border-border pl-5">
        <span className="flex items-center gap-[5px] font-sans text-[12.5px] font-medium text-text-3">
          <StarGlyph size={12} filled className="text-sa" />
          Stellar Awakening
        </span>
        <div className="flex items-baseline gap-1.5">
          <span className="font-serif text-[26px] font-semibold leading-none tabular-nums">
            {awakened}
          </span>
          <span
            className="font-sans text-[13px] text-text-3"
            title={`${unconfirmed} forms have unconfirmed eligibility and are not counted.`}
          >
            / {verifiedEligible} verified
          </span>
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-4 gap-2.5 border-l border-border pl-5 lg:gap-3">
        {stages.map((stage) => (
          <div
            key={stage.key}
            title={stage.full}
            className="flex min-w-0 flex-col gap-1.5"
          >
            <span className="font-sans text-[11px] font-bold tracking-[0.06em] text-text-3">
              {stage.label}
            </span>
            <span className="whitespace-nowrap font-sans text-[12.5px] font-semibold tabular-nums lg:text-[13px]">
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
    </section>
  );
}

export const letterId = (letter: string) =>
  `letter-${letter === "#" ? "other" : letter}`;
export const alphabet = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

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
        <span className="min-w-[22px] font-serif text-[24px] font-semibold leading-none text-gold-ink sm:text-[28px]">
          {letter}
        </span>
        <span
          aria-hidden="true"
          className="h-px flex-1 bg-linear-to-r from-border-deco to-transparent opacity-60"
        />
        <span className="whitespace-nowrap font-sans text-[12.5px] font-medium text-text-3">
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
  onJump: (letter: string) => void;
}) {
  const rail = useRef<HTMLElement>(null);
  const [scrub, setScrub] = useState<string | null>(null);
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
            setScrub(letter);
            if (available.has(letter)) onJump(letter);
          }
        }}
        onPointerMove={(event) => {
          if (!scrub) return;
          const letter = letterAt(event);
          if (letter && letter !== scrub) {
            setScrub(letter);
            if (available.has(letter)) onJump(letter);
          }
        }}
        onPointerUp={() => setScrub(null)}
        onPointerCancel={() => setScrub(null)}
        className="sticky flex w-[26px] flex-none touch-none select-none flex-col items-center rounded-full bg-[color-mix(in_oklab,var(--ef-surface)_70%,transparent)] py-1 sm:w-[30px]"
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
                "grid h-[17px] w-[22px] place-items-center rounded-full p-0 font-sans text-[10.5px] font-bold leading-none sm:h-5 sm:text-[11.5px]",
                !enabled
                  ? "text-[color-mix(in_oklab,var(--ef-text-3)_45%,transparent)]"
                  : letter === shown
                    ? "bg-primary-bottom text-on-primary"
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
          className="fixed right-14 top-[40%] z-30 grid size-16 place-items-center rounded-lg border border-border-deco bg-raised font-serif text-[34px] font-semibold text-gold-ink shadow-ef-3"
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
              "h-12 rounded-md border bg-surface font-serif text-[19px] font-semibold",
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
