// PR 38 review regressions (F38-1 to F38-4) for the contributor command lifecycle.
// The lifecycle module has no React, so these drive it directly with an in-memory store.
import assert from "node:assert/strict";
import test from "node:test";
import { newStrategyCommandId } from "../src/features/strategy-requests/api.ts";
import {
  ContributorError,
  contributorCommands,
  heldOf,
  intentFor,
  isDefinitiveRefusal,
  judge,
  type Operation,
  type Port,
  type ProposalState,
  type Receipt,
  type Store,
  type Work,
} from "../src/features/strategy-requests/builder/contributor-commands.ts";
import {
  draftStore,
  storageWorks,
  writeDraft,
} from "../src/features/strategy-requests/builder/storage.ts";
import { emptyDraft } from "../src/features/strategy-requests/builder/draft.ts";
import {
  clearStrategyAccount,
  contributorWorkKey,
  strategyPrivateRoot,
} from "../src/features/strategy-requests/keys.ts";

const requestId = "0190a3b4-0000-4000-8000-000000000001";
const generation = "0190a3b4-0000-4000-8000-0000000000aa";
const envelope = (note: string) => ({
  version: 1,
  team: { name: note, slots: ["aisha", null, null, null, null, null] },
});
const submit = (proposalId: string, note = "first"): Operation => ({
  kind: "submit",
  requestId,
  proposalId,
  token: "x".repeat(32),
  expectedSnapshotVersion: 3,
  alias: "Synthetic",
  content: envelope(note),
});
const revise = (
  proposalId: string,
  note: string,
  expectedRevision = 1,
): Operation => ({
  kind: "revise",
  requestId,
  proposalId,
  expectedRevision,
  expectedSnapshotVersion: 3,
  alias: "Synthetic",
  content: envelope(note),
});
const receiptFor = (
  op: Operation,
  commandId: string,
  revision = 1,
): Receipt => ({
  commandId,
  proposalId: op.proposalId,
  revision,
  snapshotVersion: 3,
  state: op.kind === "withdraw" ? "withdrawn" : "active",
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/** An in-memory query cache, a scripted network and a switchable account. */
function harness() {
  const map = new Map<string, Work | null>();
  const id = (key: readonly unknown[]) => JSON.stringify(key);
  const invalidated: string[] = [];
  const store: Store = {
    get: (key) => map.get(id(key)),
    set: (key, value) => void map.set(id(key), value),
    invalidate: async (key) => void invalidated.push(id(key)),
  };
  const posts: { account: string; raw: string; signal: AbortSignal }[] = [];
  const net = {
    post: (async () => {
      throw new TypeError("Failed to fetch");
    }) as Port["post"],
    read: (async () => {
      throw new TypeError("Failed to fetch");
    }) as Port["read"],
  };
  const port: Port = {
    post: (account, command, signal) => {
      posts.push({ account, raw: JSON.stringify(command), signal });
      return net.post(account, command, signal);
    },
    read: (account, proposalId, signal) =>
      net.read(account, proposalId, signal),
  };
  // scope: the signed-in account; screen: whether the screen that drives the work is mounted.
  const session = { scope: "acct-a", screen: true, expired: [] as string[] };
  const commandsFor = (account: string) =>
    contributorCommands({
      store,
      port,
      account,
      inScope: (owner) => session.screen && owner === session.scope,
      inSession: (owner) => owner === session.scope,
      expire: () => session.expired.push(session.scope),
    });
  // Enough of a QueryClient for the shared account cleanup.
  const client = {
    getQueryData: (key: readonly unknown[]) => map.get(id(key)),
    cancelQueries: async () => undefined,
    removeQueries: ({ queryKey }: { queryKey: readonly unknown[] }) => {
      const prefix = id(queryKey).slice(0, -1);
      for (const key of [...map.keys()])
        if (key.startsWith(prefix)) map.delete(key);
    },
  };
  return { map, store, net, posts, session, commandsFor, client, invalidated };
}

const prepared = (op: Operation) => async () => ({ generation, operation: op });

/* ------------------------------------------------------------ F38-1 */

test("F38-1: an unknown outcome is retried, settled and completed only by its own workflow", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const b = newStrategyCommandId();
  const commands = h.commandsFor("acct-a");
  const first = await commands.run(intentFor("submit", a), prepared(submit(a)));
  assert.equal(first.status, "uncertain");

  // Proposal B's screen can neither replay, settle nor overtake A's command.
  const retried = await commands.retry(intentFor("revise", b));
  assert.equal(retried.status, "blocked");
  assert.equal(retried.status === "blocked" && retried.held.proposalId, a);
  assert.equal(
    (await commands.reconcile(intentFor("revise", b))).status,
    "busy",
  );
  let prepareCalled = false;
  const blocked = await commands.run(intentFor("revise", b), async () => {
    prepareCalled = true;
    return { generation, operation: revise(b, "other") };
  });
  assert.equal(blocked.status, "blocked");
  assert.equal(
    prepareCalled,
    false,
    "a blocked workflow does not even prepare",
  );
  assert.equal(h.posts.length, 1);
  assert.equal(
    heldOf(h.store.get(contributorWorkKey("acct-a")))?.intent,
    intentFor("submit", a),
  );

  // A's own workflow replays the exact bytes and is the only one completed.
  h.net.post = async (_account, command) =>
    receiptFor(command.operation, command.commandId);
  const replay = await commands.retry(intentFor("submit", a));
  assert.equal(replay.status, "ok");
  assert.equal(replay.status === "ok" && replay.result.proposalId, a);
  assert.equal(h.posts[1].raw, h.posts[0].raw, "same identity, same payload");
  assert.equal(h.store.get(contributorWorkKey("acct-a")), null);
});

test("F38-1: a receipt that answers another command never completes the attempt", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  h.net.post = async (_account, command) => ({
    ...receiptFor(command.operation, command.commandId),
    proposalId: newStrategyCommandId(),
  });
  const outcome = await h
    .commandsFor("acct-a")
    .run(intentFor("submit", a), prepared(submit(a)));
  assert.equal(outcome.status, "uncertain");
  assert.equal(
    heldOf(h.store.get(contributorWorkKey("acct-a")))?.phase,
    "uncertain",
  );
});

