import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { canonicalJson } from "../team-sharing/crypto.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);

/**
 * A cut identity, issued against the live source before a capture is taken.
 *
 * The sequence is custody's own counter and the nonce proves the issuance is
 * the one custody made. Both are written into the source's control row, so a
 * clone carries the identity of the moment it was captured, in its own data.
 */
const issuance = z.strictObject({
  sequence: z.number().int().positive(),
  nonce: z.uuid(),
  issuedAt: z.iso.datetime(),
  source: z.uuid(),
  generation: z.uuid(),
});
export type RecoveryIssuance = z.infer<typeof issuance>;

/**
 * One verified backup and ledger pair.
 *
 * Order comes from `sequence`, the identity issued at capture, never from when
 * the artifacts were generated or verified (F24-3a). Generating a backup and a
 * ledger from an old clone today therefore produces an old cut: the clone still
 * carries the sequence it was captured under, and the control row refuses to
 * take a newer one unless the source is open and the sequence moves forward.
 * `cutAt` is kept for the record, not for ordering.
 */
const checkpoint = z.strictObject({
  sequence: z.number().int().positive(),
  nonce: z.uuid(),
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
  /** The highest cut identity ever issued. It only moves forward. */
  cutSequence: z.number().int().nonnegative(),
  issued: z.array(issuance).max(checkpointHistory),
});
export type RecoveryCustody = z.infer<typeof payload>;

export type ActivationProvenance = {
  activatedAt: string;
  activationGeneration: string;
  activationRelease: string;
};

/** A pair that has already been verified, with the cut identity it carries. */
export type VerifiedCheckpoint = {
  sequence: number;
  nonce: string;
  ledgerDigest: string;
  backupDigest: string;
  cutAt: string;
  source: string;
  generation: string;
};

const mac = (record: RecoveryCustody, key: Buffer) =>
  createHmac("sha256", key)
    .update("edenforge-recovery-custody-v4:")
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
export async function withCustodyLock<T>(file: string, run: () => Promise<T>) {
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
      cutSequence: 0,
      issued: [],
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

/**
 * Issue the next cut identity.
 *
 * This is the first step of taking a cut: custody mints the identity, the
 * caller writes it into the live source's control row, and only then is the
 * capture taken. Issuing is the single place a cut's order is decided, so no
 * later operation on a copy can change it.
 */
export async function issueCut(
  file: string,
  key: Buffer,
  origin: { source: string; generation: string },
) {
  return withCustodyLock(file, async () => {
    const current = await readRecoveryCustody(file, key);
    if (current.source !== origin.source)
      throw new Error("Cut identity belongs to another recovery lineage");
    const identity = {
      sequence: current.cutSequence + 1,
      nonce: randomUUID(),
      issuedAt: new Date().toISOString(),
      source: origin.source,
      generation: origin.generation,
    };
    // The record advances first: a crash before the source is stamped leaves an
    // identity nothing claims, which is wasted but never ambiguous, while the
    // reverse order would leave a capture custody cannot recognise.
    const next = await replaceRecord(
      file,
      {
        ...current,
        cutSequence: identity.sequence,
        issued: [...current.issued, identity].slice(-checkpointHistory),
      },
      key,
    );
    return { identity, custody: next };
  });
}

/**
 * Advance the authoritative record, and only after the pair has been verified
 * by the caller.
 *
 * Order is the issued sequence, so what decides which cut is latest is when the
 * data was captured, not when the artifacts were produced or verified:
 *
 * - the pair is already known: nothing changes, so an interrupted run is safe
 *   to repeat and re-registering an older cut never promotes it;
 * - the pair was captured after the high-water mark: it becomes the latest;
 * - it was captured before: it is remembered, so an operator can authorize an
 *   older-cut restore, but the high-water mark stays where it is.
 *
 * A pair custody never issued, a second pair exported from a capture that is
 * already registered, and a pair from another lineage are all refused: custody
 * never guesses at relative recency.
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
    const existing = findCheckpoint(current, pair.ledgerDigest);
    if (existing) {
      if (
        existing.backupDigest !== pair.backupDigest ||
        existing.sequence !== pair.sequence ||
        existing.nonce !== pair.nonce ||
        existing.cutAt !== pair.cutAt ||
        existing.generation !== pair.generation
      )
        throw new Error("Checkpoint ledger already recorded with another pair");
      return current;
    }
    if (
      !current.issued.some(
        (entry) =>
          entry.sequence === pair.sequence &&
          entry.nonce === pair.nonce &&
          entry.source === pair.source,
      )
    )
      throw new Error(
        "This cut identity was not issued by the authoritative record",
      );
    if (current.checkpoints.some((entry) => entry.sequence === pair.sequence))
      throw new Error(
        "That capture is already registered; re-exporting it cannot make it newer",
      );
    const entry = {
      sequence: pair.sequence,
      nonce: pair.nonce,
      cutAt: pair.cutAt,
      ledgerDigest: pair.ledgerDigest,
      backupDigest: pair.backupDigest,
      source: pair.source,
      generation: pair.generation,
      verifiedAt: new Date().toISOString(),
    };
    const checkpoints = [...current.checkpoints, entry]
      .sort((a, b) => a.sequence - b.sequence)
      .slice(-checkpointHistory);
    // The high-water mark only ever moves forward, so a pair that fell out of
    // the retained window cannot return as the latest by being recorded again.
    const high = current.latest;
    const latest = high && high.sequence > entry.sequence ? high : entry;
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
