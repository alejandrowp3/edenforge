import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSchema,
  type Build,
  catalogCount,
  isEmptyBuild,
  typedLines,
  withTypedLines,
} from "../src/features/team-builder/build.ts";
import { teamSchema } from "../src/features/team-builder/model.ts";
import {
  editAssignmentBuild,
  editAssignmentNotes,
} from "../src/features/team-builder/operations.ts";
import { copyPublicTeam } from "../src/features/team-sharing/copy.ts";
import { projectPublicTeam } from "../src/features/team-sharing/projection.ts";

// Invented IDs and names. None of these stands for a real item.
const catalogItem = (
  domain: "grastas" | "ores" | "weapons" | "armor" | "badges",
  id = "test-item",
) => ({
  kind: "catalog" as const,
  domain,
  id,
});
const typed = {
  kind: "user-defined",
  name: "Typed by the player",
  note: "my note",
} as const;
const empty = { intent: undefined, assignment: null };
const team = (build?: unknown) => ({
  version: 1,
  id: "team-1",
  name: "Test team",
  slots: [
    {
      assignment: {
        id: "a-1",
        formId: "form-1",
        ...(build === undefined ? {} : { build }),
      },
    },
    empty,
    empty,
    empty,
    empty,
    empty,
  ],
  sidekicks: { main: null, sub: null },
});

test("a team without any build is still valid and unchanged", () => {
  const parsed = teamSchema.parse(team());
  assert.equal(parsed.slots[0].assignment?.build, undefined);
});

test("catalog references need the catalog version, typed names do not", () => {
  assert.equal(buildSchema.safeParse({ grastas: [typed] }).success, true);
  assert.equal(
    buildSchema.safeParse({ grastas: [catalogItem("grastas")] }).success,
    false,
  );
  assert.equal(
    buildSchema.safeParse({
      catalogVersion: "v1",
      grastas: [catalogItem("grastas")],
    }).success,
    true,
  );
});

test("each field only accepts references from its own domain", () => {
  const base = { catalogVersion: "v1" };
  assert.equal(
    buildSchema.safeParse({ ...base, armor: [catalogItem("grastas")] }).success,
    false,
  );
  assert.equal(
    buildSchema.safeParse({ ...base, weapon: catalogItem("armor") }).success,
    false,
  );
  assert.equal(
    buildSchema.safeParse({ ...base, weapon: catalogItem("weapons") }).success,
    true,
  );
});

test("unknown fields and oversized lists are rejected", () => {
  assert.equal(buildSchema.safeParse({ slots: 5 }).success, false);
  assert.equal(
    buildSchema.safeParse({ grastas: Array.from({ length: 41 }, () => typed) })
      .success,
    false,
  );
});

test("an empty build counts as no build", () => {
  assert.equal(isEmptyBuild(undefined), true);
  assert.equal(isEmptyBuild({}), true);
  assert.equal(isEmptyBuild({ grastas: [] }), true);
  assert.equal(isEmptyBuild({ notes: "x" }), false);
});

test("a build is shared and copied with its team, and an empty one is dropped", () => {
  const build = {
    catalogVersion: "v1",
    grastas: [catalogItem("grastas")],
    weapon: typed,
  };
  const shared = projectPublicTeam(team(build));
  assert.deepEqual(shared.slots[0].assignment?.build, build);
  const copy = copyPublicTeam(
    shared,
    (() => {
      let n = 0;
      return () => `id-${++n}`;
    })(),
  );
  assert.deepEqual(copy.slots[0].assignment?.build, build);
  const without = projectPublicTeam(team({ grastas: [] }));
  assert.equal(without.slots[0].assignment?.build, undefined);
});

test("a shared snapshot made before builds existed still copies", () => {
  const old = projectPublicTeam(team());
  const copy = copyPublicTeam(old, () => "fresh-id");
  assert.equal(copy.slots[0].assignment?.build, undefined);
});

test("editing notes keeps the build, and a stale copy without the build is refused", () => {
  const build = { notes: "plan", grastas: [typed] };
  const current = teamSchema.parse(team(build));
  const assignment = current.slots[0].assignment!;
  const edited = editAssignmentNotes(current, 0, assignment, "new note");
  assert.deepEqual(edited.slots[0].assignment?.build, build);
  const stale = { id: assignment.id, formId: assignment.formId };
  assert.throws(() => editAssignmentNotes(current, 0, stale, "x"), /changed/);
});

test("key order does not make a build look changed", () => {
  const current = teamSchema.parse(team({ notes: "a", grastas: [typed] }));
  const reordered = {
    ...current.slots[0].assignment!,
    build: { grastas: [typed], notes: "a" },
  };
  assert.doesNotThrow(() => editAssignmentNotes(current, 0, reordered, "n"));
});

test("a build over the size ceiling is refused, and the largest allowed team still projects", () => {
  const big = {
    notes: "x".repeat(1000),
    grastas: Array.from({ length: 10 }, () => ({
      ...typed,
      note: "y".repeat(1000),
    })),
  };
  assert.equal(buildSchema.safeParse(big).success, false);
  // Worst case in bytes: three-byte characters in every text field, the largest build in every slot.
  const wide = "漢";
  const fitting = {
    notes: wide.repeat(1000),
    badges: [
      { kind: "user-defined", name: wide.repeat(120) },
      { kind: "user-defined", name: wide.repeat(120) },
    ],
  };
  assert.equal(buildSchema.safeParse(fitting).success, true);
  const heavy = {
    version: 1,
    id: "team-1",
    name: wide.repeat(120),
    purpose: wide.repeat(120),
    strategyNotes: wide.repeat(4000),
    slots: Array.from({ length: 6 }, (_, index) => ({
      intent: wide.repeat(120),
      assignment: {
        id: `a-${index}`,
        formId: "form-1",
        notes: wide.repeat(1000),
        build: fitting,
      },
    })),
    sidekicks: {
      main: {
        kind: "user-defined",
        name: wide.repeat(120),
        style: wide.repeat(120),
      },
      sub: {
        kind: "user-defined",
        name: wide.repeat(120),
        style: wide.repeat(120),
      },
    },
  };
  assert.doesNotThrow(() => projectPublicTeam(heavy));
});

