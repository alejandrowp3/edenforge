import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { z } from "zod";
import { canonicalJson } from "../team-sharing/crypto.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * One verified backup and ledger pair. The ordinal is the custody file's own
 * counter, not anything the artifacts carry, so an artifact cannot claim to be
 * newer than it is: it is only as recent as the custody record says it is.
 */
const checkpoint = z.strictObject({
  ordinal: z.number().int().positive(),
  ledgerDigest: digest,
  backupDigest: digest,
  verifiedAt: z.iso.datetime(),
});
export type RecoveryCheckpoint = z.infer<typeof checkpoint>;

/**
 * Keep enough history to recognise an older cut an operator may legitimately
 * reach for. An artifact older than the window is refused rather than guessed
 * at: recovery fails closed when it cannot establish a checkpoint's standing.
 */
const checkpointHistory = 32;

/**
 * Activation provenance (§19.1). All four fields move together: an installation
 * is either pre-activation, with every one of them null, or activated, with the
 * source identity, the moment, the recovery generation that was current, and
 * the release the activation ran from.
 */
const payload = z.strictObject({
  source: z.uuid(),
  activatedAt: z.iso.datetime().nullable(),
  activationGeneration: z.uuid().nullable(),
  activationRelease: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .nullable(),
  checkpoints: z.array(checkpoint).max(checkpointHistory),
});
export type RecoveryCustody = z.infer<typeof payload>;

export type ActivationProvenance = {
  activatedAt: string;
  activationGeneration: string;
  activationRelease: string;
};

const mac = (record: RecoveryCustody, key: Buffer) =>
  createHmac("sha256", key)
    .update("edenforge-recovery-custody-v2:")
    .update(canonicalJson(record))
    .digest();

export async function readRecoveryCustody(
  file: string,
  key: Buffer,
): Promise<RecoveryCustody> {
  const envelope = z
    .strictObject({
      record: payload,
      signature: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .parse(JSON.parse(await readFile(file, "utf8")));
  if (
    !timingSafeEqual(
      Buffer.from(envelope.signature, "hex"),
      mac(envelope.record, key),
    )
  )
    throw new Error("Invalid recovery custody signature");
  return envelope.record;
}

async function createRecord(
  file: string,
  record: RecoveryCustody,
  key: Buffer,
) {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(
      JSON.stringify({ record, signature: mac(record, key).toString("hex") }),
    );
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Replace the record atomically, so a crash leaves the previous one intact. */
async function replaceRecord(file: string, next: RecoveryCustody, key: Buffer) {
  const temp = file + "." + randomUUID();
  try {
    await createRecord(temp, payload.parse(next), key);
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return readRecoveryCustody(file, key);
}

export async function initializeRecoveryCustody(
  file: string,
  source: string,
  key: Buffer,
) {
  await createRecord(
    file,
    payload.parse({
      source,
      activatedAt: null,
      activationGeneration: null,
      activationRelease: null,
      checkpoints: [],
    }),
    key,
  );
}

/** The external authority advances first. A crash between writes requires retry, never a downgrade. */
export async function recordActivation(
  file: string,
  source: string,
  key: Buffer,
  provenance: {
    activationGeneration: string;
    activationRelease: string;
    activatedAt?: string;
  },
) {
  const current = await readRecoveryCustody(file, key);
  if (current.source !== source)
    throw new Error("Recovery custody lineage differs");
  if (current.activatedAt) {
    // A retry after an interrupted activation must find the same provenance.
    if (
      current.activationGeneration !== provenance.activationGeneration ||
      current.activationRelease !== provenance.activationRelease
    )
      throw new Error("Recorded activation provenance differs");
    return current;
  }
  return replaceRecord(
    file,
    {
      ...current,
      activatedAt: provenance.activatedAt ?? new Date().toISOString(),
      activationGeneration: provenance.activationGeneration,
      activationRelease: provenance.activationRelease,
    },
    key,
  );
}

export const latestCheckpoint = (custody: RecoveryCustody) =>
  custody.checkpoints.reduce<RecoveryCheckpoint | null>(
    (latest, entry) =>
      !latest || entry.ordinal > latest.ordinal ? entry : latest,
    null,
  );

export const findCheckpoint = (
  custody: RecoveryCustody,
  ledgerDigest: string,
) =>
  custody.checkpoints.find((entry) => entry.ledgerDigest === ledgerDigest) ??
  null;

/**
 * Advance the authoritative record, and only after the pair has been verified
 * by the caller. Recording the same pair again is idempotent, so an interrupted
 * run is safe to repeat.
 */
export async function recordCheckpoint(
  file: string,
  key: Buffer,
  pair: { ledgerDigest: string; backupDigest: string },
) {
  const current = await readRecoveryCustody(file, key);
  const existing = findCheckpoint(current, pair.ledgerDigest);
  if (existing) {
    if (existing.backupDigest !== pair.backupDigest)
      throw new Error("Checkpoint ledger already recorded with another backup");
    return current;
  }
  const ordinal = (latestCheckpoint(current)?.ordinal ?? 0) + 1;
  const checkpoints = [
    ...current.checkpoints,
    {
      ordinal,
      ledgerDigest: pair.ledgerDigest,
      backupDigest: pair.backupDigest,
      verifiedAt: new Date().toISOString(),
    },
  ]
    .sort((a, b) => a.ordinal - b.ordinal)
    .slice(-checkpointHistory);
  return replaceRecord(file, { ...current, checkpoints }, key);
}

/**
 * Where an artifact stands against the authoritative record.
 *
 * `unknown` is the fail-closed answer: either custody has never verified this
 * pair, or it is older than the retained window. It is never treated as latest.
 */
export function classifyCheckpoint(
  custody: RecoveryCustody,
  ledgerDigest: string,
): { standing: "latest" | "older" | "unknown"; ordinal: number | null } {
  const latest = latestCheckpoint(custody);
  const found = findCheckpoint(custody, ledgerDigest);
  if (!latest || !found) return { standing: "unknown", ordinal: null };
  return {
    standing: found.ordinal === latest.ordinal ? "latest" : "older",
    ordinal: found.ordinal,
  };
}
