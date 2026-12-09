import { limits } from "../limits.ts";
import type { z } from "zod";
import type { phaseSchema, stepSchema } from "../schema.ts";

/** The P1 guidance shapes, unchanged. Drafts may hold text that validation will trim or drop (normalizeProposalDraft). */
export type Step = z.infer<typeof stepSchema>;
export type Phase = z.infer<typeof phaseSchema>;

/** A selectable acting character. `slot` is the formation slot (0–5); `name` is display text only. */
export type ActorOption = { slot: number; name?: string };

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

export function addPhase(phases: readonly Phase[]): Phase[] {
  return canAddPhase(phases) ? [...phases, { steps: [] }] : phases.slice();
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

/** Display label for a slot: "Slot 2", or "Slot 2 · Name" when the formation has a character there. */
export function actorLabel(slot: number, options: readonly ActorOption[]) {
  const name = options.find((o) => o.slot === slot)?.name;
  return name ? `Slot ${slot + 1} · ${name}` : `Slot ${slot + 1}`;
}
