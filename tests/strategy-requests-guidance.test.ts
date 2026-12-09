import assert from "node:assert/strict";
import test from "node:test";
import { limits } from "../src/features/strategy-requests/limits.ts";
import {
  normalizeProposalDraft,
  phaseSchema,
  stepSchema,
} from "../src/features/strategy-requests/schema.ts";
import {
  actorLabel,
  addOpen,
  addPhase,
  addStep,
  anotherForceCount,
  canAddPhase,
  canAddStep,
  fitOpen,
  groupByTurn,
  isEmptyStep,
  moveOpen,
  movePhase,
  moveStep,
  openAt,
  readableSteps,
  removeOpen,
  removePhase,
  removeStep,
  setPhaseTitle,
  stepCount,
  updateStep,
  withActorToggled,
  withAnotherForce,
  withText,
  withTurn,
  type Phase,
} from "../src/features/strategy-requests/guidance/operations.ts";
import {
  detailedStrategy,
  maximumStrategy,
  shortRecommendation,
  slots,
} from "./fixtures/strategy-guidance.ts";

test("every fixture is valid P1 guidance", () => {
  for (const phases of [shortRecommendation, detailedStrategy, maximumStrategy])
    for (const phase of phases) assert.ok(phaseSchema.safeParse(phase).success);
  assert.equal(maximumStrategy.length, limits.phases);
  assert.equal(stepCount(maximumStrategy), limits.stepsTotal);
});

test("adding respects the phase, per-phase and total ceilings", () => {
  let phases: Phase[] = [];
  for (let i = 0; i < limits.phases + 3; i++) phases = addPhase(phases);
  assert.equal(phases.length, limits.phases);
  assert.equal(canAddPhase(phases), false);
  assert.equal(canAddStep(maximumStrategy, 0), false);
  const total = addStep(maximumStrategy, 0);
  assert.equal(stepCount(total), limits.stepsTotal);
  let one: Phase[] = [{ steps: [] }, { steps: [] }];
  for (let i = 0; i < limits.stepsPerPhase + 5; i++) one = addStep(one, 0);
  assert.equal(one[0]!.steps.length, limits.stepsPerPhase);
  assert.equal(canAddStep(one, 0), false);
  assert.equal(canAddStep(one, 1), true);
});

test("a new step continues the previous turn and starts empty", () => {
  const phases = addStep([{ steps: [{ turn: 3, text: "Open" }] }], 0);
  assert.deepEqual(phases[0]!.steps[1], { turn: 3 });
  assert.equal(isEmptyStep(phases[0]!.steps[1]!), true);
  assert.deepEqual(addStep([{ steps: [] }], 0)[0]!.steps, [{}]);
});

test("empty drafts are dropped by the existing P1 normalizer, order preserved", () => {
  const draft = {
    version: 1,
    guidance: {
      phases: addStep(
        [
          {
            steps: [
              { text: "First", turn: 1 },
              { text: "Second", turn: 1 },
            ],
          },
        ],
        0,
      ),
    },
  };
  const out = normalizeProposalDraft(draft) as typeof draft;
  assert.deepEqual(
    out.guidance.phases[0]!.steps.map((s) => s.text),
    ["First", "Second"],
  );
});

test("several steps can share a turn and order is independent of turn numbers", () => {
  const phases = detailedStrategy;
  const turns = phases.flatMap((p) => p.steps.map((s) => s.turn));
  assert.ok(turns.some((t, i) => t !== undefined && t === turns[i - 1]));
  const moved = moveStep(
    [
      {
        steps: [
          { text: "a", turn: 5 },
          { text: "b", turn: 2 },
        ],
      },
    ],
    0,
    0,
    1,
  );
  assert.deepEqual(
    moved[0]!.steps.map((s) => s.turn),
    [2, 5],
  );
});

