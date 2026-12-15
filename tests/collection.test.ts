import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { normalizeMirror, versionCatalog } from "../scripts/catalog-lib.ts";
import { catalogSchema } from "../src/features/catalog/schema.ts";
import {
  formLabel,
  groupIdentities,
  identityLookup,
} from "../src/features/collection/identities.ts";
import { awakeningStats } from "../src/features/collection/stats.ts";
import {
  emptyCollection,
  exportCollection,
  progressFor,
  readCollection,
  storageKey,
} from "../src/features/collection/model.ts";
import {
  decodeShare,
  encodeShare,
  sharePrefix,
} from "../src/features/collection/share.ts";
import { createCollectionStore } from "../src/features/collection/store.ts";

function sourceRow(
  slug: string,
  style = "NS",
  fields: Record<string, unknown> = {},
) {
  return {
    slug,
    style,
    name: style === "NS" ? "Suzette" : `Suzette ${style}`,
    alterName: "",
    elements: ["wind"],
    weapon: "lance",
    armor: "bangle",
    lightShadow: "light",
    personalities: ["Lance"],
    canSA: true,
    tierBase: "SSS",
    ...fields,
  };
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  } satisfies Storage;
}

test("catalog additions group new forms without changing saved collection keys", async () => {
  const catalog = catalogSchema.parse(
    JSON.parse(await readFile("public/data/characters.v1.json", "utf8")),
  );
  const identityFor = identityLookup(catalog.forms);
  assert.equal(identityFor("hozuki-ac-as"), "hozuki-ac");
  assert.equal(identityFor("hozuki-as"), "hozuki");
  assert.equal(identityFor("darunis-as"), "darunis");
  assert.equal(identityFor("darunis"), "darunis");
  assert.equal(identityFor("erina-as"), "erina");
  assert.equal(identityFor("erina"), "erina");
  const byId = new Map(catalog.forms.map((form) => [form.id, form]));
  // Stellar eligibility is per form: these Normal Styles are confirmed by official notices, their other styles are not.
  for (const id of ["lovely", "laclair", "zeviro"])
    assert.equal(byId.get(id)?.stellar, true);
  for (const id of ["lovely-as", "laclair-as", "zeviro-as", "mazrika-as"]) {
    assert.ok(byId.has(id));
    assert.equal(byId.get(id)?.stellar, undefined);
  }

  const storage = memoryStorage();
  const store = createCollectionStore(() => storage);
  await store.persist.rehydrate();
  store.getState().toggle("lovely");
  store.getState().toggle("hozuki-as");
  const existing = store.getState().collection;
  const reopened = createCollectionStore(() => storage);
  await reopened.persist.rehydrate();
  assert.deepEqual(reopened.getState().collection, existing);
  assert.deepEqual(readCollection(exportCollection(existing)), existing);
  const link = await encodeShare(existing, "https://example.com/");
  assert.deepEqual(await decodeShare(new URL(link).hash), existing);
});

test("public demo validates; the mirror adapter keeps forms and Alter identities separate", async () => {
  const demo = catalogSchema.parse(
    JSON.parse(await readFile("public/data/characters.v1.json", "utf8")),
  );
  assert.equal(demo.scope, "demo");
  assert.ok(demo.forms.length > 1);
  const mirror = {
    catalogVersion: "old",
    characters: [
      sourceRow("suzette"),
      sourceRow("suzette-as", "AS"),
      sourceRow("suzette-ac", "AC", {
        alterName: "Cyan Scyther",
        lightShadow: "shadow",
      }),
      sourceRow("suzette-ac-as", "AC AS", {
        alterName: "Cyan Scyther",
        lightShadow: "shadow",
      }),
    ],
  };
  const previous = normalizeMirror(mirror);
  assert.equal(
    previous.bindings.suzette.identityId,
    previous.bindings["suzette-as"].identityId,
  );
  assert.equal(
    previous.bindings["suzette-ac"].identityId,
    previous.bindings["suzette-ac-as"].identityId,
  );
  assert.notEqual(
    previous.bindings.suzette.identityId,
    previous.bindings["suzette-ac"].identityId,
  );
  assert.ok(previous.catalog.forms.every((entry) => !("tierBase" in entry)));
  const incoming = {
    catalogVersion: "new",
    characters: [
      sourceRow("suzette-as", "AS"),
      sourceRow("renamed", "NS", { name: "New Name" }),
    ],
  };
  const changed = normalizeMirror(incoming, previous.bindings, {
    renamed: "suzette",
  });
  assert.deepEqual(changed.bindings.renamed, previous.bindings.suzette);
  assert.deepEqual(
    changed.bindings["suzette-ac"],
    previous.bindings["suzette-ac"],
  );
  assert.notEqual(
    previous.catalog.version,
    versionCatalog(changed.catalog).version,
  );
  assert.throws(() =>
    normalizeMirror({
      ...mirror,
      characters: [mirror.characters[0], mirror.characters[0]],
    }),
  );
});

