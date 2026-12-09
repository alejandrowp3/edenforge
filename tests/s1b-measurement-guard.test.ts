import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  assertAttestation,
  assertBaselineCompatible,
  assertHarnessDatabaseName,
  assertHarnessMarker,
  baselineTag,
  deniedEndpoints,
  evaluateGuardConfig,
  harnessMarkerPrefix,
  labMarkerPrefix,
  originalProjectId,
  type Env,
} from "../scripts/measurements/s1b/guard.ts";

// Pure checks: nothing here opens a connection.
const lab = "ep-lively-snow-avjqk2k5";
const labProject = "long-union-30560157";
const env = (over: Env = {}): Env => ({
  EDENFORGE_S1B_COMPUTE: lab,
  EDENFORGE_S1B_LAB_PROJECT_ID: labProject,
  EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://owner:x@${lab}.c-11.us-east-1.aws.neon.tech/edenforge_test`,
  EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:x@${lab}-pooler.c-11.us-east-1.aws.neon.tech/edenforge_test`,
  ...over,
});
const server = (over = {}) => ({
  project: labProject,
  endpoint: lab,
  marker: labMarkerPrefix + labProject,
  ...over,
});

test("a declared Lab endpoint with matching hosts is accepted", () => {
  const ok = evaluateGuardConfig(env());
  assert.equal(ok.compute, lab);
  assert.equal(ok.labProject, labProject);
});

test("every persistent endpoint of the original project is refused", () => {
  for (const endpoint of deniedEndpoints) {
    assert.throws(
      () =>
        evaluateGuardConfig(
          env({
            EDENFORGE_S1B_COMPUTE: endpoint,
            EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://owner:x@${endpoint}.c-15.us-east-1.aws.neon.tech/edenforge_test`,
            EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:x@${endpoint}-pooler.c-15.us-east-1.aws.neon.tech/edenforge_test`,
          }),
        ),
      /original EdenForge project/,
    );
  }
});

test("the original project cannot be declared as the Lab", () => {
  assert.throws(
    () =>
      evaluateGuardConfig(
        env({ EDENFORGE_S1B_LAB_PROJECT_ID: originalProjectId }),
      ),
    /original EdenForge project/,
  );
});

test("a missing or malformed Lab project, mismatched hosts and wrong users are refused", () => {
  assert.throws(
    () => evaluateGuardConfig(env({ EDENFORGE_S1B_LAB_PROJECT_ID: "" })),
    /Lab project/,
  );
  assert.throws(
    () => evaluateGuardConfig(env({ EDENFORGE_S1B_COMPUTE: "" })),
    /endpoint id/,
  );
  assert.throws(
    () =>
      evaluateGuardConfig(
        env({ EDENFORGE_S1B_COMPUTE: "ep-other-name-12345678" }),
      ),
    /does not match/,
  );
  assert.throws(
    () =>
      evaluateGuardConfig(
        env({
          EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:x@ep-other-name-12345678-pooler.c-11.us-east-1.aws.neon.tech/edenforge_test`,
        }),
      ),
    /pooled twin/,
  );
  assert.throws(
    () =>
      evaluateGuardConfig(
        env({
          EDENFORGE_TEST_DATABASE_URL: `postgresql://neondb_owner:x@${lab}-pooler.c-11.us-east-1.aws.neon.tech/edenforge_test`,
        }),
      ),
    /runtime user/,
  );
  assert.throws(
    () =>
      evaluateGuardConfig(
        env({
          EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://owner:x@${lab}.c-11.eu-west-2.aws.neon.tech/edenforge_test`,
          EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:x@${lab}-pooler.c-11.eu-west-2.aws.neon.tech/edenforge_test`,
        }),
      ),
    /us-east-1/,
  );
});

test("the server's own attestation is required and must agree with the operator", () => {
  assert.doesNotThrow(() => assertAttestation(server(), env()));
  assert.throws(
    () => assertAttestation(server({ project: originalProjectId }), env()),
    /original EdenForge project/,
  );
  assert.throws(
    () => assertAttestation(server({ endpoint: deniedEndpoints[0] }), env()),
    /persistent EdenForge endpoint/,
  );
  assert.throws(
    () => assertAttestation(server({ project: null }), env()),
    /did not report/,
  );
  assert.throws(
    () => assertAttestation(server({ endpoint: null }), env()),
    /did not report/,
  );
  assert.throws(
    () =>
      assertAttestation(server({ project: "other-project-12345678" }), env()),
    /declared Lab project/,
  );
  assert.throws(
    () =>
      assertAttestation(server({ endpoint: "ep-other-name-12345678" }), env()),
    /declared compute/,
  );
  assert.throws(
    () => assertAttestation(server({ marker: null }), env()),
    /lab marker/,
  );
  assert.throws(
    () =>
      assertAttestation(
        server({ marker: labMarkerPrefix + "other-project-12345678" }),
        env(),
      ),
    /lab marker/,
  );
});

test("only harness-owned database names are accepted", () => {
  for (const name of [
    "s1b_lat_ab12cd34",
    "s1b_con-smoke_0a1b2c3d",
    "s1b_ret-typical_ab12cd",
  ])
    assert.doesNotThrow(() => assertHarnessDatabaseName(name), name);
  for (const name of [
    "edenforge_test",
    "neondb",
    "postgres",
    "edenforge_preview",
    "s1b_x",
    "S1B_lat_ab12cd34",
    'a"; drop database neondb; --',
    "s1b_lat_ab12cd34; drop database neondb",
    "s1b__ab12cd34",
    "",
  ])
    assert.throws(() => assertHarnessDatabaseName(name), /harness-owned/, name);
});

test("a database is dropped only when it carries the harness ownership comment", () => {
  assert.doesNotThrow(() =>
    assertHarnessMarker(harnessMarkerPrefix + "ab12cd34"),
  );
  assert.throws(() => assertHarnessMarker(null), /ownership comment/);
  assert.throws(() => assertHarnessMarker(""), /ownership comment/);
  assert.throws(
    () => assertHarnessMarker("some other comment"),
    /ownership comment/,
  );
  assert.throws(
    () => assertHarnessMarker(labMarkerPrefix + labProject),
    /ownership comment/,
  );
});

function checkout(lastMigration: string, copy0013 = true) {
  const root = mkdtempSync(join(tmpdir(), "s1b-guard-"));
  mkdirSync(join(root, "drizzle/meta"), { recursive: true });
  const entries = [
    "0012_team_sharing_recovery_v3",
    "0013_strategy_requests_foundation",
  ];
  if (lastMigration !== entries[1]) entries.push(lastMigration);
  writeFileSync(
    join(root, "drizzle/meta/_journal.json"),
    JSON.stringify({ entries: entries.map((tag) => ({ tag })) }),
  );
  const file = "drizzle/0013_strategy_requests_foundation.sql";
  if (copy0013)
    copyFileSync(new URL(`../${file}`, import.meta.url), join(root, file));
  else writeFileSync(join(root, file), "-- changed");
  return root;
}

test("the harness runs only on the P2 baseline schema", () => {
  assert.doesNotThrow(() =>
    assertBaselineCompatible(checkout("0013_strategy_requests_foundation")),
  );
  assert.throws(
    () =>
      assertBaselineCompatible(checkout("0015_strategy_contributor_commands")),
    new RegExp(`${baselineTag}.*|0015`),
  );
  assert.throws(
    () =>
      assertBaselineCompatible(
        checkout("0013_strategy_requests_foundation", false),
      ),
    /differs from the baseline/,
  );
});