test("reorder keeps every item and ignores out-of-range moves", () => {
  const before = detailedStrategy;
  assert.deepEqual(movePhase(before, 0, 0), before);
  assert.deepEqual(movePhase(before, 0, 99), before);
  const after = movePhase(before, 0, 1);
  assert.equal(after[1], before[0]);
  assert.equal(after[0], before[1]);
  assert.deepEqual(moveStep(before, 0, 0, -1), before);
  const steps = moveStep(before, 0, 0, 1);
  assert.equal(stepCount(steps), stepCount(before));
});

test("operations never mutate their input", () => {
  const snapshot = structuredClone(detailedStrategy);
  addPhase(detailedStrategy);
  removePhase(detailedStrategy, 0);
  movePhase(detailedStrategy, 0, 1);
  setPhaseTitle(detailedStrategy, 0, "x");
  addStep(detailedStrategy, 0);
  removeStep(detailedStrategy, 0, 0);
  moveStep(detailedStrategy, 0, 0, 1);
  updateStep(detailedStrategy, 0, 0, { text: "changed" });
  assert.deepEqual(detailedStrategy, snapshot);
});

test("text and title edits keep the P1 shape and field limits", () => {
  assert.deepEqual(withText({ text: "x", turn: 2 }, ""), { turn: 2 });
  assert.equal(
    withText({}, "あ".repeat(limits.stepText + 50)).text!.length,
    limits.stepText,
  );
  assert.equal(
    setPhaseTitle([{ steps: [] }], 0, "T".repeat(200))[0]!.title!.length,
    limits.phaseTitle,
  );
  assert.deepEqual(setPhaseTitle([{ title: "A", steps: [] }], 0, ""), [
    { steps: [] },
  ]);
  assert.ok(stepSchema.safeParse(withText({}, "Hello")).success);
});

test("turn accepts 1..99 only; anything else clears it", () => {
  assert.equal(withTurn({}, "7").turn, 7);
  assert.equal(withTurn({}, "99").turn, 99);
  for (const bad of ["", "0", "100", "-1", "2.5", "abc", " "])
    assert.equal(withTurn({ turn: 4 }, bad).turn, undefined, bad);
});

