/**
 * Safety guard of the historical P2 launcher. It has no dependency on the
 * application or on a database, so it can be unit tested on its own.
 *
 * The historical P2 audit calls `edenforge.strategy_submit_proposal` directly
 * as the runtime. Migration 0015 revoked that privilege, so the audit can only
 * ever hold against the schema P2 shipped. Running it from the current checkout
 * would migrate its databases with the current journal and fail for a reason
 * that says nothing about P2, which is exactly what happened on `main`.
 *
 * The guard therefore refuses before anything connects unless:
 *
 *  1. the target is not the original EdenForge project or one of its persistent
 *     computes — a deny list, because matching a hostname to an operator's
 *     string only proves the two strings agree;
 *  2. the server itself reports the declared QA project and endpoint
 *     (`neon.project_id`, `neon.endpoint_id`), so the operator cannot point the
 *     run somewhere else by editing one variable;
 *  3. the checkout under test is the pinned P2 baseline, judged by its journal
 *     and the bytes of its last migration rather than by a branch name.
 *
 * These are the S1b guard's principles, narrowed to this one audit.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The original EdenForge project: never a target of this launcher. */
export const originalProjectId = "icy-silence-96249265";

/**
 * Persistent endpoints that must never be rehearsed against. The first two are
 * the original project's Production and Development; the third is its retired
 * S1b compute, kept here so a stale environment file cannot resurrect it.
 */
export const deniedEndpoints = [
  "ep-winter-silence-bbjm78g3", // production
  "ep-round-water-bbcg0p0g", // development
  "ep-frosty-haze-bbzs6l71", // retired S1b compute of the original project
] as const;

export const rootDatabase = "edenforge_test";

/**
 * The pinned baseline. `ae4b76ff…` is the accepted P2 release commit; it agrees
 * byte for byte with the existing `s1b-p2-baseline` tag on `drizzle/`, on the
 * P2 suite and on the database verifier, so either checkout satisfies this
 * guard. What is actually checked is the schema, not the commit name.
 */
export const baselineCommit = "ae4b76ffed977ae8a88545555ca303d070465498";
export const baselineLastMigration = "0013_strategy_requests_foundation";
export const baselineMigrationSha256 =
  "17f37d9965eb3626be268e3a2e3715dd9915af67c6b7ed672c020a0af8cd8678";

export type Env = Record<string, string | undefined>;

/** Everything that can be judged from the environment alone. */
export function evaluateGuardConfig(env: Env) {
  const compute = env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "";
  const qaProject = env.EDENFORGE_QA_PROJECT_ID ?? "";
  const owner = new URL(
    env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtime = new URL(env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank");
  const refuse = (why: string): never => {
    throw new Error(`The historical P2 launcher refuses this target: ${why}`);
  };
  if (!/^ep-[a-z0-9-]+$/.test(compute))
    refuse("EDENFORGE_P2_DISPOSABLE_COMPUTE is not an endpoint id");
  if ((deniedEndpoints as readonly string[]).includes(compute))
    refuse("the endpoint belongs to the original EdenForge project");
  if (!/^[a-z]+-[a-z]+-[0-9]{8}$/.test(qaProject))
    refuse("EDENFORGE_QA_PROJECT_ID must name the EdenForge-QA project");
  if (qaProject === originalProjectId)
    refuse("the project is the original EdenForge project");
  if (owner.hostname.split(".")[0] !== compute)
    refuse("the owner host does not match EDENFORGE_P2_DISPOSABLE_COMPUTE");
  if (runtime.hostname.replace("-pooler.", ".") !== owner.hostname)
    refuse("the runtime host is not the pooled twin of the owner host");
  // The proxy identifier is not pinned: it is an infrastructure detail that
  // differs between projects, and isolation is established by the checks above
  // and by the server's own attestation, never by a hostname alone.
  if (
    !/^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(
      owner.hostname,
    )
  )
    refuse("the owner host is not a Neon endpoint host");
  if (owner.pathname !== "/" + rootDatabase)
    refuse(`the owner URL does not point at ${rootDatabase}`);
  if (runtime.pathname !== owner.pathname)
    refuse("the runtime URL points at another database");
  if (decodeURIComponent(runtime.username) !== "edenforge_runtime")
    refuse("the runtime user is not edenforge_runtime");
  return { compute, qaProject, owner, runtime };
}

export type Attestation = { project: string | null; endpoint: string | null };

/** What the server itself must say, judged against the operator's values. */
export function assertAttestation(a: Attestation, env: Env) {
  const compute = env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "";
  const qaProject = env.EDENFORGE_QA_PROJECT_ID ?? "";
  const refuse = (why: string): never => {
    throw new Error(`The historical P2 attestation failed: ${why}`);
  };
  if (a.project === originalProjectId)
    refuse("the server reports the original EdenForge project");
  if (a.endpoint && (deniedEndpoints as readonly string[]).includes(a.endpoint))
    refuse("the server reports a persistent EdenForge endpoint");
  if (!a.project || !a.endpoint)
    refuse("the server did not report its project and endpoint");
  if (a.project !== qaProject)
    refuse("the server's project is not the declared QA project");
  if (a.endpoint !== compute)
    refuse("the server's endpoint is not the declared compute");
}

/**
 * Refuse any checkout that is not the P2 baseline, by its schema rather than by
 * its name. This runs before a connection is opened, so a current-release
 * checkout can never migrate a database on this launcher's behalf.
 */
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
