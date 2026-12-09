import { Pool } from "@neondatabase/serverless";
import {
  assertAttestation,
  evaluateTarget,
  rootDatabase,
  type Env,
  type Harness,
} from "./guard.ts";

/**
 * Refuses unless the declared target is a disposable EdenForge-QA branch
 * prepared for this harness. Call it before the first provisioning or mutation
 * operation. The only statement it runs is a read.
 */
export async function verifyDisposableQaTarget(env: Env, harness: Harness) {
  const { owner } = evaluateTarget(env, harness);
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
    assertAttestation(
      {
        project: row?.project ?? null,
        endpoint: row?.endpoint ?? null,
        marker: row?.marker ?? null,
      },
      env,
      harness,
    );
  } finally {
    await pool.end();
  }
}
