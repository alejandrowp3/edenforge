"use client";

import { useId } from "react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { cn } from "../../../lib/cn";
import { IconButton } from "../../../components/ui/button";
import { FilterChip } from "../../../components/ui/fields";
import { limits } from "../limits.ts";
import {
  actorLabel,
  isEmptyStep,
  withActorToggled,
  withAnotherForce,
  withText,
  withTurn,
  type ActorOption,
  type Step,
} from "./operations.ts";

const control =
  "w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text placeholder:text-text-3 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * One step: optional turn, text, acting slots and Another Force. Controlled; every edit calls `onChange` with a new
 * step that still satisfies the P1 step shape. Order is by position, never by turn number, so several steps can
 * share one turn.
 */
export function StepEditor({
  step,
  position,
  phaseName,
  actors,
  onChange,
  onRemove,
  onMove,
  canMoveUp,
  canMoveDown,
  disabled,
  stepKey,
}: {
  step: Step;
  /** 1-based position within the phase, for names and the visible number. */
  position: number;
  /** Used in control names so repeated controls stay distinguishable, e.g. "Phase 2". */
  phaseName: string;
  actors: readonly ActorOption[];
  onChange: (step: Step) => void;
  onRemove: () => void;
  onMove: (direction: -1 | 1) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  disabled?: boolean;
  /** Lets a parent restore focus after a reorder: `data-step-key` plus `data-move="up|down"`. */
  stepKey?: string;
}) {
  const id = useId();
  const name = `${phaseName}, step ${position}`;
  const empty = isEmptyStep(step);
  const length = step.text?.length ?? 0;
  const slots = [0, 1, 2, 3, 4, 5];
  return (
    <li
      data-step-key={stepKey}
      className="flex flex-col gap-3 rounded-md border border-border bg-surface p-3 sm:p-4"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="grid size-7 shrink-0 place-items-center rounded-full border border-border-deco font-numeric text-[13px] text-gold-ink"
        >
          {position}
        </span>
        <h4 className="min-w-0 flex-1 font-sans text-[14px] font-semibold text-text">
          Step {position}
        </h4>
        <IconButton
          label={`Move ${name} up`}
          data-move="up"
          disabled={disabled || !canMoveUp}
          onClick={() => onMove(-1)}
        >
          <ArrowUp aria-hidden="true" size={18} />
        </IconButton>
        <IconButton
          label={`Move ${name} down`}
          data-move="down"
          disabled={disabled || !canMoveDown}
          onClick={() => onMove(1)}
        >
          <ArrowDown aria-hidden="true" size={18} />
        </IconButton>
        <IconButton
          label={`Remove ${name}`}
          data-remove
          disabled={disabled}
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" size={18} />
        </IconButton>
      </div>

      <div className="flex flex-col gap-1.5 sm:max-w-40">
        <label
          htmlFor={`${id}-turn`}
          className="font-sans text-[13.5px] font-semibold text-text"
        >
          Turn <span className="font-normal text-text-3">(optional)</span>
          <span className="sr-only"> for {name}</span>
        </label>
        <input
          id={`${id}-turn`}
          type="number"
          inputMode="numeric"
          min={1}
          max={limits.turn}
          step={1}
          value={step.turn ?? ""}
          disabled={disabled}
          onChange={(event) => onChange(withTurn(step, event.target.value))}
          className={cn(control, "h-11")}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          htmlFor={`${id}-text`}
          className="font-sans text-[13.5px] font-semibold text-text"
        >
          What happens<span className="sr-only"> in {name}</span>
        </label>
        <textarea
          id={`${id}-text`}
          rows={3}
          value={step.text ?? ""}
          maxLength={limits.stepText}
          disabled={disabled}
          aria-describedby={`${id}-count`}
          onChange={(event) => onChange(withText(step, event.target.value))}
          className={cn(control, "py-2.5 [overflow-wrap:anywhere]")}
        />
        <p id={`${id}-count`} className="font-sans text-[12.5px] text-text-3">
          <span className="font-numeric">
            {length}/{limits.stepText}
          </span>
          {empty ? " · An empty step is left out when you send." : ""}
        </p>
      </div>

      <fieldset
        disabled={disabled}
        className="flex min-w-0 flex-col gap-1.5 border-0 p-0"
      >
        <legend className="mb-1.5 font-sans text-[13.5px] font-semibold text-text">
          Who acts <span className="font-normal text-text-3">(optional)</span>
          <span className="sr-only"> in {name}</span>
        </legend>
        <div className="flex flex-wrap gap-2">
          {slots.map((slot) => (
            <FilterChip
              key={slot}
              pressed={step.actors?.includes(slot) ?? false}
              check
              onClick={() => onChange(withActorToggled(step, slot))}
            >
              {actorLabel(slot, actors)}
            </FilterChip>
          ))}
        </div>
      </fieldset>

      <fieldset disabled={disabled} className="min-w-0 border-0 p-0">
        <legend className="sr-only">Another Force in {name}</legend>
        <FilterChip
          pressed={step.anotherForce === true}
          check
          onClick={() =>
            onChange(withAnotherForce(step, step.anotherForce !== true))
          }
        >
          Another Force
        </FilterChip>
      </fieldset>
    </li>
  );
}
