import assert from "node:assert/strict";
import { test } from "node:test";
import { formSchema } from "../src/features/catalog/schema.ts";
import {
  emptyCollection,
  storageKey,
} from "../src/features/collection/model.ts";
import { summarizeTeam } from "../src/features/team-builder/composition.ts";
import {
  decodeGuestTeamLibrary,
  guestTeamStorageKey,
  maxGuestTeamBytes,
  readGuestTeamLibrary,
  provisionalTeamName,
  selectedGuestTeam,
  teamPurposes,
  teamVersion,
} from "../src/features/team-builder/library.ts";
import { createGuestTeamStore } from "../src/features/team-builder/store.ts";

function browser() {
  const data = new Map<string, string>();
  const listeners = new Set<() => void>();
  let sequence = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const faults = { read: false, write: false };
  const storage = {
    getItem(key: string) {
      if (faults.read) throw new Error("Access denied");
      return data.get(key) ?? null;
    },
    setItem(key: string, raw: string) {
      if (faults.write) throw new Error("Quota exceeded");
      data.set(key, raw);
    },
  };
  return {
    data,
    faults,
    storage,
    emit: () => listeners.forEach((refresh) => refresh()),
    tab: () =>
      createGuestTeamStore({
        getStorage: () => storage,
        makeId: () => `id-${++sequence}`,
        listenForChanges: (refresh) => {
          listeners.add(refresh);
          return () => {
            listeners.delete(refresh);
          };
        },
        withLock: (write) => {
          const pending = queue.then(write);
          queue = pending.catch(() => undefined);
          return pending;
        },
      }).getState,
  };
}

const catalog = new Map(
  ["aldo", "amy", "fei"].map((id) => [
    id,
    formSchema.parse({
      id,
      name: id,
      identityId: id,
      sourceId: id,
      style: "NS",
      elements: ["fire"],
      weapon: "sword",
      lightShadow: "light",
    }),
  ]),
);

function current(state: ReturnType<ReturnType<typeof browser>["tab"]>) {
  const library = state().library!;
  const entry = selectedGuestTeam(library)!;
  return { library, entry, expected: teamVersion(library, entry) };
}

test("guest teams hydrate, save independent revisions and remember selection across reload", async () => {
  const session = browser();
  const state = session.tab();
  assert.equal(state().status, "loading");
  assert.equal((await state().create("Too early")).status, "unavailable");
  state().hydrate();
  assert.equal(state().status, "ready");
  assert.equal(state().library, null);
  assert.equal((await state().create("Boss")).status, "saved");
  const first = current(state).expected;
  assert.equal((await state().create("Farming")).status, "saved");
  const second = current(state).expected;
  assert.equal(
    (
      await state().edit(first, {
        kind: "details",
        args: [{ name: "Boss revised", strategyNotes: "Hold turn one." }],
      })
    ).status,
    "saved",
  );
  assert.equal(
    (await state().edit(second, { kind: "intent", args: [5, "Reserve"] }))
      .status,
    "saved",
  );
  assert.equal(
    (await state().select(first.libraryId, first.teamId)).status,
    "saved",
  );
  const reloaded = session.tab();
  reloaded().hydrate();
  assert.equal(reloaded().status, "ready");
  assert.deepEqual(reloaded().library, state().library);
  assert.equal(current(reloaded).entry.team.name, "Boss revised");
  assert.deepEqual(
    reloaded().library?.teams.map(({ revision }) => revision),
    [2, 2],
  );
});

test("a team can start under an unused provisional name and tells the caller which team it is", async () => {
  const session = browser();
  const state = session.tab();
  state().hydrate();
  assert.equal(provisionalTeamName([]), "Team 1");
  const created = await state().create(provisionalTeamName([]));
  assert.equal(created.status, "saved");
  assert.equal(created.createdId, current(state).entry.team.id);
  await state().create("team 3");
  // Two teams exist and "Team 3" is taken, whatever its capitals.
  assert.equal(provisionalTeamName(state().library!.teams), "Team 4");
});

test("teams can be filtered by every purpose in use, and by having none", async () => {
  const session = browser();
  const state = session.tab();
  state().hydrate();
  for (const name of ["Plain", "Boss", "Another boss"])
    await state().create(name);
  const [plain, boss, another] = state().library!.teams;
  const withPurpose = (
    entry: typeof plain,
    purpose: typeof entry.team.purpose,
  ) => ({
    ...entry,
    team: { ...entry.team, purpose },
  });
  assert.deepEqual(teamPurposes([]), []);
  assert.deepEqual(teamPurposes([plain, boss]), ["No purpose"]);
  assert.deepEqual(
    teamPurposes([
      plain,
      withPurpose(boss, "Superboss"),
      withPurpose(another, "Superboss"),
    ]),
    ["No purpose", "Superboss"],
  );
});

