import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { canonicalJson } from "../team-sharing/crypto.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * One verified backup and ledger pair.
 *
 * `cutAt` is the ledger's own `createdAt`, which lives inside the signed body,
 * so it is authenticated cut order rather than registration order. Recording a
 * pair later than another one therefore cannot make it newer than it is: an
 * authentic but forgotten older cut stays older however late it is verified
 * (F24-3a).
 */
const checkpoint = z.strictObject({
  cutAt: z.iso.datetime(),
  ledgerDigest: digest,
  backupDigest: digest,
  source: z.uuid(),
  generation: z.uuid(),
  verifiedAt: z.iso.datetime(),
});
export type RecoveryCheckpoint = z.infer<typeof checkpoint>;

/**
 * Keep enough history to recognise an older cut an operator may legitimately
 * reach for. An artifact older than the window is refused rather than guessed
 * at: recovery fails closed when it cannot establish a checkpoint's standing.
 *
 * The window bounds *recognition*, never authority: `latest` below is the
 * durable high-water mark, so a pair that has fallen out of the window cannot
 * come back as the newest one by being registered again.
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
  /** The durable high-water mark: the newest cut custody has ever verified. */
  latest: checkpoint.nullable(),
  checkpoints: z.array(checkpoint).max(checkpointHistory),
});
export type RecoveryCustody = z.infer<typeof payload>;

export type ActivationProvenance = {
  activatedAt: string;
  activationGeneration: string;
  activationRelease: string;
};

/** A pair that has already been verified, with its authenticated cut order. */
export type VerifiedCheckpoint = {
  ledgerDigest: string;
  backupDigest: string;
  cutAt: string;
  source: string;
  generation: string;
};

const mac = (record: RecoveryCustody, key: Buffer) =>
  createHmac("sha256", key)
    .update("edenforge-recovery-custody-v3:")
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

/**
 * Serialize every read-modify-write on one custody file.
 *
 * Custody is a local file an operator holds, so the smallest mechanism that
 * actually excludes a second writer is an exclusive create. Without it two
 * concurrent operations each read the same record and the later write silently
 * discards the earlier one, which could drop an activation or reinstate a
 * superseded checkpoint. A stale lock left by a killed process is reported
 * rather than broken into, so recovery fails closed.
 */
async function withCustodyLock<T>(file: string, run: () => Promise<T>) {
  const lock = file + ".lock";
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      await (await open(lock, "wx", 0o600)).close();
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() > deadline)
        throw new Error(
          `Another recovery custody update holds ${lock}; remove it only once no operation is running`,
        );
      await sleep(10);
    }
  }
  try {
    return await run();
  } finally {
    await unlink(lock).catch(() => {});
  }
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
      latest: null,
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
  return withCustodyLock(file, async () => {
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
  });
}

/** The newest cut custody has ever verified, from the durable high-water mark. */
export const latestCheckpoint = (custody: RecoveryCustody) => custody.latest;

export const findCheckpoint = (
  custody: RecoveryCustody,
  ledgerDigest: string,
) =>
  custody.checkpoints.find((entry) => entry.ledgerDigest === ledgerDigest) ??
  null;

const cutOrder = (value: string) => {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) throw new Error("Checkpoint cut time is unusable");
  return at;
};

/**
 * Advance the authoritative record, and only after the pair has been verified
 * by the caller.
 *
 * Three things can happen, decided by authenticated cut order and never by the
 * order operations happen to run in:
 *
 * - the pair is already known: nothing changes, so an interrupted run is safe
 *   to repeat and re-registering an older cut never promotes it;
 * - the pair is newer than the high-water mark: it becomes the latest;
 * - the pair is older: it is remembered, so an operator can authorize an
 *   older-cut restore, but the high-water mark stays where it is.
 *
 * A pair from another lineage, or one whose cut time ties with a different
 * pair, is refused outright: custody never guesses at relative recency.
 */
export async function recordCheckpoint(
  file: string,
  key: Buffer,
  pair: VerifiedCheckpoint,
) {
  return withCustodyLock(file, async () => {
    const current = await readRecoveryCustody(file, key);
    if (current.source !== pair.source)
      throw new Error("Checkpoint belongs to another recovery lineage");
    const at = cutOrder(pair.cutAt);
    const existing = findCheckpoint(current, pair.ledgerDigest);
    if (existing) {
      if (
        existing.backupDigest !== pair.backupDigest ||
        existing.cutAt !== pair.cutAt ||
        existing.generation !== pair.generation
      )
        throw new Error("Checkpoint ledger already recorded with another pair");
      return current;
    }
    const high = current.latest;
    if (high && at === cutOrder(high.cutAt))
      throw new Error(
        "Checkpoint cut time ties with the latest verified checkpoint; refusing to order them",
      );
    const entry = {
      cutAt: pair.cutAt,
      ledgerDigest: pair.ledgerDigest,
      backupDigest: pair.backupDigest,
      source: pair.source,
      generation: pair.generation,
      verifiedAt: new Date().toISOString(),
    };
    const checkpoints = [...current.checkpoints, entry]
      .sort(
        (a, b) =>
          cutOrder(a.cutAt) - cutOrder(b.cutAt) ||
          a.ledgerDigest.localeCompare(b.ledgerDigest),
      )
      .slice(-checkpointHistory);
    // The high-water mark only ever moves forward, so a pair that fell out of
    // the retained window cannot return as the latest by being recorded again.
    const latest = high && cutOrder(high.cutAt) > at ? high : entry;
    return replaceRecord(file, { ...current, latest, checkpoints }, key);
  });
}

/**
 * Where an artifact stands against the authoritative record.
 *
 * `unknown` is the fail-closed answer: either custody has never verified this
 * pair, or it is older than the retained window. It is never treated as latest.
 * Both digests are compared, so a ledger cannot be presented with a backup
 * other than the one it was verified against.
 */
export function classifyCheckpoint(
  custody: RecoveryCustody,
  pair: { ledgerDigest: string; backupDigest: string },
): { standing: "latest" | "older" | "unknown"; cutAt: string | null } {
  const latest = custody.latest;
  const found = findCheckpoint(custody, pair.ledgerDigest);
  if (!latest || !found) return { standing: "unknown", cutAt: null };
  if (found.backupDigest !== pair.backupDigest)
    throw new Error(
      "Recovery checkpoint names another backup for this ledger; refusing to restore",
    );
  return {
    standing:
      found.ledgerDigest === latest.ledgerDigest &&
      found.backupDigest === latest.backupDigest
        ? "latest"
        : "older",
    cutAt: found.cutAt,
  };
}
