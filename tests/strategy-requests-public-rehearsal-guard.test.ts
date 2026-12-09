import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  authorizedQaProjectId,
  deniedEndpoints,
  originalProjectId,
} from "../scripts/disposable-qa/guard.ts";

const script = "tests/browser/run-strategy-public-rehearsal.ts";

test("the P6 rehearsal uses the shared guard and keeps no parallel target check", () => {
  const source = readFileSync(script, "utf8");
  assert.match(
    source,
    /verifyDisposableQaTarget\(process\.env, "strategy-p6"\)/,
  );
  assert.match(source, /evaluateTarget\(process\.env, "strategy-p6"\)/);
  // The guard runs before the first database is opened, and nothing re-implements it here.
  assert.ok(
    source.indexOf("verifyDisposableQaTarget(process.env") <
      source.indexOf('openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL")'),
  );
  assert.ok(
    !/neon\.project_id|neon\.endpoint_id|persistent\s*=|labProject|originalProject/.test(
      source,
    ),
  );
  assert.ok(!/EDENFORGE_P6_PROJECT\b/.test(source));
});

test("the rehearsal refuses a bad target before it opens any connection", () => {
  const env = (endpoint: string, project: string) => ({
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    EDENFORGE_QA_PROJECT_ID: project,
    EDENFORGE_P6_DISPOSABLE_COMPUTE: endpoint,
    // Unreachable on purpose: a refusal that needed the network would hang or fail differently.
    EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:pw@${endpoint}.c-11.us-east-1.aws.neon.tech/edenforge_test`,
    EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:pw@${endpoint}-pooler.c-11.us-east-1.aws.neon.tech/edenforge_test`,
  });
  const cases: [string, string, RegExp][] = [
    [deniedEndpoints[0], authorizedQaProjectId, /persistent EdenForge compute/],
    [deniedEndpoints[3], authorizedQaProjectId, /persistent EdenForge compute/],
    ["ep-soft-surf-av64dzp6", originalProjectId, /original EdenForge project/],
    [
      "ep-soft-surf-av64dzp6",
      "long-union-30560157",
      /not the authorized EdenForge-QA project/,
    ],
  ];
  for (const [endpoint, project, why] of cases) {
    const run = spawnSync(
      process.execPath,
      ["--conditions=react-server", script],
      {
        env: env(endpoint, project) as unknown as NodeJS.ProcessEnv,
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    assert.notEqual(run.status, 0, `${endpoint} / ${project}`);
    assert.match(run.stderr, /strategy-p6 harness refuses this target/);
    assert.match(run.stderr, why);
  }
});
