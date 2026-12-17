import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSchema,
  isEmptyBuild,
} from "../src/features/team-builder/build.ts";
import { teamSchema } from "../src/features/team-builder/model.ts";
import { copyPublicTeam } from "../src/features/team-sharing/copy.ts";
import { projectPublicTeam } from "../src/features/team-sharing/projection.ts";

// Invented IDs and names. None of these stands for a real item.
const catalogItem = (domain: string, id = "test-item") => ({
  kind: "catalog",
  domain,
  id,
});
const typed = {
  kind: "user-defined",
  name: "Typed by the player",
  note: "my note",
};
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
