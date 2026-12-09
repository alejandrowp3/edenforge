/**
 * Runs the historical P2 audit against its pinned baseline checkout.
 *
 * Why this exists: the audit calls `edenforge.strategy_submit_proposal`
 * directly as the runtime, and migration 0015 revoked that privilege. The audit
 * is therefore only meaningful against the schema P2 shipped, and it must not
 * be migrated with the current release journal. This launcher makes that
 * explicit instead of leaving a suite on `main` that cannot pass.
 *
 * It refuses unless the checkout is the baseline and the target is a verified
 * disposable EdenForge-QA endpoint, then runs the suite with the baseline
 * checkout as its working directory, so its journal, its application code and
 * its database verifier are the ones P2 shipped.
 *
 *   pnpm test:historical-p2
 *
 * Required environment (see docs/strategy-requests-p2-rehearsal.md):
 *   EDENFORGE_P2_BASELINE_CHECKOUT   worktree at the baseline commit
 *   EDENFORGE_QA_PROJECT_ID          the EdenForge-QA project id
 *   EDENFORGE_P2_DISPOSABLE_COMPUTE  the disposable branch's compute id
 *   EDENFORGE_TEST_MIGRATION_DATABASE_URL / EDENFORGE_TEST_DATABASE_URL
 *   EDENFORGE_P2_BRIDGE_CHECKOUT / EDENFORGE_P2_R20_CHECKOUT
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Pool } from "@neondatabase/serverless";
import {
  assertAttestation,
  assertBaselineCheckout,
  baselineCommit,
  evaluateGuardConfig,
} from "./guard.ts";

/**
 * The one adaptation the baseline needs to run outside the retired project.
 *
 * Provenance: at `ae4b76ff…` the suite pins the literal proxy host `c-15`,
 * which existed only in `icy-silence-96249265`. That project reached its
 * storage quota and its disposable branch is gone, so the literal now rejects
 * every host EdenForge-QA can offer. The replacement accepts any proxy number
 * and nothing else: the assertions beside it — the compute must equal
 * EDENFORGE_P2_DISPOSABLE_COMPUTE, and the runtime host must be the pooled twin
 * — are untouched, and this launcher's guard has already established isolation
 * before the suite runs. The pinned file is never modified; the adapted copy is
 * written beside it and removed afterwards.
 */
const adaptation = {
  from: "\\.c-15\\.us-east-1",
  to: "\\.c-[0-9]+\\.us-east-1",
  file: "tests/strategy-requests-p2.integration.ts",
  copy: "tests/strategy-requests-p2.historical.integration.ts",
};

const baseline = process.env.EDENFORGE_P2_BASELINE_CHECKOUT;
if (!baseline)
  throw new Error(
    "Set EDENFORGE_P2_BASELINE_CHECKOUT to a worktree at " + baselineCommit,
  );

assertBaselineCheckout(baseline);

const head = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: baseline,
  encoding: "utf8",
}).trim();
if (head !== baselineCommit)
  throw new Error(
    `The baseline checkout is at ${head}, not ${baselineCommit}. ` +
      "Its schema matched, but the audit records an exact provenance.",
  );
// Tracked files must be untouched; the adapted copy below is untracked.
execFileSync("git", ["diff", "--quiet", "HEAD"], { cwd: baseline });

const config = evaluateGuardConfig(process.env);

const pool = new Pool({ connectionString: config.owner.href });
try {
  const { rows } = await pool.query(
    "select current_setting('neon.project_id', true) as project, " +
      "current_setting('neon.endpoint_id', true) as endpoint",
  );
  assertAttestation(
    { project: rows[0]?.project ?? null, endpoint: rows[0]?.endpoint ?? null },
    process.env,
  );
} finally {
  await pool.end();
}

const source = readFileSync(join(baseline, adaptation.file), "utf8");
if (!source.includes(adaptation.from))
  throw new Error(
    `The baseline no longer contains ${adaptation.from}; review the adaptation in this launcher.`,
  );
const adapted = join(baseline, adaptation.copy);
writeFileSync(
  adapted,
  source.replace(adaptation.from, () => adaptation.to),
);

console.log(
  `Historical P2 audit: baseline ${head}, project ${config.qaProject}, compute ${config.compute}.`,
);
try {
  execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--test",
      "--test-timeout=1200000",
      adaptation.copy,
    ],
    { cwd: baseline, stdio: "inherit", env: process.env },
  );
} finally {
  rmSync(adapted, { force: true });
}
