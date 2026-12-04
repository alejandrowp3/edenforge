"use client";

import { Columns2, Grid2x2, Rows3, Rows4 } from "lucide-react";
import { cn } from "../../lib/cn";
import { Dialog } from "../dialog";
import { SegmentedControl, type SegmentOption } from "../ui/fields";
import { ProgressBar } from "../ui/feedback";

export type ViewChoice = "compact" | "comfortable" | "grid";

/**
 * Three choices on large screens (Compact, Comfortable, Grid). Below `lg` it shows Codex and Grid
 * as icons and density moves into the filter sheet (see DensityControl).
 */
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
    const value: ViewChoice = view === "grid" ? "grid" : density;
    const options: SegmentOption<ViewChoice>[] = [
      {
        value: "compact",
        label: "Compact",
        icon: <Rows4 size={16} aria-hidden="true" />,
      },
      {
        value: "comfortable",
        label: "Comfortable",
        icon: <Rows3 size={16} aria-hidden="true" />,
      },
      {
        value: "grid",
        label: "Grid",
        icon: <Grid2x2 size={16} aria-hidden="true" />,
      },
    ];
    return (
      <SegmentedControl
        label="Collection view"
        value={value}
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
      label="Collection view"
      value={view}
      options={[
        {
          value: "codex",
          label: "Codex",
          icon: <Columns2 size={17} aria-hidden="true" />,
          iconOnlyBelowLg: true,
        },
        {
          value: "grid",
          label: "Grid",
          icon: <Grid2x2 size={17} aria-hidden="true" />,
          iconOnlyBelowLg: true,
        },
      ]}
      onChange={onView}
    />
  );
}

export function DensityControl({
  density,
  onDensity,
}: {
  density: "compact" | "comfortable";
  onDensity: (density: "compact" | "comfortable") => void;
}) {
  return (
    <SegmentedControl
      label="Codex density"
      value={density}
      options={[
        {
          value: "compact",
          label: "Compact",
          icon: <Rows4 size={16} aria-hidden="true" />,
        },
        {
          value: "comfortable",
          label: "Comfortable",
          icon: <Rows3 size={16} aria-hidden="true" />,
        },
      ]}
      onChange={onDensity}
    />
  );
}

/** Desktop strip or one-line mobile summary of collection progress. Recorded awakenings are player-reported. */
export function CompletionSummary({
  owned,
  total,
  awakened,
  percent,
}: {
  owned: number;
  total: number;
  awakened: number;
  percent: number;
}) {
  return (
    <section
      aria-label="Collection statistics"
      className="rounded-xl border border-border bg-surface px-4 py-2.5 shadow-ef-1 lg:py-4"
    >
      <div className="flex items-baseline gap-x-4">
        <p className="font-serif text-stat font-semibold tabular-nums text-text">
          {percent}
          <span className="text-h2 text-text-2">%</span>
        </p>
        <dl className="flex flex-1 items-baseline justify-end gap-x-4 font-sans text-small text-text-2 max-sm:text-meta">
          <div className="flex items-baseline gap-1.5">
            <dt>Owned</dt>
            <dd className="font-serif text-h2 font-semibold tabular-nums text-text">
              {owned}
              <span className="text-body text-text-3"> / {total}</span>
            </dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt>
              <span className="max-sm:sr-only">Stellar </span>Awakened
            </dt>
            <dd className="font-serif text-h2 font-semibold tabular-nums text-sa-ink">
              {awakened}
            </dd>
          </div>
        </dl>
      </div>
      <ProgressBar
        value={percent}
        label="Collection completion"
        className="mt-2.5"
      />
    </section>
  );
}

export function LetterHeading({
  letter,
  onOpenSheet,
}: {
  letter: string;
  /** On touch layouts, tapping the heading opens the letter sheet. */
  onOpenSheet?: () => void;
}) {
  const inner = (
    <span className="flex items-baseline gap-3">
      <span className="font-serif text-letter font-semibold text-gold-ink">
        {letter}
      </span>
      <span aria-hidden="true" className="h-px flex-1 bg-border-deco/50" />
    </span>
  );
  return (
    <h2
      id={`letter-${letter === "#" ? "other" : letter}`}
      tabIndex={-1}
      className="sticky top-[calc(7.5rem+var(--ef-safe-top))] z-10 -mx-1 bg-canvas/95 px-1 py-1.5 backdrop-blur-sm outline-none lg:top-16"
    >
      {onOpenSheet ? (
        <button
          type="button"
          onClick={onOpenSheet}
          aria-label={`Section ${letter}. Open letter list`}
          className="block w-full text-left"
        >
          {inner}
        </button>
      ) : (
        inner
      )}
    </h2>
  );
}

const alphabet = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];
export const letterId = (letter: string) =>
  `letter-${letter === "#" ? "other" : letter}`;

export function jumpToLetter(letter: string, reduced: boolean) {
  const heading = document.getElementById(letterId(letter));
  if (!heading) return;
  heading.scrollIntoView({
    behavior: reduced ? "auto" : "smooth",
    block: "start",
  });
  heading.focus({ preventScroll: true });
}

/** Navigation of letter buttons. Letters without records are disabled, not hidden. */
export function AlphabetRail({
  available,
  onJump,
}: {
  available: Set<string>;
  onJump: (letter: string) => void;
}) {
  return (
    <nav
      aria-label="Jump to letter"
      className="sticky top-24 hidden max-h-[calc(100dvh-7rem)] self-start lg:block"
    >
      <ul className="flex flex-col items-center">
        {alphabet.map((letter) => (
          <li key={letter}>
            <button
              type="button"
              disabled={!available.has(letter)}
              onClick={() => onJump(letter)}
              aria-label={`Jump to ${letter}`}
              className="grid size-6 place-items-center rounded-xs font-sans text-caption font-semibold text-gold-ink hover:bg-secondary disabled:text-text-3/50 disabled:hover:bg-transparent"
            >
              {letter}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function LetterSheet({
  available,
  onJump,
  onClose,
}: {
  available: Set<string>;
  onJump: (letter: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      title="Jump to letter"
      placement="bottom"
      serif={false}
      onClose={onClose}
    >
      <ul className="grid grid-cols-6 gap-2 pb-2">
        {alphabet.map((letter) => (
          <li key={letter}>
            <button
              type="button"
              disabled={!available.has(letter)}
              onClick={() => {
                onClose();
                window.setTimeout(() => onJump(letter), 0);
              }}
              className={cn(
                "grid h-11 w-full place-items-center rounded-md border border-border font-serif text-h2 font-semibold",
                available.has(letter)
                  ? "bg-surface text-gold-ink hover:bg-secondary"
                  : "text-text-3/40",
              )}
            >
              {letter}
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
