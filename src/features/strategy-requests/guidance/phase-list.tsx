"use client";

import { useId, useState } from "react";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { AnotherForceMarker } from "./another-force-marker";
import { PhaseHeader } from "./phase-header";
import {
  actorLabel,
  type ActorOption,
  type Phase,
  type Step,
} from "./operations.ts";

export type InitialOpen = "all" | "first" | "none";

/** Read-only strategy: phases in order, steps numbered by position, turns as separate labels. */
export function PhaseList({
  phases,
  actors = [],
  initialOpen = "first",
  emptyLabel = "No detailed strategy was shared.",
  className,
}: {
  phases: readonly Phase[];
  actors?: readonly ActorOption[];
  initialOpen?: InitialOpen;
  emptyLabel?: string;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState<boolean[]>(() =>
    phases.map((_, i) =>
      initialOpen === "all" ? true : initialOpen === "first" ? i === 0 : false,
    ),
  );
  const isOpen = (i: number) => open[i] ?? false;
  const set = (value: boolean) => setOpen(phases.map(() => value));
  if (!phases.length)
    return <p className="font-sans text-[14px] text-text-2">{emptyLabel}</p>;
  return (
    <section
      aria-label="Combat strategy"
      className={cn("flex min-w-0 flex-col gap-3", className)}
    >
      {phases.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <Button variant="tertiary" onClick={() => set(true)}>
            Expand all
          </Button>
          <Button variant="tertiary" onClick={() => set(false)}>
            Collapse all
          </Button>
        </div>
      )}
      <ol className="flex min-w-0 flex-col gap-3">
        {phases.map((phase, p) => {
          const panel = `${id}-phase-${p}`;
          return (
            <li key={p} className="min-w-0">
              <PhaseHeader
                phase={phase}
                number={p + 1}
                open={isOpen(p)}
                controls={panel}
                onToggle={() =>
                  setOpen(
                    phases.map((_, i) => (i === p ? !isOpen(p) : isOpen(i))),
                  )
                }
              />
              <div id={panel} hidden={!isOpen(p)} className="pt-2">
                {phase.steps.length ? (
                  <ol className="flex flex-col gap-2">
                    {phase.steps.map((step, s) => (
                      <StepRow
                        key={s}
                        step={step}
                        position={s + 1}
                        previous={phase.steps[s - 1]}
                        actors={actors}
                      />
                    ))}
                  </ol>
                ) : (
                  <p className="px-1 font-sans text-[14px] text-text-3">
                    No steps in this phase.
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function StepRow({
  step,
  position,
  previous,
  actors,
}: {
  step: Step;
  position: number;
  previous?: Step;
  actors: readonly ActorOption[];
}) {
  const sameTurn = step.turn !== undefined && previous?.turn === step.turn;
  return (
    <li
      data-another-force={step.anotherForce ? "true" : undefined}
      data-same-turn={sameTurn ? "true" : undefined}
      className={cn(
        "flex min-w-0 gap-3 rounded-md border bg-surface p-3",
        step.anotherForce
          ? "border-border-deco border-l-[3px] bg-secondary"
          : "border-border",
      )}
    >
      <span
        aria-hidden="true"
        className="grid size-7 shrink-0 place-items-center rounded-full border border-border-deco font-numeric text-[13px] text-gold-ink"
      >
        {position}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {(step.turn !== undefined || step.anotherForce) && (
          <div className="flex flex-wrap items-center gap-2">
            {step.turn !== undefined && (
              <span className="rounded-[3px] border border-border-control px-1.5 py-[3px] font-sans text-[12px] font-semibold leading-none text-text-2">
                Turn <span className="font-numeric">{step.turn}</span>
                {sameTurn && <span className="sr-only"> (same turn)</span>}
              </span>
            )}
            {step.anotherForce && <AnotherForceMarker />}
          </div>
        )}
        {step.text && (
          <p className="whitespace-pre-wrap font-sans text-[15px] leading-snug text-text [overflow-wrap:anywhere]">
            {step.text}
          </p>
        )}
        {!!step.actors?.length && (
          <ul aria-label="Acting characters" className="flex flex-wrap gap-1.5">
            {step.actors.map((slot) => (
              <li
                key={slot}
                className="rounded-sm border border-border bg-canvas px-2 py-1 font-sans text-[13px] text-text [overflow-wrap:anywhere]"
              >
                {actorLabel(slot, actors)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
