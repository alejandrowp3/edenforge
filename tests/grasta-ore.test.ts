import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildSchema,
  grastaOre,
  isEmptyBuild,
  withCatalogEdit,
  withGrastaOre,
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
});

test("a character carries the same Grasta several times, each with its own ore", () => {
  const same = { kind: "catalog", domain: "grastas", id: "pain" } as const;
  const ores = (build: Build) =>
    build.grastas?.map((_, index) => grastaOre(build, index));
  let build = addGrasta(
    addGrasta(addGrasta(undefined, "pain"), "pain"),
    "pain",
  );
  assert.equal(build.grastas?.length, 3);
  const typed = (name: string) => ({ kind: "user-defined", name });
  // The ore goes to the one that was opened, not to the first one like it.
  build = withGrastaOre(build, 1, { typed: "Second" }, same);
  build = withGrastaOre(build, 2, { typed: "Third" }, same);
  assert.deepEqual(ores(build), [undefined, typed("Second"), typed("Third")]);
  // So do a removal and a replacement.
  const [, second, third] = build.grastas!;
  const fewer = withCatalogEdit(build, "grastas", { remove: second!, at: 1 });
  assert.deepEqual(ores(fewer), [undefined, typed("Third")]);
  const other = withCatalogEdit(build, "grastas", {
    add: { domain: "grastas", id: "other" },
    catalogVersion: version,
    instead: second,
    at: 1,
  });
  assert.deepEqual(
    other.grastas?.map((g) => g.kind === "catalog" && g.id),
    ["pain", "other", "pain"],
  );
  assert.deepEqual(ores(other), [undefined, undefined, typed("Third")]);
  // Another tab removed the first one, so everything moved up: the edit follows the one with the same ore.
  const moved = withCatalogEdit(build, "grastas", { remove: same, at: 0 });
  assert.deepEqual(ores(withGrastaOre(moved, 1, { typed: "New" }, second)), [
    typed("New"),
    typed("Third"),
  ]);
  assert.deepEqual(
    ores(withCatalogEdit(moved, "grastas", { remove: third!, at: 2 })),
    [typed("Second")],
  );
  // Gone, with others alike left: nothing says which one is meant.
  const two = addGrasta(fewer, "pain");
  assert.throws(
    () => withGrastaOre(two, 1, { typed: "New" }, second),
    /no longer in this build/,
  );
  // Gone, with a single one alike: its ore changed meanwhile, and it is still that Grasta.
  const last = withCatalogEdit(fewer, "grastas", { remove: same, at: 0 });
  assert.deepEqual(ores(withGrastaOre(last, 1, null, second)), [undefined]);
  // Badges and armor still hold an item once.
  const badge = {
    add: { domain: "badges" as const, id: "pwr" },
    catalogVersion: version,
  };
  const one = withCatalogEdit(undefined, "badges", badge);
  assert.deepEqual(withCatalogEdit(one, "badges", badge), one);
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
  build = withCatalogEdit(build, "grastas", {
    remove: { kind: "catalog", domain: "grastas", id: "grasta-a" },
  });
  assert.equal(build.grastas?.length, 1);
  assert.deepEqual(build.grastas?.[0], {
    kind: "catalog",
    domain: "grastas",
    id: "grasta-b",
    ore: { kind: "catalog", domain: "ores", id: "hp-ore" },
  });
});

test("a typed Grasta keeps its typed ore when another comes in", () => {
  let build = withCatalogEdit(undefined, "grastas", { typed: "My Grasta" });
  build = withGrastaOre(build, 0, { typed: "My Ore" });
  build = withCatalogEdit(build, "grastas", { typed: "Other" });
  assert.deepEqual(build.grastas?.[0]?.ore, {
    kind: "user-defined",
    name: "My Ore",
  });
  assert.throws(
    () => withGrastaOre(build, 0, { typed: "  " }),
    /name of the ore/,
  );
  assert.throws(() => withGrastaOre(build, 5, null), /no longer in this build/);
});

test("an ore follows the Grasta it was opened for, and goes to no other", () => {
  const first = { kind: "catalog", domain: "grastas", id: "grasta-a" } as const;
  const build = addGrasta(addGrasta(undefined, "grasta-b"), "grasta-a");
  // It was at the first position when the list opened.
  const moved = withGrastaOre(build, 0, { typed: "Ruby" }, first);
  assert.equal(moved.grastas?.[0]?.ore, undefined);
  assert.deepEqual(moved.grastas?.[1]?.ore, {
    kind: "user-defined",
    name: "Ruby",
  });
  const gone = withCatalogEdit(build, "grastas", { remove: first });
  assert.throws(
    () => withGrastaOre(gone, 0, { typed: "Ruby" }, first),
    /no longer in this build/,
  );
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
    withCatalogEdit(build, "special", {
      remove: { kind: "catalog", domain: "grastas", id: "fated-star-proof" },
    }).special,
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
  const remove = { kind: "user-defined", name: "Old typed ore" } as const;
  assert.equal(withCatalogEdit(parsed, "ores", { remove }).ores, undefined);
});
