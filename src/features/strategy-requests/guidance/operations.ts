import { limits } from "../limits.ts";
import type { z } from "zod";
import type { phaseSchema, stepSchema } from "../schema.ts";

/** The P1 guidance shapes, unchanged. Drafts may hold text that validation will trim or drop (normalizeProposalDraft). */
export type Step = z.infer<typeof stepSchema>;
export type Phase = z.infer<typeof phaseSchema>;

/**
 * A selectable acting character. `slot` is the formation slot (0–5); `name` and `portrait` (an image URL the caller
 * already uses for that character) are display only. `empty` marks a formation slot with no character: the editor
 * offers it only while a step still selects it, so the person can clear it, and the reader omits it.
 */
export type ActorOption = {
  slot: number;
  name?: string;
  portrait?: string;
  /** Catalog element key, for the crest shown when there is no portrait. */
  element?: string;
  empty?: boolean;
};

export const formationSlots = [0, 1, 2, 3, 4, 5] as const;

export const stepCount = (phases: readonly Phase[]) =>
  phases.reduce((n, p) => n + p.steps.length, 0);

export const canAddPhase = (phases: readonly Phase[]) =>
  phases.length < limits.phases;

/** A step can be added only below both the per-phase and the total ceiling. */
export function canAddStep(phases: readonly Phase[], phase: number): boolean {
  const target = phases[phase];
  return (
    !!target &&
    target.steps.length < limits.stepsPerPhase &&
    stepCount(phases) < limits.stepsTotal
  );
}

function replace<T>(list: readonly T[], index: number, value: T): T[] {
  return list.map((item, i) => (i === index ? value : item));
}

function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= list.length ||
    to >= list.length
  )
    return list.slice();
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/** A new phase starts with one empty step to write in (approved design), unless the strategy is already full. */
export function addPhase(phases: readonly Phase[]): Phase[] {
  if (!canAddPhase(phases)) return phases.slice();
  return [
    ...phases,
    { steps: stepCount(phases) < limits.stepsTotal ? [{}] : [] },
  ];
}

export function removePhase(phases: readonly Phase[], index: number): Phase[] {
  return phases.filter((_, i) => i !== index);
}

export const movePhase = (phases: readonly Phase[], from: number, to: number) =>
  move(phases, from, to);

export function setPhaseTitle(
  phases: readonly Phase[],
  index: number,
  title: string,
): Phase[] {
  const phase = phases[index];
  if (!phase) return phases.slice();
  const { title: _old, ...rest } = phase;
  void _old;
  return replace(phases, index, {
    ...rest,
    ...(title === "" ? {} : { title: title.slice(0, limits.phaseTitle) }),
  });
}

/** A new step starts empty; it is dropped on send until the person writes something (normalizeProposalDraft). */
export function addStep(phases: readonly Phase[], phase: number): Phase[] {
  const target = phases[phase];
  if (!target || !canAddStep(phases, phase)) return phases.slice();
  const last = target.steps.at(-1);
  // A follow-up step usually belongs to the same turn, so it starts there; the person can change it.
  const next: Step = last?.turn !== undefined ? { turn: last.turn } : {};
  return replace(phases, phase, { ...target, steps: [...target.steps, next] });
}

/**
 * "Same turn": a new empty step right after `step`, carrying its turn, so one turn can hold several steps. Without a
 * turn on the source step the new step has none either; order alone then says they follow each other.
 */
export function insertStepSameTurn(
  phases: readonly Phase[],
  phase: number,
  step: number,
): Phase[] {
  const target = phases[phase];
  const source = target?.steps[step];
  if (!target || !source || !canAddStep(phases, phase)) return phases.slice();
  const next: Step = source.turn !== undefined ? { turn: source.turn } : {};
  const steps = target.steps.slice();
  steps.splice(step + 1, 0, next);
  return replace(phases, phase, { ...target, steps });
}

export function removeStep(
  phases: readonly Phase[],
  phase: number,
  step: number,
): Phase[] {
  const target = phases[phase];
  if (!target) return phases.slice();
  return replace(phases, phase, {
    ...target,
    steps: target.steps.filter((_, i) => i !== step),
  });
}

export function moveStep(
  phases: readonly Phase[],
  phase: number,
  from: number,
  to: number,
): Phase[] {
  const target = phases[phase];
  if (!target) return phases.slice();
  return replace(phases, phase, {
    ...target,
    steps: move(target.steps, from, to),
  });
}

export function updateStep(
  phases: readonly Phase[],
  phase: number,
  step: number,
  next: Step,
): Phase[] {
  const target = phases[phase];
  if (!target || !target.steps[step]) return phases.slice();
  return replace(phases, phase, {
    ...target,
    steps: replace(target.steps, step, next),
  });
}

/** Empty text is stored as absent, so the step keeps the schema's optional shape. Text is capped, never trimmed while typing. */
export function withText(step: Step, value: string): Step {
  const { text: _old, ...rest } = step;
  void _old;
  return value === ""
    ? rest
    : { ...rest, text: value.slice(0, limits.stepText) };
}

/** Accepts the raw field value; anything that is not 1..99 clears the turn. */
export function withTurn(step: Step, value: string): Step {
  const { turn: _old, ...rest } = step;
  void _old;
  const n = Number(value);
  return value.trim() !== "" &&
    Number.isInteger(n) &&
    n >= 1 &&
    n <= limits.turn
    ? { ...rest, turn: n }
    : rest;
}

/** Selected actors stay in formation order and unique. Clearing the last one removes the field. */
export function withActorToggled(step: Step, slot: number): Step {
  const { actors: current, ...rest } = step;
  const set = new Set(current ?? []);
  if (set.has(slot)) set.delete(slot);
  else if (set.size < limits.actors && slot >= 0 && slot <= 5) set.add(slot);
  const actors = [...set].sort((a, b) => a - b);
  return actors.length ? { ...rest, actors } : rest;
}

