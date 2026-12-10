// P8-A: strategy editor and reader refinements (pure operations only; rendering is covered by the UI lab run).
import assert from "node:assert/strict";
import test from "node:test";
import { limits } from "../src/features/strategy-requests/limits.ts";
import {
  normalizeProposalDraft,
  proposalEnvelopeSchema,
} from "../src/features/strategy-requests/schema.ts";
import { videosSchema } from "../src/features/strategy-requests/video.ts";
import {
  addPhase,
  addStep,
  groupByTurn,
  guidanceSummary,
  insertStepSameTurn,
  readableSteps,
  selectableActors,
  sharesTurnWithPrevious,
  stepCount,
  stepOffsets,
  updateStep,
  withText,
  type Phase,
} from "../src/features/strategy-requests/guidance/operations.ts";
import {
  addVideo,
  canAddVideo,
  moveVideo,
  removeVideo,
  setVideoNote,
  setVideoStart,
  videoEditorValidity,
} from "../src/features/strategy-requests/guidance/video-operations.ts";
import {
  detailedStrategy,
  maximumStrategy,
  slots,
} from "./fixtures/strategy-guidance.ts";

const team = {
  version: 1,
  name: "Team",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })),
  sidekicks: { main: null, sub: null },
};
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

test("steps are numbered once across the strategy, independent of turns", () => {
  assert.deepEqual(stepOffsets(detailedStrategy), [0, 3, 7]);
  const second = groupByTurn(detailedStrategy[1]!.steps, 4);
  assert.deepEqual(
    second.flatMap((g) => g.items.map((i) => i.number)),
    [4, 5, 6, 7],
  );
  // The default stays positional for existing callers.
  assert.equal(groupByTurn(detailedStrategy[0]!.steps)[0]!.items[0]!.number, 1);
});

test("Same turn inserts an empty step right after the source, carrying its turn", () => {
  const phases = deepFreeze(structuredClone(detailedStrategy));
  const next = insertStepSameTurn(phases, 0, 0);
  assert.equal(next[0]!.steps.length, 4);
  assert.deepEqual(next[0]!.steps[1], { turn: 1 });
  assert.deepEqual(next[0]!.steps[0], phases[0]!.steps[0]);
  assert.deepEqual(next[0]!.steps[2], phases[0]!.steps[1]);
  assert.equal(sharesTurnWithPrevious(next[0]!.steps, 1), true);
  // A step without a turn gives a step without a turn.
  const untimed = insertStepSameTurn(phases, 1, 2);
  assert.deepEqual(untimed[1]!.steps[3], {});
  // Out of range and full phases are no-ops.
  assert.deepEqual(insertStepSameTurn(phases, 9, 0), phases);
  assert.deepEqual(insertStepSameTurn(phases, 0, 9), phases);
  assert.equal(
    stepCount(insertStepSameTurn(maximumStrategy, 0, 0)),
    limits.stepsTotal,
  );
});

test("the empty step a Same turn adds is dropped on send, order preserved", () => {
  const draft = insertStepSameTurn(detailedStrategy, 0, 1);
  const envelope = normalizeProposalDraft({
    version: 1,
    team,
    guidance: { phases: draft },
  });
  const parsed = proposalEnvelopeSchema.parse(envelope);
  assert.deepEqual(
    parsed.guidance!.phases[0]!.steps,
    detailedStrategy[0]!.steps,
  );
});

test("sharing a turn with the previous step needs a turn on both", () => {
  const steps = [{ turn: 2 }, { turn: 2 }, {}, {}, { turn: 2 }];
  assert.deepEqual(
    steps.map((_, i) => sharesTurnWithPrevious(steps, i)),
    [false, true, false, false, false],
  );
});