test("valid JSON round-trips; invalid imports preserve the current collection", async () => {
  const storage = memoryStorage();
  const store = createCollectionStore(() => storage);
  await store.persist.rehydrate();
  store.getState().toggle("retired-form");
  store
    .getState()
    .update({
      kind: "details",
      id: "retired-form",
      patch: { rarity: 5, stellar: true },
    });
  store
    .getState()
    .update({
      kind: "points",
      identityId: "retired-identity",
      siblings: [{ id: "retired-form", identityId: "retired-identity" }],
      points: 99,
    });
  const snapshot = store.getState().collection;
  assert.deepEqual(readCollection(exportCollection(snapshot)), snapshot);
  const raw = storage.getItem(storageKey);
  assert.throws(() =>
    store.getState().replace(readCollection('{"version":2,"collection":{}}')),
  );
  assert.throws(() =>
    readCollection(
      '{"version":1,"collection":{"forms":{"aldo":{"owned":"yes"}},"points":{}}}',
    ),
  );
  assert.equal(storage.getItem(storageKey), raw);
  const reopened = createCollectionStore(() => storage);
  await reopened.persist.rehydrate();
  assert.deepEqual(reopened.getState().collection, snapshot);
});

test("persisted collection migrates supported data and protects rejected data", async () => {
  const storage = memoryStorage();
  storage.setItem(
    storageKey,
    JSON.stringify({ state: { owned: ["old-form"] }, version: 0 }),
  );
  const migrated = createCollectionStore(() => storage);
  await migrated.persist.rehydrate();
  assert.equal(
    progressFor(migrated.getState().collection, "old-form")?.owned,
    true,
  );
  assert.equal(JSON.parse(storage.getItem(storageKey)!).version, 1);

  for (const raw of [
    "{broken",
    '{"state":{},"version":30}',
    '{"state":{"collection":[]},"version":1}',
  ]) {
    storage.setItem(storageKey, raw);
    const store = createCollectionStore(() => storage);
    await store.persist.rehydrate();
    assert.equal(store.getState().status, "protected");
    store.getState().toggle("aldo");
    assert.equal(storage.getItem(storageKey), raw);
  }

  const unavailable = createCollectionStore(() => {
    throw new Error("unavailable");
  });
  await unavailable.persist.rehydrate();
  assert.equal(unavailable.getState().status, "protected");
  assert.doesNotThrow(() => unavailable.getState().toggle("aldo"));
});

