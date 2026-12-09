import { createHash, createHmac } from "node:crypto";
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
