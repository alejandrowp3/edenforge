/**
 * Baseline checks of the historical P2 launcher. Target protection is shared
 * with the other harnesses in `scripts/disposable-qa/`.
 *
 * The historical P2 audit calls `edenforge.strategy_submit_proposal` directly
 * as the runtime, and migration 0015 revoked that privilege. The audit only
 * holds against the schema P2 shipped, so the launcher runs it from a checkout
 * of the accepted P2 release and nothing else.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The exact baseline the launcher requires. The `s1b-p2-baseline` tag carries
 * the same migrations, suite and verifier, but it is a different commit and is
 * refused: the audit records one exact provenance.
 */
export const baselineCommit = "ae4b76ffed977ae8a88545555ca303d070465498";
export const baselineLastMigration = "0013_strategy_requests_foundation";
export const baselineMigrationSha256 =
  "17f37d9965eb3626be268e3a2e3715dd9915af67c6b7ed672c020a0af8cd8678";

/**
 * The one adaptation the baseline needs to run in EdenForge-QA.
 *
 * Provenance: at the baseline the suite pins the literal proxy host `c-15`,
 * which existed only in the original project. The replacement accepts any
 * proxy number and nothing else; the suite's own compute and pooler assertions
 * are untouched, and `verifyDisposableQaTarget` has already established
 * isolation. The pinned file is never modified.
 */
export const adaptation = {
  from: "\\.c-15\\.us-east-1",
  to: "\\.c-[0-9]+\\.us-east-1",
  file: "tests/strategy-requests-p2.integration.ts",
  copy: "tests/strategy-requests-p2.historical.integration.ts",
} as const;

/** Refuse any checkout whose schema is not the baseline's, before connecting. */
export function assertBaselineCheckout(repoRoot: string) {
  const fail = (why: string): never => {
    throw new Error(
      `The historical P2 audit runs against the P2 baseline, and this checkout is not it (${why}). ` +
        `Create one with: git worktree add --detach ../EdenForge-p2-baseline ${baselineCommit}`,
    );
  };
  let journal: { entries: { tag: string }[] };
  try {
    journal = JSON.parse(
      readFileSync(join(repoRoot, "drizzle/meta/_journal.json"), "utf8"),
    ) as { entries: { tag: string }[] };
  } catch {
    return fail("it has no drizzle/meta/_journal.json");
  }
  const last = journal.entries.at(-1)?.tag;
  if (last !== baselineLastMigration) fail(`its last migration is ${last}`);
  const sha = createHash("sha256")
    .update(
      readFileSync(join(repoRoot, `drizzle/${baselineLastMigration}.sql`)),
    )
    .digest("hex");
  if (sha !== baselineMigrationSha256)
    fail(`${baselineLastMigration}.sql differs from the baseline`);
}

/** The exact commit, not merely an equivalent schema. */
export function assertBaselineHead(head: string) {
  if (head !== baselineCommit)
    throw new Error(
      `The baseline checkout is at ${head}, not ${baselineCommit}. ` +
        "Equivalent commits such as the s1b-p2-baseline tag are not accepted.",
    );
}

/**
 * Write the adapted copy beside the pinned suite and return its path. It never
 * overwrites: an existing file at that path is refused, so the launcher can
 * only ever remove a file it created itself.
 */
export function writeAdaptedCopy(repoRoot: string) {
  const source = readFileSync(join(repoRoot, adaptation.file), "utf8");
  if (!source.includes(adaptation.from))
    throw new Error(
      `The baseline no longer contains ${adaptation.from}; review the adaptation.`,
    );
  const target = join(repoRoot, adaptation.copy);
  if (existsSync(target))
    throw new Error(
      `${adaptation.copy} already exists in the baseline checkout. ` +
        "The launcher refuses to overwrite or delete a file it did not create; remove it yourself if it is a leftover.",
    );
  // `wx` fails rather than overwrite if the file appears between the two calls.
  writeFileSync(
    target,
    source.replace(adaptation.from, () => adaptation.to),
    {
      flag: "wx",
    },
  );
  return target;
}
