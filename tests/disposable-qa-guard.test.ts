import assert from "node:assert/strict";
import test from "node:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertAttestation,
  assertDisposableAttestation,
  authorizedQaProjectId,
  deniedEndpoints,
  disposableMarker,
  disposableTarget,
  evaluateDisposableTarget,
  evaluateTarget,
  expectedMarker,
  harnesses,
  originalProjectId,
  type Harness,
} from "../scripts/disposable-qa/guard.ts";
import {
  adaptation,
  assertBaselineCheckout,
  assertBaselineHead,
  baselineCommit,
  baselineLastMigration,
  writeAdaptedCopy,
} from "../scripts/historical-p2/guard.ts";

const compute = "ep-soft-surf-av64dzp6";
// Another session's disposable branch in the same project (P6's, at the time).
const sibling = "ep-jolly-star-av000000";
const target = (endpoint: string, harness: Harness = "strategy-p4") => ({
  EDENFORGE_QA_PROJECT_ID: authorizedQaProjectId,
  [harnesses[harness]]: endpoint,
  EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:pw@${endpoint}.c-11.us-east-1.aws.neon.tech/edenforge_test`,
  EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:pw@${endpoint}-pooler.c-11.us-east-1.aws.neon.tech/edenforge_test`,
});
const good = target(compute);
const served = {
  project: authorizedQaProjectId,
  endpoint: compute,
  marker: expectedMarker(compute, "strategy-p4"),
};

test("a disposable QA branch prepared for this harness is accepted", () => {
  assert.equal(evaluateTarget(good, "strategy-p4").compute, compute);
  assert.doesNotThrow(() => assertAttestation(served, good, "strategy-p4"));
  // The proxy number is infrastructure, not identity.
  const other = Object.fromEntries(
    Object.entries(good).map(([k, v]) => [k, v?.replace("c-11", "c-15")]),
  );
  assert.doesNotThrow(() => evaluateTarget(other, "strategy-p4"));
  assert.equal(
    expectedMarker(compute, "historical-p2"),
    `edenforge-qa-disposable:rapid-dream-09531232:${compute}:historical-p2`,
  );
});

test("a missing project identity is refused", () => {
  const missing: Record<string, string | undefined> = { ...good };
  delete missing.EDENFORGE_QA_PROJECT_ID;
  assert.throws(
    () => evaluateTarget(missing, "strategy-p4"),
    /EDENFORGE_QA_PROJECT_ID is missing/,
  );
  assert.throws(
    () => assertAttestation({ ...served, project: null }, good, "strategy-p4"),
    /did not report/,
  );
});

test("another syntactically valid project is refused, by the operator and by the server", () => {
  const other = "other-project-12345678";
  assert.throws(
    () =>
      evaluateTarget(
        { ...good, EDENFORGE_QA_PROJECT_ID: other },
        "strategy-p4",
      ),
    /not the authorized EdenForge-QA project/,
  );
  assert.throws(
    () => assertAttestation({ ...served, project: other }, good, "strategy-p4"),
    /not the authorized EdenForge-QA project/,
  );
});

test("the original project and every persistent endpoint are refused", () => {
  assert.throws(
    () =>
      evaluateTarget(
        { ...good, EDENFORGE_QA_PROJECT_ID: originalProjectId },
        "strategy-p4",
      ),
    /original EdenForge project/,
  );
  assert.throws(
    () =>
      assertAttestation(
        { ...served, project: originalProjectId },
        good,
        "strategy-p4",
      ),
    /original EdenForge project/,
  );
  // Includes EdenForge-QA's own persistent main branch.
  assert.ok(
    (deniedEndpoints as readonly string[]).includes("ep-steep-frog-av0ysqlu"),
  );
  for (const endpoint of deniedEndpoints) {
    assert.throws(
      () => evaluateTarget(target(endpoint), "strategy-p4"),
      /persistent EdenForge compute/,
    );
    assert.throws(
      () =>
        assertAttestation(
          {
            project: authorizedQaProjectId,
            endpoint,
            marker: expectedMarker(endpoint, "strategy-p4"),
          },
          target(endpoint),
          "strategy-p4",
        ),
      /persistent EdenForge compute/,
    );
  }
});