/* ------------------------------------------------------------ F38-2 */

test("F38-2: the whole workflow is serialized, including the generation read", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const commands = h.commandsFor("acct-a");
  const lookup = deferred<string>();
  let lookups = 0;
  h.net.post = async (_account, command) =>
    receiptFor(command.operation, command.commandId);
  const one = commands.run(intentFor("submit", a), async () => {
    lookups++;
    return { generation: await lookup.promise, operation: submit(a) };
  });
  const two = await commands.run(intentFor("submit", a), async () => {
    lookups++;
    return { generation, operation: submit(a) };
  });
  assert.equal(two.status, "busy", "a second click finds the claim");
  assert.equal(
    h.posts.length,
    0,
    "nothing is posted while the generation is read",
  );
  lookup.resolve(generation);
  assert.equal((await one).status, "ok");
  assert.equal(lookups, 1);
  assert.equal(h.posts.length, 1);
});

test("F38-2: reconciliation compares the resource with the attempt", () => {
  const a = newStrategyCommandId();
  const state = (over: Partial<ProposalState>): ProposalState => ({
    alias: "Synthetic",
    content: envelope("first"),
    revision: 1,
    snapshotVersion: 3,
    state: "active",
    ...over,
  });
  // A submit: existing is not proof; only the attempt's own content is.
  assert.equal(judge(submit(a), null), "absent");
  assert.equal(judge(submit(a), state({})), "committed");
  assert.equal(
    judge(submit(a, "first"), state({ content: envelope("older draft") })),
    "unattributed",
  );
  // A revise: a higher revision alone proves nothing.
  assert.equal(judge(revise(a, "mine"), state({ revision: 1 })), "absent");
  assert.equal(
    judge(revise(a, "mine"), state({ revision: 2, content: envelope("mine") })),
    "committed",
  );
  assert.equal(
    judge(
      revise(a, "mine"),
      state({ revision: 2, content: envelope("another device") }),
    ),
    "unattributed",
  );
  assert.equal(
    judge(
      revise(a, "mine"),
      state({ revision: 3, content: envelope("mine"), state: "withdrawn" }),
    ),
    "unattributed",
  );
  // A withdrawal.
  const withdraw: Operation = {
    kind: "withdraw",
    requestId,
    proposalId: a,
    expectedRevision: 2,
  };
  assert.equal(
    judge(withdraw, state({ revision: 3, state: "withdrawn" })),
    "committed",
  );
  assert.equal(judge(withdraw, state({ revision: 2 })), "absent");
  assert.equal(judge(withdraw, state({ revision: 4 })), "unattributed");
});

