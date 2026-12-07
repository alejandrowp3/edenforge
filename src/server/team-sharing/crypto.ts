import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  publicTeamSchema,
  type PublicTeam,
} from "../../features/team-sharing/projection.ts";
import { shareExpirySchema } from "../../features/team-sharing/commands.ts";

const accountId = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/);
const keyVersion = z.number().int().min(1).max(32767);
const encodedKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const keyringSchema = z.strictObject({
  current: keyVersion,
  keys: z.record(z.string().regex(/^[1-9][0-9]{0,4}$/), encodedKey),
});
export type Keyring = { current: number; keys: ReadonlyMap<number, Buffer> };

export function parseKeyring(raw: string): Keyring {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("team-share-keyring-invalid");
  }
  const result = keyringSchema.safeParse(parsed);
  if (!result.success) throw new Error("team-share-keyring-invalid");
  const keys = new Map<number, Buffer>();
  for (const [versionText, value] of Object.entries(result.data.keys)) {
    const version = keyVersion.parse(Number(versionText));
    const bytes = Buffer.from(value, "base64url");
    if (bytes.length !== 32 || bytes.toString("base64url") !== value)
      throw new Error("team-share-keyring-invalid");
    keys.set(version, bytes);
  }
  if (!keys.has(result.data.current))
    throw new Error("team-share-keyring-invalid");
  return { current: result.data.current, keys };
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value))
    return "[" + value.map(canonicalJson).join(",") + "]";
  if (typeof value === "object" && value !== null) {
    const obj = value as Record<string, unknown>;
    return (
      "{" +
      Object.keys(obj)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonicalJson(obj[key]))
        .join(",") +
      "}"
    );
  }
  throw new Error("team-share-noncanonical");
}
const digest = (key: Buffer, values: unknown[]) =>
  createHmac("sha256", key).update(canonicalJson(values)).digest();
const getKey = (ring: Keyring, version: number) => {
  const key = ring.keys.get(keyVersion.parse(version));
  if (!key) throw new Error("team-share-key-unavailable");
  return key;
};
export function requestHash(request: unknown): string {
  return createHash("sha256").update(canonicalJson(request)).digest("hex");
}
export function deriveTeamShareToken(
  ring: Keyring,
  version: number,
  owner: string,
  generation: string,
  commandId: string,
): string {
  return digest(getKey(ring, version), [
    "edenforge-team-share-token-v1",
    accountId.parse(owner),
    z.uuid().parse(generation),
    z.uuidv7().parse(commandId).toLowerCase(),
  ])
    .subarray(0, 24)
    .toString("base64url");
}
export function teamShareTokenDigest(token: string): string {
  if (!/^[A-Za-z0-9_-]{32}$/.test(token))
    throw new Error("team-share-token-invalid");
  return createHash("sha256").update(token).digest("hex");
}
export function cloudReview(
  ring: Keyring,
  owner: string,
  generation: string,
  teamId: string,
  revision: number,
  projection: PublicTeam,
  expiration: string,
): string {
  const version = ring.current;
  const mac = digest(getKey(ring, version), [
    "edenforge-team-share-review-v1",
    accountId.parse(owner),
    z.uuid().parse(generation),
    z.uuid().parse(teamId),
    z.number().int().positive().parse(revision),
    publicTeamSchema.parse(projection),
    shareExpirySchema.parse(expiration),
  ]);
  return version + "." + mac.toString("hex");
}
export function verifyCloudReview(
  ring: Keyring,
  review: string,
  owner: string,
  generation: string,
  teamId: string,
  revision: number,
  projection: PublicTeam,
  expiration: string,
): boolean {
  const match = /^([1-9][0-9]{0,4})\.([a-f0-9]{64})$/.exec(review);
  if (!match) return false;
  const version = Number(match[1]);
  const key = getKey(ring, version);
  const expected = digest(key, [
    "edenforge-team-share-review-v1",
    accountId.parse(owner),
    z.uuid().parse(generation),
    z.uuid().parse(teamId),
    z.number().int().positive().parse(revision),
    publicTeamSchema.parse(projection),
    shareExpirySchema.parse(expiration),
  ]);
  return timingSafeEqual(expected, Buffer.from(match[2], "hex"));
}
