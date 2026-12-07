import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import {
  shareCommandDeadline,
  shareCommandExpiration,
  shareCommandWindowMs,
  teamShareCommandSchema,
} from "../src/features/team-sharing/commands.ts";
import {
  canonicalJson,
  cloudReview,
  deriveTeamShareToken,
  parseKeyring,
  requestHash,
  teamShareTokenDigest,
  verifyCloudReview,
} from "../src/server/team-sharing/crypto.ts";

const uuid7 = (ms: number) => {
  const h = ms.toString(16).padStart(12, "0");
  return h.slice(0, 8) + "-" + h.slice(8) + "-7" + randomUUID().slice(15);
};
const now = Date.now(),
  command = uuid7(now),
  generation = randomUUID(),
  team = randomUUID();
const key1 = randomBytes(32).toString("base64url"),
  key2 = randomBytes(32).toString("base64url");
const ring = parseKeyring(
  JSON.stringify({ current: 2, keys: { "1": key1, "2": key2 } }),
);
const projection = {
  version: 1 as const,
  name: "Synthetic",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })) as [
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
  ],
  sidekicks: { main: null, sub: null },
};

test("token derivation binds owner, generation and command; rotation fails closed", () => {
  const token = deriveTeamShareToken(ring, 1, "account-a", generation, command);
  assert.equal(token.length, 32);
  assert.equal(
    deriveTeamShareToken(ring, 1, "account-a", generation, command),
    token,
  );
  assert.notEqual(
    deriveTeamShareToken(ring, 2, "account-a", generation, command),
    token,
  );
  assert.notEqual(
    deriveTeamShareToken(ring, 1, "account-b", generation, command),
    token,
  );
  assert.notEqual(
    deriveTeamShareToken(ring, 1, "account-a", randomUUID(), command),
    token,
  );
  assert.equal(teamShareTokenDigest(token).length, 64);
  assert.throws(() => teamShareTokenDigest(token + "!"));
  const rotated = parseKeyring(
    JSON.stringify({ current: 2, keys: { "2": key2 } }),
  );
  assert.throws(
    () => deriveTeamShareToken(rotated, 1, "account-a", generation, command),
    /key-unavailable/,
  );
  assert.throws(() =>
    parseKeyring(JSON.stringify({ current: 1, keys: { "1": "short" } })),
  );
});

test("review binds exact public projection, account, generation, revision and expiry", () => {
  const review = cloudReview(
    ring,
    "account-a",
    generation,
    team,
    1,
    projection,
    "30",
  );
  assert.equal(
    verifyCloudReview(
      ring,
      review,
      "account-a",
      generation,
      team,
      1,
      projection,
      "30",
    ),
    true,
  );
  assert.equal(
    verifyCloudReview(
      ring,
      review,
      "account-b",
      generation,
      team,
      1,
      projection,
      "30",
    ),
    false,
  );
  assert.equal(
    verifyCloudReview(
      ring,
      review,
      "account-a",
      generation,
      team,
      2,
      projection,
      "30",
    ),
    false,
  );
  assert.equal(
    verifyCloudReview(
      ring,
      review,
      "account-a",
      generation,
      team,
      1,
      { ...projection, name: "Changed" },
      "30",
    ),
    false,
  );
  assert.equal(
    verifyCloudReview(
      ring,
      review,
      "account-a",
      generation,
      team,
      1,
      projection,
      "7",
    ),
    false,
  );
});

test("canonical hash and admission use complete request and database time", () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), canonicalJson({ a: 1, b: 2 }));
  assert.notEqual(requestHash({ a: 1 }), requestHash({ a: 2 }));
  assert.equal(
    shareCommandDeadline(command, now).getTime(),
    now + shareCommandWindowMs,
  );
  assert.equal(shareCommandExpiration(command), now + shareCommandWindowMs);
  assert.equal(shareCommandExpiration(uuid7(0)), shareCommandWindowMs);
  assert.throws(() => shareCommandExpiration(randomUUID()));
  assert.throws(
    () => shareCommandDeadline(command, now + shareCommandWindowMs),
    /outside-window/,
  );
  assert.throws(
    () => shareCommandDeadline(uuid7(now + 60_001), now),
    /outside-window/,
  );
  assert.equal(
    teamShareCommandSchema.safeParse({
      generation,
      commandId: command,
      operation: {
        kind: "create-guest",
        projection,
        expiration: "30",
        token: "client-controlled",
      },
    }).success,
    false,
  );
});
