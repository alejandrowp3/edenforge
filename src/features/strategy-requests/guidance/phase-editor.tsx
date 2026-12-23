"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button, IconButton } from "../../../components/ui/button";
import { limits } from "../limits.ts";
import { PhaseHeader } from "./phase-header";
import { StepEditor } from "./step-editor";
import {
  addOpen,
  addPhase,
  addStep,
  canAddPhase,
  canAddStep,
  insertStepSameTurn,
  moveOpen,
  movePhase,
  moveStep,
  openAt,
  removeOpen,
  removePhase,
  removeStep,
  setPhaseTitle,
  sharesTurnWithPrevious,
  stepCount,
  stepOffsets,
  updateStep,
  type ActorOption,
  type Phase,
} from "./operations.ts";

const control =
  "h-11 w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text placeholder:text-text-3 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * Editor for the ordered strategy phases of a proposal (approved design "Combat guidance" editor). Controlled: it
 * never stores the guidance itself, it only calls `onChange` with the next P1-shaped `Phase[]`. Persistence, drafts
 * and validation on send belong to the caller (`normalizeProposalDraft` drops empty steps). Phases start collapsed;
 * a phase added here opens. Only the open/closed state of each phase is local, and it is positional: it follows
 * reorder and removal done here. An updated `phases` value from outside keeps the open phases by position; to load a
 * different proposal, give the editor a new React `key`.
 */