test("guest formations, legacy references, Sidekicks, duplicate IDs and deletion survive reload", async () => {
  const session = browser();
  const state = session.tab();
  state().hydrate();
  await state().create("Original");
  const edit = async (
    change: Parameters<ReturnType<typeof state>["edit"]>[1],
  ) =>
    assert.equal(
      (await state().edit(current(state).expected, change)).status,
      "saved",
    );
  await edit({
    kind: "assign",
    args: [
      0,
      { formId: "retired-form", notes: "Original note" },
      null,
      catalog,
    ],
  });
  await edit({ kind: "assign", args: [4, { formId: "aldo" }, null, catalog] });
  const positions = current(state).entry.team.slots;
  await edit({ kind: "move", args: [0, 5, "reorder", positions] });
  await edit({
    kind: "sidekick",
    args: ["main", { kind: "catalog", formId: "retired-sidekick" }, null],
  });
  await edit({
    kind: "sidekick",
    args: ["sub", { kind: "user-defined", name: "Local companion" }, null],
  });
  const original = current(state);
  assert.equal(
    (await state().duplicate(original.expected, "Copy")).status,
    "saved",
  );
  const copy = current(state);
  assert.notEqual(copy.entry.team.id, original.entry.team.id);
  assert.notEqual(
    copy.entry.team.slots[5].assignment?.id,
    original.entry.team.slots[5].assignment?.id,
  );
  assert.equal(copy.entry.revision, 1);
  await edit({
    kind: "notes",
    args: [5, copy.entry.team.slots[5].assignment!, "Copy note"],
  });
  const reloaded = session.tab();
  reloaded().hydrate();
  assert.equal(
    current(reloaded).entry.team.slots[5].assignment?.formId,
    "retired-form",
  );
  assert.deepEqual(
    current(reloaded).entry.team.sidekicks,
    original.entry.team.sidekicks,
  );
  assert.equal((await reloaded().delete(copy.expected)).status, "stale");
  assert.equal(
    (await reloaded().delete(current(reloaded).expected)).status,
    "saved",
  );
  assert.equal(
    current(reloaded).entry.team.slots[5].assignment?.notes,
    "Original note",
  );
  assert.equal(
    (await reloaded().delete(current(reloaded).expected)).status,
    "saved",
  );
  assert.deepEqual(reloaded().library?.teams, []);
  assert.equal(reloaded().library?.selectedId, null);
});

test("a dangling selection falls back without rewriting otherwise valid storage", async () => {
  const session = browser();
  const state = session.tab();
  state().hydrate();
  await state().create("Survivor");
  const raw = JSON.stringify({
    version: 1,
    library: { ...state().library, selectedId: "deleted-team" },
  });
  session.data.set(guestTeamStorageKey, raw);
  state().hydrate();
  assert.equal(current(state).entry.team.name, "Survivor");
  assert.equal(session.data.get(guestTeamStorageKey), raw);
});

test("corrupt and unsupported storage is preserved until explicit, current recovery", async () => {
  const session = browser();
  const state = session.tab();
  state().hydrate();
  await state().create("Recover me");
  const backup = session.data.get(guestTeamStorageKey)!;
  const original = current(state).expected;

  session.data.set(guestTeamStorageKey, "{broken");
  state().hydrate();
  assert.equal(state().status, "protected");
  assert.equal(state().recovery?.raw, "{broken");
  assert.equal((await state().create("No overwrite")).status, "unavailable");
  const token = state().recovery!.token;
  assert.equal(
    (await state().recover(token, { kind: "restore", backup: '{"version":2}' }))
      .status,
    "invalid",
  );
  assert.equal(session.data.get(guestTeamStorageKey), "{broken");

  const unsupported = JSON.stringify({ ...JSON.parse(backup), version: 2 });
  session.data.set(guestTeamStorageKey, unsupported);
  assert.equal(
    (await state().recover(token, { kind: "start-over" })).status,
    "stale",
  );
  assert.equal(session.data.get(guestTeamStorageKey), unsupported);
  assert.equal(state().status, "protected");
  assert.equal(
    (
      await state().recover(state().recovery!.token, {
        kind: "restore",
        backup,
      })
    ).status,
    "saved",
  );
  assert.equal(current(state).entry.team.name, "Recover me");
  assert.notEqual(current(state).library.id, original.libraryId);
  assert.equal((await state().delete(original)).status, "stale");

  session.data.set(guestTeamStorageKey, "broken again");
  state().hydrate();
  assert.equal(
    (await state().recover(state().recovery!.token, { kind: "start-over" }))
      .status,
    "saved",
  );
  assert.deepEqual(state().library?.teams, []);
});

