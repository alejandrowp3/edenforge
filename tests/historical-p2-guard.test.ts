import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertAttestation,
  assertBaselineCheckout,
  baselineCommit,
  baselineLastMigration,
  deniedEndpoints,
  evaluateGuardConfig,
  originalProjectId,
} from "../scripts/historical-p2/guard.ts";

const compute = "ep-soft-surf-av64dzp6";
const host = `${compute}.c-11.us-east-1.aws.neon.tech`;
const pooled = `${compute}-pooler.c-11.us-east-1.aws.neon.tech`;
const good = {
  EDENFORGE_QA_PROJECT_ID: "rapid-dream-09531232",
  EDENFORGE_P2_DISPOSABLE_COMPUTE: compute,
  EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:pw@${host}/edenforge_test`,
  EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:pw@${pooled}/edenforge_test`,
};

test("the guard accepts a verified disposable QA target", () => {
  const config = evaluateGuardConfig(good);
  assert.equal(config.compute, compute);
  assert.equal(config.qaProject, "rapid-dream-09531232");
  // A different proxy number is infrastructure, not a safety property.
  assert.doesNotThrow(() =>
    evaluateGuardConfig({
      ...good,
      EDENFORGE_TEST_MIGRATION_DATABASE_URL:
        good.EDENFORGE_TEST_MIGRATION_DATABASE_URL.replace("c-11", "c-15"),
      EDENFORGE_TEST_DATABASE_URL: good.EDENFORGE_TEST_DATABASE_URL.replace(
        "c-11",
        "c-15",
      ),
    }),
  );
});

test("the guard refuses the original project and its persistent computes", () => {
  for (const endpoint of deniedEndpoints) {
    const denied = {
      ...good,
      EDENFORGE_P2_DISPOSABLE_COMPUTE: endpoint,
      EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:pw@${endpoint}.c-2.us-east-1.aws.neon.tech/edenforge_test`,
      EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:pw@${endpoint}-pooler.c-2.us-east-1.aws.neon.tech/edenforge_test`,
    };
    assert.throws(() => evaluateGuardConfig(denied), /original EdenForge/);
  }
  assert.throws(
    () =>
      evaluateGuardConfig({
        ...good,
        EDENFORGE_QA_PROJECT_ID: originalProjectId,
      }),
    /original EdenForge project/,
  );
});

test("the guard refuses a mismatched, mistyped or wrongly aimed target", () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ EDENFORGE_P2_DISPOSABLE_COMPUTE: "not-an-endpoint" }, /endpoint id/],
    [{ EDENFORGE_QA_PROJECT_ID: "whatever" }, /EdenForge-QA project/],
    [
      {
        EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:pw@ep-other-host-av000000.c-11.us-east-1.aws.neon.tech/edenforge_test`,
      },
      /does not match/,
    ],
    [
      {
        EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:pw@ep-other-host-av000000-pooler.c-11.us-east-1.aws.neon.tech/edenforge_test`,
      },
      /pooled twin/,
    ],
    [
      {
        EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:pw@${host}/edenforge_other`,
      },
      /edenforge_test/,
    ],
    [
      {
        EDENFORGE_TEST_DATABASE_URL: `postgresql://neondb_owner:pw@${pooled}/edenforge_test`,
      },
      /edenforge_runtime/,
    ],
  ];
  for (const [patch, expected] of cases)
    assert.throws(() => evaluateGuardConfig({ ...good, ...patch }), expected);
});

test("the attestation only accepts what the server itself reports", () => {
  assert.doesNotThrow(() =>
    assertAttestation(
      { project: "rapid-dream-09531232", endpoint: compute },
      good,
    ),
  );
  const cases: [{ project: string | null; endpoint: string | null }, RegExp][] =
    [
      [{ project: originalProjectId, endpoint: compute }, /original EdenForge/],
      [
        { project: "rapid-dream-09531232", endpoint: deniedEndpoints[1] },
        /persistent EdenForge endpoint/,
      ],
      [{ project: null, endpoint: compute }, /did not report/],
      [{ project: "other-project-00000000", endpoint: compute }, /declared QA/],
      [
        { project: "rapid-dream-09531232", endpoint: "ep-somewhere-av999999" },
        /declared compute/,
      ],
    ];
  for (const [attestation, expected] of cases)
    assert.throws(() => assertAttestation(attestation, good), expected);
});

test("the guard refuses a checkout that is not the P2 baseline", (t) => {
  const root = mkdtempSync(join(tmpdir(), "edenforge-p2-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "drizzle/meta"), { recursive: true });
  assert.throws(() => assertBaselineCheckout(root), /no drizzle/);
  const journal = (last: string) =>
    writeFileSync(
      join(root, "drizzle/meta/_journal.json"),
      JSON.stringify({ entries: [{ tag: last }] }),
    );
  journal("0015_strategy_contributor_commands");
  assert.throws(() => assertBaselineCheckout(root), /last migration is 0015/);
  journal(baselineLastMigration);
  writeFileSync(
    join(root, `drizzle/${baselineLastMigration}.sql`),
    "-- not it",
  );
  assert.throws(
    () => assertBaselineCheckout(root),
    /differs from the baseline/,
  );
  assert.match(baselineCommit, /^[0-9a-f]{40}$/);
});
