import assert from "node:assert/strict";
import test from "node:test";
import {
  newStrategyCommandId,
  previewResponseSchema,
  strategyCommandSchema,
  strategyCommandTime,
  strategyCommandWindowMs,
  strategyFailureCodes,
} from "../src/features/strategy-requests/api.ts";
import {
  canRetryCommand,
  classifyOutcome,
  createOperation,
  refreshOperation,
  retryDeadline,
  reviewAgainCodes,
} from "../src/features/strategy-requests/commands.ts";
import {
  strategyDetailKey,
  strategyOverviewKey,
  strategyPrivateKey,
  strategyWorkKey,
} from "../src/features/strategy-requests/keys.ts";
import {
  awakenedCount,
  daysLeft,
  defaultDuration,
  disclosureSummary,
  durationChoices,
  statusLine,
} from "../src/features/strategy-requests/format.ts";
import { requestDurationDays } from "../src/features/strategy-requests/limits.ts";

const generation = "0192f2a0-0000-7000-8000-000000000001";
const requestId = "0192f2a0-0000-7000-8000-0000000000aa";

const reviewed = previewResponseSchema.parse({
  generation,
  requestId,
  snapshot: {
    version: 1,
    disclosure: { stellar: true, rarity: false, points: false },
    forms: [
      { formId: "alma", awakened: true, rarity: null, points: null },
      { formId: "iphi", awakened: null, rarity: null, points: null },
    ],
  },
  snapshotVersion: 3,
  disclosure: { stellar: true, rarity: false, points: false },
  expiresAt: "2027-01-06T00:00:00.000Z",
  review: `3.${"a".repeat(64)}`,
  sourceRevision: 12,
});

test("only an answer from the server is definitive; anything else leaves a write uncertain", () => {
  // A refusal the server named: the identity is spent either way.
  for (const status of [400, 401, 403, 404, 409, 429])
    assert.equal(
      classifyOutcome({ status, code: "invalid-input" }).kind,
      "rejected",
      `${status} is an answer`,
    );
  // No answer at all, or one the server could not stand behind.
  assert.equal(classifyOutcome(null).kind, "uncertain");
  for (const status of [500, 502, 503, 504])
    assert.equal(
      classifyOutcome({ status, code: "unexpected" }).kind,
      "uncertain",
      `${status} proves nothing about the commit`,
    );
});

test("a review the server retired demands a new preview and is never resent", () => {
  for (const code of reviewAgainCodes) {
    const outcome = classifyOutcome({ status: 409, code });
    assert.equal(outcome.kind, "rejected");
    assert.ok(
      outcome.kind === "rejected" && outcome.review,
      `${code} must send the owner back to review`,
    );
  }
  // A plain refusal does not force a re-review, it is simply refused.
  const refused = classifyOutcome({ status: 400, code: "invalid-input" });
  assert.ok(refused.kind === "rejected" && !refused.review);
  // A stale review stays definitive even when it arrives with a 5xx status, so
  // it is never quietly retried with material the server has already retired.
  const stale = classifyOutcome({ status: 503, code: "stale-review" });
  assert.equal(stale.kind, "rejected");
});

test("every code the outcome layer names is a real transport or domain code", () => {
  for (const code of reviewAgainCodes)
    assert.ok(
      (strategyFailureCodes as readonly string[]).includes(code),
      `${code} is part of the shared contract`,
    );
});

test("a retry is offered only inside the command's own execution window", () => {
  const id = newStrategyCommandId();
  const issued = strategyCommandTime(id);
  // The deadline is derived from the command's UUIDv7 timestamp, never the
  // clock, so it matches interval '168 hours' in migrations 0013 and 0014.
  assert.equal(retryDeadline(id), issued + strategyCommandWindowMs);
  assert.equal(strategyCommandWindowMs, 168 * 60 * 60 * 1000);
  assert.ok(canRetryCommand(id, issued + 1_000));
  assert.ok(canRetryCommand(id, issued + strategyCommandWindowMs - 1));
  assert.ok(!canRetryCommand(id, issued + strategyCommandWindowMs));
  assert.ok(!canRetryCommand(id, issued + strategyCommandWindowMs + 60_000));
});

test("a command identity is a UUIDv7 and a fresh one is minted per submission", () => {
  const first = newStrategyCommandId();
  const second = newStrategyCommandId();
  assert.notEqual(first, second, "a new submission never reuses an identity");
  for (const id of [first, second])
    assert.doesNotThrow(() =>
      strategyCommandSchema.parse({
        generation,
        commandId: id,
        operation: { kind: "close", requestId, expectedRevision: 1 },
      }),
    );
});

