"use client";

import { useId } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { limits } from "../limits.ts";
import { ActorChip } from "./actor-chip";
import {
  isEmptyStep,
  selectableActors,
  withActorToggled,
  withAnotherForce,
  withText,
  withTurn,
  type ActorOption,
  type Step,
} from "./operations.ts";

const control =
  "w-full rounded-md border border-border-control bg-surface px-3 font-sans text-[15px] text-text placeholder:text-text-3 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const action = "h-11 px-2.5 text-[14px] sm:px-3";

/**
 * One step card (approved design): text first, then the optional turn label and Another Force, then who acts, then
 * Up / Down / Same turn / Remove. Controlled; every edit calls `onChange` with a step that still has the P1 shape.
 * Order is position, never the turn: "Same turn" inserts a new step below that carries this step's turn.
 */
export function StepEditor({
  step,
  number,
  actors,
  onChange,
  onRemove,
  onMove,
  onSameTurn,
  canMoveUp,
  canMoveDown,
  canAddSameTurn = true,
  sameTurnAs,
  disabled,
  stepKey,
  notice,
}: {
  step: Step;
  /** Strategy-wide step number (1-based), used for the badge and every control name. */
  number: number;
  actors: readonly ActorOption[];
  onChange: (step: Step) => void;
  onRemove: () => void;
  onMove: (direction: -1 | 1) => void;
  onSameTurn: () => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** False when the phase or the strategy is full. */
  canAddSameTurn?: boolean;
  /** Number of the step right above when it shares this step's turn; shown as "Same turn as step N". */
  sameTurnAs?: number;
  disabled?: boolean;
  /** Lets a parent restore focus: `data-step-key` plus `data-move`, `data-same-turn`, `data-remove`, `textarea`. */
  stepKey?: string;
  /** Why this step needs the author's review (a slot it refers to changed). Nothing in the step is changed. */
  notice?: string;
}) {
  const id = useId();
  const empty = isEmptyStep(step);
  const length = step.text?.length ?? 0;
  const choices = selectableActors(step, actors);
  const filled = actors.some((a) => !a.empty);
  return (
    <li
      data-step-key={stepKey}
      data-same-turn-as={sameTurnAs}
      data-guidance-affected={notice ? true : undefined}
      className="flex min-w-0 flex-col gap-2 border-t border-border py-3 first:border-t-0"
    >
      <div className="flex min-w-0 items-start gap-2">
        <span
          aria-hidden="true"
          data-step-number
          className="mt-1.5 grid size-7 shrink-0 place-items-center rounded-full border-[1.5px] border-border-deco font-serif text-[14px] text-text"
        >
          {number}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2.5">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-text`} className="sr-only">
              Step {number} text
            </label>
            <textarea
              id={`${id}-text`}
              rows={2}
              value={step.text ?? ""}
              maxLength={limits.stepText}
              disabled={disabled}
              placeholder="What happens? For example: open with the barrier break."
              aria-describedby={`${id}-count`}
              onChange={(event) => onChange(withText(step, event.target.value))}
              className={cn(
                control,
                "min-h-11 py-2.5 [overflow-wrap:anywhere]",
              )}
            />
            <p
              id={`${id}-count`}
              className="font-sans text-[12.5px] text-text-3"
            >
              <span className="font-numeric">
                {length}/{limits.stepText}
              </span>
              {empty ? " · An empty step is left out when you send." : ""}
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            <div className="flex w-[104px] flex-col gap-1">
              <label
                htmlFor={`${id}-turn`}
                className="font-sans text-[13px] font-semibold text-text"
              >
                Turn <span className="font-normal text-text-3">(optional)</span>
                <span className="sr-only"> for step {number}</span>
              </label>
              <input
                id={`${id}-turn`}
                type="number"
                inputMode="numeric"
                min={1}
                max={limits.turn}
                step={1}
                placeholder="–"
                value={step.turn ?? ""}
                disabled={disabled}
                aria-describedby={sameTurnAs ? `${id}-same` : undefined}
                onChange={(event) =>
                  onChange(withTurn(step, event.target.value))
                }
                className={cn(control, "h-11")}
              />
            </div>
            <ToggleChip
              pressed={step.anotherForce === true}
              disabled={disabled}
              label={`Another Force`}
              srSuffix={` for step ${number}`}
              icon={<Sparkles aria-hidden="true" size={14} strokeWidth={1.9} />}
              onClick={() =>
                onChange(withAnotherForce(step, step.anotherForce !== true))
              }
            />
          </div>
          {sameTurnAs !== undefined && (
            <p
              id={`${id}-same`}
              className="-mt-1 font-sans text-[12.5px] text-text-2"
            >
              Same turn as step{" "}
              <span className="font-numeric">{sameTurnAs}</span>
            </p>
          )}

          <div className="flex min-w-0 flex-col gap-1.5">
            {notice && (
              <p
                id={`${id}-notice`}
                className="rounded-md border border-[color-mix(in_oklab,var(--ef-warning)_35%,transparent)] bg-warning-tint px-2.5 py-1.5 font-sans text-[13px] text-text [overflow-wrap:anywhere]"
              >
                {notice}
              </p>
            )}
            <span
              id={`${id}-actors`}
              className="font-sans text-[13px] font-semibold text-text"
            >
              Who acts{" "}
              <span className="font-normal text-text-3">(any number)</span>
              <span className="sr-only"> in step {number}</span>
            </span>
            <div
              role="group"
              aria-labelledby={`${id}-actors`}
              className="flex min-w-0 flex-wrap gap-1.5"
            >
              {choices.map((option) => (
                <ActorChip
                  key={option.slot}
                  option={option}
                  pressed={step.actors?.includes(option.slot) ?? false}
                  disabled={disabled}
                  onToggle={() => onChange(withActorToggled(step, option.slot))}
                />
              ))}
            </div>
            {actors.length > 0 && !filled && (
              <p className="font-sans text-[13px] text-text-2">
                Add characters to choose who acts.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap justify-end">
        <Button
          variant="tertiary"
          className={action}
          data-move="up"
          aria-label={`Move step ${number} up`}
          disabled={disabled || !canMoveUp}
          icon={<ArrowUp aria-hidden="true" size={15} />}
          onClick={() => onMove(-1)}
        >
          Up
        </Button>
        <Button
          variant="tertiary"
          className={action}
          data-move="down"
          aria-label={`Move step ${number} down`}
          disabled={disabled || !canMoveDown}
          icon={<ArrowDown aria-hidden="true" size={15} />}
          onClick={() => onMove(1)}
        >
          Down
        </Button>
        <Button
          variant="tertiary"
          className={action}
          data-same-turn
          aria-label={`Add another step in the same turn after step ${number}`}
          disabled={disabled || !canAddSameTurn}
          icon={<Plus aria-hidden="true" size={15} />}
          onClick={onSameTurn}
        >
          Same turn
        </Button>
        <Button
          variant="tertiary"
          className={cn(action, "text-error")}
          data-remove
          aria-label={`Remove step ${number}`}
          disabled={disabled}
          icon={<Trash2 aria-hidden="true" size={15} />}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>
    </li>
  );
}

function ToggleChip({
  pressed,
  disabled,
  label,
  srSuffix,
  icon,
  onClick,
}: {
  pressed: boolean;
  disabled?: boolean;
  label: string;
  srSuffix?: string;
  icon?: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex min-h-11 items-center gap-1.5 rounded-full border-[1.5px] px-3.5 font-sans text-[14px] transition-[background-color,border-color] duration-fast motion-reduce:transition-none disabled:opacity-45 lg:min-h-[38px]",
        pressed
          ? "border-selected-border bg-selected font-semibold text-text"
          : "border-border-control bg-surface font-medium text-text-2 hover:bg-secondary",
      )}
    >
      {icon}
      {label}
      {srSuffix && <span className="sr-only">{srSuffix}</span>}
      <Check
        aria-hidden="true"
        size={13}
        strokeWidth={3}
        className={cn(
          "shrink-0 transition-[width,opacity] duration-fast motion-reduce:transition-none",
          pressed ? "w-3.5 opacity-100" : "w-0 opacity-0",
        )}
      />
    </button>
  );
}
