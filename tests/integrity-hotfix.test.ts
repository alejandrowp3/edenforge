import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { guardEdit, planEdit } from "../src/features/collection/edits.ts";
import type { Collection } from "../src/features/collection/model.ts";

const eligible = (id: string) => id === "eligible";
const collection: Collection = {
  forms: {
    legacy: { owned: true, stellar: true },
    plain: { owned: true },
  },
  points: {},
};

test("a new Stellar Awakening is refused unless the catalog confirms the form", () => {
  assert.equal(
    guardEdit(
      collection,
      { kind: "awaken", id: "plain", awakened: true },
      eligible,
    ),
    null,
  );
  assert.equal(
    guardEdit(
      collection,
      { kind: "awaken", id: "unlisted", awakened: true },
      eligible,
    ),
    null,
  );
  const allowed = { kind: "awaken", id: "eligible", awakened: true } as const;
  assert.equal(guardEdit(collection, allowed, eligible), allowed);
});

test("an existing unsupported record survives unrelated edits and can be cleared", () => {
  const rarity = {
    kind: "details",
    id: "legacy",
    identityId: "legacy",
    patch: { rarity: 5 },
    points: undefined,
  } as const;
  const guarded = guardEdit(collection, rarity, eligible);
  assert.equal(guarded, rarity);
  assert.equal(planEdit(collection, guarded!)?.forms?.legacy?.stellar, true);

  const clear = { kind: "awaken", id: "legacy", awakened: false } as const;
  assert.equal(guardEdit(collection, clear, eligible), clear);
  assert.equal(planEdit(collection, clear)?.forms?.legacy?.stellar, undefined);
  assert.equal(planEdit(collection, clear)?.forms?.legacy?.owned, true);
});

test("the details form cannot add an awakening to an unconfirmed form but keeps its other fields", () => {
  const edit = guardEdit(
    collection,
    {
      kind: "details",
      id: "plain",
      identityId: "plain",
      patch: { rarity: 4, stellar: true },
      points: 3,
    },
    eligible,
  );
  assert.deepEqual(edit?.kind === "details" && edit.patch, { rarity: 4 });
});

test("bulk ownership never records an awakening", () => {
  const patch = planEdit(collection, { kind: "bulk", ids: ["new-form"] });
  assert.deepEqual(patch?.forms, { "new-form": { owned: true } });
});

test("the Not yet filter lists only confirmed-eligible forms", async () => {
  const filters = await readFile("src/features/collection/filters.tsx", "utf8");
  assert.match(
    filters,
    /filters\.awakening === "open" &&\s+\(form\.stellar !== true \|\|/,
  );
});

test("Character Build is reachable only in development and Catalog order is gone", async () => {
  const shell = await readFile("src/components/app-shell.tsx", "utf8");
  const entry = await readFile("src/features/collection/entry.tsx", "utf8");
  const filters = await readFile("src/features/collection/filters.tsx", "utf8");
  assert.match(
    shell,
    /item\.key !== "build" \|\| process\.env\.NODE_ENV === "development"/,
  );
  assert.doesNotMatch(entry, /^import \{ BuildPreview \}/m);
  assert.match(entry, /process\.env\.NODE_ENV === "development"\s+\? dynamic/);
  assert.doesNotMatch(filters, /Catalog order|"catalog"/);
});
