import assert from "node:assert/strict";
import test from "node:test";
import {
  applyOperation,
  changedEntries,
  exactPatch,
  mergeCollections,
} from "../src/features/collection/cloud-model.ts";
import {
  emptyCollection,
  type Collection,
} from "../src/features/collection/model.ts";

test("cloud patches distinguish absence, omission, clear, false and zero", () => {
  const original: Collection = {
    forms: {
      aldo: { owned: true, rarity: 5, stellar: true },
      "historic-form": { owned: false },
    },
    points: { aldo: 8 },
  };
  const next = applyOperation(original, {
    kind: "patch",
    patch: {
      forms: { aldo: { owned: false, stellar: false }, "historic-form": null },
      points: { aldo: 0 },
    },
  });
  assert.deepEqual(next, {
    forms: { aldo: { owned: false, rarity: 5, stellar: false } },
    points: { aldo: 0 },
  });
  assert.deepEqual(
    applyOperation(next, exactPatch(changedEntries(original, next), "before")),
    original,
  );
  assert.deepEqual(
    applyOperation(next, {
      kind: "patch",
      patch: {
        forms: { aldo: { rarity: null, stellar: null } },
        points: { aldo: null },
      },
    }),
    { forms: { aldo: { owned: false } }, points: {} },
  );
  assert.deepEqual(
    applyOperation(next, { kind: "replace", collection: emptyCollection }),
    emptyCollection,
  );
});

test("collection merge preserves historical records and only overrides conflicts explicitly", () => {
  const cloud: Collection = {
    forms: {
      aldo: { owned: false, stellar: false },
      "old-form": { owned: true },
    },
    points: { aldo: 0 },
  };
  const local: Collection = {
    forms: {
      aldo: { owned: true, rarity: 4, stellar: true },
      "local-form": { owned: false },
    },
    points: { aldo: 255 },
  };
  const result = mergeCollections(cloud, local, "cloud");
  assert.equal(result.formConflicts, 1);
  assert.equal(result.pointConflicts, 1);
  assert.deepEqual(result.collection, {
    forms: {
      aldo: { owned: false, rarity: 4, stellar: false },
      "old-form": { owned: true },
      "local-form": { owned: false },
    },
    points: { aldo: 0 },
  });
  assert.equal(
    mergeCollections(cloud, local, "local").collection.points.aldo,
    255,
  );
});
