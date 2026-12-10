import { ChevronDown } from "lucide-react";
import { cn } from "../../../lib/cn";
import type { Phase } from "./operations.ts";
import { anotherForceCount } from "./operations.ts";

/**
 * The collapsible phase header shared by the editor and the reader (approved design): numbered square badge, title
 * (or "Phase N"), step count and the Another Force count, on the secondary band of the phase card. It sticks to the
 * top of the scroll area (`--sr-sticky-top` sets the offset). Extra controls (reorder, remove) go in `actions`,
 * outside the disclosure button, so buttons are never nested.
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
    <div
      className={cn(
        "sticky top-[var(--sr-sticky-top,0px)] z-[3] flex flex-wrap items-center gap-x-1 border-b border-border bg-secondary pr-1",
        open ? "rounded-t-lg" : "rounded-lg border-b-transparent",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={controls}
        onClick={onToggle}
        data-phase-toggle
        className="flex min-h-11 min-w-[60%] flex-1 items-center gap-2.5 rounded-lg py-2 pl-3 pr-2 text-left hover:bg-[color-mix(in_oklab,var(--ef-border)_35%,transparent)]"
      >
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-md border-[1.5px] border-border-deco font-serif text-[14px] text-text"
        >
          {number}
        </span>
        <span className="min-w-0 flex-1">
          {phase.title && <span className="sr-only">Phase {number}: </span>}
          <span className="block font-serif text-[17px] leading-tight text-text [overflow-wrap:anywhere]">
            {phase.title ?? `Phase ${number}`}
          </span>
          <span className="mt-0.5 block font-sans text-[13px] text-text-3">
            {steps} {steps === 1 ? "step" : "steps"}
            {af > 0 && (
              <>
                {" · "}
                <span className="font-semibold text-sa-ink">
                  {af} Another Force
                </span>
              </>
            )}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          size={18}
          className={cn(
            "shrink-0 text-text-2 transition-transform duration-fast motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      {actions && (
        // Below 640 px the controls take their own row so the title keeps the full width.
        <div className="-mt-1 ml-auto flex shrink-0 pb-1 sm:mt-0 sm:pb-0">
          {actions}
        </div>
      )}
    </div>
  );
}
