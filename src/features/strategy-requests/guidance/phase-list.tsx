"use client";

import { useId, useState } from "react";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { AnotherForceMarker } from "./another-force-marker";
import { PhaseHeader } from "./phase-header";
import {
  actorLabel,
  fitOpen,
  groupByTurn,
  openAt,
  readableSteps,
  type ActorOption,
  type Phase,
  type Step,
} from "./operations.ts";

export type InitialOpen = "all" | "first" | "none";

/**
 * Read-only strategy: phases in order, steps numbered by position, consecutive steps of one turn drawn as one turn
 * group, actors on empty formation slots left out. Expansion is local and positional: to show a different proposal,
 * give the component a new React `key`; a changed `phases` value with the same key keeps the open phases by position.
 */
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
          const steps = readableSteps(phase.steps, actors);
          const isOpen = openAt(open, p);
          return (
            <li key={p} className="min-w-0">
              <PhaseHeader
                phase={{ ...phase, steps }}
                number={p + 1}
                open={isOpen}
                controls={panel}
                onToggle={() => {
                  const next = fitOpen(open, phases.length);
                  next[p] = !isOpen;
                  setOpen(next);
                }}
              />
              <div id={panel} hidden={!isOpen} className="pt-2">
                {steps.length ? (
                  <ol className="flex flex-col gap-3">
                    {groupByTurn(steps).map((group, g) => (
                      <TurnGroupView key={g} group={group} actors={actors} />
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

function TurnGroupView({
  group,
  actors,
}: {
  group: ReturnType<typeof groupByTurn>[number];
  actors: readonly ActorOption[];
}) {
  const rows = group.items.map(({ step, number }) => (
    <StepRow key={number} step={step} number={number} actors={actors} />
  ));
  if (group.turn === undefined) return <>{rows}</>;
  const count = group.items.length;
  return (
    <li
      data-turn-group={group.turn}
      className="flex min-w-0 flex-col gap-2 rounded-md border border-border-control p-2"
    >
      <span className="w-fit rounded-[3px] border border-border-control bg-canvas px-1.5 py-[3px] font-sans text-[12px] font-semibold leading-none text-text-2">
        Turn <span className="font-numeric">{group.turn}</span>
        <span className="sr-only">
          , {count} {count === 1 ? "step" : "steps"}
        </span>
      </span>
      <ol className="flex flex-col gap-2">{rows}</ol>
    </li>
  );
}

function StepRow({
  step,
  number,
  actors,
}: {
  step: Step;
  number: number;
  actors: readonly ActorOption[];
}) {
  return (
    <li
      data-another-force={step.anotherForce ? "true" : undefined}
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
        {number}
      </span>
      <span className="sr-only">Step {number}.</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {step.anotherForce && (
          <div>
            <AnotherForceMarker />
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
