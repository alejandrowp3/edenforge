import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { canonicalJson, type Keyring } from "../team-sharing/crypto.ts";

export function deriveRequestToken(
  ring: Keyring,
  keyVersion: number,
  owner: string,
  requestId: string,
  linkGeneration: number,
  linkNamespace: string,
): string {
  const key = ring.keys.get(keyVersion);
  if (!key) throw new Error("strategy-request-key-unavailable");
  return createHmac("sha256", key)
    .update(
      canonicalJson([
        "edenforge-strategy-request-token-v1",
        owner,
        z.uuid().parse(requestId),
        z.number().int().positive().parse(linkGeneration),
        z.uuid().parse(linkNamespace),
      ]),
    )
    .digest()
    .subarray(0, 24)
    .toString("base64url");
}

export function requestTokenDigest(token: string): string {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token))
    throw new Error("strategy-request-token-invalid");
  return createHash("sha256").update(token).digest("hex");
}

export function requestReview(
  ring: Keyring,
  generation: string,
  owner: string,
  requestId: string,
  snapshotVersion: number,
  disclosure: { stellar: boolean; rarity: boolean; points: boolean },
  snapshot: unknown,
  expiresAt: string,
): string {
  const version = ring.current;
  return (
    version +
    "." +
    requestReviewMac(
      ring,
      version,
      generation,
      owner,
      requestId,
      snapshotVersion,
      disclosure,
      snapshot,
      expiresAt,
    ).toString("hex")
  );
}

function requestReviewMac(
  ring: Keyring,
  version: number,
  generation: string,
  owner: string,
  requestId: string,
  snapshotVersion: number,
  disclosure: unknown,
  snapshot: unknown,
  expiresAt: string,
) {
  const key = ring.keys.get(version);
  if (!key) throw new Error("strategy-request-key-unavailable");
  return createHmac("sha256", key)
    .update(
      canonicalJson([
        "edenforge-strategy-request-review-v2",
        generation,
        owner,
        z.uuid().parse(requestId),
        z.number().int().nonnegative().parse(snapshotVersion),
        disclosure,
        snapshot,
        z.iso.datetime().parse(expiresAt),
      ]),
    )
    .digest();
}

export function verifyRequestReview(
  ring: Keyring,
  review: string,
  generation: string,
  owner: string,
  requestId: string,
  snapshotVersion: number,
  disclosure: { stellar: boolean; rarity: boolean; points: boolean },
  snapshot: unknown,
  expiresAt: string,
): boolean {
  const match = /^([1-9][0-9]{0,4})\.([a-f0-9]{64})$/.exec(review);
  if (!match || !ring.keys.has(Number(match[1]))) return false;
  return timingSafeEqual(
    Buffer.from(match[2], "hex"),
    requestReviewMac(
      ring,
      Number(match[1]),
      generation,
      owner,
      requestId,
      snapshotVersion,
      disclosure,
      snapshot,
      expiresAt,
    ),
  );
}
