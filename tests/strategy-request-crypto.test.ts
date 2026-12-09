import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  requestReview,
  verifyRequestReview,
} from "../src/server/strategy-requests/crypto.ts";

test("a request review binds the exact snapshot, its recovery generation and its reviewed key version", () => {
  const v1 = randomBytes(32).toString("base64url");
  const v2 = randomBytes(32).toString("base64url");
  const original = parseKeyring(
    JSON.stringify({ current: 1, keys: { 1: v1 } }),
  );
  const rotated = parseKeyring(
    JSON.stringify({ current: 2, keys: { 1: v1, 2: v2 } }),
  );
  const missing = parseKeyring(JSON.stringify({ current: 2, keys: { 2: v2 } }));
  const owner = "synthetic-review";
  const generation = randomUUID();
  const id = randomUUID();
  const expiry = "2030-01-01T00:00:00.000Z";
  const disclosure = { stellar: false, rarity: false, points: false };
  const snapshot = { version: 1, disclosure, forms: [] };
  const review = requestReview(
    original,
    generation,
    owner,
    id,
    0,
    disclosure,
    snapshot,
    expiry,
  );
  assert.equal(
    verifyRequestReview(
      rotated,
      review,
      generation,
      owner,
      id,
      0,
      disclosure,
      snapshot,
      expiry,
    ),
    true,
  );
  assert.equal(
    verifyRequestReview(
      missing,
      review,
      generation,
      owner,
      id,
      0,
      disclosure,
      snapshot,
      expiry,
    ),
    false,
  );
  assert.equal(
    verifyRequestReview(
      rotated,
      review,
      generation,
      owner,
      id,
      1,
      disclosure,
      snapshot,
      expiry,
    ),
    false,
  );
  assert.equal(
    verifyRequestReview(
      rotated,
      review,
      generation,
      "other",
      id,
      0,
      disclosure,
      snapshot,
      expiry,
    ),
    false,
  );
  assert.equal(
    verifyRequestReview(
      rotated,
      review,
      generation,
      owner,
      id,
      0,
      disclosure,
      { ...snapshot, forms: ["aldo"] },
      expiry,
    ),
    false,
  );
  // A review made before a restoration cannot be used after one, however the
  // client labels it.
  assert.equal(
    verifyRequestReview(
      rotated,
      review,
      randomUUID(),
      owner,
      id,
      0,
      disclosure,
      snapshot,
      expiry,
    ),
    false,
  );
});
