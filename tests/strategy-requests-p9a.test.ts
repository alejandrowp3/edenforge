import assert from "node:assert/strict";
import test from "node:test";
import {
  reconcileVerdict,
  type HeldCommand,
  type ReconcileIO,
  verdictNotice,
} from "../src/features/strategy-requests/reconcile.ts";
import {
  markerDeferMs,
  markerWindowMs,
  seenDecision,
  settleSeen,
  type SeenEntry,
} from "../src/features/strategy-requests/seen.ts";
import { authorize } from "../src/features/strategy-requests/review-context.ts";

const HOUR = 3_600_000;
/** A UUIDv7 whose timestamp is `ms`. */
const idAt = (ms: number, tail = "000000000001") => {
  const h = Math.trunc(ms).toString(16).padStart(12, "0");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-7000-8000-${tail}`;
};
const generation = "0190e7a0-0000-7000-8000-000000000001";
const restored = "0190e7a0-0000-7000-8000-0000000000ff";
const requestId = "0190e7a0-0000-7000-8000-0000000000aa";
const proposalId = "0190e7a0-0000-7000-8000-0000000000b1";

/**
 * A fake of `strategy_request_command` (migration 0015, lines 450-560) for one
 * request: the generation is checked first, then a live receipt replays, then
 * the 168-hour deadline, then the expected revision; a command whose target
 * state already holds (close, reopen, hide, restore, block, unblock) writes a
 * receipt without moving the revision.
 */
class Server {
  generation = generation;
  revision = 3;
  hidden = false;
  listed = true;
  receipts = new Map<string, string>();
  sent: string[] = [];
  apply(command: HeldCommand, now = Date.now()) {
    const raw = JSON.stringify(command);
    this.sent.push(raw);
    if (command.generation !== this.generation)
      return { ok: false as const, code: "stale-generation" };
    const held = this.receipts.get(command.commandId);
    if (held !== undefined)
      return held === raw
        ? { ok: true as const }
        : { ok: false as const, code: "command-conflict" };
    const time = Number.parseInt(
      command.commandId.slice(0, 8) + command.commandId.slice(9, 13),
      16,
    );
    if (time + 168 * HOUR <= now)
      return { ok: false as const, code: "command-expired" };
    if (command.operation.expectedRevision !== this.revision)
      return { ok: false as const, code: "revision-conflict" };
    let changed = true;
    if (command.operation.kind === "hide") {
      changed = !this.hidden;
      this.hidden = true;
    }
    if (changed) this.revision += 1;
    this.receipts.set(command.commandId, raw);
    return { ok: true as const };
  }
  io(held: HeldCommand, replayable = true): ReconcileIO & { reads: number } {
    const io = {
      reads: 0,
      readRevision: async () => {
        io.reads += 1;
        return this.revision;
      },
      replay: async () => this.apply(held),
      replayable,
    };
    return io;
  }
  overview() {
    return {
      generation: this.generation,
      requests: this.listed ? [{ id: requestId }] : [],
    };
  }
}

const command = (
  kind: string,
  expectedRevision: number | undefined,
  commandId = idAt(Date.now()),
): HeldCommand => ({
  generation,
  commandId,
  operation: {
    kind,
    requestId,
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
  },
});

/**
 * The P5 decision of `commandLanded` at 6959dcb, logic unchanged
 * (src/features/strategy-requests/client.ts:191-206), with the detail read
 * passed in. Kept here only to reproduce the defect P9a corrects.
 */
async function baselineCommandLanded(
  held: HeldCommand,
  o: { requests: { id: string }[] },
  readRevision: () => Promise<number>,
) {
  // At 6959dcb: `const operation = held.command.operation;`
  const operation = held.operation;
  const listed = o.requests.some((s) => s.id === operation.requestId);
  if (operation.kind === "create") return listed;
  if (operation.kind === "delete") return !listed;
  if (!listed) return false;
  return (await readRevision()) > (operation.expectedRevision ?? 0);
}

/** The unmoved-revision branch of `reconcileVerdict` at 4d1bc5d (R1, F41-1). */
const r1HeadUnmoved = (revision: number, expected: number) =>
  revision <= expected ? "absent" : "replay";

test("commandLanded regression (P9a): a revision moved by moderation is not taken as this edit", async () => {
  const server = new Server();
  const edit = command("edit", 3);
  // The edit never ran; a hide elsewhere moved the revision 3 → 4.
  server.apply(command("hide", 3, idAt(Date.now(), "0000000000f0")));
  server.sent = [];
  assert.equal(server.revision, 4);
  assert.equal(
    await baselineCommandLanded(edit, server.overview(), async () => 4),
    true,
    "6959dcb claims the edit landed",
  );
  assert.equal(
    await reconcileVerdict(edit, server.overview(), server.io(edit)),
    "absent",
  );
  assert.deepEqual(
    server.sent,
    [JSON.stringify(edit)],
    "replayed once, same bytes",
  );
  assert.equal(server.revision, 4, "the replay committed nothing");
});

test("F41-1: a delayed original is never released while the revision is unmoved", async () => {
  const server = new Server();
  const edit = command("edit", 3);
  const io = server.io(edit);
  assert.equal(r1HeadUnmoved(3, 3), "absent", "4d1bc5d released it as absent");
  assert.equal(
    await reconcileVerdict(edit, server.overview(), io),
    "unconfirmed",
  );
  assert.equal(
    server.sent.length,
    0,
    "no replay while the expected revision matches",
  );
  // The original POST reaches the database afterwards and commits.
  assert.deepEqual(server.apply(edit), { ok: true });
  assert.equal(server.revision, 4);
  // A later reload settles it through its own receipt.
  assert.equal(
    await reconcileVerdict(edit, server.overview(), io),
    "committed",
  );
  assert.equal(server.revision, 4, "the receipt replayed; nothing ran twice");
});

test("F41-1: a successful no-op with a lost receipt is not reported absent", async () => {
  const server = new Server();
  server.hidden = true;
  const hide = command("hide", 3);
  assert.deepEqual(
    server.apply(hide),
    { ok: true },
    "the no-op hide committed",
  );
  assert.equal(server.revision, 3, "without moving the revision");
  assert.equal(
    r1HeadUnmoved(server.revision, 3),
    "absent",
    "4d1bc5d said absent",
  );
  assert.equal(
    await reconcileVerdict(hide, server.overview(), server.io(hide)),
    "unconfirmed",
  );
  // The explicit retry the owner is offered sends the same bytes and gets the receipt.
  assert.deepEqual(server.apply(hide), { ok: true });
});

test("F41-1: a recovery generation change is checked before anything else", async () => {
  for (const revision of [3, 2]) {
    const server = new Server();
    server.generation = restored;
    server.revision = revision;
    const edit = command("edit", 3);
    const io = server.io(edit);
    assert.equal(
      await reconcileVerdict(edit, server.overview(), io),
      "unattributed",
    );
    assert.equal(io.reads, 0, "no read is interpreted across generations");
    assert.equal(server.sent.length, 0, "no replay across generations");
  }
  const create = command("create", undefined);
  const server = new Server();
  server.generation = restored;
  assert.equal(
    await reconcileVerdict(create, server.overview(), server.io(create)),
    "unattributed",
  );
});

test("F41-1: advanced revision with the original receipt is committed", async () => {
  const server = new Server();
  const edit = command("edit", 3);
  server.apply(edit); // committed, answer lost
  server.apply(command("hide", 4, idAt(Date.now(), "0000000000f1"))); // then moderation
  assert.equal(server.revision, 5);
  assert.equal(
    await reconcileVerdict(edit, server.overview(), server.io(edit)),
    "committed",
  );
  assert.equal(server.revision, 5);
});

test("F41-1: an unknown replay outcome keeps the attempt held", async () => {
  const server = new Server();
  server.revision = 4;
  const edit = command("edit", 3);
  await assert.rejects(
    reconcileVerdict(edit, server.overview(), {
      ...server.io(edit),
      replay: async () => {
        throw new TypeError("network");
      },
    }),
  );
});

/** The unmoved, expired branch of `reconcileVerdict` at 77b2fa0 (R2, F41-7). */
const r2HeadExpiredUnmoved = (replayable: boolean) =>
  replayable ? "unconfirmed" : "absent";

test("F41-7: an expired identity on an unmoved revision is unattributed, never absent", async () => {
  // A no-op hide that committed, whose answer was lost, and whose receipt has expired.
  const issued = Date.now() - 169 * HOUR;
  const noop = new Server();
  noop.hidden = true;
  const hide = command("hide", 3, idAt(issued));
  assert.deepEqual(noop.apply(hide, issued + HOUR), { ok: true });
  assert.equal(
    noop.revision,
    3,
    "(fixture) the no-op committed without moving the revision",
  );
  assert.equal(
    r2HeadExpiredUnmoved(false),
    "absent",
    "77b2fa0 claimed it absent",
  );
  const sentBefore = noop.sent.length;
  assert.equal(
    await reconcileVerdict(hide, noop.overview(), noop.io(hide, false)),
    "unattributed",
  );
  // An edit that never ran, unmoved and expired: indistinguishable, so the same honest verdict.
  const never = new Server();
  const edit = command("edit", 3, idAt(issued));
  assert.equal(
    await reconcileVerdict(edit, never.overview(), never.io(edit, false)),
    "unattributed",
  );
  assert.equal(
    noop.sent.length,
    sentBefore,
    "an expired identity is never sent",
  );
  assert.equal(never.sent.length, 0, "nor reissued under a new one");
  // Moved and expired: still unattributed.
  never.revision = 5;
  assert.equal(
    await reconcileVerdict(edit, never.overview(), never.io(edit, false)),
    "unattributed",
  );
  // A no-op still inside its window stays held.
  const pending = new Server();
  pending.hidden = true;
  const fresh = command("hide", 3);
  assert.equal(
    await reconcileVerdict(fresh, pending.overview(), pending.io(fresh)),
    "unconfirmed",
  );
  assert.equal(
    pending.sent.length,
    0,
    "nothing is replayed while the revision still matches",
  );
  // revision-conflict on an advanced revision stays the one proof of absence.
  const moved = new Server();
  moved.revision = 4;
  const lost = command("edit", 3);
  assert.equal(
    await reconcileVerdict(lost, moved.overview(), moved.io(lost)),
    "absent",
  );
  assert.equal(
    verdictNotice.unattributed.message.includes("changed"),
    false,
    "the wording claims no change",
  );
});

test("F41-1: create and delete keep their existence rule but never release a pending attempt", async () => {
  const server = new Server();
  const create = command("create", undefined);
  const del = command("delete", 3);
  assert.equal(
    await reconcileVerdict(create, server.overview(), server.io(create)),
    "committed",
  );
  assert.equal(
    await reconcileVerdict(del, server.overview(), server.io(del)),
    "unconfirmed",
  );
  assert.equal(
    await reconcileVerdict(del, server.overview(), server.io(del, false)),
    "absent",
  );
  server.listed = false;
  assert.equal(
    await reconcileVerdict(del, server.overview(), server.io(del)),
    "committed",
  );
  assert.equal(
    await reconcileVerdict(create, server.overview(), server.io(create)),
    "unconfirmed",
  );
  assert.equal(
    await reconcileVerdict(create, server.overview(), server.io(create, false)),
    "absent",
  );
  const hide = command("hide", 3);
  assert.equal(
    await reconcileVerdict(hide, server.overview(), server.io(hide)),
    "unattributed",
  );
});

/* --------------------------------------------------------------- seen markers */

const target = (over: Partial<Parameters<typeof seenDecision>[1]> = {}) => ({
  proposalId,
  revision: 3,
  seenRevision: 2,
  state: "active" as const,
  ...over,
});
let ids = 0;
const newId = () => `new-${++ids}`;

test("seen: marks exactly the revision presented, once a fresh read shows it", () => {
  const d = seenDecision(undefined, target(), true, newId);
  assert.equal(d.send && d.revision, 3);
  assert.deepEqual(seenDecision(undefined, target(), false, newId), {
    send: false,
    reason: "not-fresh",
  });
});

test("seen: nothing for withdrawn, already-seen, sent, or a newer revision already sent", () => {
  assert.equal(
    seenDecision(undefined, target({ state: "withdrawn" }), true, newId).send,
    false,
  );
  assert.equal(
    seenDecision(undefined, target({ seenRevision: 3 }), true, newId).send,
    false,
  );
  for (const state of ["inflight", "done"] as const)
    assert.equal(
      seenDecision(
        { revision: 3, commandId: "a", state },
        target(),
        true,
        newId,
      ).send,
      false,
    );
  assert.deepEqual(
    seenDecision(
      { revision: 4, commandId: "b", state: "done" },
      target(),
      true,
      newId,
    ),
    { send: false, reason: "newer-sent" },
  );
});

test("seen: a newer revision replaces an older entry under a new identity", () => {
  const old: SeenEntry = { revision: 3, commandId: "a", state: "done" };
  const d = seenDecision(
    old,
    target({ revision: 4, seenRevision: 3 }),
    true,
    newId,
  );
  assert.equal(d.send && d.revision, 4);
  assert.notEqual(d.send && d.commandId, "a");
});

test("F41-4: an unknown outcome reuses its identity inside the 24-hour marker window only", () => {
  const now = Date.now();
  const recent = idAt(now - 23 * HOUR);
  const stale = idAt(now - 25 * HOUR);
  assert.equal(markerWindowMs, 24 * HOUR);
  const a = seenDecision(
    { revision: 3, commandId: recent, state: "retry" },
    target(),
    true,
    newId,
    now,
  );
  assert.equal(a.send && a.commandId, recent, "same identity before 24 h");
  const b = seenDecision(
    { revision: 3, commandId: stale, state: "retry" },
    target(),
    true,
    newId,
    now,
  );
  assert.ok(
    b.send && b.commandId !== stale,
    "a new identity after 24 h (the 168 h command window would have reused it)",
  );
});

test("F41-4: temporary refusals defer, never settle; then recover without a loop", () => {
  const now = Date.now();
  for (const code of [
    "quota-exceeded",
    "receipt-capacity",
    "command-expired",
  ]) {
    const sent: SeenEntry = {
      revision: 3,
      commandId: idAt(now),
      state: "inflight",
    };
    const entry = settleSeen(sent, { ok: false, status: 429, code }, now);
    assert.equal(entry.state, "deferred", code);
    // Every re-render, remount or refetch meanwhile sends nothing.
    for (let i = 0; i < 5; i++)
      assert.deepEqual(
        seenDecision(entry, target(), true, newId, now + i * 1000),
        { send: false, reason: "deferred" },
        code,
      );
    const later = seenDecision(
      entry,
      target(),
      true,
      newId,
      now + markerDeferMs + 1,
    );
    assert.ok(later.send, `${code}: recovers on a later fresh read`);
    if (code === "command-expired")
      assert.notEqual(later.send && later.commandId, sent.commandId);
    else assert.equal(later.send && later.commandId, sent.commandId);
  }
});

test("F41-4: confirmed, permanent and unknown answers settle as such", () => {
  const sent: SeenEntry = {
    revision: 3,
    commandId: idAt(Date.now()),
    state: "inflight",
  };
  assert.equal(settleSeen(sent, { ok: true }).state, "done");
  assert.equal(settleSeen(sent, { ok: false }).state, "retry");
  assert.equal(settleSeen(sent, { ok: false, status: 502 }).state, "retry");
  assert.equal(
    settleSeen(sent, { ok: false, status: 404, code: "proposal-unavailable" })
      .state,
    "done",
  );
});

/* --------------------------------------------------------------- moderation authority */

test("F41-3: only fresh, coherent reads authorize a moderation", () => {
  const ctx = { generation, revision: 5 };
  const base = {
    source: ctx,
    fresh: true,
    failed: false,
    fetching: false,
    detailRevision: 5,
    overviewGeneration: generation,
    observedGeneration: generation,
    others: [ctx, ctx],
  };
  assert.deepEqual(authorize(base), { ready: true, generation, revision: 5 });
  // Cached proposal (no fresh read yet), or a fresh read still running.
  assert.deepEqual(authorize({ ...base, fresh: false }), {
    ready: false,
    reason: "checking",
  });
  assert.deepEqual(authorize({ ...base, fetching: true }), {
    ready: false,
    reason: "checking",
  });
  // A failed refresh leaves an older copy on screen.
  assert.deepEqual(authorize({ ...base, failed: true }), {
    ready: false,
    reason: "failed",
  });
  // Withdrawn or not on screen.
  assert.deepEqual(authorize({ ...base, source: undefined }), {
    ready: false,
    reason: "loading",
  });
  // Detail refreshed before the list (detail at 6, list at 5).
  assert.deepEqual(authorize({ ...base, detailRevision: 6 }), {
    ready: false,
    reason: "mismatch",
  });
  // All and Hidden read across a moderation (Hidden at 6).
  assert.deepEqual(
    authorize({ ...base, others: [ctx, { generation, revision: 6 }] }),
    { ready: false, reason: "mismatch" },
  );
  // Recovery generation changed between reads.
  assert.deepEqual(authorize({ ...base, overviewGeneration: restored }), {
    ready: false,
    reason: "mismatch",
  });
  assert.deepEqual(
    authorize({ ...base, others: [{ generation: restored, revision: 5 }] }),
    { ready: false, reason: "mismatch" },
  );
  // A blocked roster behind an advanced detail.
  assert.deepEqual(
    authorize({ ...base, source: { generation, revision: 4 }, others: [] }),
    { ready: false, reason: "mismatch" },
  );
});
