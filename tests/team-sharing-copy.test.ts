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
  acknowledgeReconcile,
  CopyError,
  restoreHeldCopy,
  runCloudCopy,
  type HeldCopy,
} from "../src/features/team-sharing/copy-client.ts";
import {
  clearCopyReturn,
  clearOpenTeam,
  heldCopyKey,
  heldCopyWindowMs,
  readCopyReturn,
  readHeldCopy,
  readOpenTeam,
  rememberCopyReturn,
  rememberHeldCopy,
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
  const result = await store.getState().importShared(async () => shared);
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
  await store.getState().importShared(async () => shared);
  assert.equal(store.getState().library!.teams.length, 3);
});

test("a first device copy creates the library", async () => {
  const { store } = device();
  assert.equal(
    (await store.getState().importShared(async () => shared)).status,
    "saved",
  );
  assert.equal(store.getState().library?.teams.length, 1);
});

test("a full device library refuses the copy and keeps what it had", async () => {
  const { data, store } = device();
  for (let index = 0; index < maxGuestTeams; index++)
    await store.getState().create(`Team ${index}`);
  const raw = data.get(guestTeamStorageKey);
  const result = await store.getState().importShared(async () => shared);
  assert.equal(result.status, "capacity");
  assert.match(result.message ?? "", /50 teams/);
  assert.equal(data.get(guestTeamStorageKey), raw);
});

test("unavailable storage reports the failure and changes nothing", async () => {
  const { data, store } = device({ fail: true });
  const result = await store.getState().importShared(async () => shared);
  assert.equal(result.status, "storage-error");
  assert.equal(data.size, 0);
});

test("a protected library is not replaced by a copy", async () => {
  const { data, store } = device({ seed: "not a library" });
  const result = await store.getState().importShared(async () => shared);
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

test("the open-team handoff names the library, is account-scoped, and is used once", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  rememberOpenTeam(
    storage,
    "account-a",
    { teamId: "t1", destination: "device" },
    0,
  );
  assert.deepEqual(readOpenTeam(storage, "account-a", 60_000), {
    teamId: "t1",
    destination: "device",
  });
  assert.equal(readOpenTeam(storage, "account-b", 60_000), null);
  assert.equal(readOpenTeam(storage, "account-a", 121_000), null);
  clearOpenTeam(storage);
  assert.equal(readOpenTeam(storage, "account-a", 60_000), null);
});

test("a device copy checks the link inside the lock, right before the write", async () => {
  const events: string[] = [];
  const data = new Map<string, string>();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const store = createGuestTeamStore({
    getStorage: () => ({
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        events.push("write");
        data.set(key, value);
      },
    }),
    makeId: (() => {
      let n = 0;
      return () => `id-${++n}`;
    })(),
    listenForChanges: () => () => {},
    // Another tab holds the lock until released, as navigator.locks would.
    withLock: async (write) => {
      await gate;
      events.push("lock acquired");
      return write();
    },
  });
  store.getState().hydrate();
  const pending = store.getState().importShared(async () => {
    events.push("validated");
    return shared;
  });
  assert.deepEqual(events, [], "nothing is checked or written while waiting");
  release();
  assert.equal((await pending).status, "saved");
  assert.deepEqual(events, ["lock acquired", "validated", "write"]);
});

test("a link revoked while waiting for the lock writes nothing", async () => {
  const data = new Map<string, string>();
  let writes = 0;
  const store = createGuestTeamStore({
    getStorage: () => ({
      getItem: (key: string) => data.get(key) ?? null,
      setItem: () => void writes++,
    }),
    listenForChanges: () => () => {},
    withLock: async (write) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return write();
    },
  });
  store.getState().hydrate();
  class Closed extends Error {}
  const result = await store.getState().importShared(async () => {
    throw new Closed();
  });
  assert.equal(result.status, "unavailable");
  assert.ok(result.cause instanceof Closed);
  assert.equal(writes, 0);
  assert.equal(data.size, 0);
});

const TOKEN = "C".repeat(32);
function holder() {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const sent: string[] = [];
  const ctx = (
    account: string,
    held: { current: HeldCopy | null },
    send: (held: HeldCopy) => Promise<{ teamId: string }>,
    token = TOKEN,
  ) => ({
    account,
    token,
    storage,
    held,
    readGeneration: async () => "gen-1",
    send: async (h: HeldCopy) => {
      sent.push(h.command.commandId);
      return send(h);
    },
  });
  return { data, storage, sent, ctx };
}
const lost = () => Promise.reject(new CopyError("network", 0, true));
const refused =
  (code: string, status = 409) =>
  () =>
    Promise.reject(new CopyError(code, status, false));

test("a lost response keeps one command; a reload restores it without sending", async () => {
  const { data, sent, ctx } = holder();
  const tab1 = { current: null as HeldCopy | null };
  assert.deepEqual(await runCloudCopy(ctx("a", tab1, lost)), {
    kind: "uncertain",
  });
  const id = sent[0];
  assert.equal(tab1.current?.unresolved, true);
  assert.ok(
    !JSON.stringify([...data.values()]).includes(TOKEN),
    "no token in storage",
  );
  // Reload: memory is gone, session storage remains.
  const tab2 = { current: null as HeldCopy | null };
  assert.equal(await restoreHeldCopy(ctx("a", tab2, lost)), true);
  assert.equal(sent.length, 1, "restoring never sends");
  assert.equal(tab2.current?.command.commandId, id);
  assert.equal(tab2.current?.unresolved, true);
  // The visitor retries: the identical command is replayed and confirmed.
  const done = await runCloudCopy(
    ctx("a", tab2, async () => ({ teamId: "team-1" })),
  );
  assert.deepEqual(done, { kind: "copied", teamId: "team-1" });
  assert.equal(sent[1], id);
  assert.equal(data.size, 0, "record dropped once confirmed");
});

