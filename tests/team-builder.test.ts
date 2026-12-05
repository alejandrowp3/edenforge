import assert from "node:assert/strict";
import { test } from "node:test";
import { formSchema } from "../src/features/catalog/schema.ts";
import { summarizeTeam } from "../src/features/team-builder/composition.ts";
import {
  formationIssues,
  validateTeam,
} from "../src/features/team-builder/formation.ts";
import {
  frontlinePositions,
  reservePositions,
} from "../src/features/team-builder/model.ts";
import {
  assignCharacter,
  createTeam,
  duplicateTeam,
  editAssignmentNotes,
  editSlotIntent,
  editTeam,
  moveCharacter,
  removeCharacter,
  replaceStyle,
  setSidekick,
} from "../src/features/team-builder/operations.ts";

const forms = [
  {
    id: "suzette",
    identityId: "suzette",
    style: "NS",
    lightShadow: "light",
    stellar: true,
  },
  {
    id: "suzette-as",
    identityId: "suzette",
    style: "AS",
    lightShadow: "light",
  },
  {
    id: "suzette-es",
    identityId: "suzette",
    style: "ES",
    lightShadow: "light",
  },
  {
    id: "suzette-ac",
    identityId: "suzette-ac",
    style: "AC",
    lightShadow: "shadow",
  },
  {
    id: "suzette-ac-as",
    identityId: "suzette-ac",
    style: "AC AS",
    lightShadow: "shadow",
  },
  { id: "unknown-alignment", identityId: "unknown-alignment", style: "NS" },
].map((form) =>
  formSchema.parse({
    name: "Suzette",
    sourceId: form.id,
    elements: ["wind", "wind", "shade"],
    weapon: "lance",
    ...form,
  }),
);
const catalog = new Map(forms.map((form) => [form.id, form]));
const sidekicks = new Set(["kumos", "kumos-as"]);
const ordinary = {
  id: "assignment-a",
  formId: "suzette",
  notes: "Open with the setup.",
};
const alter = { id: "assignment-b", formId: "suzette-ac" };
const empty = () => createTeam("team-a", "  An encounter plan  ");

test("empty and partial drafts retain exactly four ordered frontline and two reserve positions", () => {
  const draft = empty();
  assert.equal(draft.name, "An encounter plan");
  assert.deepEqual(frontlinePositions, [0, 1, 2, 3]);
  assert.deepEqual(reservePositions, [4, 5]);
  assert.deepEqual(
    draft.slots.map((slot) => slot.assignment),
    Array(6).fill(null),
  );
  assert.deepEqual(formationIssues(draft, catalog, sidekicks), []);

  const team = assignCharacter(draft, 5, ordinary, null, catalog);
  assert.deepEqual(
    team.slots.map((slot) => slot.assignment?.formId),
    [undefined, undefined, undefined, undefined, undefined, "suzette"],
  );
  const edited = editTeam(team, {
    name: "Revised",
    purpose: "Boss",
    strategyNotes: "Use Wind Zone",
  });
  assert.equal(edited.name, "Revised");
  assert.equal(edited.strategyNotes, "Use Wind Zone");
  assert.equal(editTeam(edited, { purpose: undefined }).purpose, undefined);
  assert.equal(draft.slots[5].assignment, null);
});

test("ordinary style conflicts cross rows while a separate Alter identity is allowed", () => {
  const team = assignCharacter(empty(), 0, ordinary, null, catalog);
  for (const formId of ["suzette", "suzette-as", "suzette-es"]) {
    assert.throws(
      () =>
        assignCharacter(team, 5, { id: "assignment-c", formId }, null, catalog),
      /occupies another position/,
    );
  }
  const withAlter = assignCharacter(team, 4, alter, null, catalog);
  assert.deepEqual(formationIssues(withAlter, catalog, sidekicks), []);
  const withTwoAlterForms = assignCharacter(
    withAlter,
    5,
    { id: "assignment-c", formId: "suzette-ac-as" },
    null,
    catalog,
  );
  assert.deepEqual(formationIssues(withTwoAlterForms, catalog, sidekicks), [
    { kind: "warning", code: "alter-identity", positions: [4, 5] },
  ]);
  const imported = structuredClone(withAlter);
  imported.slots[5].assignment = { id: "imported", formId: "suzette-as" };
  assert.deepEqual(validateTeam(imported, catalog, sidekicks).issues, [
    {
      kind: "conflict",
      code: "ordinary-identity",
      positions: [0, 5],
      identityId: "suzette",
    },
  ]);
});

