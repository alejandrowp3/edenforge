import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  classifyCheckpoint,
  initializeRecoveryCustody,
  latestCheckpoint,
  readRecoveryCustody,
  recordActivation,
  recordCheckpoint,
  type VerifiedCheckpoint,
} from "../src/server/db/recovery-custody.ts";
import { verifiedRelease } from "../src/server/db/release-provenance.ts";

const key = randomBytes(32);
const sha256 = () => randomBytes(32).toString("hex");
const sha1 = () => randomBytes(20).toString("hex");
const minute = 60_000;

async function custodyFile(source: string) {
  const directory = await mkdtemp(join(tmpdir(), "edenforge-custody-"));
  const file = join(directory, "custody");
  await initializeRecoveryCustody(file, source, key);
  return { directory, file };
}

const cut = (
  source: string,
  at: number,
  overrides: Partial<VerifiedCheckpoint> = {},
): VerifiedCheckpoint => ({
  cutAt: new Date(at).toISOString(),
  ledgerDigest: sha256(),
  backupDigest: sha256(),
  source,
  generation: randomUUID(),
  ...overrides,
});

test("checkpoint authority advances by authenticated cut order, never by registration order", async (t) => {
  const source = randomUUID();
  const { directory, file } = await custodyFile(source);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = Date.parse("2026-11-01T00:00:00.000Z");
  const older = cut(source, base);
  const newer = cut(source, base + 10 * minute);

  // 1. An authentic older pair that was never registered cannot become latest
  //    just by being verified after a newer one.
  await recordCheckpoint(file, key, newer);
  const afterOlder = await recordCheckpoint(file, key, older);
  assert.equal(latestCheckpoint(afterOlder)?.ledgerDigest, newer.ledgerDigest);
  assert.equal(classifyCheckpoint(afterOlder, older).standing, "older");
  assert.equal(classifyCheckpoint(afterOlder, newer).standing, "latest");

  // 3. Registering a known older pair again is idempotent and does not promote
  //    it: the record, including its verification stamps, is untouched.
  const repeated = await recordCheckpoint(file, key, older);
  assert.deepEqual(repeated, afterOlder);
  assert.equal(latestCheckpoint(repeated)?.ledgerDigest, newer.ledgerDigest);

  // A newer pair does advance the authority, and the previous latest becomes
  // an older cut rather than disappearing.
  const newest = cut(source, base + 20 * minute);
  const advanced = await recordCheckpoint(file, key, newest);
  assert.equal(latestCheckpoint(advanced)?.ledgerDigest, newest.ledgerDigest);
  assert.equal(classifyCheckpoint(advanced, newer).standing, "older");
  t.diagnostic(
    "An older pair verified after a newer one is recorded as older and never promoted",
  );
});

test("a pair outside the retained history cannot return as the latest checkpoint", async (t) => {
  const source = randomUUID();
  const { directory, file } = await custodyFile(source);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = Date.parse("2026-11-01T00:00:00.000Z");
  const first = cut(source, base);
  await recordCheckpoint(file, key, first);
  // 2. Fill the window past its 32-entry bound so the first pair is evicted.
  for (let index = 1; index <= 40; index++)
    await recordCheckpoint(file, key, cut(source, base + index * minute));
  const full = await readRecoveryCustody(file, key);
  assert.equal(full.checkpoints.length, 32);
  assert.equal(classifyCheckpoint(full, first).standing, "unknown");
  const newest = latestCheckpoint(full)!;

  // Recording it again neither promotes it nor smuggles it back into the
  // window: it is older than everything retained, so it stays unrecognised and
  // restoring it keeps failing closed.
  const returned = await recordCheckpoint(file, key, first);
  assert.equal(latestCheckpoint(returned)?.ledgerDigest, newest.ledgerDigest);
  assert.equal(classifyCheckpoint(returned, first).standing, "unknown");
  assert.equal(returned.checkpoints.length, 32);
  assert.deepEqual(returned.checkpoints, full.checkpoints);
  t.diagnostic(
    "An evicted pair cannot be re-registered as latest, and stays unrecognised",
  );
});

