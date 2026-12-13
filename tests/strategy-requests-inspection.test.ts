import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { catalogSchema, type Form } from "../src/features/catalog/schema.ts";
import {
  foldSearchText,
  inspectSnapshot,
  matchInspected,
} from "../src/features/strategy-requests/inspection.ts";
import {
  snapshotSchema,
  type StrategySnapshot,
} from "../src/features/strategy-requests/schema.ts";

const catalog = catalogSchema.parse(
  JSON.parse(await readFile("public/data/characters.v1.json", "utf8")),
);
const byId = new Map<string, Form>(
  catalog.forms.map((form) => [form.id, form]),
);
const retired = ["retired-form-azure-knight", "retired-form-ember-sage"];

/** A realistic collection: most of the catalog plus forms it no longer has. */
function realistic(): StrategySnapshot {
  const ids = [
    ...catalog.forms.map((form) => form.id).filter((_, i) => i % 30 !== 29),
    ...retired,
  ].sort((a, b) => a.localeCompare(b));
  return snapshotSchema.parse({
    version: 1,
    disclosure: { stellar: true, rarity: true, points: false },
    forms: ids.map((formId, i) => ({
      formId,
      awakened: i % 3 === 0 ? true : i % 3 === 1 ? false : null,
      rarity: 3 + (i % 3),
      points: null,
    })),
  });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

test("the fixture is a realistic 200–350 form collection with retired forms", () => {
  const snapshot = realistic();
  assert.ok(snapshot.forms.length >= 200 && snapshot.forms.length <= 350);
  assert.ok(retired.every((id) => !byId.has(id)));
});

test("inspection lists every snapshot form once, in the snapshot's order", () => {
  const snapshot = realistic();
  const rows = inspectSnapshot(snapshot, byId);
  assert.deepEqual(
    rows.map((row) => row.formId),
    snapshot.forms.map((form) => form.formId),
  );
  // Forms the catalog no longer has stay, named by their id and marked.
  for (const id of retired) {
    const row = rows.find((entry) => entry.formId === id);
    assert.ok(row, id);
    assert.equal(row.form, null);
    assert.equal(row.name, id);
  }
  // Values come from the snapshot entry, never from the catalog.
  for (const [index, row] of rows.entries()) {
    const entry = snapshot.forms[index];
    assert.equal(row.availability.ownership, "owned");
    assert.equal(row.availability.recordedAwakened, entry.awakened);
    assert.equal(row.availability.rarity, entry.rarity);
    assert.equal(row.availability.points, entry.points);
  }
});

test("searching is a view: the reviewed snapshot is never changed", () => {
  const snapshot = deepFreeze(realistic());
  const before = JSON.stringify(snapshot);
  const rows = inspectSnapshot(snapshot, byId);
  for (const query of ["", "a", "AKANE", "retired", "zz-no-match", "  al  "])
    matchInspected(rows, query);
  // A frozen snapshot would have thrown on any write; it also reads the same.
  assert.equal(JSON.stringify(snapshot), before);
  assert.equal(inspectSnapshot(snapshot, byId).length, snapshot.forms.length);
});

test("search ignores case, accents and spacing, and needs every word", () => {
  const snapshot = realistic();
  const rows = inspectSnapshot(snapshot, byId);
  assert.equal(matchInspected(rows, "").length, rows.length);
  assert.equal(matchInspected(rows, "   ").length, rows.length);
  assert.equal(matchInspected(rows, "zz-no-match").length, 0);

  const sample = rows.find((row) => row.form)!;
  const name = sample.form!.name;
  const shouted = matchInspected(rows, `  ${name.toUpperCase()}  `);
  assert.ok(shouted.some((row) => row.formId === sample.formId));

  // Retired forms are found by their id, with hyphens or spaces.
  assert.deepEqual(
    matchInspected(rows, "azure knight").map((row) => row.formId),
    ["retired-form-azure-knight"],
  );
  assert.deepEqual(
    matchInspected(rows, "retired-form-ember").map((row) => row.formId),
    ["retired-form-ember-sage"],
  );
  // Every word must match: an unrelated second word narrows to nothing.
  assert.equal(matchInspected(rows, "azure zz-no-match").length, 0);
  assert.equal(foldSearchText("  Élan  VITAL "), "elan vital");
});

test("without a catalog every form is still inspected, by identifier, with its own values", () => {
  const snapshot = deepFreeze(realistic());
  const before = JSON.stringify(snapshot);
  const rows = inspectSnapshot(snapshot, new Map());
  assert.equal(rows.length, snapshot.forms.length);
  rows.forEach((row, i) => {
    const entry = snapshot.forms[i];
    assert.equal(row.formId, entry.formId);
    assert.equal(row.form, null);
    assert.equal(row.name, entry.formId);
    assert.equal(row.alias, null);
    assert.equal(row.availability.rarity, entry.rarity);
    assert.equal(row.availability.points, entry.points);
    assert.equal(row.availability.recordedAwakened, entry.awakened);
    // Eligibility needs the catalog, so a recorded "yes" is shown as unconfirmed, a recorded
    // "no" is never upgraded to "not eligible", and an unrecorded value stays unknown.
    assert.equal(
      row.availability.awakening,
      entry.awakened === true
        ? "awakened-unconfirmed"
        : entry.awakened === null
          ? "unknown"
          : "not-awakened-eligibility-unknown",
    );
  });
  // Search still works over identifiers, and is a view only.
  const target = snapshot.forms[5].formId;
  assert.ok(
    matchInspected(rows, target.replace(/-/g, " ")).some(
      (row) => row.formId === target,
    ),
  );
  assert.equal(matchInspected(rows, "").length, snapshot.forms.length);
  assert.equal(JSON.stringify(snapshot), before);
});

test("a catalog that recovers names the same rows and tells retired forms apart", () => {
  const snapshot = realistic();
  const unavailable = inspectSnapshot(snapshot, new Map());
  const recovered = inspectSnapshot(snapshot, byId);
  assert.deepEqual(
    recovered.map((row) => row.formId),
    unavailable.map((row) => row.formId),
  );
  assert.deepEqual(
    recovered
      .filter((row) => !row.form)
      .map((row) => row.formId)
      .sort(),
    [...retired].sort(),
  );
  for (const [i, row] of recovered.entries()) {
    assert.equal(row.availability.rarity, unavailable[i].availability.rarity);
    assert.equal(row.availability.points, unavailable[i].availability.points);
    assert.equal(
      row.availability.recordedAwakened,
      unavailable[i].availability.recordedAwakened,
    );
  }
});