test("F38-2: a 404 settles a submit only as 'not there yet', and never a revise", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const commands = h.commandsFor("acct-a");
  await commands.run(intentFor("revise", a), prepared(revise(a, "mine")));
  h.net.read = async () => {
    throw new ContributorError("proposal-unavailable", 404);
  };
  const settled = await commands.reconcile(intentFor("revise", a));
  assert.equal(
    settled.status,
    "failed",
    "a missing proposal does not settle an edit",
  );
  assert.equal(
    heldOf(h.store.get(contributorWorkKey("acct-a")))?.phase,
    "uncertain",
    "the edit is still held",
  );

  const h2 = harness();
  const b = newStrategyCommandId();
  const c2 = h2.commandsFor("acct-a");
  await c2.run(intentFor("submit", b), prepared(submit(b)));
  h2.net.read = h.net.read;
  const absent = await c2.reconcile(intentFor("submit", b));
  assert.deepEqual(
    absent.status === "reconciled" && [absent.verdict, absent.proposalId],
    ["absent", b],
  );
});

test("F38-2: an edit whose revision moved for another reason is reported, not claimed", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const commands = h.commandsFor("acct-a");
  await commands.run(intentFor("revise", a), prepared(revise(a, "mine")));
  h.net.read = async () => ({
    alias: "Synthetic",
    content: envelope("another device"),
    revision: 2,
    snapshotVersion: 3,
    state: "active",
  });
  const settled = await commands.reconcile(intentFor("revise", a));
  assert.equal(
    settled.status === "reconciled" && settled.verdict,
    "unattributed",
  );
});

test("F38-2: drafts report when this browser cannot keep the proposal identity", () => {
  const refusing = {
    length: 0,
    key: () => null,
    getItem: () => null,
    setItem: () => {
      throw new DOMException("QuotaExceededError");
    },
    removeItem: () => undefined,
  };
  assert.equal(storageWorks(null), false);
  assert.equal(storageWorks(refusing), false);
  assert.equal(draftStore(), null, "no window in node: nothing is kept");
  assert.equal(
    writeDraft(
      refusing,
      "acct-a",
      { kind: "request", requestId },
      emptyDraft(3),
      {
        proposalId: newStrategyCommandId(),
      },
    ),
    false,
  );
});

/* ------------------------------------------------------------ F38-3 */

test("F38-3: a workflow interrupted while reading the generation never posts", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const lookup = deferred<string>();
  const outcome = h
    .commandsFor("acct-a")
    .run(intentFor("submit", a), async () => ({
      generation: await lookup.promise,
      operation: submit(a),
    }));
  // A → B while the generation read is still out.
  h.session.scope = "acct-b";
  lookup.resolve(generation);
  const result = await outcome;
  assert.equal(result.status, "not-sent");
  assert.equal(result.status === "not-sent" && result.interrupted, true);
  assert.equal(h.posts.length, 0);
  // … and back to A: nothing of the interrupted workflow starts by itself.
  h.session.scope = "acct-a";
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.posts.length, 0);
});

test("F38-3: the shared account cleanup aborts contributor work, and no late answer lands", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const answer = deferred<Receipt>();
  let seen: AbortSignal | undefined;
  h.net.post = async (_account, command, signal) => {
    seen = signal;
    void command;
    return answer.promise;
  };
  const sent = h
    .commandsFor("acct-a")
    .run(intentFor("submit", a), prepared(submit(a)));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(h.posts.length, 1);
  // Sign-out or switch: the account lifecycle runs the shared cleanup.
  h.session.scope = "acct-b";
  clearStrategyAccount(h.client as never, "acct-a");
  assert.equal(seen?.aborted, true, "the POST of the old account is aborted");
  assert.equal(h.store.get(contributorWorkKey("acct-a")), undefined);
  // The server may still have committed: a late receipt is uncertain, writes nothing, refreshes nothing.
  answer.resolve(receiptFor(submit(a), JSON.parse(h.posts[0].raw).commandId));
  const outcome = await sent;
  assert.equal(outcome.status, "uncertain");
  assert.equal(h.store.get(contributorWorkKey("acct-a")), undefined);
  assert.deepEqual(h.invalidated, []);
  assert.ok(strategyPrivateRoot);
});

