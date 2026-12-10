import assert from "node:assert/strict";
import test from "node:test";
import {
  reconcileVerdict,
  type HeldCommand,
} from "../src/features/strategy-requests/reconcile.ts";
import {
  seenDecision,
  type SeenEntry,
} from "../src/features/strategy-requests/seen.ts";

const generation = "0190e7a0-0000-7000-8000-000000000001";
const requestId = "0190e7a0-0000-7000-8000-0000000000aa";
const overview = { generation, requests: [{ id: requestId }] };

const editAt = (expectedRevision: number): HeldCommand => ({
  generation,
  commandId: "0190e7a0-0000-7000-8000-0000000000c1",
  operation: { kind: "edit", requestId, expectedRevision },
});

/**
 * The P5 decision of `commandLanded` at 6959dcb, logic unchanged
 * (src/features/strategy-requests/client.ts:191-206), with the detail read
 * passed in. Kept here only to reproduce the defect P9a corrects.
 */
async function baselineCommandLanded(
  held: HeldCommand,
  o: typeof overview,
  readRevision: (id: string) => Promise<number>,
) {
  // At 6959dcb: `const operation = held.command.operation;`
  const operation = held.operation;
  const listed = o.requests.some((s) => s.id === operation.requestId);
  if (operation.kind === "create") return listed;
  if (operation.kind === "delete") return !listed;
  if (!listed) return false;
  const revision = await readRevision(operation.requestId);
  return revision > (operation.expectedRevision ?? 0);
}

/** A server where the uncertain edit never ran, but a hide moved the revision 3 → 4. */
function moderatedServer() {
  const replays: string[] = [];
  return {
    replays,
    io: {
      readRevision: async () => 4,
      replay: async () => {
        replays.push("edit");
        // The edit expected 3; the receipt table has nothing for it.
        return { ok: false as const, code: "revision-conflict" };
      },
      replayable: true,
    },
  };
}

test("commandLanded regression: a revision moved by moderation is not taken as this edit", async () => {
  const held = editAt(3);
  const server = moderatedServer();
  // Before (6959dcb): the moved revision alone reports the edit as saved.
  assert.equal(
    await baselineCommandLanded(held, overview, server.io.readRevision),
    true,
    "baseline claims the edit landed",
  );
  // After: the held identity is replayed; the receipt contract says it did not.
  assert.equal(await reconcileVerdict(held, overview, server.io), "absent");
  assert.deepEqual(
    server.replays,
    ["edit"],
    "the same command was replayed once",
  );
});

test("reconcile: a replayed receipt proves the command committed", async () => {
  const verdict = await reconcileVerdict(editAt(3), overview, {
    readRevision: async () => 5,
    replay: async () => ({ ok: true }),
    replayable: true,
  });
  assert.equal(verdict, "committed");
});

test("reconcile: an unmoved revision is absent without any replay", async () => {
  let replayed = false;
  const verdict = await reconcileVerdict(editAt(3), overview, {
    readRevision: async () => 3,
    replay: async () => {
      replayed = true;
      return { ok: true };
    },
    replayable: true,
  });
  assert.equal(verdict, "absent");
  assert.equal(replayed, false);
});

test("reconcile: no replay possible means unattributed, never success", async () => {
  const io = {
    readRevision: async () => 9,
    replay: async () => ({ ok: true }) as const,
  };
  // Expired identity.
  assert.equal(
    await reconcileVerdict(editAt(3), overview, { ...io, replayable: false }),
    "unattributed",
  );
  // Another recovery generation.
  assert.equal(
    await reconcileVerdict(
      editAt(3),
      { ...overview, generation: "0190e7a0-0000-7000-8000-0000000000ff" },
      { ...io, replayable: true },
    ),
    "unattributed",
  );
  // Expired receipt or other refusal on replay.
  for (const code of ["command-expired", "stale-generation", "quota-exceeded"])
    assert.equal(
      await reconcileVerdict(editAt(3), overview, {
        ...io,
        replay: async () => ({ ok: false, code }),
        replayable: true,
      }),
      "unattributed",
      code,
    );
});

