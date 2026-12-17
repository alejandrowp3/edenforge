import { Pool } from "@neondatabase/serverless";
import {
  assertAttestation,
  assertDisposableAttestation,
  evaluateDisposableTarget,
  evaluateTarget,
  rootDatabase,
  targetVariable,
  type Env,
  type Harness,
} from "./guard.ts";

/**
 * Refuses unless the declared target is a disposable EdenForge-QA branch
 * prepared for this harness, or, when EDENFORGE_TEST_TARGET asks for it, a
 * throwaway PostgreSQL reached through the test stand-in driver. Call it before the first provisioning or mutation
 * operation. The only statement it runs is a read.
 */
export async function verifyDisposableQaTarget(env: Env, harness: Harness) {
  const disposable = env[targetVariable] !== undefined;
  const { owner } = disposable
    ? evaluateDisposableTarget(env)
    : evaluateTarget(env, harness);
  // Without the stand-in the real Neon driver would try to reach the placeholder host over the network.
  if (disposable && !("edenforgeLocalDriver" in globalThis))
    throw new Error(
      "The disposable PostgreSQL mode needs the test driver (tests/local/register.mjs).",
    );
  const pool = new Pool({ connectionString: owner.href });
  try {
    const { rows } = await pool.query(
      `select current_setting('neon.project_id', true) as project,
              current_setting('neon.endpoint_id', true) as endpoint,
              shobj_description(d.oid, 'pg_database') as marker
         from pg_database d where d.datname = $1`,
      [rootDatabase],
    );
    const row = rows[0] as
      | {
          project: string | null;
          endpoint: string | null;
          marker: string | null;
        }
      | undefined;
    const reported = {
      project: row?.project ?? null,
      endpoint: row?.endpoint ?? null,
      marker: row?.marker ?? null,
    };
    if (disposable) assertDisposableAttestation(reported);
    else assertAttestation(reported, env, harness);
  } finally {
    await pool.end();
  }
}