test("replacements require the current assignment and style changes preserve notes and ID", () => {
  const team = assignCharacter(empty(), 0, ordinary, null, catalog);
  assert.throws(
    () => assignCharacter(team, 0, alter, null, catalog),
    /Confirm the current/,
  );
  assert.throws(
    () => replaceStyle(team, 0, ordinary, "suzette-ac", catalog),
    /same identity/,
  );
  const updated = replaceStyle(team, 0, ordinary, "suzette-as", catalog);
  assert.deepEqual(updated.slots[0].assignment, {
    ...ordinary,
    formId: "suzette-as",
  });
  assert.throws(
    () => removeCharacter(updated, 0, ordinary),
    /Confirm the current/,
  );
  assert.equal(
    removeCharacter(updated, 0, updated.slots[0].assignment!).slots[0]
      .assignment,
    null,
  );
  assert.deepEqual(
    assignCharacter(team, 0, alter, ordinary, catalog).slots[0].assignment,
    alter,
  );
});

test("move, swap and cross-row reorder keep intent at its position and notes with the assignment", () => {
  let team = assignCharacter(empty(), 0, ordinary, null, catalog);
  team = assignCharacter(team, 4, alter, null, catalog);
  team = editSlotIntent(team, 0, "Opening position");
  team = editSlotIntent(team, 4, "Reserve intent");
  const edited = editAssignmentNotes(team, 4, alter, "Enter in turn two");
  assert.throws(
    () => moveCharacter(edited, 0, 4, "move", edited.slots),
    /occupied/,
  );
  const swapped = moveCharacter(edited, 0, 4, "swap", edited.slots);
  assert.equal(swapped.slots[0].assignment?.notes, "Enter in turn two");
  assert.deepEqual(swapped.slots[4], {
    intent: "Reserve intent",
    assignment: ordinary,
  });
  const moved = moveCharacter(swapped, 4, 5, "move", swapped.slots);
  assert.deepEqual(moved.slots[4], {
    intent: "Reserve intent",
    assignment: null,
  });
  const reordered = moveCharacter(moved, 5, 0, "reorder", moved.slots);
  assert.deepEqual(
    reordered.slots.map(({ assignment }) => assignment?.id),
    [
      "assignment-a",
      "assignment-b",
      undefined,
      undefined,
      undefined,
      undefined,
    ],
  );
  assert.equal(reordered.slots[0].intent, "Opening position");
  assert.equal(reordered.slots[4].intent, "Reserve intent");
  assert.equal(edited.slots[0].assignment?.id, "assignment-a");
});

test("stale moves and swaps check endpoints while reorders also check intervening slots", () => {
  let team = assignCharacter(empty(), 0, ordinary, null, catalog);
  team = assignCharacter(team, 4, alter, null, catalog);
  const changedSource = editAssignmentNotes(team, 0, ordinary, "Other tab");
  assert.throws(
    () => moveCharacter(changedSource, 0, 5, "move", team.slots),
    /slot has changed/i,
  );
  const changedTarget = removeCharacter(team, 4, alter);
  assert.throws(
    () => moveCharacter(changedTarget, 0, 4, "swap", team.slots),
    /slot has changed/i,
  );
  assert.throws(
    () => moveCharacter(changedTarget, 0, 5, "reorder", team.slots),
    /slot has changed/i,
  );
});

test("duplicated teams use independent IDs and copied nested data", () => {
  const team = setSidekick(
    assignCharacter(empty(), 0, ordinary, null, catalog),
    "main",
    { kind: "catalog", formId: "kumos" },
    null,
  );
  assert.throws(() => duplicateTeam(team, team.id, new Map()), /new team ID/);
  assert.throws(
    () => duplicateTeam(team, "team-b", new Map([[ordinary.id, ordinary.id]])),
    /new ID/,
  );
  const copy = duplicateTeam(
    team,
    "team-b",
    new Map([[ordinary.id, "assignment-copy"]]),
    "Duplicate",
  );
  assert.equal(copy.id, "team-b");
  assert.equal(copy.slots[0].assignment?.id, "assignment-copy");
  copy.slots[0].assignment!.notes = "Changed";
  copy.sidekicks.main!.kind = "user-defined";
  assert.equal(team.slots[0].assignment?.notes, ordinary.notes);
  assert.equal(team.sidekicks.main?.kind, "catalog");
});