test("a missing or mismatched disposable marker is refused", () => {
  assert.throws(
    () => assertAttestation({ ...served, marker: null }, good, "strategy-p4"),
    /carries no disposable marker/,
  );
  const wrong = [
    "s1b-disposable-lab:rapid-dream-09531232", // another harness family's marker
    expectedMarker(compute, "strategy-p3"), // the right branch, another harness
    `edenforge-qa-disposable:other-project-12345678:${compute}:strategy-p4`,
  ];
  for (const marker of wrong)
    assert.throws(
      () => assertAttestation({ ...served, marker }, good, "strategy-p4"),
      /was not prepared for this harness on this endpoint/,
    );
});

test("another session's endpoint is refused", () => {
  // The operator names our compute, but the server answers for another branch.
  assert.throws(
    () =>
      assertAttestation(
        {
          ...served,
          endpoint: sibling,
          marker: expectedMarker(sibling, "strategy-p4"),
        },
        good,
        "strategy-p4",
      ),
    /not the declared compute/,
  );
  // The operator names the sibling's compute: its root database was prepared by
  // that session, for its own work, so it carries no marker for this harness.
  assert.throws(
    () =>
      assertAttestation(
        { project: authorizedQaProjectId, endpoint: sibling, marker: null },
        target(sibling),
        "strategy-p4",
      ),
    /carries no disposable marker/,
  );
  // Or a marker that names the sibling's endpoint is presented for ours.
  assert.throws(
    () =>
      assertAttestation(
        { ...served, marker: expectedMarker(sibling, "strategy-p4") },
        good,
        "strategy-p4",
      ),
    /was not prepared for this harness on this endpoint/,
  );
});

test("a mistyped or wrongly aimed target is refused before connecting", () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ EDENFORGE_P4_DISPOSABLE_COMPUTE: "not-an-endpoint" }, /endpoint id/],
    [
      {
        EDENFORGE_TEST_MIGRATION_DATABASE_URL: `postgresql://neondb_owner:pw@${sibling}.c-11.us-east-1.aws.neon.tech/edenforge_test`,
      },
      /does not match/,
    ],
    [
      {
        EDENFORGE_TEST_DATABASE_URL: `postgresql://edenforge_runtime:pw@${sibling}-pooler.c-11.us-east-1.aws.neon.tech/edenforge_test`,
      },
      /pooled twin/,
    ],
    [
      {
        EDENFORGE_TEST_MIGRATION_DATABASE_URL:
          good.EDENFORGE_TEST_MIGRATION_DATABASE_URL.replace(
            "edenforge_test",
            "neondb",
          ),
      },
      /edenforge_test/,
    ],
    [
      {
        EDENFORGE_TEST_DATABASE_URL: good.EDENFORGE_TEST_DATABASE_URL.replace(
          "edenforge_runtime",
          "neondb_owner",
        ),
      },
      /edenforge_runtime/,
    ],
  ];
  for (const [patch, expected] of cases)
    assert.throws(
      () => evaluateTarget({ ...good, ...patch }, "strategy-p4"),
      expected,
    );
});

test("the historical launcher requires the exact baseline commit and schema", (t) => {
  assert.doesNotThrow(() => assertBaselineHead(baselineCommit));
  // The S1b tag is schema-equivalent but a different commit, and is refused.
  assert.throws(
    () => assertBaselineHead("9758f7f85ae52343211cf12e9665098ce2554c43"),
    /not accepted/,
  );
  const root = mkdtempSync(join(tmpdir(), "edenforge-baseline-"));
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
});

