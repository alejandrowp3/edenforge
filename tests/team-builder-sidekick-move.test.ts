import assert from "node:assert/strict";
import { test } from "node:test";
import {
  selectedGuestTeam,
  teamVersion,
  guestTeamStorageKey,
  type GuestTeamEdit,
} from "../src/features/team-builder/library.ts";
import type { SidekickReference } from "../src/features/team-builder/model.ts";
import {
  createTeam,
  moveSidekick,
  setSidekick,
} from "../src/features/team-builder/operations.ts";
import { classifySidekickPick } from "../src/features/team-builder/sidekicks.ts";
import { createGuestTeamStore } from "../src/features/team-builder/store.ts";

const kumos: SidekickReference = { kind: "catalog", formId: "kumos" };
const tetra: SidekickReference = { kind: "catalog", formId: "tetra" };
const local: SidekickReference = { kind: "user-defined", name: "Event" };

function session() {
  const data = new Map<string, string>();
  const faults = { write: false };
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, raw: string) {
      if (faults.write) throw new Error("Quota exceeded");
      data.set(key, raw);
    },
  };
  let queue: Promise<unknown> = Promise.resolve();
  let sequence = 0;
  const tab = () => {
    const state = createGuestTeamStore({
      getStorage: () => storage,
      makeId: () => `id-${++sequence}`,
      listenForChanges: () => () => {},
      withLock: (write) => {
        const pending = queue.then(write);
        queue = pending.catch(() => undefined);
        return pending;
      },
    }).getState;
    state().hydrate();
    return state;
  };
  return { data, faults, tab };
}
type Tab = ReturnType<ReturnType<typeof session>["tab"]>;
const read = (state: Tab) => {
  const library = state().library!;
  const entry = selectedGuestTeam(library)!;
  return { entry, version: teamVersion(library, entry) };
};
async function seeded(
  main: SidekickReference | null,
  sub: SidekickReference | null,
) {
  const s = session();
  const tab = s.tab();
  await tab().create("Plan");
  for (const [position, reference] of [
    ["main", main],
    ["sub", sub],
  ] as const) {
    if (!reference) continue;
    const { entry, version } = read(tab);
    assert.equal(
      (
        await tab().edit(version, {
          kind: "sidekick",
          args: [position, reference, entry.team.sidekicks[position]],
        })
      ).status,
      "saved",
    );
  }
  return { s, tab };
}

test("the operation moves into an empty destination and swaps an occupied one in a single step", () => {
  const empty = createTeam("t", "Plan");
  const withSub = setSidekick(empty, "sub", kumos, null);
  const moved = moveSidekick(withSub, "sub", kumos, null, "move");
  assert.deepEqual(moved.sidekicks, { main: kumos, sub: null });
  const both = setSidekick(moved, "sub", local, null);
  const swapped = moveSidekick(both, "main", kumos, local, "swap");
  assert.deepEqual(swapped.sidekicks, { main: local, sub: kumos });
  // The picker offers a swap exactly when the requested position is occupied.
  assert.deepEqual(classifySidekickPick(both, "sub", kumos), {
    kind: "move",
    from: "main",
    destination: local,
  });
  assert.deepEqual(classifySidekickPick(withSub, "main", kumos), {
    kind: "move",
    from: "sub",
    destination: null,
  });
});

test("the operation validates both expected references and the confirmed method", () => {
  const team = setSidekick(
    setSidekick(createTeam("t", "Plan"), "main", kumos, null),
    "sub",
    tetra,
    null,
  );
  assert.throws(
    () => moveSidekick(team, "main", tetra, tetra, "swap"),
    /changed/,
  );
  assert.throws(
    () => moveSidekick(team, "main", kumos, null, "move"),
    /changed/,
  );
  assert.throws(
    () => moveSidekick(team, "main", kumos, tetra, "move"),
    /occupied/,
  );
  const alone = setSidekick(createTeam("t", "Plan"), "main", kumos, null);
  assert.throws(
    () => moveSidekick(alone, "main", kumos, null, "swap"),
    /empty/,
  );
  // Nothing is mutated by a refused or successful operation.
  assert.deepEqual(team.sidekicks, { main: kumos, sub: tetra });
});

test("a store move bumps the revision once and never exposes an intermediate duplicate", async () => {
  const { s, tab } = await seeded(null, kumos);
  const seen: string[] = [];
  const raw = () => s.data.get(guestTeamStorageKey)!;
  const before = read(tab);
  const edit: GuestTeamEdit = {
    kind: "moveSidekick",
    args: ["sub", kumos, null, "move"],
  };
  const writes = s.data.set.bind(s.data);
  s.data.set = (key, value) => {
    seen.push(value);
    return writes(key, value);
  };
  assert.equal((await tab().edit(before.version, edit)).status, "saved");
  assert.equal(seen.length, 1, "exactly one write");
  const after = read(tab);
  assert.equal(after.entry.revision, before.entry.revision + 1);
  assert.deepEqual(after.entry.team.sidekicks, { main: kumos, sub: null });
  assert.equal(JSON.parse(raw()).library.teams[0].team.sidekicks.sub, null);
});

