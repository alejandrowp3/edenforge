import assert from "node:assert/strict";
import { test } from "node:test";
import {
  guestTeamStorageKey,
  maxGuestTeams,
  readGuestTeamLibrary,
} from "../src/features/team-builder/library.ts";
import { createGuestTeamStore } from "../src/features/team-builder/store.ts";
import { teamCommandSchema } from "../src/features/team-builder/cloud-contract.ts";
import { copyPublicTeam } from "../src/features/team-sharing/copy.ts";
import {
  clearCopyReturn,
  readCopyReturn,
  readOpenTeam,
  rememberCopyReturn,
  rememberOpenTeam,
} from "../src/features/team-sharing/copy-return.ts";
import { publicTeamSchema } from "../src/features/team-sharing/projection.ts";

const shared = publicTeamSchema.parse({
  version: 1,
  name: "Synthetic shared team",
  purpose: "Boss rush",
  strategyNotes: "Open strong.",
  slots: [
    { intent: "Opener", assignment: { formId: "aldo", notes: "Lead" } },
    { assignment: { formId: "gone-from-catalog" } },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
  ],
  sidekicks: {
    main: { kind: "catalog", formId: "amy" },
    sub: { kind: "user-defined", name: "Friend", style: "Quiet" },
  },
});

function device(options: { fail?: boolean; seed?: string } = {}) {
  const data = new Map<string, string>();
  if (options.seed) data.set(guestTeamStorageKey, options.seed);
  let sequence = 0;
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem(key: string, raw: string) {
      if (options.fail) throw new Error("Quota exceeded");
      data.set(key, raw);
    },
  };
  const store = createGuestTeamStore({
    getStorage: () => storage,
    makeId: () => `id-${++sequence}`,
    listenForChanges: () => () => {},
    withLock: async (write) => write(),
  });
  store.getState().hydrate();
  return { data, storage, store };
}

test("a copy keeps the content and gets new identifiers", () => {
  let n = 0;
  const copy = copyPublicTeam(shared, () => `new-${++n}`);
  assert.equal(copy.id, "new-1");
  assert.equal(copy.name, shared.name);
  assert.equal(copy.purpose, shared.purpose);
  assert.equal(copy.strategyNotes, shared.strategyNotes);
  assert.deepEqual(copy.sidekicks, shared.sidekicks);
  assert.equal(copy.slots[0].intent, "Opener");
  assert.deepEqual(
    copy.slots.map(({ assignment }) => assignment?.formId ?? null),
    ["aldo", "gone-from-catalog", null, null, null, null],
  );
  assert.equal(copy.slots[0].assignment?.notes, "Lead");
  assert.deepEqual(
    copy.slots.flatMap(({ assignment }) => (assignment ? [assignment.id] : [])),
    ["new-2", "new-3"],
  );
});

test("a device copy is added and selected, and never overwrites a team", async () => {
  const { data, store } = device();
  await store.getState().create("Mine");
  const mine = store.getState().library!.teams[0];
  const result = await store.getState().importShared(shared);
  assert.equal(result.status, "saved");
  const library = readGuestTeamLibrary({
    getItem: (key) => data.get(key) ?? null,
  })!;
  assert.equal(library.teams.length, 2);
  assert.deepEqual(library.teams[0], mine, "the existing team is unchanged");
  assert.equal(library.teams[1].team.name, shared.name);
  assert.equal(library.teams[1].revision, 1);
  assert.equal(library.selectedId, result.importedId);
  assert.equal(library.selectedId, library.teams[1].team.id);
  // A second copy is a second team.
  await store.getState().importShared(shared);
  assert.equal(store.getState().library!.teams.length, 3);
});

test("a first device copy creates the library", async () => {
  const { store } = device();
  assert.equal((await store.getState().importShared(shared)).status, "saved");
  assert.equal(store.getState().library?.teams.length, 1);
});

test("a full device library refuses the copy and keeps what it had", async () => {
  const { data, store } = device();
  for (let index = 0; index < maxGuestTeams; index++)
    await store.getState().create(`Team ${index}`);
  const raw = data.get(guestTeamStorageKey);
  const result = await store.getState().importShared(shared);
  assert.equal(result.status, "capacity");
  assert.match(result.message ?? "", /50 teams/);
  assert.equal(data.get(guestTeamStorageKey), raw);
});

test("unavailable storage reports the failure and changes nothing", async () => {
  const { data, store } = device({ fail: true });
  const result = await store.getState().importShared(shared);
  assert.equal(result.status, "storage-error");
  assert.equal(data.size, 0);
});

test("a protected library is not replaced by a copy", async () => {
  const { data, store } = device({ seed: "not a library" });
  const result = await store.getState().importShared(shared);
  assert.notEqual(result.status, "saved");
  assert.equal(data.get(guestTeamStorageKey), "not a library");
});

test("the Cloud command carries only the link token", () => {
  const base = {
    generation: crypto.randomUUID(),
    commandId: "01990000-0000-7000-8000-000000000000",
  };
  const token = "A".repeat(32);
  assert.ok(
    teamCommandSchema.safeParse({
      ...base,
      operation: { kind: "import-share", token },
    }).success,
  );
  for (const bad of [
    { kind: "import-share", token: "short" },
    { kind: "import-share", token, team: shared },
    { kind: "import-share" },
  ])
    assert.equal(
      teamCommandSchema.safeParse({ ...base, operation: bad }).success,
      false,
    );
});

test("the return marker is short-lived and holds only the link token", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const token = "B".repeat(32);
  rememberCopyReturn(storage, token, 1000);
  assert.equal(readCopyReturn(storage, 1000 + 29 * 60_000), token);
  assert.equal(readCopyReturn(storage, 1000 + 31 * 60_000), null);
  assert.deepEqual(Object.keys(JSON.parse([...data.values()][0])).sort(), [
    "at",
    "token",
  ]);
  clearCopyReturn(storage);
  assert.equal(readCopyReturn(storage, 1000), null);
  data.set("edenforge-team-copy-return", JSON.stringify({ token: "x", at: 1 }));
  assert.equal(readCopyReturn(storage, 2), null);
});

test("the open-team marker applies to one account for two minutes", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  rememberOpenTeam(storage, "account-a", "team-1", 0);
  assert.equal(readOpenTeam(storage, "account-a", 60_000), "team-1");
  assert.equal(readOpenTeam(storage, "account-b", 60_000), null);
  assert.equal(readOpenTeam(storage, "account-a", 121_000), null);
});