test("reconcile: create and delete keep their existence rule; a vanished request is unattributed", async () => {
  const io = {
    readRevision: async () => {
      throw new Error("not read");
    },
    replay: async () => ({ ok: true }) as const,
    replayable: true,
  };
  const create: HeldCommand = {
    ...editAt(1),
    operation: { kind: "create", requestId },
  };
  const del: HeldCommand = {
    ...editAt(1),
    operation: { kind: "delete", requestId, expectedRevision: 2 },
  };
  assert.equal(await reconcileVerdict(create, overview, io), "committed");
  assert.equal(
    await reconcileVerdict(create, { generation, requests: [] }, io),
    "absent",
  );
  assert.equal(await reconcileVerdict(del, overview, io), "absent");
  assert.equal(
    await reconcileVerdict(del, { generation, requests: [] }, io),
    "committed",
  );
  const hide: HeldCommand = {
    ...editAt(4),
    operation: { kind: "hide", requestId, expectedRevision: 4 },
  };
  assert.equal(
    await reconcileVerdict(hide, { generation, requests: [] }, io),
    "unattributed",
  );
});

test("reconcile: a transport failure during the replay leaves the command held", async () => {
  await assert.rejects(
    reconcileVerdict(editAt(3), overview, {
      readRevision: async () => 4,
      replay: async () => {
        throw new TypeError("network");
      },
      replayable: true,
    }),
  );
});

const target = (over: Partial<Parameters<typeof seenDecision>[1]> = {}) => ({
  proposalId: "0190e7a0-0000-7000-8000-0000000000f1",
  revision: 3,
  seenRevision: 2,
  state: "active" as const,
  ...over,
});
let ids = 0;
const newId = () => `id-${++ids}`;
const always = () => true;

test("seen: marks exactly the revision presented, once a fresh read shows it", () => {
  const d = seenDecision(undefined, target(), true, newId, always);
  assert.equal(d.send, true);
  assert.equal(d.send && d.revision, 3);
  assert.deepEqual(seenDecision(undefined, target(), false, newId, always), {
    send: false,
    reason: "not-fresh",
  });
});

test("seen: nothing for withdrawn, already-seen, or a revision already sent", () => {
  assert.equal(
    seenDecision(undefined, target({ state: "withdrawn" }), true, newId, always)
      .send,
    false,
  );
  assert.equal(
    seenDecision(undefined, target({ seenRevision: 3 }), true, newId, always)
      .send,
    false,
  );
  const inflight: SeenEntry = {
    revision: 3,
    commandId: "a",
    state: "inflight",
  };
  const done: SeenEntry = { revision: 3, commandId: "a", state: "done" };
  assert.equal(
    seenDecision(inflight, target(), true, newId, always).send,
    false,
  );
  assert.equal(seenDecision(done, target(), true, newId, always).send, false);
  // Never regress: a newer revision was already marked here.
  const newer: SeenEntry = { revision: 4, commandId: "b", state: "done" };
  assert.deepEqual(seenDecision(newer, target(), true, newId, always), {
    send: false,
    reason: "newer-sent",
  });
});

test("seen: an edit after reading is marked again at its new revision", () => {
  const done: SeenEntry = { revision: 3, commandId: "a", state: "done" };
  const d = seenDecision(
    done,
    target({ revision: 4, seenRevision: 3 }),
    true,
    newId,
    always,
  );
  assert.equal(d.send && d.revision, 4);
  assert.notEqual(d.send && d.commandId, "a");
});

test("seen: an unknown outcome retries under the same identity while replayable", () => {
  const retry: SeenEntry = { revision: 3, commandId: "keep", state: "retry" };
  const d = seenDecision(retry, target(), true, newId, always);
  assert.equal(d.send && d.commandId, "keep");
  const late = seenDecision(retry, target(), true, newId, () => false);
  assert.equal(late.send, true);
  assert.notEqual(late.send && late.commandId, "keep");
});
