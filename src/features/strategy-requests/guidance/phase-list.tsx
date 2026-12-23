"use client";

import { useId, useState } from "react";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { ActorChip } from "./actor-chip";
import { AnotherForceMarker } from "./another-force-marker";
import { PhaseHeader } from "./phase-header";
import {
  actorOption,
  fitOpen,
  groupByTurn,
  guidanceSummary,
  openAt,
  readableSteps,
  stepOffsets,
  type ActorOption,
  type Phase,
  type Step,
} from "./operations.ts";

export type InitialOpen = "all" | "first" | "none";

const pill =
  "inline-flex h-6 items-center whitespace-nowrap rounded-full border border-border bg-secondary px-[9px] font-serif text-[12.5px] font-semibold text-text-2";

/**
 * Read-only strategy (approved design "Combat guidance" reader): a summary row with Expand all / Collapse all, phases
 * as collapsible cards with sticky headers, steps numbered once across the whole strategy, consecutive steps of one
 * turn under one turn bar, Another Force steps on a gold edge, and actors on empty formation slots left out.
 * Expansion is local and positional: to show a different proposal, give the component a new React `key`; a changed
 * `phases` value with the same key keeps the open phases by position.
 */
export function PhaseList({
  phases,
  actors = [],
  initialOpen = "first",
  emptyLabel = "No detailed strategy was shared.",
  summary = true,
  className,
}: {
  phases: readonly Phase[];
  actors?: readonly ActorOption[];
  initialOpen?: InitialOpen;
  emptyLabel?: string;
  /** Phase, step and Another Force counts above the phases. */
  summary?: boolean;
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
  // What the reader shows: numbering and counts follow the visible steps so they stay consecutive.
  const shown = phases.map((phase) => ({
    ...phase,
    steps: readableSteps(phase.steps, actors),
  }));
  const offsets = stepOffsets(shown);
  const totals = guidanceSummary(shown);
  return (
    <section
      aria-label="Combat strategy"
      className={cn("flex min-w-0 flex-col gap-3", className)}
    >
      {(summary || phases.length > 1) && (
        <div className="flex flex-wrap items-center gap-2">
          {summary && (
            <>
              <span className={pill}>
                <span className="font-numeric">{totals.phases}</span>&nbsp;
                {totals.phases === 1 ? "phase" : "phases"}
              </span>
              <span className={pill}>
                <span className="font-numeric">{totals.steps}</span>&nbsp;
                {totals.steps === 1 ? "step" : "steps"}
              </span>
              {totals.anotherForce > 0 && (
                <AnotherForceMarker count={totals.anotherForce} />
              )}
            </>
          )}
          {phases.length > 1 && (
            <span className="ml-auto flex flex-wrap gap-1">
              <Button variant="tertiary" onClick={() => set(true)}>
                Expand all
              </Button>
              <Button variant="tertiary" onClick={() => set(false)}>
                Collapse all
              </Button>
            </span>
          )}
        </div>
      )}
      <ol className="flex min-w-0 flex-col gap-3">
        {shown.map((phase, p) => {
          const panel = `${id}-phase-${p}`;
          const isOpen = openAt(open, p);
          return (
            <li
              key={p}
              className="min-w-0 rounded-lg border border-border bg-surface"
            >
              <PhaseHeader
                phase={phase}
                number={p + 1}
                open={isOpen}
                controls={panel}
                onToggle={() => {
                  const next = fitOpen(open, phases.length);
                  next[p] = !isOpen;
                  setOpen(next);
                }}
              />
              <div id={panel} hidden={!isOpen} className="px-3.5 pb-3 pt-1">
                {phase.steps.length ? (
                  <ol className="flex flex-col">
                    {groupByTurn(phase.steps, offsets[p]! + 1).map(
                      (group, g) => (
                        <TurnGroupView key={g} group={group} actors={actors} />
                      ),
                    )}
                  </ol>
                ) : (
                  <p className="py-2 font-sans text-[14px] text-text-3">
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
    <li data-turn-group={group.turn} className="min-w-0">
      <div className="mb-0.5 mt-3 flex items-center gap-2.5">
        <span className="rounded-[4px] bg-primary-bottom px-2 py-0.5 font-sans text-[12px] font-semibold uppercase tracking-[0.12em] text-on-primary">
          Turn <span className="font-numeric">{group.turn}</span>
          <span className="sr-only">
            , {count} {count === 1 ? "step" : "steps"}
          </span>
        </span>
        <span aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
      <ol className="flex flex-col">{rows}</ol>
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
        "flex min-w-0 gap-3 py-2.5",
        step.anotherForce &&
          "-mx-3.5 border-l-[3px] border-gold bg-sa-tint pl-[11px] pr-3.5",
      )}
    >
      <span
        aria-hidden="true"
        data-step-number
        className="grid size-7 shrink-0 place-items-center rounded-full border-[1.5px] border-border-deco font-serif text-[14px] text-text"
      >
        {number}
      </span>
      <span className="sr-only">Step {number}.</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {step.text?.trim() ? (
          <p className="whitespace-pre-wrap font-sans text-[15px] leading-snug text-text [overflow-wrap:anywhere]">
            {step.text}
          </p>
        ) : (
          <p className="font-sans text-[15px] text-text-3">(no text)</p>
        )}
        {(step.anotherForce || !!step.actors?.length) && (
          <div className="flex flex-wrap gap-1.5">
            {step.anotherForce && <AnotherForceMarker />}
            {!!step.actors?.length && (
              <ul
                aria-label="Acting characters"
                className="flex min-w-0 flex-wrap gap-1.5"
              >
                {step.actors.map((slot) => (
                  <li key={slot} className="flex max-w-full">
                    <ActorChip option={actorOption(slot, actors)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
