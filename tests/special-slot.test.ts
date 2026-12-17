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
