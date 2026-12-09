/**
 * Safety guard of the S1b measurement harness. It has no dependency on the
 * application so it can be unit tested without a database.
 *
 * Matching a compute id supplied by the operator to a connection hostname only
 * proves the two strings agree. It does not prove that the endpoint is
 * disposable or that it belongs to the EdenForge-Lab project. The harness
 * therefore adds three independent checks before it creates, terminates or
 * drops anything:
 *
 *  1. a deny list of the original EdenForge project and its persistent
 *     endpoints (Production, Development and the retired S1b compute);
 *  2. a server-side attestation: the endpoint itself reports its project and
 *     endpoint ids (`neon.project_id`, `neon.endpoint_id`), they must equal the
 *     operator's explicit allow values, and the root database must carry the
 *     marker comment written when the lab was set up;
 *  3. destructive statements only touch databases the harness created, named
 *     `s1b_<label>_<hex>` and marked with a harness-ownership comment.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The original EdenForge project: never a measurement target. */
export const originalProjectId = "icy-silence-96249265";
/** Persistent endpoints of the original project, plus its retired S1b compute. */
export const deniedEndpoints = [
  "ep-winter-silence-bbjm78g3", // production
  "ep-round-water-bbcg0p0g", // development
  "ep-frosty-haze-bbzs6l71", // retired S1b compute of the original project
] as const;

export const labMarkerPrefix = "s1b-disposable-lab:";
export const harnessMarkerPrefix = "s1b-harness-owned:";
export const rootDatabase = "edenforge_test";

export type Env = Record<string, string | undefined>;

export function evaluateGuardConfig(env: Env) {
  const compute = env.EDENFORGE_S1B_COMPUTE ?? "";
  const labProject = env.EDENFORGE_S1B_LAB_PROJECT_ID ?? "";
  const owner = new URL(
    env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtime = new URL(env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank");
  const label = owner.hostname.split(".")[0];
  const refuse = (why: string): never => {
    throw new Error(`S1b refuses this target: ${why}`);
  };
  if (!/^ep-[a-z0-9-]+$/.test(compute))
    refuse("EDENFORGE_S1B_COMPUTE is not an endpoint id");
  if ((deniedEndpoints as readonly string[]).includes(compute))
    refuse("the endpoint belongs to the original EdenForge project");
  if (!/^[a-z]+-[a-z]+-[0-9]{8}$/.test(labProject))
    refuse("EDENFORGE_S1B_LAB_PROJECT_ID must name the EdenForge-Lab project");
  if (labProject === originalProjectId)
    refuse("the project is the original EdenForge project");
  if (label !== compute)
    refuse("the owner host does not match EDENFORGE_S1B_COMPUTE");
  if (runtime.hostname.replace("-pooler.", ".") !== owner.hostname)
    refuse("the runtime host is not the pooled twin of the owner host");
  if (!/\.c-[0-9]+\.us-east-1\.aws\.neon\.tech$/.test(owner.hostname))
    refuse("the host is not a us-east-1 Neon endpoint");
  if (decodeURIComponent(runtime.username) !== "edenforge_runtime")
    refuse("the runtime user is not edenforge_runtime");
  return { compute, labProject, owner, runtime };
}

export type Attestation = {
  project: string | null;
  endpoint: string | null;
  marker: string | null;
};

/** What the server itself must say about the endpoint, judged against the operator's values. */
export function assertAttestation(a: Attestation, env: Env) {
  const compute = env.EDENFORGE_S1B_COMPUTE ?? "";
  const labProject = env.EDENFORGE_S1B_LAB_PROJECT_ID ?? "";
  const refuse = (why: string): never => {
    throw new Error(`S1b attestation failed: ${why}`);
  };
  if (a.project === originalProjectId)
    refuse("the server reports the original EdenForge project");
  if (a.endpoint && (deniedEndpoints as readonly string[]).includes(a.endpoint))
    refuse("the server reports a persistent EdenForge endpoint");
  if (!a.project || !a.endpoint)
    refuse("the server did not report its project and endpoint");
  if (a.project !== labProject)
    refuse("the server's project is not the declared Lab project");
  if (a.endpoint !== compute)
    refuse("the server's endpoint is not the declared compute");
  if (a.marker !== labMarkerPrefix + labProject)
    refuse(
      `the root database lacks the lab marker comment "${labMarkerPrefix}${labProject}"`,
    );
}

/** Databases the harness may create, terminate backends of, or drop. */
export const harnessDatabaseName = /^s1b_[a-z0-9-]{1,32}_[0-9a-f]{4,12}$/;
export function assertHarnessDatabaseName(name: string) {
  if (!harnessDatabaseName.test(name) || name === rootDatabase)
    throw new Error(
      `S1b refuses to act on "${name}": not a harness-owned database name`,
    );
}
export function assertHarnessMarker(comment: string | null) {
  if (!comment || !comment.startsWith(harnessMarkerPrefix))
    throw new Error(
      "S1b refuses to drop a database without the harness ownership comment",
    );
}

/* ---------------------------------------------------- baseline compatibility */

export const baselineLastMigration = "0013_strategy_requests_foundation";
export const baselineMigrationSha256 =
  "17f37d9965eb3626be268e3a2e3715dd9915af67c6b7ed672c020a0af8cd8678";
export const baselineTag = "s1b-p2-baseline";

/**
 * S1b measured the P2 baseline. Later migrations change the surface under test
 * (0015 revokes direct runtime execution of the submission primitive), so the
 * harness refuses any checkout that is not the P2 code and schema. This runs
 * before any connection is opened.
 */
export function assertBaselineCompatible(repoRoot: string) {
  const fail = (why: string): never => {
    throw new Error(
      `S1b measures the P2 baseline, and this checkout is not it (${why}). ` +
        `Use the tag: git worktree add ../EdenForge-s1b-p2 ${baselineTag}`,
    );
  };
  const journal = JSON.parse(
    readFileSync(join(repoRoot, "drizzle/meta/_journal.json"), "utf8"),
  ) as { entries: { tag: string }[] };
  const last = journal.entries.at(-1)?.tag;
  if (last !== baselineLastMigration) fail(`last migration is ${last}`);
  const sha = createHash("sha256")
    .update(
      readFileSync(join(repoRoot, `drizzle/${baselineLastMigration}.sql`)),
    )
    .digest("hex");
  if (sha !== baselineMigrationSha256)
    fail("migration 0013 differs from the baseline");
}
