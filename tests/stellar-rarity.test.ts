import assert from "node:assert/strict";
import { test } from "node:test";
import { planEdit, guardEdit } from "../src/features/collection/edits.ts";
import { restoreChange } from "../src/features/collection/model.ts";
import {
  applyOperation,
  exactPatch,
} from "../src/features/collection/cloud-model.ts";

test("awakening atomically records five stars and supports exact undo", () => {
  for (const previous of [
    { owned: true, rarity: 4 },
    { owned: true },
    { owned: false, rarity: 4 },
  ]) {
    const collection = { forms: { a: previous }, points: { a: 42 } };
    const edit = { kind: "awaken", id: "a", awakened: true } as const;
    const next = planEdit(collection, edit)!;
    assert.deepEqual(next, {
      forms: { a: { owned: true, rarity: 5, stellar: true } },
    });
    const change = {
      epoch: 0,
      forms: { a: { before: previous, after: next.forms!.a } },
      points: {},
    };
    const updated = applyOperation(collection, exactPatch(change, "after"));
    assert.deepEqual(updated.points, { a: 42 });
    assert.deepEqual(restoreChange(updated, change), collection);
    assert.deepEqual(
      applyOperation(updated, exactPatch(change, "before")),
      collection,
    );
  }
});
test("awakened records refuse incompatible rarity and clearing retains five stars", () => {
  const collection = {
    forms: { a: { owned: true, rarity: 5, stellar: true } },
    points: {},
  };
  for (const rarity of [2, 3, 4, undefined])
    assert.equal(
      planEdit(collection, { kind: "details", id: "a", patch: { rarity } }),
      null,
    );
  assert.deepEqual(
    planEdit(collection, { kind: "awaken", id: "a", awakened: false }),
    { forms: { a: { owned: true, rarity: 5 } } },
  );
  assert.deepEqual(
    planEdit(
      { forms: { a: { owned: true } }, points: {} },
      { kind: "details", id: "a", patch: { rarity: 5 } },
    ),
    { forms: { a: { owned: true, rarity: 5 } } },
  );
});
test("legacy inconsistency remains until explicit repair and eligibility remains guarded", () => {
  const collection = {
    forms: { a: { owned: true, rarity: 4, stellar: true } },
    points: {},
  };
  assert.equal(
    planEdit(collection, { kind: "details", id: "a", patch: { rarity: 3 } }),
    null,
  );
  assert.deepEqual(
    planEdit(collection, { kind: "details", id: "a", patch: { rarity: 5 } }),
    { forms: { a: { owned: true, rarity: 5, stellar: true } } },
  );
  assert.equal(
    guardEdit(
      { forms: {}, points: {} },
      { kind: "awaken", id: "a", awakened: true },
      () => false,
    ),
    null,
  );
});