export function withAnotherForce(step: Step, on: boolean): Step {
  const { anotherForce: _old, ...rest } = step;
  void _old;
  return on ? { ...rest, anotherForce: true } : rest;
}

/** True when validation would drop the step on send. */
export const isEmptyStep = (step: Step) =>
  !step.text?.trim() && !step.actors?.length && step.anotherForce !== true;

export const anotherForceCount = (phase: Phase) =>
  phase.steps.filter((s) => s.anotherForce === true).length;

/**
 * Steps are numbered once across the whole strategy, in reading order (approved design: phase 2 continues where
 * phase 1 stopped). `offsets[p]` is the number of steps before phase `p`.
 */
export function stepOffsets(phases: readonly { steps: readonly unknown[] }[]) {
  let total = 0;
  return phases.map((phase) => {
    const start = total;
    total += phase.steps.length;
    return start;
  });
}

/** True when the step shares its turn with the step right before it (one turn group). */
export function sharesTurnWithPrevious(steps: readonly Step[], index: number) {
  const step = steps[index];
  const previous = steps[index - 1];
  return (
    step?.turn !== undefined &&
    previous !== undefined &&
    previous.turn === step.turn
  );
}

export function guidanceSummary(phases: readonly Phase[]) {
  return {
    phases: phases.length,
    steps: stepCount(phases),
    anotherForce: phases.reduce((n, p) => n + anotherForceCount(p), 0),
  };
}

export const actorOption = (
  slot: number,
  options: readonly ActorOption[],
): ActorOption => options.find((o) => o.slot === slot) ?? { slot };

/**
 * The actor chips the editor offers for one step: every formation slot that has a character, plus any empty slot the
 * step still selects (so it can be cleared, never silently dropped). With no formation supplied, all six slots.
 */
export function selectableActors(
  step: Step,
  options: readonly ActorOption[],
): ActorOption[] {
  if (!options.length) return formationSlots.map((slot) => ({ slot }));
  const selected = new Set(step.actors ?? []);
  return formationSlots.flatMap((slot) => {
    const option = options.find((o) => o.slot === slot);
    if (option && !option.empty) return [option];
    return selected.has(slot) ? [{ ...option, slot, empty: true }] : [];
  });
}

/** Display label for a slot: "Slot 2", "Slot 2 · Name", or "Slot 2 · empty" when the formation has nobody there. */
export function actorLabel(slot: number, options: readonly ActorOption[]) {
  const option = options.find((o) => o.slot === slot);
  if (option?.empty) return `Slot ${slot + 1} · empty`;
  return option?.name
    ? `Slot ${slot + 1} · ${option.name}`
    : `Slot ${slot + 1}`;
}

/**
 * Reader rule: an actor is shown unless it points at a slot known to be empty. With a formation supplied
 * (`options` not empty) a slot the formation does not list is empty too. Nothing is removed from the draft.
 */
export function isShownActor(slot: number, options: readonly ActorOption[]) {
  if (!options.length) return true;
  const option = options.find((o) => o.slot === slot);
  return !!option && !option.empty;
}

/** A step as the reader shows it: actors on empty slots are removed, and a step with nothing left to show is dropped. */
export function readableSteps(
  steps: readonly Step[],
  options: readonly ActorOption[],
): Step[] {
  const out: Step[] = [];
  for (const step of steps) {
    const actors = step.actors?.filter((slot) => isShownActor(slot, options));
    const { actors: _actors, ...rest } = step;
    void _actors;
    const next: Step = actors?.length ? { ...rest, actors } : rest;
    if (next.text?.trim() || next.actors?.length || next.anotherForce === true)
      out.push(next);
  }
  return out;
}

export type TurnGroup = {
  /** Undefined for a step with no turn; such steps are never grouped. */
  turn?: number;
  items: { step: Step; number: number }[];
};

/**
 * Consecutive steps that share a turn form one group. A turn that comes back after a different one starts a new
 * group. `number` is `first` plus the step's position; pass the phase's step offset + 1 for strategy-wide numbering.
 * It never depends on turn numbers.
 */
export function groupByTurn(steps: readonly Step[], first = 1): TurnGroup[] {
  const groups: TurnGroup[] = [];
  steps.forEach((step, index) => {
    const item = { step, number: first + index };
    const last = groups.at(-1);
    if (step.turn !== undefined && last && last.turn === step.turn)
      last.items.push(item);
    else
      groups.push({
        ...(step.turn !== undefined ? { turn: step.turn } : {}),
        items: [item],
      });
  });
  return groups;
}

/**
 * Expansion state is positional and lives beside, not inside, the P1 value. These helpers keep it aligned with the
 * phases through reorder, add and remove. A missing entry means collapsed.
 */
export const openAt = (open: readonly boolean[], index: number) =>
  open[index] ?? false;

export function fitOpen(open: readonly boolean[], length: number): boolean[] {
  return Array.from({ length }, (_, i) => openAt(open, i));
}

export function moveOpen(
  open: readonly boolean[],
  length: number,
  from: number,
  to: number,
): boolean[] {
  const next = fitOpen(open, length);
  if (from < 0 || to < 0 || from >= length || to >= length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

export const removeOpen = (
  open: readonly boolean[],
  length: number,
  index: number,
) => fitOpen(open, length).filter((_, i) => i !== index);

/** A phase the person just added is open so its title and steps can be written. */
export const addOpen = (open: readonly boolean[], length: number) => [
  ...fitOpen(open, length),
  true,
];