test("custody refuses foreign, mixed and ambiguous pairs, and a refusal changes nothing", async (t) => {
  const source = randomUUID();
  const { directory, file } = await custodyFile(source);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = Date.parse("2026-11-01T00:00:00.000Z");
  const known = cut(source, base);
  await recordCheckpoint(file, key, known);
  const before = await readRecoveryCustody(file, key);
  const raw = await readFile(file, "utf8");

  // 4. Another installation's cut cannot advance this custody record.
  await assert.rejects(
    recordCheckpoint(file, key, cut(randomUUID(), base + minute)),
    /another recovery lineage/,
  );
  // 5. The same ledger presented with a different backup is a mixed pair.
  await assert.rejects(
    recordCheckpoint(file, key, {
      ...known,
      backupDigest: sha256(),
    }),
    /already recorded with another pair/,
  );
  await assert.rejects(
    recordCheckpoint(file, key, {
      ...known,
      cutAt: new Date(base + minute).toISOString(),
    }),
    /already recorded with another pair/,
  );
  // A different pair claiming the same cut time cannot be ordered at all.
  await assert.rejects(
    recordCheckpoint(file, key, cut(source, base)),
    /ties with the latest verified checkpoint/,
  );
  // An unusable cut time fails closed rather than sorting as zero.
  await assert.rejects(
    recordCheckpoint(file, key, {
      ...cut(source, base + minute),
      cutAt: "not-a-time",
    }),
    /Invalid|unusable/,
  );
  // A ledger offered with a backup other than the verified one is refused at
  // classification, so restore cannot be talked into the wrong pair.
  assert.throws(
    () =>
      classifyCheckpoint(before, {
        ledgerDigest: known.ledgerDigest,
        backupDigest: sha256(),
      }),
    /names another backup/,
  );

  // 6. Every refusal above left the authoritative record exactly as it was.
  assert.deepEqual(await readRecoveryCustody(file, key), before);
  assert.equal(await readFile(file, "utf8"), raw);
  t.diagnostic(
    "Foreign, mixed, tied and unusable pairs are refused and leave custody byte for byte unchanged",
  );
});

test("concurrent custody updates cannot lose an activation or downgrade the latest checkpoint", async (t) => {
  const source = randomUUID();
  const { directory, file } = await custodyFile(source);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = Date.parse("2026-11-01T00:00:00.000Z");
  const provenance = {
    activationGeneration: randomUUID(),
    activationRelease: sha1(),
    activatedAt: new Date(base).toISOString(),
  };
  const newer = cut(source, base + 10 * minute);
  const older = cut(source, base + minute);

  // 7. Activation and two checkpoints race on one record. Without exclusion the
  //    last writer would discard the others; here every one of them survives
  //    and the high-water mark is the newest cut, not the last write.
  await Promise.all([
    recordActivation(file, source, key, provenance),
    recordCheckpoint(file, key, newer),
    recordCheckpoint(file, key, older),
  ]);
  const settled = await readRecoveryCustody(file, key);
  assert.equal(settled.activatedAt, provenance.activatedAt);
  assert.equal(settled.activationRelease, provenance.activationRelease);
  assert.equal(settled.checkpoints.length, 2);
  assert.equal(latestCheckpoint(settled)?.ledgerDigest, newer.ledgerDigest);

  // 12. An activation interrupted after the custody write retries safely, and a
  //     retry that carries different provenance is refused.
  assert.deepEqual(
    await recordActivation(file, source, key, provenance),
    settled,
  );
  await assert.rejects(
    recordActivation(file, source, key, {
      ...provenance,
      activationRelease: sha1(),
    }),
    /provenance differs/,
  );
  await assert.rejects(
    recordActivation(file, randomUUID(), key, provenance),
    /lineage differs/,
  );
  assert.deepEqual(await readRecoveryCustody(file, key), settled);
  t.diagnostic(
    "Three concurrent updates all land, and an interrupted activation is retried without downgrade",
  );
});

test("activation provenance refuses an unverified or mismatched release", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "edenforge-release-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8" }).trim();

  // 11. No checkout at all: the release cannot be established, so activation
  //     fails closed instead of trusting a declared value.
  assert.throws(
    () => verifiedRelease({ cwd: directory, declared: sha1() }),
    /needs a verified release/,
  );

  git("init", "--quiet");
  git("config", "user.email", "release@example.invalid");
  git("config", "user.name", "Release");
  await writeFile(join(directory, "release.txt"), "one");
  git("add", "release.txt");
  git("commit", "--quiet", "-m", "release");
  const head = git("rev-parse", "HEAD");

  assert.equal(verifiedRelease({ cwd: directory, declared: undefined }), head);
  assert.equal(verifiedRelease({ cwd: directory, declared: head }), head);
  assert.throws(
    () => verifiedRelease({ cwd: directory, declared: sha1() }),
    /does not match the checkout/,
  );

  // Uncommitted work is not part of any release.
  await writeFile(join(directory, "release.txt"), "two");
  assert.throws(
    () => verifiedRelease({ cwd: directory, declared: undefined }),
    /clean checkout/,
  );
  t.diagnostic(
    "A declared release may only confirm the checkout, and a dirty or absent checkout is refused",
  );
});
