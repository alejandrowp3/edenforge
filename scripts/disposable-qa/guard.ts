/**
 * Target protection shared by every harness that provisions databases in
 * EdenForge-QA. It is pure, so `tests/disposable-qa-guard.test.ts` covers every
 * refusal without a database; `attest.ts` adds the one read-only query.
 *
 * A hostname that matches the operator's compute id only proves that two
 * strings agree. A harness therefore refuses unless all of these hold:
 *
 *  1. the declared project is exactly the authorized EdenForge-QA project, and
 *     the compute is not one of the persistent endpoints listed below;
 *  2. the server itself reports that project and that endpoint
 *     (`neon.project_id`, `neon.endpoint_id`);
 *  3. the root database carries a marker naming that project, that endpoint and
 *     this harness. The operator writes it when creating the disposable branch,
 *     so a persistent QA resource, or a branch another session created for its
 *     own work, is refused even though it sits in the same project.
 *
 * These are the S1b guard's principles, applied to EdenForge-QA.
 */

/** The original EdenForge project: never a target. */
export const originalProjectId = "icy-silence-96249265";
/** The only project a harness may provision in. */
export const authorizedQaProjectId = "rapid-dream-09531232";

/** Persistent endpoints that are never a harness target, in either project. */
export const deniedEndpoints = [
  "ep-winter-silence-bbjm78g3", // original project: Production
  "ep-round-water-bbcg0p0g", // original project: Development
  "ep-frosty-haze-bbzs6l71", // original project: retired S1b compute
  "ep-steep-frog-av0ysqlu", // EdenForge-QA: its persistent main branch
] as const;

export const rootDatabase = "edenforge_test";
export const markerPrefix = "edenforge-qa-disposable";

/** Each harness and the variable that names its disposable compute. */
export const harnesses = {
  "historical-p2": "EDENFORGE_P2_DISPOSABLE_COMPUTE",
  "strategy-p3": "EDENFORGE_P3_DISPOSABLE_COMPUTE",
  "strategy-p4": "EDENFORGE_P4_DISPOSABLE_COMPUTE",
  "strategy-p6": "EDENFORGE_P6_DISPOSABLE_COMPUTE",
} as const;
export type Harness = keyof typeof harnesses;

export type Env = Record<string, string | undefined>;

/** The comment the root database must carry for this harness to proceed. */
export function expectedMarker(endpoint: string, harness: Harness) {
  return `${markerPrefix}:${authorizedQaProjectId}:${endpoint}:${harness}`;
}

/** Everything that can be judged before connecting. */
export function evaluateTarget(env: Env, harness: Harness) {
  const compute = env[harnesses[harness]] ?? "";
  const project = env.EDENFORGE_QA_PROJECT_ID;
  const owner = new URL(
    env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtime = new URL(env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank");
  const refuse = (why: string): never => {
    throw new Error(`The ${harness} harness refuses this target: ${why}`);
  };
  if (!project) refuse("EDENFORGE_QA_PROJECT_ID is missing");
  if (project === originalProjectId)
    refuse("the project is the original EdenForge project");
  if (project !== authorizedQaProjectId)
    refuse(`${project} is not the authorized EdenForge-QA project`);
  if (!/^ep-[a-z0-9-]+$/.test(compute))
    refuse(`${harnesses[harness]} is not an endpoint id`);
  if ((deniedEndpoints as readonly string[]).includes(compute))
    refuse("the endpoint is a persistent EdenForge compute");
  if (owner.hostname.split(".")[0] !== compute)
    refuse(`the owner host does not match ${harnesses[harness]}`);
  if (runtime.hostname.replace("-pooler.", ".") !== owner.hostname)
    refuse("the runtime host is not the pooled twin of the owner host");
  // The proxy number differs between projects and establishes nothing; the
  // checks above and the server's attestation do.
  if (
    !/^ep-[a-z0-9-]+\.c-[0-9]+\.us-east-1\.aws\.neon\.tech$/.test(
      owner.hostname,
    )
  )
    refuse("the owner host is not a us-east-1 Neon endpoint host");
  if (owner.pathname !== "/" + rootDatabase)
    refuse(`the owner URL does not point at ${rootDatabase}`);
  if (runtime.pathname !== owner.pathname)
    refuse("the runtime URL points at another database");
  if (decodeURIComponent(runtime.username) !== "edenforge_runtime")
    refuse("the runtime user is not edenforge_runtime");
  return { compute, owner, runtime };
}

export type Attestation = {
  project: string | null;
  endpoint: string | null;
  marker: string | null;
};

/** What the server reports, judged against the declared target. */
export function assertAttestation(a: Attestation, env: Env, harness: Harness) {
  const compute = env[harnesses[harness]] ?? "";
  const refuse = (why: string): never => {
    throw new Error(`The ${harness} attestation failed: ${why}`);
  };
  if (a.project === originalProjectId)
    refuse("the server reports the original EdenForge project");
  if (a.endpoint && (deniedEndpoints as readonly string[]).includes(a.endpoint))
    refuse("the server reports a persistent EdenForge compute");
  if (!a.project || !a.endpoint)
    refuse("the server did not report its project and endpoint");
  if (a.project !== authorizedQaProjectId)
    refuse("the server's project is not the authorized EdenForge-QA project");
  if (a.endpoint !== compute)
    refuse("the server's endpoint is not the declared compute");
  const wanted = expectedMarker(compute, harness);
  if (!a.marker)
    refuse(
      `${rootDatabase} carries no disposable marker; expected "${wanted}"`,
    );
  if (a.marker !== wanted)
    refuse(
      `${rootDatabase} carries "${a.marker}", not "${wanted}": it was not prepared for this harness on this endpoint`,
    );
}
