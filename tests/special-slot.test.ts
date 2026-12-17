import assert from "node:assert/strict";
import { test } from "node:test";
import {
  oresFirst,
  regularGrastas,
  specialGrastas,
  type Entry,
} from "../src/features/team-builder/equipment-entries.ts";

const entry = (id: string, category: string, forms?: string[]): Entry => ({
  id,
  name: id,
  detail: "",
  category,
  forms,
});

test("the special slot offers the character's own Valor Chant first, then generic special Grastas", () => {
  const all = [
    entry("atk", "attack"),
    entry("vc-other", "vc", ["someone-else"]),
    entry("fated-star-proof", "special"),
    entry("vc-own-2", "vc", ["hero"]),
    entry("vc-own", "vc", ["hero", "other"]),
    entry("enhance", "special"),
  ];
  assert.deepEqual(
    specialGrastas(all, "hero").map((e) => e.id),
    ["vc-own-2", "vc-own", "fated-star-proof", "enhance"],
  );
  // Without a known character no Valor Chant is guessed.
  assert.deepEqual(
    specialGrastas(all, undefined).map((e) => e.id),
    ["fated-star-proof", "enhance"],
  );
  assert.deepEqual(
    regularGrastas(all).map((e) => e.id),
    ["atk"],
  );
});

test("Dormant Ore leads the ore list", () => {
  const ores = ["a-ore", "dormant-ore", "b-ore"].map((id) => entry(id, ""));
  assert.deepEqual(
    oresFirst(ores).map((e) => e.id),
    ["dormant-ore", "a-ore", "b-ore"],
  );
});

test("every published ore has an effect, none is orphaned, and each ore gets a family", async () => {
  const { readFile } = await import("node:fs/promises");
  const { oreEffects } = await import("../scripts/ore-effects.ts");
  const { oreFamily } =
    await import("../src/features/team-builder/ore-family.ts");
  const catalog = JSON.parse(
    await readFile("public/data/equipment.v1.json", "utf8"),
  ) as { ores: { id: string; effect?: string }[] };
  const ids = new Set(catalog.ores.map((ore) => ore.id));
  assert.deepEqual(
    catalog.ores.filter((ore) => !ore.effect).map((ore) => ore.id),
    [],
  );
  assert.deepEqual(
    Object.keys(oreEffects).filter((id) => !ids.has(id)),
    [],
  );
  const families = new Map<string, string[]>();
  for (const ore of catalog.ores)
    families.set(oreFamily(ore.id), [
      ...(families.get(oreFamily(ore.id)) ?? []),
      ore.id,
    ]);
  assert.deepEqual(families.get("default"), ["dormant-ore"]);
  assert.equal(families.get("stance")?.length, 11);
  assert.equal(families.get("light-shadow")?.length, 17);
});