test("F38-3: a late 401 never expires the session that took over", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const answer = deferred<Receipt>();
  h.net.post = async () => answer.promise;
  const sent = h
    .commandsFor("acct-a")
    .run(intentFor("submit", a), prepared(submit(a)));
  await new Promise((r) => setTimeout(r, 0));
  h.session.scope = "acct-b";
  answer.reject(new ContributorError("unauthorized", 401));
  await sent;
  assert.deepEqual(h.session.expired, []);
  // The same 401 in scope does expire it.
  const h2 = harness();
  h2.net.post = async () => {
    throw new ContributorError("unauthorized", 401);
  };
  await h2
    .commandsFor("acct-a")
    .run(intentFor("submit", a), prepared(submit(a)));
  assert.deepEqual(h2.session.expired, ["acct-a"]);
});

/* ------------------------------------------------------------ F38-4 */

test("F38-4: definitive refusals and transport failures are told apart", () => {
  for (const status of [401, 403, 404, 410, 503])
    assert.equal(
      isDefinitiveRefusal(new ContributorError("x", status)),
      true,
      String(status),
    );
  for (const error of [
    new ContributorError("x", 500),
    new ContributorError("x", 409),
    new TypeError("Failed to fetch"),
    new DOMException("aborted", "AbortError"),
  ])
    assert.equal(isDefinitiveRefusal(error), false, String(error));
});

test("F38-4: a withdrawal goes out against the revision and generation it was confirmed for", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  h.net.post = async () => {
    throw new ContributorError("proposal-conflict", 409, {
      currentRevision: 3,
    });
  };
  const pinned = { revision: 2, generation };
  const outcome = await h
    .commandsFor("acct-a")
    .run(intentFor("withdraw", a), async () => ({
      generation: pinned.generation,
      operation: {
        kind: "withdraw",
        requestId,
        proposalId: a,
        expectedRevision: pinned.revision,
      },
    }));
  const sent = JSON.parse(h.posts[0].raw);
  assert.equal(sent.operation.expectedRevision, 2);
  assert.equal(sent.generation, generation);
  assert.equal(
    outcome.status === "rejected" && outcome.code,
    "proposal-conflict",
  );
  assert.equal(
    h.store.get(contributorWorkKey("acct-a")),
    null,
    "a definite refusal spends the identity",
  );
});

test("F38-3: a workflow whose screen is gone before it posted never posts", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const lookup = deferred<string>();
  const commands = h.commandsFor("acct-a");
  let aborted = false;
  const outcome = commands.run(intentFor("submit", a), async (signal) => {
    signal.addEventListener("abort", () => (aborted = true));
    return { generation: await lookup.promise, operation: submit(a) };
  });
  commands.abandon(intentFor("revise", a)); // another workflow's screen: no effect
  assert.equal(aborted, false);
  commands.abandon(intentFor("submit", a));
  assert.equal(aborted, true, "the generation read is aborted");
  lookup.resolve(generation);
  const result = await outcome;
  assert.equal(result.status === "not-sent" && result.interrupted, true);
  assert.equal(h.posts.length, 0);
  assert.equal(
    h.store.get(contributorWorkKey("acct-a")),
    null,
    "the slot is free again",
  );
});

/* ------------------------------------------------------------ F38-6 */

/** A held unknown outcome for account A, then a reconciliation whose read is held open. */
async function reconcilingA(h: ReturnType<typeof harness>) {
  const a = newStrategyCommandId();
  const intent = intentFor("submit", a);
  await h.commandsFor("acct-a").run(intent, prepared(submit(a)));
  assert.equal(h.store.get(contributorWorkKey("acct-a"))?.phase, "uncertain");
  const answer = deferred<ProposalState>();
  let seen: AbortSignal | undefined;
  h.net.read = async (_account, _id, signal) => {
    seen = signal;
    return answer.promise;
  };
  const settling = h.commandsFor("acct-a").reconcile(intent);
  await new Promise((r) => setTimeout(r, 0));
  return { answer, settling, signal: () => seen };
}