test("a team the schema accepts can always be shared, even with characters JSON escapes to six bytes", () => {
  // U+0001 is one UTF-16 unit and six bytes once JSON escapes it.
  const control = "\u0001";
  const heavy = (unit: string) => ({
    version: 1,
    id: "team-1",
    name: unit.repeat(120),
    purpose: unit.repeat(120),
    strategyNotes: unit.repeat(4000),
    slots: Array.from({ length: 6 }, (_, index) => ({
      intent: unit.repeat(120),
      assignment: {
        id: `a-${index}`,
        formId: "form-1",
        notes: unit.repeat(1000),
        build: {
          notes: unit.repeat(500),
          badges: [{ kind: "user-defined", name: unit.repeat(120) }],
        },
      },
    })),
    sidekicks: {
      main: {
        kind: "user-defined",
        name: unit.repeat(120),
        style: unit.repeat(120),
      },
      sub: {
        kind: "user-defined",
        name: unit.repeat(120),
        style: unit.repeat(120),
      },
    },
  });
  const tooBig = teamSchema.safeParse(heavy(control));
  assert.equal(tooBig.success, false);
  assert.match(JSON.stringify(tooBig.error?.issues), /too large to share/);
  for (const unit of ["漢", "😀", '"', "a"]) {
    const parsed = teamSchema.safeParse(heavy(unit));
    if (parsed.success)
      assert.doesNotThrow(() => projectPublicTeam(parsed.data), unit);
  }
});

test("typed lines round-trip, drop blanks and repeats, and keep a note on a name typed again", () => {
  const first = withTypedLines(
    undefined,
    "grastas",
    "Alpha\n\n  Beta  \nAlpha\r\n",
  );
  assert.equal(typedLines(first, "grastas"), "Alpha\nBeta");
  const withNote = { grastas: [{ ...typed, name: "Alpha", note: "keep me" }] };
  const again = withTypedLines(withNote, "grastas", "Alpha\nGamma");
  assert.deepEqual(again.grastas, [
    { kind: "user-defined", name: "Alpha", note: "keep me" },
    { kind: "user-defined", name: "Gamma" },
  ]);
});

test("catalog references are left alone by the typed editor", () => {
  const build: Build = {
    catalogVersion: "v1",
    armor: [catalogItem("armor", "test-armor"), { ...typed, name: "Old" }],
  };
  assert.equal(catalogCount(build, "armor"), 1);
  const next = withTypedLines(build, "armor", "New");
  assert.deepEqual(next.armor, [
    catalogItem("armor", "test-armor"),
    { kind: "user-defined", name: "New" },
  ]);
  assert.equal(withTypedLines(build, "armor", "").armor?.length, 1);
});

test("a weapon takes one name, and names have a length limit", () => {
  assert.throws(
    () => withTypedLines(undefined, "weapon", "One\nTwo"),
    /one weapon/,
  );
  assert.throws(
    () => withTypedLines(undefined, "badges", "x".repeat(121)),
    /120 characters/,
  );
  assert.equal(
    withTypedLines(undefined, "weapon", "Blade").weapon?.kind,
    "user-defined",
  );
  assert.equal(
    withTypedLines({ weapon: typed }, "weapon", "").weapon,
    undefined,
  );
});

test("saving a build sets it on the assignment and clearing it removes the key", () => {
  const current = teamSchema.parse(team());
  const assignment = current.slots[0].assignment!;
  const built = editAssignmentBuild(
    current,
    0,
    assignment,
    withTypedLines(undefined, "badges", "A"),
  );
  assert.equal(typedLines(built.slots[0].assignment?.build, "badges"), "A");
  const cleared = editAssignmentBuild(built, 0, built.slots[0].assignment!, {});
  assert.equal("build" in cleared.slots[0].assignment!, false);
  // A copy of the slot made before the build was saved is refused.
  assert.throws(() => editAssignmentBuild(built, 0, assignment, {}), /changed/);
});

test("a list over its limit gives a sentence for the player, not a schema dump", () => {
  const nine = Array.from({ length: 9 }, (_, index) => "Name " + index).join(
    "\n",
  );
  assert.throws(
    () => withTypedLines(undefined, "badges", nine),
    (error: Error) =>
      /Too many entries for badges/.test(error.message) &&
      !error.message.includes("["),
  );
  const heavy = Array.from(
    { length: 40 },
    (_, index) => String(index).padStart(3, "0") + "x".repeat(117),
  ).join("\n");
  assert.throws(
    () => withTypedLines(undefined, "grastas", heavy),
    /too large to share/,
  );
});

test("typing a weapon name replaces a catalog weapon, clearing the field keeps it", () => {
  const build: Build = {
    catalogVersion: "v1",
    weapon: catalogItem("weapons", "test-blade"),
  };
  assert.equal(withTypedLines(build, "weapon", "").weapon?.kind, "catalog");
  assert.equal(
    withTypedLines(build, "weapon", "Mine").weapon?.kind,
    "user-defined",
  );
});
