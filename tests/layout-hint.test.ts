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

test("a device that already keeps a collection or teams never gets the first-visit layouts", () => {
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

test("one screen replaces its own layout, keeps the others and saves only when it changes", () => {
  const saved: string[] = [];
  const dataset: { efLayout?: string } = {
    efLayout: "collection-first teams-many teams-cloud requests-guest",
  };
  Object.assign(globalThis, {
    document: { documentElement: { dataset } },
    window: {
      localStorage: { setItem: (_: string, v: string) => saved.push(v) },
    },
  });
  rememberLayout("teams-none");
  rememberLayout("teams-none");
  assert.equal(dataset.efLayout, "collection-first requests-guest teams-none");
  assert.deepEqual(saved, [dataset.efLayout]);
  assert.ok(layoutRemembered("teams-one", "teams-none"));
  assert.ok(!layoutRemembered("teams-many", "teams-cloud"));
});
