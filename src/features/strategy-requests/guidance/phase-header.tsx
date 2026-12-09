import { ChevronDown } from "lucide-react";
import { cn } from "../../../lib/cn";
import { AnotherForceMarker } from "./another-force-marker";
import type { Phase } from "./operations.ts";
import { anotherForceCount } from "./operations.ts";

/**
 * The collapsible phase header shared by the editor and the reader: a full-width disclosure button with the phase
 * number, title, step count and Another Force count. Extra controls (reorder, remove) go in `actions`, outside the
 * button, so buttons are never nested.
 */
export function PhaseHeader({
  phase,
  number,
  open,
  controls,
  onToggle,
  actions,
}: {
  phase: Phase;
  number: number;
  open: boolean;
  /** id of the panel this button expands. */
  controls: string;
  onToggle: () => void;
  actions?: React.ReactNode;
}) {
  const af = anotherForceCount(phase);
  const steps = phase.steps.length;
  return (
    <div className="sticky top-[var(--sr-sticky-top,0px)] z-10 flex items-center gap-1 rounded-md border border-border bg-canvas pr-1 shadow-ef-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={controls}
        onClick={onToggle}
        data-phase-toggle
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md py-1.5 pl-3 pr-2 text-left hover:bg-secondary"
      >
        <ChevronDown
          aria-hidden="true"
          size={18}
          className={cn(
            "shrink-0 text-text-2 transition-transform duration-fast motion-reduce:transition-none",
            !open && "-rotate-90",
          )}
        />
        <span className="min-w-0 flex-1">
          <span className="block font-sans text-[12px] font-semibold uppercase tracking-[0.08em] text-gold-ink">
            Phase {number}
          </span>
          <span
            className={cn(
              "block font-serif text-name-md text-text [overflow-wrap:anywhere]",
              !phase.title && "text-text-3",
            )}
          >
            {phase.title ?? "Untitled phase"}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-sans text-[13px] text-text-2">
            <span>
              {steps} {steps === 1 ? "step" : "steps"}
            </span>
            {af > 0 && <AnotherForceMarker count={af} />}
          </span>
        </span>
      </button>
      {actions}
    </div>
  );
}