test("a confirmed swap is one revision and a stale or concurrent change is rejected without a write", async () => {
  const { s, tab } = await seeded(tetra, kumos);
  const first = read(tab);
  const other = s.tab();
  const swap: GuestTeamEdit = {
    kind: "moveSidekick",
    args: ["sub", kumos, tetra, "swap"],
  };
  // Another tab changes the same team before this action is saved.
  assert.equal(
    (
      await other().edit(read(other).version, {
        kind: "intent",
        args: [0, "Elsewhere"],
      })
    ).status,
    "saved",
  );
  const bytes = s.data.get(guestTeamStorageKey);
  const refused = await tab().edit(first.version, swap);
  assert.equal(refused.status, "stale");
  assert.equal(s.data.get(guestTeamStorageKey), bytes);
  // Retrying on the current revision succeeds once; replaying it is stale.
  const current = read(tab);
  assert.equal((await tab().edit(current.version, swap)).status, "saved");
  const swapped = read(tab);
  assert.equal(swapped.entry.revision, current.entry.revision + 1);
  assert.deepEqual(swapped.entry.team.sidekicks, { main: kumos, sub: tetra });
  assert.equal((await tab().edit(current.version, swap)).status, "stale");
  // A concurrent change to a Sidekick position is caught by the expected references even on a fresh revision.
  const mismatch = await tab().edit(swapped.version, {
    kind: "moveSidekick",
    args: ["sub", kumos, tetra, "swap"],
  });
  assert.equal(mismatch.status, "invalid");
});

test("a storage failure keeps the previous persisted state and revision", async () => {
  const { s, tab } = await seeded(tetra, kumos);
  const before = read(tab);
  const bytes = s.data.get(guestTeamStorageKey);
  s.faults.write = true;
  const result = await tab().edit(before.version, {
    kind: "moveSidekick",
    args: ["sub", kumos, tetra, "swap"],
  });
  assert.equal(result.status, "storage-error");
  assert.equal(s.data.get(guestTeamStorageKey), bytes);
  s.faults.write = false;
  const reread = s.tab();
  assert.deepEqual(read(reread).entry.team.sidekicks, {
    main: tetra,
    sub: kumos,
  });
  assert.equal(read(reread).entry.revision, before.entry.revision);
});

test("an edit reports exactly what it committed, so Undo cannot be bound to a later revision", async () => {
  const { s, tab } = await seeded(tetra, null);
  const before = read(tab);
  const edit: GuestTeamEdit = { kind: "intent", args: [0, "Opening"] };
  const saved = await tab().edit(before.version, edit);
  assert.equal(saved.status, "saved");
  const committed = saved.committed!;
  assert.equal(committed.version.libraryId, before.version.libraryId);
  assert.equal(committed.version.teamId, before.version.teamId);
  assert.equal(committed.version.revision, before.entry.revision + 1);
  assert.equal(committed.before.slots[0].intent, undefined);
  assert.equal(committed.after.slots[0].intent, "Opening");
  // Another tab writes before the first tab builds its Undo action.
  const other = s.tab();
  assert.equal(
    (
      await other().edit(read(other).version, {
        kind: "intent",
        args: [1, "Elsewhere"],
      })
    ).status,
    "saved",
  );
  const bytes = s.data.get(guestTeamStorageKey);
  const undo: GuestTeamEdit = { kind: "intent", args: [0, undefined] };
  // Authorised with the committed revision, the Undo is stale; the newer revision never authorises it.
  assert.equal((await tab().edit(committed.version, undo)).status, "stale");
  assert.equal(s.data.get(guestTeamStorageKey), bytes);
});

test("an edit that changes nothing reports no committed revision", async () => {
  const { tab } = await seeded(tetra, null);
  const before = read(tab);
  const same: GuestTeamEdit = {
    kind: "sidekick",
    args: ["main", tetra, tetra],
  };
  const result = await tab().edit(before.version, same);
  assert.equal(result.status, "saved");
  assert.equal(result.committed, undefined);
  assert.equal(read(tab).entry.revision, before.entry.revision);
});

test("a failed write reports no committed revision", async () => {
  const { s, tab } = await seeded(tetra, null);
  s.faults.write = true;
  const result = await tab().edit(read(tab).version, {
    kind: "intent",
    args: [0, "x"],
  });
  assert.equal(result.status, "storage-error");
  assert.equal(result.committed, undefined);
});