test("a reload during a request is also recovered", async () => {
  const { sent, ctx } = holder();
  const tab1 = { current: null as HeldCopy | null };
  void runCloudCopy(ctx("a", tab1, () => new Promise(() => {})));
  await new Promise((resolve) => setTimeout(resolve, 10));
  const tab2 = { current: null as HeldCopy | null };
  assert.equal(await restoreHeldCopy(ctx("a", tab2, lost)), true);
  assert.equal(tab2.current?.command.commandId, sent[0]);
});

test("a refusal after an unknown outcome sends the visitor to Cloud teams", async () => {
  const { data, ctx } = holder();
  const slot = { current: null as HeldCopy | null };
  await runCloudCopy(ctx("a", slot, lost));
  for (const [code, status] of [
    ["share-unavailable", 404],
    ["team-capacity", 409],
    ["stale-generation", 409],
  ] as const) {
    const result = await runCloudCopy(ctx("a", slot, refused(code, status)));
    assert.equal(result.kind, "reconcile", code);
    assert.equal(
      slot.current?.unresolved,
      true,
      "the command is kept until acknowledged",
    );
  }
  await acknowledgeReconcile(ctx("a", slot, lost));
  assert.equal(slot.current, null);
  assert.equal(data.size, 0);
  // A later copy is a new command.
  const fresh = await runCloudCopy(
    ctx("a", slot, async () => ({ teamId: "t2" })),
  );
  assert.equal(fresh.kind, "copied");
});

test("a first attempt refused outright leaves nothing behind", async () => {
  const { data, ctx } = holder();
  const slot = { current: null as HeldCopy | null };
  const result = await runCloudCopy(ctx("a", slot, refused("team-capacity")));
  assert.equal(result.kind, "refused");
  assert.equal(slot.current, null);
  assert.equal(data.size, 0);
});

test("records are bound to account and link, so switching never replays another command", async () => {
  const { sent, ctx } = holder();
  const a = { current: null as HeldCopy | null };
  await runCloudCopy(ctx("account-a", a, lost));
  const idA = sent[0];
  // Another account on the same link and tab restores nothing and builds its own command.
  const b = { current: null as HeldCopy | null };
  assert.equal(await restoreHeldCopy(ctx("account-b", b, lost)), false);
  await runCloudCopy(ctx("account-b", b, lost));
  assert.notEqual(sent[1], idA);
  // A memory slot left over from another account is not reused.
  const stale = { current: a.current };
  await runCloudCopy(ctx("account-b", stale, lost));
  assert.notEqual(sent[2], idA);
  // A different link never restores this link's command.
  const other = { current: null as HeldCopy | null };
  assert.equal(
    await restoreHeldCopy(ctx("account-a", other, lost, "D".repeat(32))),
    false,
  );
  // Both accounts' records coexist and the first is still recoverable.
  const back = { current: null as HeldCopy | null };
  assert.equal(await restoreHeldCopy(ctx("account-a", back, lost)), true);
  assert.equal(back.current?.command.commandId, idA);
});

test("held records are bounded and expire with the command window", () => {
  const { storage } = holder();
  for (let i = 0; i < 12; i++)
    rememberHeldCopy(
      storage,
      {
        account: "a",
        fingerprint: String(i).padStart(64, "0"),
        generation: "g",
        commandId: "c" + i,
      },
      1000,
    );
  const kept = JSON.parse(storage.getItem(heldCopyKey)!);
  assert.equal(kept.length, 8);
  assert.equal(
    readHeldCopy(storage, { account: "a", fingerprint: "0".repeat(64) }, 1000),
    null,
    "oldest dropped",
  );
  assert.ok(
    readHeldCopy(
      storage,
      { account: "a", fingerprint: "11".padStart(64, "0") },
      1000 + heldCopyWindowMs,
    ),
  );
  assert.equal(
    readHeldCopy(
      storage,
      { account: "a", fingerprint: "11".padStart(64, "0") },
      1001 + heldCopyWindowMs,
    ),
    null,
  );
});

test("submitting before restoration completes replays the retained command", async () => {
  const { sent, ctx } = holder();
  const tab1 = { current: null as HeldCopy | null };
  await runCloudCopy(ctx("a", tab1, lost));
  const id = sent[0];
  // Reload; the dialog's restore has not run, and the visitor submits at once.
  const tab2 = { current: null as HeldCopy | null };
  const done = await runCloudCopy(
    ctx("a", tab2, async () => ({ teamId: "t" })),
  );
  assert.equal(done.kind, "copied");
  assert.equal(sent[1], id, "the retained command, not a new identity");
  // Restore racing a submit never replaces the command already in memory.
  const tab3 = { current: null as HeldCopy | null };
  await runCloudCopy(ctx("a", tab3, lost));
  const tab4 = { current: null as HeldCopy | null };
  const [, outcome] = await Promise.all([
    restoreHeldCopy(ctx("a", tab4, lost)),
    runCloudCopy(ctx("a", tab4, lost)),
  ]);
  assert.equal(outcome.kind, "uncertain");
  assert.equal(
    new Set(sent.slice(2)).size,
    1,
    "one identity across restore and submit",
  );
  // An in-memory command for another link is not reused either.
  const other = { current: tab4.current };
  await runCloudCopy({ ...ctx("a", other, lost), token: "E".repeat(32) });
  assert.notEqual(sent.at(-1), sent[2]);
});
