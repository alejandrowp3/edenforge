import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import vm from "node:vm";
import {
  layoutHintScript,
  layoutRemembered,
  rememberLayout,
} from "../src/lib/layout-hint.ts";

const key = "edenforge-layout";
/** What the inline script writes to <html> for a device that keeps these values. */
function first(stored: Record<string, string> | null) {
  const document = {
    documentElement: { dataset: {} as { efLayout?: string } },
  };
  vm.runInNewContext(layoutHintScript, {
    document,
    get localStorage() {
      if (!stored) throw new Error("blocked");
      return { getItem: (name: string) => stored[name] ?? null };
    },
  });
  return document.documentElement.dataset.efLayout?.split(" ").sort();
}

test("a new device gets the first-visit layouts, also when storage is blocked", () => {
  const fresh = ["collection-first", "requests-guest", "teams-none"];
  assert.deepEqual(first({}), fresh);
  assert.deepEqual(first(null), fresh);
});

test("a device that already keeps a collection or teams starts from them when nothing is remembered", () => {
  assert.deepEqual(
    first({ "edenforge-collection": "{}", "edenforge-guest-teams": "{}" }),
    ["collection-started", "requests-guest", "teams-one"],
  );
});

test("what was remembered wins, and only known layouts are written to the page", () => {
  assert.deepEqual(
    first({ [key]: 'teams-many teams-cloud "><b> requests-account other' }),
    ["collection-first", "requests-account", "teams-cloud", "teams-many"],
  );
});

const real = { document: globalThis.document, window: globalThis.window };
afterEach(() => void Object.assign(globalThis, real));

/** One browser tab: its own page attribute, and the storage it shares with the others. */
function tab(storage: Map<string, string>, efLayout?: string) {
  const dataset = { efLayout };
  const enter = () =>
    void Object.assign(globalThis, {
      document: { documentElement: { dataset } },
      window: {
        localStorage: {
          getItem: (name: string) => storage.get(name) ?? null,
          setItem: (name: string, value: string) => storage.set(name, value),
        },
      },
    });
  enter();
  return { dataset, enter };
}

test("one screen replaces its own layout and the others keep theirs", () => {
  const storage = new Map([[key, "teams-many teams-cloud requests-account"]]);
  const { dataset } = tab(
    storage,
    "collection-first teams-many teams-cloud requests-account",
  );
  rememberLayout("teams-none");
  assert.equal(
    dataset.efLayout,
    "collection-first requests-account teams-none",
  );
  assert.equal(storage.get(key), "requests-account teams-none");
  assert.ok(layoutRemembered("teams-one", "teams-none"));
  assert.ok(!layoutRemembered("teams-many", "teams-cloud"));
});

test("a first guess is not saved, so teams kept later still count", () => {
  const storage = new Map<string, string>();
  tab(storage, "collection-first requests-guest teams-none");
  rememberLayout("collection-first");
  assert.equal(storage.get(key), "collection-first");
  storage.set("edenforge-guest-teams", "{}");
  assert.deepEqual(first(Object.fromEntries(storage)), [
    "collection-first",
    "requests-guest",
    "teams-one",
  ]);
});

test("two tabs do not undo each other", () => {
  const storage = new Map<string, string>();
  const old = tab(storage, "collection-first requests-guest teams-none");
  tab(storage, "collection-first requests-guest teams-none");
  rememberLayout("teams-many");
  old.enter();
  rememberLayout("collection-started");
  assert.equal(storage.get(key), "teams-many collection-started");
});

test("blocked storage still shapes this page", () => {
  const dataset: { efLayout?: string } = {};
  Object.assign(globalThis, {
    document: { documentElement: { dataset } },
    window: {
      get localStorage() {
        throw new Error("blocked");
      },
    },
  });
  rememberLayout("teams-one");
  assert.equal(dataset.efLayout, "teams-one");
});
