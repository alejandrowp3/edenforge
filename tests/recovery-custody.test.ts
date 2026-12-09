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
  issueCut,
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

/** Issue a cut identity the way the capture workflow does, before a capture. */
async function issue(file: string, source: string) {
  const { identity } = await issueCut(file, key, {
    source,
    generation: randomUUID(),
  });
  return identity;
}

/** The artifacts a capture produces, whenever its operator gets around to it. */
const cut = (
  identity: Awaited<ReturnType<typeof issue>>,
  at: number,
  overrides: Partial<VerifiedCheckpoint> = {},
): VerifiedCheckpoint => ({
  sequence: identity.sequence,
  nonce: identity.nonce,
  cutAt: new Date(at).toISOString(),
  ledgerDigest: sha256(),
  backupDigest: sha256(),
  source: identity.source,
  generation: identity.generation,
  ...overrides,
});

test("checkpoint authority advances by capture order, never by export or registration order", async (t) => {
  const source = randomUUID();
  const { directory, file } = await custodyFile(source);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = Date.parse("2026-11-01T00:00:00.000Z");
  // Clone A is captured first; clone B is captured after it.
  const a = await issue(file, source);
  const b = await issue(file, source);

  // 1. B is exported and registered first. A's artifacts are then generated
  //    hours later, so they carry the newer generation time — and still lose,
  //    because order comes from the identity each capture carries.
  await recordCheckpoint(file, key, cut(b, base + 10 * minute));
  const older = cut(a, base + 60 * minute);
  const afterOlder = await recordCheckpoint(file, key, older);
  assert.equal(latestCheckpoint(afterOlder)?.sequence, b.sequence);
  assert.equal(classifyCheckpoint(afterOlder, older).standing, "older");

  // 3. Registering the known older pair again is idempotent and does not
  //    promote it: the record, verification stamps included, is untouched.
  assert.deepEqual(await recordCheckpoint(file, key, older), afterOlder);

  // A capture taken after the latest does advance the authority, and the
  // previous latest becomes an older cut rather than disappearing.
  const c = await issue(file, source);
  const newest = cut(c, base);
  const advanced = await recordCheckpoint(file, key, newest);
  assert.equal(latestCheckpoint(advanced)?.sequence, c.sequence);
  assert.equal(classifyCheckpoint(advanced, newest).standing, "latest");
  t.diagnostic(
    "An older capture exported after a newer one is recorded as older and never promoted",
  );
});

test("a capture outside the retained history cannot return as the latest checkpoint", async (t) => {
  const source = randomUUID();
  const { directory, file } = await custodyFile(source);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = Date.parse("2026-11-01T00:00:00.000Z");
  const first = cut(await issue(file, source), base);
  await recordCheckpoint(file, key, first);
  // 2. Fill the window past its 32-entry bound so the first pair is evicted.
  for (let index = 1; index <= 40; index++)
    await recordCheckpoint(
      file,
      key,
      cut(await issue(file, source), base + index * minute),
    );
  const full = await readRecoveryCustody(file, key);
  assert.equal(full.checkpoints.length, 32);
  assert.equal(classifyCheckpoint(full, first).standing, "unknown");
  const before = await readFile(file, "utf8");

  // Beyond the window custody can no longer place the capture at all, so it
  // fails closed instead of guessing: it is neither promoted nor smuggled back
  // into the window, and restoring it keeps failing closed.
  await assert.rejects(
    recordCheckpoint(file, key, first),
    /was not issued by the authoritative record/,
  );
  assert.equal(await readFile(file, "utf8"), before);
  assert.equal(classifyCheckpoint(full, first).standing, "unknown");
  t.diagnostic(
    "An evicted capture cannot be re-registered, and stays unrecognised",
  );
});

test("custody refuses foreign, mixed, re-exported and unissued captures, and a refusal changes nothing", async (t) => {
  const source = randomUUID();
  const { directory, file } = await custodyFile(source);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const base = Date.parse("2026-11-01T00:00:00.000Z");
  const identity = await issue(file, source);
  const known = cut(identity, base);
  await recordCheckpoint(file, key, known);
  const before = await readRecoveryCustody(file, key);

  // 4. Another installation's cut cannot advance this custody record.
  const foreign = randomUUID();
  await assert.rejects(
    recordCheckpoint(file, key, { ...known, source: foreign }),
    /another recovery lineage/,
  );
  await assert.rejects(
    issueCut(file, key, { source: foreign, generation: randomUUID() }),
    /another recovery lineage/,
  );
  // 5. The same ledger presented with a different backup is a mixed pair.
  await assert.rejects(
    recordCheckpoint(file, key, { ...known, backupDigest: sha256() }),
    /already recorded with another pair/,
  );
  await assert.rejects(
    recordCheckpoint(file, key, {
      ...known,
      cutAt: new Date(base + minute).toISOString(),
    }),
    /already recorded with another pair/,
  );
  // 6. Exporting the same capture a second time produces different artifacts
  //    with the same identity. They describe a capture already accounted for,
  //    so they are refused rather than ordered against it.
  await assert.rejects(
    recordCheckpoint(file, key, cut(identity, base + minute)),
    /already registered; re-exporting it cannot make it newer/,
  );
  // An identity custody never issued is refused, so a fabricated or replayed
  // stamp cannot buy an ordering.
  await assert.rejects(
    recordCheckpoint(file, key, {
      ...cut(identity, base + minute),
      sequence: identity.sequence + 5,
      nonce: randomUUID(),
    }),
    /was not issued by the authoritative record/,
  );
  // An unusable cut time fails closed rather than being stored.
  await assert.rejects(
    recordCheckpoint(file, key, {
      ...cut(await issue(file, source), base),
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

  // Every refusal above left the recorded checkpoints exactly as they were.
  const after = await readRecoveryCustody(file, key);
  assert.deepEqual(after.checkpoints, before.checkpoints);
  assert.deepEqual(after.latest, before.latest);
  t.diagnostic(
    "Foreign, mixed, re-exported and unissued captures are refused and leave the authority unchanged",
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
  const older = cut(await issue(file, source), base + minute);
  const newer = cut(await issue(file, source), base + 10 * minute);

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