test("actors toggle in formation order, unique, and the field disappears when empty", () => {
  let step = withActorToggled({}, 3);
  step = withActorToggled(step, 1);
  step = withActorToggled(step, 3 + 0);
  assert.deepEqual(step.actors, [1]);
  step = withActorToggled(step, 1);
  assert.equal("actors" in step, false);
  let all = {} as ReturnType<typeof withActorToggled>;
  for (const slot of [5, 4, 3, 2, 1, 0]) all = withActorToggled(all, slot);
  assert.deepEqual(all.actors, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(withActorToggled({}, 6), {});
  assert.ok(stepSchema.safeParse(all).success);
});

test("Another Force is a true-or-absent flag and is counted per phase", () => {
  assert.deepEqual(withAnotherForce({ text: "x" }, true), {
    text: "x",
    anotherForce: true,
  });
  assert.deepEqual(withAnotherForce({ anotherForce: true }, false), {});
  assert.ok(detailedStrategy.some((p) => anotherForceCount(p) > 0));
  assert.equal(anotherForceCount({ steps: [{ text: "x" }] }), 0);
});

test("actor labels are 1-based slots with an optional name", () => {
  assert.equal(actorLabel(0, []), "Slot 1");
  assert.equal(actorLabel(2, slots), `Slot 3 · ${slots[2]!.name}`);
  assert.equal(actorLabel(5, [{ slot: 5 }]), "Slot 6");
});

test("a step with only Another Force or only actors is not empty; blank text is", () => {
  assert.equal(isEmptyStep({ anotherForce: true }), false);
  assert.equal(isEmptyStep({ actors: [0] }), false);
  assert.equal(isEmptyStep({ text: "   " }), true);
  assert.equal(isEmptyStep({ turn: 3 }), true);
});

test("consecutive steps of one turn form one group; numbering ignores turns", () => {
  const groups = groupByTurn([
    { turn: 1, text: "a" },
    { turn: 1, text: "b" },
    { turn: 2, text: "c" },
    { text: "d" },
    { text: "e" },
  ]);
  assert.deepEqual(
    groups.map((g) => [g.turn, g.items.map((i) => i.number)]),
    [
      [1, [1, 2]],
      [2, [3]],
      [undefined, [4]],
      [undefined, [5]],
    ],
  );
});

test("a repeated turn that is not consecutive is not grouped", () => {
  const groups = groupByTurn([
    { turn: 3, text: "a" },
    { turn: 3, text: "b" },
    { text: "between" },
    { turn: 3, text: "again" },
    { turn: 9, text: "z" },
    { turn: 3, text: "later" },
  ]);
  assert.deepEqual(
    groups.map((g) => g.items.length),
    [2, 1, 1, 1, 1],
  );
  assert.deepEqual(
    groups.map((g) => g.items[0]!.number),
    [1, 3, 4, 5, 6],
  );
  assert.deepEqual(groupByTurn([]), []);
});

test("the shared fixture contains one real group and one split turn", () => {
  const transition = detailedStrategy[1]!.steps;
  const groups = groupByTurn(transition);
  assert.equal(groups.filter((g) => g.turn === 3).length, 2);
  assert.equal(groups[0]!.items.length, 2);
});

test("the reader omits actors on empty slots and drops steps with nothing left to show", () => {
  const steps = readableSteps(
    [
      { text: "x", actors: [0, 5] },
      { actors: [5] },
      { actors: [5], anotherForce: true },
      { text: "no actors" },
    ],
    slots,
  );
  assert.deepEqual(steps, [
    { text: "x", actors: [0] },
    { anotherForce: true },
    { text: "no actors" },
  ]);
  // Without a formation every actor is shown; a slot the formation does not list counts as empty.
  assert.deepEqual(readableSteps([{ actors: [4] }], []), [{ actors: [4] }]);
  assert.deepEqual(readableSteps([{ actors: [4] }], [{ slot: 0 }]), []);
});

test("reading never changes the draft, and the editor keeps selections on empty slots", () => {
  const before = structuredClone(detailedStrategy);
  readableSteps(detailedStrategy[1]!.steps, slots);
  assert.deepEqual(detailedStrategy, before);
  const empty = detailedStrategy[1]!.steps[2]!;
  assert.deepEqual(empty.actors, [5]);
  assert.equal(actorLabel(5, slots), "Slot 6 · empty");
  // Toggling other actors leaves the empty-slot selection in place.
  assert.deepEqual(withActorToggled(empty, 1).actors, [1, 5]);
});

test("expansion state follows reorder, add and remove; a missing entry is collapsed", () => {
  assert.equal(openAt([], 3), false);
  assert.deepEqual(fitOpen([true], 3), [true, false, false]);
  // Collapsed phase 0 moved past expanded phase 1: the open flag travels with the phase.
  assert.deepEqual(moveOpen([false, true, false], 3, 0, 1), [
    true,
    false,
    false,
  ]);
  assert.deepEqual(moveOpen([false, true, true], 3, 2, 0), [true, false, true]);
  assert.deepEqual(moveOpen([true], 3, 0, 5), [true, false, false]);
  assert.deepEqual(removeOpen([true, false, true], 3, 1), [true, true]);
  assert.deepEqual(removeOpen([true], 3, 0), [false, false]);
  assert.deepEqual(addOpen([false], 2), [false, false, true]);
});

test("moving steps to the first and last position keeps their content together", () => {
  const phases: Phase[] = [
    {
      steps: [
        { text: "a", actors: [1], turn: 1 },
        { text: "b", anotherForce: true },
        { text: "c", actors: [0, 5], turn: 2 },
      ],
    },
  ];
  const last = moveStep(phases, 0, 0, 2);
  assert.deepEqual(
    last[0]!.steps.map((s) => s.text),
    ["b", "c", "a"],
  );
  assert.deepEqual(last[0]!.steps[2], phases[0]!.steps[0]);
  const first = moveStep(last, 0, 2, 0);
  assert.deepEqual(first, phases);
  const removed = removeStep(removeStep(phases, 0, 0), 0, 1);
  assert.deepEqual(removed[0]!.steps, [{ text: "b", anotherForce: true }]);
});
