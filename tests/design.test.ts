import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createCollectionStore } from "../src/features/collection/store.ts";
import { progressFor } from "../src/features/collection/model.ts";
import { groupIdentities } from "../src/features/collection/identities.ts";
import { catalogSchema } from "../src/features/catalog/schema.ts";
import {
  buildThemeCss,
  buildTokensCss,
  cssPath,
  themePath,
  tokensPath,
} from "../scripts/tokens.ts";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  } satisfies Storage;
}

async function readyStore() {
  const storage = memoryStorage();
  const store = createCollectionStore(() => storage);
  await store.persist.rehydrate();
  return store;
}

test("awakening an unowned form is one atomic, undoable change that keeps unrelated progress", async () => {
  const store = await readyStore();
  const { awaken, undo, update, toggle } = store.getState();
  toggle("amy");
  update("amy", "amy", { rarity: 4 }, 12);
  toggle("amy"); // remove ownership: rarity and points must survive
  assert.deepEqual(progressFor(store.getState().collection, "amy"), {
    owned: false,
    rarity: 4,
  });
  assert.equal(store.getState().collection.points.amy, 12);

  const change = awaken("amy", true);
  assert.deepEqual(progressFor(store.getState().collection, "amy"), {
    owned: true,
    rarity: 4,
    stellar: true,
  });
  assert.equal(undo(change!), "undone");
  assert.deepEqual(progressFor(store.getState().collection, "amy"), {
    owned: false,
    rarity: 4,
  });
  assert.equal(store.getState().collection.points.amy, 12);

  const owned = awaken("amy", true);
  const cleared = awaken("amy", false);
  assert.deepEqual(progressFor(store.getState().collection, "amy"), {
    owned: true,
    rarity: 4,
  });
  assert.equal(undo(cleared!), "undone");
  assert.equal(progressFor(store.getState().collection, "amy")?.stellar, true);
  assert.ok(owned);
});

test("undo restores every touched field, refuses when the record changed, and never touches other records", async () => {
  const store = await readyStore();
  const state = store.getState();
  state.toggle("a");
  state.toggle("b");
  const edit = state.update("a", "ida", { rarity: 5, stellar: true }, 30)!;
  assert.equal(store.getState().collection.points.ida, 30);
  state.toggle("b"); // unrelated edit after the change
  assert.equal(state.undo(edit), "undone");
  assert.deepEqual(progressFor(store.getState().collection, "a"), {
    owned: true,
  });
  assert.equal(store.getState().collection.points.ida, undefined);
  assert.equal(progressFor(store.getState().collection, "b"), undefined);

  const bulk = state.markOwned(["c", "d", "a"])!;
  assert.deepEqual(Object.keys(bulk.forms).sort(), ["c", "d"]);
  state.toggle("c"); // c changes after the bulk action
  assert.equal(state.undo(bulk), "conflict");
  assert.ok(
    progressFor(store.getState().collection, "d")?.owned,
    "a refused undo changes nothing",
  );
});

test("design tokens: generated CSS matches the authoritative JSON", () => {
  const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));
  assert.equal(
    readFileSync(cssPath, "utf8"),
    buildTokensCss(tokens),
    "run pnpm tokens:build",
  );
  assert.equal(
    readFileSync(themePath, "utf8"),
    buildThemeCss(tokens),
    "run pnpm tokens:build",
  );
  const css = readFileSync(cssPath, "utf8");
  assert.match(css, /\.dark \{/);
  assert.ok(css.includes(`--ef-canvas: ${tokens.color.canvas.dark};`));
});

test("every catalog identity groups its forms, with Alter identities kept separate", () => {
  const catalog = catalogSchema.parse(
    JSON.parse(readFileSync("public/data/characters.v1.json", "utf8")),
  );
  const identities = groupIdentities(catalog.forms);
  assert.equal(
    identities.reduce((sum, identity) => sum + identity.forms.length, 0),
    catalog.forms.length,
  );
  assert.ok(
    identities.every((identity) =>
      identity.forms.every((form) => form.identityId === identity.id),
    ),
  );
  assert.ok(identities.some((identity) => identity.alter));
});

test("replacing the collection invalidates earlier undo actions", async () => {
  const store = await readyStore();
  const change = store.getState().toggle("old-form")!;
  store.getState().replace({ forms: { fresh: { owned: true } }, points: {} });
  assert.equal(store.getState().undo(change), "unavailable");
  assert.deepEqual(Object.keys(store.getState().collection.forms), ["fresh"]);
  const next = store.getState().toggle("fresh")!;
  assert.equal(store.getState().undo(next), "undone");
});