test("storage failures and strict limits never publish unsaved edits", async () => {
  const session = browser();
  const state = session.tab();
  session.faults.read = true;
  state().hydrate();
  assert.equal(state().status, "unavailable");
  assert.equal((await state().create("Blocked")).status, "unavailable");
  session.faults.read = false;
  state().hydrate();
  assert.equal((await state().create("Saved")).status, "saved");
  const original = session.data.get(guestTeamStorageKey)!;
  session.faults.write = true;
  assert.equal(
    (await state().delete(current(state).expected)).status,
    "storage-error",
  );
  assert.equal(current(state).entry.team.name, "Saved");
  assert.equal(session.data.get(guestTeamStorageKey), original);
  session.data.set(guestTeamStorageKey, "{corrupted");
  state().hydrate();
  assert.equal(
    (await state().recover(state().recovery!.token, { kind: "start-over" }))
      .status,
    "storage-error",
  );
  assert.equal(state().status, "protected");
  assert.equal(session.data.get(guestTeamStorageKey), "{corrupted");
  assert.throws(
    () => decodeGuestTeamLibrary("x".repeat(maxGuestTeamBytes + 1)),
    /storage limit/,
  );
  const value = JSON.parse(original);
  value.library.teams.push(value.library.teams[0]);
  assert.throws(
    () => decodeGuestTeamLibrary(JSON.stringify(value)),
    /Duplicate team ID/,
  );
});

test("same-origin tabs serialize concurrent changes, refresh storage events and reject stale writes", async () => {
  const session = browser();
  const a = session.tab();
  const b = session.tab();
  a().hydrate();
  b().hydrate();
  assert.deepEqual(
    (await Promise.all([a().create("A"), b().create("B")])).map(
      ({ status }) => status,
    ),
    ["saved", "saved"],
  );
  const stop = a().listen();
  session.emit();
  assert.deepEqual(
    a().library?.teams.map(({ team }) => team.name),
    ["A", "B"],
  );
  const same = current(a).expected;
  await a().edit(same, {
    kind: "assign",
    args: [0, { formId: "aldo" }, null, catalog],
  });
  const winner = current(a);
  const results = await Promise.all([
    a().edit(winner.expected, {
      kind: "move",
      args: [0, 4, "move", winner.entry.team.slots],
    }),
    b().delete(winner.expected),
  ]);
  assert.deepEqual(
    results.map(({ status }) => status),
    ["saved", "stale"],
  );
  assert.equal(current(b).entry.team.slots[4].assignment?.formId, "aldo");
  assert.equal((await a().delete(same)).status, "stale");
  const beforeStop = a().library;
  stop();
  await b().create("Only B refreshed");
  session.emit();
  assert.equal(a().library, beforeStop);
});

test("guest storage stays local when the host switches collection/account views", async () => {
  const session = browser();
  const guest = session.tab();
  session.data.set(storageKey, "existing local character collection");
  session.data.set("account-a-team-data", "opaque account A data");
  guest().hydrate();
  await guest().create("Local draft");
  await guest().edit(current(guest).expected, {
    kind: "assign",
    args: [0, { formId: "aldo" }, null, catalog],
  });

  const a = Object.freeze({
    forms: Object.freeze({ aldo: Object.freeze({ owned: true }) }),
    points: Object.freeze({ aldo: 0 }),
  });
  const b = Object.freeze({
    forms: Object.freeze({ aldo: Object.freeze({ owned: false }) }),
    points: Object.freeze({}),
  });
  const saved = session.data.get(guestTeamStorageKey);
  const team = current(guest).entry.team;
  assert.equal(
    summarizeTeam(team, catalog, { status: "available", collection: a })
      .assignments[0].ownership,
    "owned",
  );
  assert.equal(
    summarizeTeam(team, catalog, { status: "unavailable" }).assignments[0]
      .ownership,
    "unknown",
  );
  // On its way is not unknown, and nothing is claimed until it is here.
  const loading = summarizeTeam(team, catalog, {
    status: "unavailable",
    loading: true,
  });
  assert.equal(loading.assignments[0].ownership, "loading");
  assert.equal(loading.assignments[0].stellarRecorded, undefined);
  assert.equal(
    summarizeTeam(team, catalog, { status: "available", collection: b })
      .assignments[0].ownership,
    "unowned",
  );
  assert.equal(
    summarizeTeam(team, catalog, {
      status: "available",
      collection: emptyCollection,
    }).assignments[0].ownership,
    "not-recorded",
  );
  assert.equal(
    session.data.get(storageKey),
    "existing local character collection",
  );
  assert.equal(
    session.data.get("account-a-team-data"),
    "opaque account A data",
  );
  assert.equal(session.data.get(guestTeamStorageKey), saved);
  assert.deepEqual(readGuestTeamLibrary(session.storage), guest().library);
  assert.deepEqual(Object.keys(JSON.parse(saved!).library.teams[0]).sort(), [
    "revision",
    "team",
  ]);
});