test("a new phase starts with one empty step unless the strategy is full", () => {
  assert.deepEqual(addPhase([]), [{ steps: [{}] }]);
  const full: Phase[] = maximumStrategy.slice(0, limits.phases - 1);
  const atTotal = [
    ...full.slice(0, -1),
    {
      ...full.at(-1)!,
      steps: [
        ...full.at(-1)!.steps,
        ...Array.from({ length: limits.stepsTotal - stepCount(full) }, () => ({
          text: "x",
        })),
      ],
    },
  ];
  assert.equal(stepCount(atTotal), limits.stepsTotal);
  assert.deepEqual(addPhase(atTotal).at(-1), { steps: [] });
});

test("the editor offers filled slots, keeps a selected empty slot, and all six without a formation", () => {
  assert.deepEqual(
    selectableActors({}, slots).map((o) => o.slot),
    [0, 1, 2, 3, 4],
  );
  const kept = selectableActors({ actors: [5] }, slots);
  assert.deepEqual(kept.at(-1), { slot: 5, empty: true });
  // A slot the formation does not list counts as empty and is offered only while selected.
  const partial = [{ slot: 0, name: "Only one" }];
  assert.deepEqual(
    selectableActors({ actors: [3] }, partial).map((o) => [o.slot, !!o.empty]),
    [
      [0, false],
      [3, true],
    ],
  );
  assert.deepEqual(
    selectableActors({}, []).map((o) => o.slot),
    [0, 1, 2, 3, 4, 5],
  );
});

test("summary counts phases, steps and Another Force", () => {
  assert.deepEqual(guidanceSummary(detailedStrategy), {
    phases: 3,
    steps: 7,
    anotherForce: 1,
  });
  assert.deepEqual(guidanceSummary([]), {
    phases: 0,
    steps: 0,
    anotherForce: 0,
  });
});

test("reader numbering stays consecutive when steps on empty slots are hidden", () => {
  const phases: Phase[] = [
    { steps: [{ actors: [5] }, { text: "A" }] },
    { steps: [{ text: "B" }] },
  ];
  const shown = phases.map((p) => ({
    ...p,
    steps: readableSteps(p.steps, slots),
  }));
  assert.deepEqual(stepOffsets(shown), [0, 1]);
});

test("editing one step of a long strategy keeps every other field and step intact", () => {
  const source = deepFreeze(structuredClone(maximumStrategy));
  const next = updateStep(
    source,
    3,
    2,
    withText(source[3]!.steps[2]!, "Edited"),
  );
  next.forEach((phase, p) =>
    phase.steps.forEach((step, s) => {
      if (p === 3 && s === 2)
        assert.deepEqual(step, { ...source[3]!.steps[2], text: "Edited" });
      else assert.equal(step, source[p]!.steps[s]);
    }),
  );
  assert.equal(
    proposalEnvelopeSchema.safeParse({
      version: 1,
      team,
      guidance: { phases: next },
    }).success,
    true,
  );
});

test("addStep in a phase that ends on a turn continues it", () => {
  assert.deepEqual(addStep(detailedStrategy, 0)[0]!.steps.at(-1), { turn: 2 });
});

