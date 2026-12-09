/**
 * Runs the historical P2 audit against its pinned baseline checkout.
 *
 * The audit calls `edenforge.strategy_submit_proposal` directly as the runtime,
 * and migration 0015 revoked that privilege. It is only meaningful against the
 * schema P2 shipped and must never be migrated with the current journal.
 *
 * The launcher refuses unless the checkout is exactly the baseline commit and
 * the target is a disposable EdenForge-QA branch prepared for this harness,
 * then runs the suite with the baseline as its working directory, so its
 * journal, application code and database verifier are the ones P2 shipped.
 *
 *   pnpm test:historical-p2
 *
 * Setup is documented in docs/strategy-requests-p2-rehearsal.md.
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { verifyDisposableQaTarget } from "../disposable-qa/attest.ts";
import { harnesses } from "../disposable-qa/guard.ts";
import {
  adaptation,
  assertBaselineCheckout,
  assertBaselineHead,
  baselineCommit,
  writeAdaptedCopy,
} from "./guard.ts";

const baseline = process.env.EDENFORGE_P2_BASELINE_CHECKOUT;
if (!baseline)
  throw new Error(
    "Set EDENFORGE_P2_BASELINE_CHECKOUT to a worktree at " + baselineCommit,
  );

assertBaselineCheckout(baseline);
assertBaselineHead(
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: baseline,
    encoding: "utf8",
  }).trim(),
);
// Tracked files must be untouched; the adapted copy is untracked.
execFileSync("git", ["diff", "--quiet", "HEAD"], { cwd: baseline });

await verifyDisposableQaTarget(process.env, "historical-p2");

const adapted = writeAdaptedCopy(baseline);
console.log(
  `Historical P2 audit: baseline ${baselineCommit}, compute ${process.env[harnesses["historical-p2"]]}.`,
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
  // Only ever the file writeAdaptedCopy created: it refuses to reuse a path.
  rmSync(adapted, { force: true });
}
