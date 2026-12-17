import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSchema,
  isEmptyBuild,
  withCatalogEdit,
  withGrastaOre,
  withTypedLines,
  type Build,
} from "../src/features/team-builder/build.ts";

const version = "eq-test";
const addGrasta = (build: Build | undefined, id: string) =>
  withCatalogEdit(build, "grastas", {
    add: { domain: "grastas", id },
    catalogVersion: version,
  });

test("an ore belongs to its Grasta and survives adding another Grasta", () => {
  let build = addGrasta(undefined, "grasta-a");
  build = withGrastaOre(build, 0, {
    add: { id: "bull-s-eye-ore" },
    catalogVersion: version,
  });
  build = addGrasta(build, "grasta-b");
  assert.deepEqual(build.grastas?.[0]?.ore, {
    kind: "catalog",
    domain: "ores",
    id: "bull-s-eye-ore",
  });
  assert.equal(build.grastas?.[1]?.ore, undefined);
  // Picking the same Grasta again changes nothing, so its ore stays.
  assert.deepEqual(addGrasta(build, "grasta-a"), build);
});

test("no ore, Dormant Ore and an effect ore are three different states", () => {
  let build = addGrasta(undefined, "grasta-a");
  const none = JSON.stringify(build);
  build = withGrastaOre(build, 0, {
    add: { id: "dormant-ore" },
    catalogVersion: version,
  });
  const dormant = JSON.stringify(build);
  build = withGrastaOre(build, 0, {
    add: { id: "pain-enhance-ore" },
    catalogVersion: version,
  });
  const effect = JSON.stringify(build);
  assert.equal(new Set([none, dormant, effect]).size, 3);
  // Clearing returns exactly to "no ore".
  assert.equal(JSON.stringify(withGrastaOre(build, 0, null)), none);
});

test("removing a Grasta takes its ore with it and keeps the others in place", () => {
  let build = addGrasta(undefined, "grasta-a");
  build = addGrasta(build, "grasta-b");
  build = withGrastaOre(build, 1, {
    add: { id: "hp-ore" },
    catalogVersion: version,
  });
  build = withCatalogEdit(build, "grastas", { remove: "grasta-a" });
  assert.equal(build.grastas?.length, 1);
  assert.deepEqual(build.grastas?.[0], {
    kind: "catalog",
    domain: "grastas",
    id: "grasta-b",
    ore: { kind: "catalog", domain: "ores", id: "hp-ore" },
  });
});

test("a typed ore and a typed Grasta keep their ore when the text is saved again", () => {
  let build = withTypedLines(undefined, "grastas", "My Grasta");
  build = withGrastaOre(build, 0, { typed: "My Ore" });
  build = withTypedLines(build, "grastas", "My Grasta\nOther");
  assert.deepEqual(build.grastas?.[0]?.ore, {
    kind: "user-defined",
    name: "My Ore",
  });
  assert.throws(
    () => withGrastaOre(build, 0, { typed: "  " }),
    /name of the ore/,
  );
  assert.throws(() => withGrastaOre(build, 5, null), /no Grasta/);
});

test("a ore reference must point at the ores domain", () => {
  const bad = {
    catalogVersion: version,
    grastas: [
      {
        kind: "catalog",
        domain: "grastas",
        id: "grasta-a",
        ore: { kind: "catalog", domain: "weapons", id: "x" },
      },
    ],
  };
  assert.equal(buildSchema.safeParse(bad).success, false);
});

test("the special Grasta is one item, grastas-only, and needs the catalog version", () => {
  let build = withCatalogEdit(undefined, "special", {
    add: { domain: "grastas", id: "vc-a" },
    catalogVersion: version,
  });
  assert.equal(build.special?.kind, "catalog");
  // A new pick replaces it.
  build = withCatalogEdit(build, "special", {
    add: { domain: "grastas", id: "fated-star-proof" },
    catalogVersion: version,
  });
  assert.equal((build.special as { id: string }).id, "fated-star-proof");
  assert.equal(isEmptyBuild(build), false);
  assert.equal(
    buildSchema.safeParse({
      catalogVersion: version,
      special: { kind: "catalog", domain: "weapons", id: "x" },
    }).success,
    false,
  );
  assert.equal(
    buildSchema.safeParse({
      special: { kind: "catalog", domain: "grastas", id: "x" },
    }).success,
    false,
  );
  assert.equal(
    withCatalogEdit(build, "special", { remove: "fated-star-proof" }).special,
    undefined,
  );
});

test("builds saved before ores belonged to a Grasta still read and keep their old ores", () => {
  const old = {
    catalogVersion: "eq-old",
    grastas: [{ kind: "catalog", domain: "grastas", id: "grasta-a" }],
    ores: [{ kind: "user-defined", name: "Old typed ore" }],
  };
  const parsed = buildSchema.parse(old);
  assert.equal(parsed.ores?.length, 1);
  assert.equal(parsed.grastas?.[0]?.ore, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), old);
  // The old ore list can still be edited down.
  assert.equal(withTypedLines(parsed, "ores", "").ores, undefined);
});