export function PhaseEditor({
  phases,
  onChange,
  actors = [],
  disabled = false,
  stepNotice,
}: {
  phases: readonly Phase[];
  onChange: (phases: Phase[]) => void;
  actors?: readonly ActorOption[];
  disabled?: boolean;
  /** A review note for one step (phase and step index), shown on it; the step itself is untouched. */
  stepNotice?: (phase: number, step: number) => string | undefined;
}) {
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>(null);
  // Which phases hold a step with a review note. A phase opens when it gains
  // one (and on mount), so a marked step is never hidden; it can be closed again.
  const marked = phases
    .map((phase, p) =>
      phase.steps.some((_, s) => stepNotice?.(p, s)) ? "1" : "0",
    )
    .join("");
  const [open, setOpen] = useState<boolean[]>(() =>
    phases.map((_, p) => marked[p] === "1"),
  );
  const [seenMarked, setSeenMarked] = useState(marked);
  if (marked !== seenMarked) {
    setSeenMarked(marked);
    setOpen(
      phases.map(
        (_, p) =>
          openAt(open, p) || (marked[p] === "1" && seenMarked[p] !== "1"),
      ),
    );
  }
  const isOpen = (i: number) => openAt(open, i);
  const total = stepCount(phases);
  const offsets = stepOffsets(phases);

  // Focus follows the thing the person just acted on, because reorder and remove re-render by position.
  useEffect(() => {
    const selector = focusNext.current;
    if (!selector) return;
    focusNext.current = null;
    root.current?.querySelector<HTMLElement>(selector)?.focus();
  });

  const commit = (next: Phase[], nextOpen: boolean[] = open) => {
    setOpen(nextOpen);
    onChange(next);
  };
  const phaseSel = (p: number) => `[data-phase="${p}"]`;
  const stepSel = (p: number, s: number) => `[data-step-key="${p}-${s}"]`;

  return (
    <section
      ref={root}
      aria-label="Detailed strategy"
      className="flex min-w-0 flex-col gap-3"
    >
      <p className="font-sans text-[13px] text-text-2">
        Group the fight into phases. Steps are numbered in the order to follow;
        the turn number is a separate label, and a turn can hold several steps.
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-sans text-[13px] text-text-2">
          <span className="font-numeric">{phases.length}</span>/{limits.phases}{" "}
          phases · <span className="font-numeric">{total}</span>/
          {limits.stepsTotal} steps
        </span>
        {phases.length > 1 && (
          <span className="ml-auto flex flex-wrap gap-1">
            <Button
              variant="tertiary"
              onClick={() => setOpen(phases.map(() => true))}
            >
              Expand all
            </Button>
            <Button
              variant="tertiary"
              onClick={() => setOpen(phases.map(() => false))}
            >
              Collapse all
            </Button>
          </span>
        )}
      </div>

      <ol className="flex min-w-0 flex-col gap-3">
        {phases.map((phase, p) => {
          const panel = `${id}-phase-${p}`;
          const name = `Phase ${p + 1}`;
          const addable = canAddStep(phases, p);
          return (
            <li
              key={p}
              data-phase={p}
              className="min-w-0 rounded-lg border border-border bg-surface"
            >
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
                actions={
                  <>
                    <IconButton
                      label={`Move ${name} up`}
                      data-phase-move="up"
                      disabled={disabled || p === 0}
                      onClick={() => {
                        focusNext.current = `${phaseSel(p - 1)} [data-phase-move="${p - 1 === 0 ? "down" : "up"}"]`;
                        commit(
                          movePhase(phases, p, p - 1),
                          moveOpen(open, phases.length, p, p - 1),
                        );
                      }}
                    >
                      <ArrowUp aria-hidden="true" size={18} />
                    </IconButton>
                    <IconButton
                      label={`Move ${name} down`}
                      data-phase-move="down"
                      disabled={disabled || p === phases.length - 1}
                      onClick={() => {
                        focusNext.current = `${phaseSel(p + 1)} [data-phase-move="${p + 1 === phases.length - 1 ? "up" : "down"}"]`;
                        commit(
                          movePhase(phases, p, p + 1),
                          moveOpen(open, phases.length, p, p + 1),
                        );
                      }}
                    >
                      <ArrowDown aria-hidden="true" size={18} />
                    </IconButton>
                    <IconButton
                      label={`Remove ${name}`}
                      disabled={disabled}
                      onClick={() => {
                        focusNext.current = "[data-add-phase]";
                        commit(
                          removePhase(phases, p),
                          removeOpen(open, phases.length, p),
                        );
                      }}
                    >
                      <Trash2 aria-hidden="true" size={18} />
                    </IconButton>
                  </>
                }
              />
              <div
                id={panel}
                hidden={!isOpen(p)}
                className="flex flex-col gap-1 px-3 pb-3 pt-3 sm:px-3.5"
              >
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={`${panel}-title`}
                    className="font-serif text-[13.5px] font-semibold text-text"
                  >
                    {name} title{" "}
                    <span className="font-normal text-text-3">(optional)</span>
                  </label>
                  <input
                    id={`${panel}-title`}
                    data-phase-title
                    type="text"
                    value={phase.title ?? ""}
                    maxLength={limits.phaseTitle}
                    disabled={disabled}
                    placeholder="For example: Break the barrier"
                    onChange={(event) =>
                      onChange(setPhaseTitle(phases, p, event.target.value))
                    }
                    className={control}
                  />
                </div>
                {phase.steps.length ? (
                  <ol className="flex flex-col">
                    {phase.steps.map((step, s) => {
                      const number = offsets[p]! + s + 1;
                      return (
                        <StepEditor
                          key={s}
                          stepKey={`${p}-${s}`}
                          step={step}
                          number={number}
                          actors={actors}
                          disabled={disabled}
                          notice={stepNotice?.(p, s)}
                          canMoveUp={s > 0}
                          canMoveDown={s < phase.steps.length - 1}
                          canAddSameTurn={addable}
                          sameTurnAs={
                            sharesTurnWithPrevious(phase.steps, s)
                              ? number - 1
                              : undefined
                          }
                          onChange={(next) =>
                            onChange(updateStep(phases, p, s, next))
                          }
                          onMove={(dir) => {
                            const target = s + dir;
                            const edge =
                              target === 0 || target === phase.steps.length - 1;
                            // Keep focus on the same control; at the edge that control is disabled, so use its sibling.
                            const wanted = dir === -1 ? "up" : "down";
                            const fallback = dir === -1 ? "down" : "up";
                            focusNext.current = `${stepSel(p, target)} [data-move="${edge ? fallback : wanted}"]`;
                            onChange(moveStep(phases, p, s, target));
                          }}
                          onSameTurn={() => {
                            focusNext.current = `${stepSel(p, s + 1)} textarea`;
                            onChange(insertStepSameTurn(phases, p, s));
                          }}
                          onRemove={() => {
                            focusNext.current = `${phaseSel(p)} [data-add-step]`;
                            onChange(removeStep(phases, p, s));
                          }}
                        />
                      );
                    })}
                  </ol>
                ) : (
                  <p className="py-2 font-sans text-[14px] text-text-3">
                    No steps yet.
                  </p>
                )}
                <div className="flex flex-col items-start gap-1">
                  <Button
                    variant="tertiary"
                    data-add-step
                    className="-ml-3"
                    icon={<Plus aria-hidden="true" size={15} />}
                    disabled={disabled || !addable}
                    onClick={() => {
                      const next = addStep(phases, p);
                      focusNext.current = `${stepSel(p, next[p]!.steps.length - 1)} textarea`;
                      onChange(next);
                    }}
                  >
                    Add step<span className="sr-only"> to {name}</span>
                  </Button>
                  {!addable && !disabled && (
                    <p className="font-sans text-[12.5px] text-text-3">
                      {phase.steps.length >= limits.stepsPerPhase
                        ? `A phase holds up to ${limits.stepsPerPhase} steps.`
                        : `A strategy holds up to ${limits.stepsTotal} steps.`}
                    </p>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="flex flex-col items-start gap-1">
        <Button
          data-add-phase
          icon={<Plus aria-hidden="true" size={16} />}
          disabled={disabled || !canAddPhase(phases)}
          onClick={() => {
            const next = addPhase(phases);
            focusNext.current = `${phaseSel(next.length - 1)} [data-phase-title]`;
            commit(next, addOpen(open, phases.length));
          }}
        >
          Add phase
        </Button>
        {!canAddPhase(phases) && (
          <p className="font-sans text-[12.5px] text-text-3">
            A strategy holds up to {limits.phases} phases.
          </p>
        )}
      </div>
    </section>
  );
}
