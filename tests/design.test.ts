import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFxTokens, fxPath } from "../scripts/tokens.ts";
import { readFileSync } from "node:fs";
import { createCollectionStore } from "../src/features/collection/store.ts";
import { progressFor } from "../src/features/collection/model.ts";
import {
  groupIdentities,
  identityLookup,
} from "../src/features/collection/identities.ts";
import { awakeningStats } from "../src/features/collection/stats.ts";
import {
  decodeShare,
  encodeShare,
  publishShareLink,
  snapshotOf,
} from "../src/features/collection/share.ts";
import { catalogSchema, type Form } from "../src/features/catalog/schema.ts";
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
  update({ kind: "details", id: "amy", patch: { rarity: 4 } });
  update({
    kind: "points",
    identityId: "amy",
    siblings: [{ id: "amy", identityId: "amy" }],
    points: 12,
  });
  toggle("amy"); // remove ownership: rarity and points must survive
  assert.deepEqual(progressFor(store.getState().collection, "amy"), {
    owned: false,
    rarity: 4,
  });
  assert.equal(store.getState().collection.points.amy, 12);

  const change = awaken("amy", true);
  assert.deepEqual(progressFor(store.getState().collection, "amy"), {
    owned: true,
    rarity: 5,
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
    rarity: 5,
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
  const edit = state.update({
    kind: "details",
    id: "a",
    patch: { rarity: 5, stellar: true },
  })!;
  const points = state.update({
    kind: "points",
    identityId: "ida",
    siblings: [{ id: "a", identityId: "ida" }],
    points: 30,
  })!;
  assert.equal(store.getState().collection.points.ida, 30);
  state.toggle("b"); // unrelated edit after the change
  assert.equal(state.undo(edit), "undone");
  assert.deepEqual(progressFor(store.getState().collection, "a"), {
    owned: true,
  });
  assert.equal(store.getState().collection.points.ida, 30);
  assert.equal(state.undo(points), "undone");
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

test("design tokens 2.0: effect presets and spring curves are generated and bounded", () => {
  const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));
  assert.equal(
    readFileSync(fxPath, "utf8"),
    buildFxTokens(tokens),
    "run pnpm tokens:build",
  );
  const { maxParticles, burst, curve } = tokens.motion.fx
    ? { ...tokens.motion.fx, curve: tokens.motion.curve }
    : ({} as never);
  assert.equal(maxParticles, 14);
  for (const [name, preset] of Object.entries<{ n: number }>(burst))
    assert.ok(
      preset.n <= maxParticles,
      `${name} stays within the particle budget`,
    );
  const css = readFileSync(cssPath, "utf8");
  for (const name of Object.keys(curve)) {
    assert.ok(
      css.includes(`--ef-spring-${name}: linear(`),
      `spring ${name} is in tokens.css`,
    );
    assert.ok(css.includes(`--ef-spring-${name}-d:`));
  }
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

const form = (id: string, identityId: string, stellar?: boolean) =>
  ({
    id,
    identityId,
    name: id,
    style: "NS",
    elements: [],
    personalities: [],
    sourceId: id,
    stellar,
  }) as unknown as Form;

test("EF-02: awakening statistics keep verified, unconfirmed and unavailable populations apart", () => {
  const forms = [
    form("verified-awake", "a", true),
    form("verified-open", "b", true),
    form("unknown-awake", "c", undefined),
    form("unknown-open", "d", undefined),
    form("unavailable", "e", false),
    form("verified-unowned", "f", true),
  ];
  const stats = awakeningStats(forms, {
    forms: {
      "verified-awake": { owned: true, stellar: true },
      "verified-open": { owned: true },
      "unknown-awake": { owned: true, stellar: true },
      unavailable: { owned: true, stellar: true },
      // Awakening recorded but ownership removed: not counted anywhere.
      "verified-unowned": { owned: false, stellar: true },
    },
    points: {},
  });
  assert.equal(stats.verifiedEligible, 3);
  assert.equal(stats.awakenedVerified, 1);
  assert.equal(stats.unconfirmedForms, 2);
  assert.equal(stats.awakenedUnconfirmed, 1);
  assert.equal(stats.awakenedUnavailable, 1);
  assert.equal(stats.awakenedTotal, 3);
});

test("EF-03: snapshots carry only owned forms and the Light/Shadow points of those characters", () => {
  const forms = [
    form("amy", "amy"),
    form("amy-as", "amy"),
    form("bo", "bo"),
    form("cy", "cy"),
  ];
  const identityOf = identityLookup(forms);
  const collection = {
    forms: {
      amy: { owned: true, rarity: 5, stellar: true },
      "amy-as": { owned: false, rarity: 4 },
      bo: { owned: false, stellar: true },
      "retired-form": { owned: true },
    },
    points: { amy: 12, bo: 30, cy: 7, ghost: 1 },
  };
  const shared = snapshotOf(collection, true, identityOf);
  assert.deepEqual(Object.keys(shared.forms).sort(), ["amy", "retired-form"]);
  assert.deepEqual(shared.forms.amy, { owned: true, rarity: 5, stellar: true });
  assert.deepEqual(
    shared.points,
    { amy: 12 },
    "points of characters that are not shared must not leak",
  );
  const withoutAwakenings = snapshotOf(collection, false, identityOf);
  assert.deepEqual(withoutAwakenings.forms.amy, { owned: true, rarity: 5 });
  // The full local collection is never modified.
  assert.equal(collection.points.bo, 30);
  assert.equal(collection.forms["amy-as"].rarity, 4);
});

test("EF-01: delayed generation can publish only the active share request", async () => {
  const copied: string[] = [];
  const publish = (url: string) => {
    copied.push(url);
  };
  const old = Promise.withResolvers<string>();
  const staleRequest = new AbortController();
  const stale = publishShareLink(old.promise, staleRequest.signal, publish);
  staleRequest.abort(); // The share configuration changed.
  const fresh = new AbortController();
  await publishShareLink(
    Promise.resolve("current link"),
    fresh.signal,
    publish,
  );
  old.resolve("stale link");
  await stale;

  const pending = Promise.withResolvers<string>();
  const closing = new AbortController();
  const closed = publishShareLink(pending.promise, closing.signal, publish);
  closing.abort(); // The modal started closing while encoding was pending.
  pending.resolve("closed dialog link");
  await closed;
  assert.deepEqual(copied, ["current link"]);
});

test("EF-01: the decoded link reflects the privacy option and older links still open", async () => {
  const forms = [form("amy", "amy")];
  const collection = {
    forms: { amy: { owned: true, stellar: true, rarity: 5 } },
    points: { amy: 9 },
  };
  for (const include of [false, true]) {
    const link = await encodeShare(
      snapshotOf(collection, include, identityLookup(forms)),
      "https://example.test/",
    );
    const decoded = await decodeShare(link.slice(link.indexOf("#")));
    assert.equal(decoded.forms.amy.stellar, include ? true : undefined);
    assert.equal(decoded.forms.amy.rarity, 5);
    assert.equal(decoded.points.amy, 9);
  }
  // A link made before minimization may carry points of other characters; it must still decode unchanged.
  const legacy = await encodeShare(
    { forms: { amy: { owned: true } }, points: { amy: 1, other: 2 } },
    "https://example.test/",
  );
  assert.deepEqual(
    (await decodeShare(legacy.slice(legacy.indexOf("#")))).points,
    { amy: 1, other: 2 },
  );
});
