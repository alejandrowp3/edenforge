import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  requestReview,
  verifyRequestReview,
} from "../src/server/strategy-requests/crypto.ts";

test("a request review binds the exact snapshot and keeps its reviewed key version", () => {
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
  const id = randomUUID();
  const expiry = "2030-01-01T00:00:00.000Z";
  const disclosure = { stellar: false, rarity: false, points: false };
  const snapshot = { version: 1, disclosure, forms: [] };
  const review = requestReview(
    original,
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
      owner,
      id,
      0,
      disclosure,
      { ...snapshot, forms: ["aldo"] },
      expiry,
    ),
    false,
  );
});