test("confirming a create submits the reviewed snapshot, expiry and MAC unchanged", () => {
  const operation = createOperation(reviewed, {
    metadata: { title: "Crimson Sentinel", description: "Phase two wipes." },
    linkNamespace: "8f1d4a2e-0000-4000-8000-000000000001",
  });
  // The authenticated material is the server's own, byte for byte.
  assert.deepEqual(operation.snapshot, reviewed.snapshot);
  assert.equal(operation.review, reviewed.review);
  assert.equal(operation.expiresAt, reviewed.expiresAt);
  assert.deepEqual(operation.disclosure, reviewed.disclosure);
  assert.equal(operation.requestId, reviewed.requestId);
  // And the whole command still satisfies the shared transport schema.
  const command = strategyCommandSchema.parse({
    generation: reviewed.generation,
    commandId: newStrategyCommandId(),
    operation,
  });
  assert.equal(command.operation.kind, "create");
});

test("confirming a refresh republishes the reviewed version, not a recomputed one", () => {
  const operation = refreshOperation(reviewed, {
    expectedRevision: 4,
    expectedSnapshotVersion: 2,
  });
  assert.deepEqual(operation.snapshot, reviewed.snapshot);
  assert.equal(operation.review, reviewed.review);
  assert.equal(operation.expiresAt, reviewed.expiresAt);
  assert.deepEqual(operation.disclosure, reviewed.disclosure);
  assert.equal(operation.expectedSnapshotVersion, 2);
  assert.doesNotThrow(() =>
    strategyCommandSchema.parse({
      generation: reviewed.generation,
      commandId: newStrategyCommandId(),
      operation,
    }),
  );
});

test("private cache keys are account-scoped and never collide across accounts", () => {
  const a = "account-a";
  const b = "account-b";
  assert.notDeepEqual(strategyOverviewKey(a), strategyOverviewKey(b));
  assert.notDeepEqual(strategyDetailKey(a, "r1"), strategyDetailKey(b, "r1"));
  assert.notDeepEqual(strategyDetailKey(a, "r1"), strategyDetailKey(a, "r2"));
  assert.notDeepEqual(strategyWorkKey(a), strategyWorkKey(b));
  // Every private entry sits under its account's root, so clearing one account
  // removes all of its state and touches no other account.
  for (const key of [
    strategyOverviewKey(a),
    strategyDetailKey(a, "r1"),
    strategyWorkKey(a),
  ])
    assert.deepEqual(key.slice(0, 2), strategyPrivateKey(a));
  // A signed-out visitor has no account, so it can never land on an account's key.
  assert.notDeepEqual(strategyPrivateKey(""), strategyPrivateKey(a));
});

test("undisclosed values are summarised as unknown, never as absent or zero", () => {
  const summary = disclosureSummary(reviewed.snapshot);
  assert.match(summary, /2 forms/);
  assert.match(summary, /awakening shown/);
  assert.match(summary, /rarity unknown/);
  assert.match(summary, /points unknown/);
  assert.doesNotMatch(summary, /\bno\b|\b0\b/);
  // With awakening disclosed, only a recorded true is counted; null stays unknown.
  assert.equal(awakenedCount(reviewed.snapshot), 1);
  const hidden = {
    ...reviewed.snapshot,
    disclosure: { stellar: false, rarity: false, points: false },
    forms: reviewed.snapshot.forms.map((form) => ({ ...form, awakened: null })),
  };
  assert.equal(
    awakenedCount(hidden),
    null,
    "nothing is counted when awakening is not shared",
  );
});

test("the duration choices are the approved ones and default to 30 days", () => {
  assert.deepEqual(
    durationChoices.map((choice) => choice.value),
    [...requestDurationDays],
  );
  assert.equal(defaultDuration, 30);
  assert.ok(
    (requestDurationDays as readonly number[]).includes(defaultDuration),
  );
});

test("an expired request never reads as having days left", () => {
  const past = "2020-01-01T00:00:00.000Z";
  assert.equal(daysLeft(past), 0);
  assert.match(statusLine("expired", past), /^Ended /);
  assert.equal(statusLine("closed", past), "Closed");
  const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
  assert.match(statusLine("open", future), /days left$/);
  assert.equal(daysLeft(future), 3);
});