test("confirmed recovery preserves unreadable bytes on failure and restores persistence on success", async () => {
  const storage = memoryStorage();
  const corrupt = "{invalid";
  storage.setItem(storageKey, corrupt);
  let rejectWrites = false;
  const store = createCollectionStore(() => ({
    ...storage,
    setItem(key, value) {
      if (rejectWrites) throw new Error("Quota exceeded");
      storage.setItem(key, value);
    },
  }));
  await store.persist.rehydrate();
  store.getState().toggle("amy");
  assert.equal(storage.getItem(storageKey), corrupt);
  const imported = readCollection(
    exportCollection({ forms: { aldo: { owned: true } }, points: {} }),
  );

  rejectWrites = true;
  assert.equal(store.getState().replace(imported), "blocked");
  assert.match(store.getState().issue ?? "", /could not write/);
  assert.equal(storage.getItem(storageKey), corrupt);
  assert.equal(progressFor(store.getState().collection, "amy")?.owned, true);

  rejectWrites = false;
  storage.setItem(storageKey, "changed in another tab");
  assert.equal(store.getState().replace(imported), "blocked");
  assert.equal(storage.getItem(storageKey), "changed in another tab");
  storage.setItem(storageKey, corrupt);

  assert.equal(store.getState().replace(imported), "saved");
  assert.equal(store.getState().status, "ready");
  store.getState().toggle("cyrus");
  const reopened = createCollectionStore(() => storage);
  await reopened.persist.rehydrate();
  assert.equal(
    progressFor(reopened.getState().collection, "aldo")?.owned,
    true,
  );
  assert.equal(
    progressFor(reopened.getState().collection, "cyrus")?.owned,
    true,
  );

  storage.setItem(storageKey, corrupt);
  const startingOver = createCollectionStore(() => storage);
  await startingOver.persist.rehydrate();
  assert.equal(startingOver.getState().replace(emptyCollection), "saved");
  assert.deepEqual(
    JSON.parse(storage.getItem(storageKey)!).state.collection,
    emptyCollection,
  );
});

test("a realistic snapshot stays compact and decoding never writes to personal storage", async () => {
  const personalStorage = memoryStorage();
  const personal = createCollectionStore(() => personalStorage);
  await personal.persist.rehydrate();
  personal.getState().toggle("mine");
  const saved = personalStorage.getItem(storageKey);
  const forms = Object.fromEntries(
    Array.from({ length: 322 }, (_, index) => [
      `another-eden-form-${index}`,
      { owned: true, rarity: 5, stellar: index % 2 === 0 },
    ]),
  );
  const snapshot = { ...emptyCollection, forms, points: { aldo: 255 } };
  const URLString = await encodeShare(snapshot, "https://example.org/#roster");
  assert.ok(URLString.length < 6000);
  assert.deepEqual(await decodeShare(new URL(URLString).hash), snapshot);
  assert.equal(personalStorage.getItem(storageKey), saved);
  assert.deepEqual(Object.keys(personal.getState().collection.forms), ["mine"]);
  await assert.rejects(() => decodeShare("#collection=3.abc"), /unsupported/i);
  await assert.rejects(() => decodeShare("#collection=2.abc"), /damaged/i);
  await assert.rejects(
    () => decodeShare(sharePrefix + "a".repeat(6000)),
    /large/i,
  );
  await assert.rejects(() => decodeShare(sharePrefix + "invalid"), /damaged/i);
});

test("official catalog corrections keep stored progress and links intact", async () => {
  const catalog = catalogSchema.parse(
    JSON.parse(await readFile("public/data/characters.v1.json", "utf8")),
  );
  const byId = new Map(catalog.forms.map((form) => [form.id, form]));

  // The public name is the one Global announcements use; the ID, identity and Normal Style stay as they were.
  const vares = byId.get("vares")!;
  assert.deepEqual(
    [vares.id, vares.identityId, vares.style, vares.name],
    ["vares", "vares", "NS", "Azure Retainer"],
  );
  assert.equal(
    formLabel(vares, "Normal Style"),
    "Azure Retainer · Normal Style",
  );
  assert.equal(
    groupIdentities(catalog.forms).find(({ id }) => id === "vares")?.name,
    "Azure Retainer",
  );

  // Records made before the correction, including one on a form whose eligibility is still unknown, survive as stored.
  const before = {
    forms: {
      laclair: { owned: true, stellar: true, rarity: 5 as const },
      zeviro: { owned: true },
      vares: { owned: true, stellar: true },
      "zeviro-as": { owned: true, stellar: true },
      "retired-form": { owned: true, stellar: false },
    },
    points: { vares: 12, laclair: 0 },
  };
  const stats = awakeningStats(catalog.forms, before);
  assert.equal(stats.awakenedVerified, 2);
  assert.equal(stats.awakenedUnconfirmed, 1);
  assert.equal(stats.awakenedTotal, 3);
  assert.deepEqual(readCollection(exportCollection(before)), before);
  const link = await encodeShare(before, "https://example.com/");
  assert.deepEqual(await decodeShare(new URL(link).hash), before);
});