test("the adapted copy never overwrites or removes an existing file", (t) => {
  const root = mkdtempSync(join(tmpdir(), "edenforge-adapt-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "tests"), { recursive: true });
  writeFileSync(
    join(root, adaptation.file),
    "assert.match(host, /^ep-[a-z0-9-]+\\.c-15\\.us-east-1\\.aws\\.neon\\.tech$/);\n",
  );
  const written = writeAdaptedCopy(root);
  assert.match(readFileSync(written, "utf8"), /\\\.c-\[0-9\]\+\\\.us-east-1/);
  assert.doesNotMatch(readFileSync(written, "utf8"), /c-15/);
  // The pinned file is untouched.
  assert.match(readFileSync(join(root, adaptation.file), "utf8"), /c-15/);

  // A pre-existing file at the copy's path is refused and left exactly as it was.
  const existing = "// someone else's file\n";
  writeFileSync(written, existing);
  assert.throws(() => writeAdaptedCopy(root), /already exists/);
  assert.ok(existsSync(written));
  assert.equal(readFileSync(written, "utf8"), existing);

  // A baseline without the literal is refused rather than silently copied.
  rmSync(written);
  writeFileSync(join(root, adaptation.file), "// no proxy literal\n");
  assert.throws(() => writeAdaptedCopy(root), /no longer contains/);
  assert.ok(!existsSync(written));
});

test("the strategy-p6 harness has its own compute variable and its own marker", () => {
  const p6 = target(compute, "strategy-p6");
  assert.equal(harnesses["strategy-p6"], "EDENFORGE_P6_DISPOSABLE_COMPUTE");
  assert.equal(evaluateTarget(p6, "strategy-p6").compute, compute);
  const served6 = { ...served, marker: expectedMarker(compute, "strategy-p6") };
  assert.doesNotThrow(() => assertAttestation(served6, p6, "strategy-p6"));
  // A branch prepared for another harness is not prepared for this one.
  for (const other of ["strategy-p3", "strategy-p4", "historical-p2"] as const)
    assert.throws(
      () =>
        assertAttestation(
          { ...served, marker: expectedMarker(compute, other) },
          p6,
          "strategy-p6",
        ),
      /was not prepared for this harness on this endpoint/,
      other,
    );
  // The compute variable of another harness does not stand in for it.
  assert.throws(
    () => evaluateTarget(target(compute, "strategy-p4"), "strategy-p6"),
    /EDENFORGE_P6_DISPOSABLE_COMPUTE is not an endpoint id/,
  );
  for (const endpoint of deniedEndpoints)
    assert.throws(
      () => evaluateTarget(target(endpoint, "strategy-p6"), "strategy-p6"),
      /persistent EdenForge compute/,
      endpoint,
    );
});

const throwaway = {
  EDENFORGE_TEST_TARGET: disposableTarget,
  EDENFORGE_TEST_MIGRATION_DATABASE_URL:
    "postgresql://neondb_owner:pw@db.local-test.neon.tech:5432/edenforge_test",
  EDENFORGE_TEST_DATABASE_URL:
    "postgresql://edenforge_runtime:pw@db-pooler.local-test.neon.tech:5432/edenforge_test",
};

test("the disposable PostgreSQL mode accepts only its own placeholder target", () => {
  assert.doesNotThrow(() => evaluateDisposableTarget(throwaway));
  // A real Neon target, Production included, declared in this mode is refused before connecting.
  for (const endpoint of [...deniedEndpoints, compute])
    assert.throws(
      () =>
        evaluateDisposableTarget({
          ...target(endpoint),
          EDENFORGE_TEST_TARGET: disposableTarget,
        }),
      /not the local placeholders|QA project/,
      endpoint,
    );
  for (const wrong of [
    { EDENFORGE_TEST_TARGET: undefined },
    { EDENFORGE_TEST_TARGET: "disposable" },
    { EDENFORGE_QA_PROJECT_ID: authorizedQaProjectId },
    {
      EDENFORGE_TEST_MIGRATION_DATABASE_URL:
        throwaway.EDENFORGE_TEST_MIGRATION_DATABASE_URL.replace(
          "local-test",
          "local-tests",
        ),
    },
    { EDENFORGE_TEST_DATABASE_URL: good.EDENFORGE_TEST_DATABASE_URL },
    {
      EDENFORGE_TEST_DATABASE_URL:
        throwaway.EDENFORGE_TEST_DATABASE_URL.replace(":5432", ":5433"),
    },
    {
      EDENFORGE_TEST_DATABASE_URL:
        throwaway.EDENFORGE_TEST_DATABASE_URL.replace(
          "edenforge_runtime",
          "neondb_owner",
        ),
    },
    {
      EDENFORGE_TEST_DATABASE_URL:
        throwaway.EDENFORGE_TEST_DATABASE_URL.replace(
          "/edenforge_test",
          "/neondb",
        ),
    },
  ])
    assert.throws(
      () => evaluateDisposableTarget({ ...throwaway, ...wrong }),
      /refuses this target/,
    );
  // The QA checks are untouched by the new mode: a placeholder is no QA target.
  assert.throws(
    () => evaluateTarget(throwaway, "strategy-p4"),
    /refuses this target/,
  );
});

test("the disposable mode refuses a Neon server and an unmarked database", () => {
  const plain = { project: null, endpoint: null, marker: disposableMarker };
  assert.doesNotThrow(() => assertDisposableAttestation(plain));
  for (const reported of [
    { ...plain, project: originalProjectId },
    { ...plain, project: authorizedQaProjectId },
    { ...plain, endpoint: compute },
    { ...plain, marker: null },
    { ...plain, marker: served.marker },
  ])
    assert.throws(
      () => assertDisposableAttestation(reported),
      /refuses this target/,
    );
});