test("missing references and experimental Sidekick labels produce separate nonblocking issues", () => {
  let team = assignCharacter(
    empty(),
    2,
    { id: "historical", formId: "retired-form" },
    null,
    catalog,
  );
  const unknown = { kind: "catalog", formId: "retired-sidekick" } as const;
  const manual = {
    kind: "user-defined",
    name: "A local note",
    style: "Event",
  } as const;
  team = setSidekick(team, "main", unknown, null);
  team = setSidekick(team, "sub", manual, null);
  assert.throws(
    () => setSidekick(team, "main", null, null),
    /Confirm the current/,
  );
  assert.deepEqual(
    validateTeam(JSON.parse(JSON.stringify(team)), catalog, sidekicks).issues,
    [
      {
        kind: "missing",
        code: "character-form",
        position: 2,
        formId: "retired-form",
      },
      {
        kind: "missing",
        code: "sidekick-form",
        position: "main",
        formId: "retired-sidekick",
      },
      { kind: "warning", code: "user-defined-sidekick", position: "sub" },
      { kind: "warning", code: "sidekick-assignment-unverified" },
    ],
  );
  team = setSidekick(
    team,
    "main",
    { kind: "catalog", formId: "kumos" },
    unknown,
  );
  team = setSidekick(
    team,
    "sub",
    { kind: "catalog", formId: "kumos-as" },
    manual,
  );
  assert.deepEqual(
    formationIssues(team, catalog, sidekicks).filter(
      ({ kind }) => kind !== "missing",
    ),
    [{ kind: "warning", code: "sidekick-assignment-unverified" }],
  );
});

test("composition counts form tags by slot, points by identity and distinguishes zero, missing and unowned", () => {
  let team = assignCharacter(empty(), 0, ordinary, null, catalog);
  team = assignCharacter(
    team,
    1,
    { id: "unclear", formId: "unknown-alignment" },
    null,
    catalog,
  );
  team = assignCharacter(
    team,
    3,
    { id: "missing", formId: "retired-form" },
    null,
    catalog,
  );
  team = assignCharacter(team, 4, alter, null, catalog);
  team = assignCharacter(
    team,
    5,
    { id: "alter-as", formId: "suzette-ac-as" },
    null,
    catalog,
  );
  const collection = {
    forms: {
      suzette: { owned: true, stellar: false },
      "suzette-ac": { owned: false },
      "suzette-ac-as": { owned: true, stellar: true },
    },
    points: { suzette: 0, "suzette-ac": 62 },
  };
  const before = structuredClone(collection);
  Object.values(collection.forms).forEach(Object.freeze);
  Object.freeze(collection.forms);
  Object.freeze(collection.points);
  Object.freeze(collection);
  const summary = summarizeTeam(team, catalog, {
    status: "available",
    collection,
  });
  assert.equal(summary.filledFrontline, 3);
  assert.equal(summary.filledReserves, 2);
  assert.deepEqual(summary.elements, { wind: 4, shade: 4 });
  assert.deepEqual(summary.weapons, { lance: 4 });
  assert.equal(summary.missingElementCount, 1);
  assert.equal(summary.missingWeaponCount, 1);
  assert.deepEqual(summary.points, {
    light: { subtotal: 0, knownIdentities: 1 },
    shadow: { subtotal: 62, knownIdentities: 1 },
  });
  assert.equal(summary.missingProgressionCount, 2);
  assert.deepEqual(
    summary.assignments.map(
      ({ ownership, stellarRecorded, stellarEligible }) => [
        ownership,
        stellarRecorded,
        stellarEligible,
      ],
    ),
    [
      ["owned", false, true],
      ["not-recorded", undefined, undefined],
      ["unknown", undefined, undefined],
      ["unowned", undefined, undefined],
      ["owned", true, undefined],
    ],
  );
  assert.deepEqual(collection, before);
});

test("import rejects unsupported versions, invalid shape, duplicate assignment IDs and leaked progression", () => {
  const team = assignCharacter(empty(), 0, ordinary, null, catalog);
  for (const value of [
    { ...team, version: 2 },
    { ...team, slots: team.slots.slice(0, 5) },
    { ...team, slots: [team.slots[0], team.slots[0], ...team.slots.slice(2)] },
    { ...team, name: " " },
    {
      ...team,
      sidekicks: {
        main: { kind: "user-defined", name: "A", formId: "kumos" },
        sub: null,
      },
    },
    { ...team, collection: { points: {}, forms: {} } },
  ]) {
    const result = validateTeam(value, catalog, sidekicks);
    assert.equal(result.team, null);
    assert.ok(result.issues.length);
    assert.ok(result.issues.every((issue) => issue.kind === "structural"));
  }
});
