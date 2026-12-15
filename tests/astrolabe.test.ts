import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { catalogSchema } from "../src/features/catalog/schema.ts";
import {
  groupIdentities,
  identityLookup,
} from "../src/features/collection/identities.ts";
import { planEdit } from "../src/features/collection/edits.ts";
import { snapshotOf } from "../src/features/collection/share.ts";
import {
  applyOperation,
  exactPatch,
  cloudOperation,
  changedEntries,
} from "../src/features/collection/cloud-model.ts";
import {
  restoreChange,
  type Collection,
} from "../src/features/collection/model.ts";

const { forms } = catalogSchema.parse(
  JSON.parse(readFileSync("public/data/characters.v1.json", "utf8")),
);
const siblings = groupIdentities(forms).find(
  (group) => group.id === "isuka",
)!.forms;
const seed: Collection = {
  forms: {
    "isuka-as": { owned: true, stellar: false, rarity: 4 },
    "isuka-ac": { owned: true },
  },
  points: { "isuka-ac": 36 },
};
const points = (value?: number) => ({
  kind: "points" as const,
  identityId: "isuka",
  siblings,
  points: value,
});

test("Only a currently owned sibling enables points, independently of Alter", () => {
  assert.deepEqual(
    siblings.map((f) => f.style),
    ["NS", "AS", "ES"],
  );
  const command = points(0);
  assert.deepEqual(planEdit(seed, command), { points: { isuka: 0 } });
  const removed = {
    ...seed,
    forms: { "isuka-ac": { owned: true }, "isuka-as": { owned: false } },
  };
  assert.equal(planEdit(removed, command), null);
  assert.equal(planEdit(removed, { ...command, siblings: forms }), null);
  assert.equal(
    planEdit(seed, { kind: "details", id: "isuka", patch: { rarity: 5 } }),
    null,
  );
});

test("A points-only cloud patch can clear zero and its undo preserves later form changes", () => {
  const before = { ...seed, points: { ...seed.points, isuka: 0 } };
  for (const value of [undefined, 255]) {
    const patch = planEdit(before, points(value))!;
    assert.equal(patch.forms, undefined);
    const change = {
      epoch: 0,
      forms: {},
      points: { isuka: { before: 0, after: patch.points!.isuka } },
    };
    const operation = cloudOperation.parse(exactPatch(change, "after"));
    assert.deepEqual(operation, {
      kind: "patch",
      patch: { forms: {}, points: { isuka: value ?? null } },
    });
    const next = applyOperation(before, operation);
    assert.deepEqual(applyOperation(next, operation), next);
    assert.deepEqual(next.forms, seed.forms);
    assert.equal(next.points.isuka, value);
    assert.equal(next.points["isuka-ac"], 36);
    const later = { ...next, forms: { ...next.forms, isuka: { owned: true } } };
    assert.deepEqual(restoreChange(later, change), {
      ...later,
      points: before.points,
    });
    assert.equal(
      restoreChange({ ...next, points: { isuka: 52 } }, change),
      null,
    );
    assert.deepEqual(
      applyOperation(later, exactPatch(changedEntries(before, next), "before")),
      { ...later, points: before.points },
    );
  }
});

test("Validation and unchanged values produce no patch, personal rarity does not touch points or Stellar", () => {
  for (const value of [undefined, -1, 0.25, 256, NaN])
    assert.equal(planEdit(seed, points(value)), null);
  const id = "isuka-as";
  assert.equal(
    planEdit(seed, { kind: "details", id, patch: { rarity: 4 } }),
    null,
  );
  assert.equal(
    planEdit(seed, { kind: "details", id, patch: { stellar: false } }),
    null,
  );
  assert.deepEqual(
    planEdit(seed, { kind: "details", id, patch: { rarity: 2 } }),
    { forms: { [id]: { owned: true, stellar: false, rarity: 2 } } },
  );
});

test("Explicit sharing flags redact each field independently, including zero and false", () => {
  const lookup = identityLookup(forms);
  const collection = { ...seed, points: { ...seed.points, isuka: 0 } };
  for (const points of [true, false])
    for (const rarity of [true, false])
      for (const stellar of [true, false]) {
        const snapshot = snapshotOf(collection, stellar, lookup, {
          rarity,
          points,
        });
        assert.deepEqual(snapshot.points, points ? collection.points : {});
        assert.deepEqual(snapshot.forms["isuka-as"], {
          owned: true,
          ...(rarity ? { rarity: 4 } : {}),
          ...(stellar ? { stellar: false } : {}),
        });
      }
});