test("videos: add accepts YouTube links only, rejects duplicates and the fourth", () => {
  const one = addVideo([], "https://youtu.be/dQw4w9WgXcQ?t=75");
  assert.ok(one.ok);
  assert.deepEqual(one.videos, [{ id: "dQw4w9WgXcQ", start: 75 }]);
  assert.deepEqual(
    addVideo(one.videos, "https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
    {
      ok: false,
      error: "duplicate",
    },
  );
  assert.deepEqual(addVideo([], "<iframe src=x>"), {
    ok: false,
    error: "invalid",
  });
  assert.deepEqual(addVideo([], "https://vimeo.com/123"), {
    ok: false,
    error: "invalid",
  });
  const warned = addVideo([], "https://youtu.be/jNQXAC9IVRw?t=soon");
  assert.ok(warned.ok);
  assert.equal(warned.warning, "timestamp-ignored");
  const three = [
    { id: "dQw4w9WgXcQ" },
    { id: "jNQXAC9IVRw" },
    { id: "aqz-KE-bpKQ" },
  ];
  assert.equal(canAddVideo(three), false);
  assert.deepEqual(addVideo(three, "https://youtu.be/9bZkp7q19f0"), {
    ok: false,
    error: "limit",
  });
});

test("videos: blank note is absent, long note capped, list stays schema-valid", () => {
  const list = deepFreeze([{ id: "dQw4w9WgXcQ", note: "Old" }]);
  assert.deepEqual(setVideoNote(list, 0, "   "), [{ id: "dQw4w9WgXcQ" }]);
  const long = setVideoNote(list, 0, "n".repeat(limits.videoNote + 50));
  assert.equal(long[0]!.note!.length, limits.videoNote);
  assert.equal(videosSchema.safeParse(long).success, true);
  assert.equal(
    videosSchema.safeParse(setVideoNote(list, 0, " a ")).success,
    true,
  );
});

test("videos: start time accepts m:ss and h:mm:ss, blank or zero clears it, invalid leaves the list", () => {
  const list = deepFreeze([{ id: "dQw4w9WgXcQ", start: 10 }]);
  assert.deepEqual(setVideoStart(list, 0, "1:30").videos, [
    { id: "dQw4w9WgXcQ", start: 90 },
  ]);
  assert.deepEqual(setVideoStart(list, 0, "1:02:05").videos[0]!.start, 3725);
  assert.deepEqual(setVideoStart(list, 0, "").videos, [{ id: "dQw4w9WgXcQ" }]);
  assert.deepEqual(setVideoStart(list, 0, "0:00").videos, [
    { id: "dQw4w9WgXcQ" },
  ]);
  for (const bad of ["1:7", "12:00:00", "abc", "-5"]) {
    const result = setVideoStart(list, 0, bad);
    assert.equal(result.ok, false, bad);
    assert.deepEqual(result.videos, list);
  }
  assert.equal(setVideoStart(list, 0, "11:59:59").ok, true);
});

test("videos: remove and move keep the others in order", () => {
  const list = deepFreeze([
    { id: "dQw4w9WgXcQ" },
    { id: "jNQXAC9IVRw" },
    { id: "aqz-KE-bpKQ" },
  ]);
  assert.deepEqual(
    removeVideo(list, 1).map((v) => v.id),
    ["dQw4w9WgXcQ", "aqz-KE-bpKQ"],
  );
  assert.deepEqual(
    moveVideo(list, 2, 0).map((v) => v.id),
    ["aqz-KE-bpKQ", "dQw4w9WgXcQ", "jNQXAC9IVRw"],
  );
  assert.deepEqual(moveVideo(list, 0, 5), list);
});

test("F39-1: validity reports invalid start text and an unadded link; removed videos no longer count", () => {
  const list = [{ id: "dQw4w9WgXcQ", start: 90 }, { id: "jNQXAC9IVRw" }];
  assert.deepEqual(videoEditorValidity(list, {}, ""), {
    valid: true,
    invalidStarts: [],
    pendingLink: false,
  });
  // The stored start stays 90 while the field shows "1:7": the parent must not send.
  const shown = setVideoStart(list, 0, "1:7");
  assert.equal(shown.ok, false);
  assert.equal(shown.videos[0]!.start, 90);
  assert.deepEqual(
    videoEditorValidity(shown.videos, { dQw4w9WgXcQ: true }, ""),
    {
      valid: false,
      invalidStarts: [1],
      pendingLink: false,
    },
  );
  assert.deepEqual(videoEditorValidity(list, {}, "  https://youtu.be/x "), {
    valid: false,
    invalidStarts: [],
    pendingLink: true,
  });
  assert.equal(videoEditorValidity(list, {}, "   ").valid, true);
  assert.deepEqual(
    videoEditorValidity(removeVideo(list, 0), { dQw4w9WgXcQ: true }, "")
      .invalidStarts,
    [],
  );
  assert.deepEqual(
    videoEditorValidity(moveVideo(list, 0, 1), { dQw4w9WgXcQ: true }, "")
      .invalidStarts,
    [2],
  );
});