test("F38-6: a late reconciliation 401 after A → B expires nothing and restores nothing", async () => {
  const h = harness();
  const { answer, settling, signal } = await reconcilingA(h);
  // The account lifecycle cleans A up, then B is signed in.
  clearStrategyAccount(h.client as never, "acct-a");
  assert.equal(signal()?.aborted, true);
  h.session.scope = "acct-b";
  answer.reject(new ContributorError("unauthorized", 401));
  const outcome = await settling;
  assert.equal(outcome.status, "busy");
  assert.deepEqual(h.session.expired, [], "B stays signed in");
  assert.equal(h.store.get(contributorWorkKey("acct-a")), undefined);
  assert.equal(h.store.get(contributorWorkKey("acct-b")), undefined);
  assert.deepEqual(h.invalidated, []);
});

test("F38-6: a late reconciliation 401 after A → B → A never expires A's new session", async () => {
  const h = harness();
  const { answer, settling } = await reconcilingA(h);
  clearStrategyAccount(h.client as never, "acct-a");
  h.session.scope = "acct-b";
  h.session.scope = "acct-a";
  answer.reject(new ContributorError("unauthorized", 401));
  const outcome = await settling;
  assert.equal(outcome.status, "busy");
  assert.deepEqual(h.session.expired, [], "the new A session is untouched");
  assert.equal(
    h.store.get(contributorWorkKey("acct-a")),
    undefined,
    "the old attempt is not restored into the new session",
  );
});

test("F38-6: a late reconciliation 401 after a newer claim took the slot expires nothing", async () => {
  const h = harness();
  const { answer, settling } = await reconcilingA(h);
  // Same account, but the slot now belongs to another workflow.
  const other = newStrategyCommandId();
  h.store.set(contributorWorkKey("acct-a"), {
    phase: "preparing",
    intent: intentFor("submit", other),
    controller: new AbortController(),
  });
  answer.reject(new ContributorError("unauthorized", 401));
  assert.equal((await settling).status, "busy");
  assert.deepEqual(h.session.expired, []);
  assert.equal(
    h.store.get(contributorWorkKey("acct-a"))?.intent,
    intentFor("submit", other),
  );
});

test("F38-6: a 401 that belongs to the current reconciliation still expires the session", async () => {
  const h = harness();
  const { answer, settling } = await reconcilingA(h);
  answer.reject(new ContributorError("unauthorized", 401));
  const outcome = await settling;
  assert.equal(outcome.status, "failed");
  assert.deepEqual(h.session.expired, ["acct-a"]);
  // A transport failure in scope keeps the attempt for a later check.
  const h2 = harness();
  const second = await reconcilingA(h2);
  second.answer.reject(new TypeError("Failed to fetch"));
  assert.equal((await second.settling).status, "failed");
  assert.deepEqual(h2.session.expired, []);
  assert.equal(h2.store.get(contributorWorkKey("acct-a"))?.phase, "uncertain");
});

test("F38-6: retry and reconcile do nothing for an account that is no longer in scope", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const intent = intentFor("submit", a);
  await h.commandsFor("acct-a").run(intent, prepared(submit(a)));
  h.session.scope = "acct-b";
  const posts = h.posts.length;
  const retried = await h.commandsFor("acct-a").retry(intent);
  assert.equal(retried.status, "not-sent");
  assert.equal(
    (await h.commandsFor("acct-a").reconcile(intent)).status,
    "none",
  );
  assert.equal(h.posts.length, posts, "nothing is posted");
  assert.deepEqual(h.session.expired, []);
});

/* ------------------------------------------------------------ F38-8 */

test("F38-8: a posted command finishes for its account after its screen is gone", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const op = revise(a, "left");
  const answer = deferred<Receipt>();
  h.net.post = async () => answer.promise;
  const sent = h
    .commandsFor("acct-a")
    .run(intentFor("revise", a), prepared(op));
  await new Promise((r) => setTimeout(r, 0));
  h.session.screen = false;
  answer.resolve(receiptFor(op, JSON.parse(h.posts[0].raw).commandId, 2));
  assert.equal((await sent).status, "ok");
  assert.equal(
    h.store.get(contributorWorkKey("acct-a")),
    null,
    "the slot is released",
  );
  // A new screen of the same account can start other work.
  h.session.screen = true;
  h.net.post = async (_account, command) =>
    receiptFor(command.operation, command.commandId, 2);
  const b = newStrategyCommandId();
  assert.equal(
    (
      await h
        .commandsFor("acct-a")
        .run(intentFor("revise", b), prepared(revise(b, "next")))
    ).status,
    "ok",
  );
});

test("F38-8: a transport failure after the screen is gone leaves the exact attempt uncertain", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const intent = intentFor("revise", a);
  const answer = deferred<Receipt>();
  h.net.post = async () => answer.promise;
  const sent = h
    .commandsFor("acct-a")
    .run(intent, prepared(revise(a, "dropped")));
  await new Promise((r) => setTimeout(r, 0));
  h.session.screen = false;
  answer.reject(new TypeError("Failed to fetch"));
  assert.equal((await sent).status, "uncertain");
  const work = h.store.get(contributorWorkKey("acct-a"));
  assert.equal(work?.phase, "uncertain");
  assert.equal(work?.controller, undefined, "no longer sending");
  // Back on the screen: the retry replays the same bytes.
  h.session.screen = true;
  h.net.post = async (_account, command) =>
    receiptFor(command.operation, command.commandId, 2);
  assert.equal((await h.commandsFor("acct-a").retry(intent)).status, "ok");
  assert.equal(h.posts[0].raw, h.posts[1].raw);
});

test("F38-8: a reconciliation whose screen is gone never leaves the slot settling", async () => {
  for (const ending of ["read", "transport"] as const) {
    const h = harness();
    const a = newStrategyCommandId();
    const op = submit(a) as Extract<Operation, { kind: "submit" }>;
    const intent = intentFor("submit", a);
    await h.commandsFor("acct-a").run(intent, prepared(op));
    const answer = deferred<ProposalState>();
    h.net.read = async () => answer.promise;
    const settling = h.commandsFor("acct-a").reconcile(intent);
    await new Promise((r) => setTimeout(r, 0));
    h.session.screen = false;
    if (ending === "read")
      answer.resolve({
        alias: op.alias,
        content: op.content,
        revision: 1,
        snapshotVersion: 3,
        state: "active",
      });
    else answer.reject(new TypeError("Failed to fetch"));
    const outcome = await settling;
    const work = h.store.get(contributorWorkKey("acct-a"));
    if (ending === "read") {
      assert.equal(outcome.status, "reconciled");
      assert.equal(work, null);
    } else {
      assert.equal(outcome.status, "failed");
      assert.equal(work?.phase, "uncertain");
      assert.equal(!!work?.settling, false);
    }
  }
});

test("F38-8: leaving a screen does not move session ownership: a current 401 still expires, old work still cannot", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  h.net.post = async () => {
    await new Promise((r) => setTimeout(r, 5));
    throw new ContributorError("unauthorized", 401);
  };
  const sent = h
    .commandsFor("acct-a")
    .run(intentFor("submit", a), prepared(submit(a)));
  await new Promise((r) => setTimeout(r, 0));
  h.session.screen = false;
  await sent;
  assert.deepEqual(h.session.expired, ["acct-a"]);
  // The same after A → B → A with the account cleanup in between: nothing.
  const h2 = harness();
  const answer = deferred<Receipt>();
  h2.net.post = async () => answer.promise;
  const late = h2
    .commandsFor("acct-a")
    .run(intentFor("submit", a), prepared(submit(a)));
  await new Promise((r) => setTimeout(r, 0));
  h2.session.screen = false;
  clearStrategyAccount(h2.client as never, "acct-a");
  h2.session.scope = "acct-b";
  h2.session.scope = "acct-a";
  answer.reject(new ContributorError("unauthorized", 401));
  await late;
  assert.deepEqual(h2.session.expired, []);
  assert.equal(h2.store.get(contributorWorkKey("acct-a")), undefined);
});

test("F38-8: a workflow still preparing stops when its screen is abandoned", async () => {
  const h = harness();
  const a = newStrategyCommandId();
  const intent = intentFor("submit", a);
  const gen = deferred<{ generation: string; operation: Operation }>();
  const commands = h.commandsFor("acct-a");
  const run = commands.run(intent, () => gen.promise);
  await new Promise((r) => setTimeout(r, 0));
  commands.abandon(intent);
  h.session.screen = false;
  gen.resolve({ generation, operation: submit(a) });
  assert.equal((await run).status, "not-sent");
  assert.equal(h.posts.length, 0);
  assert.equal(h.store.get(contributorWorkKey("acct-a")), null);
});
