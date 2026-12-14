import "server-only";
import { sql } from "drizzle-orm";
import { openDatabase } from "../db/connection.ts";
import { overviewSchema, type Overview } from "../../features/admin/model.ts";
import { verifiedAccountForPage } from "./identity.ts";

/**
 * `null` is the standard 404: nothing about this visitor or this installation is established. `overview: null` is
 * only returned once the database has accepted the actor, and renders the error state.
 */
export type AdminAccess = { overview: Overview | null } | null;

/** A class name and a SQLSTATE, never a message: driver messages repeat parameters, and those name the account. */
function reason(error: unknown) {
  let at = error;
  while (at instanceof Error && at.cause) at = at.cause;
  const code =
    at && typeof at === "object" && "code" in at ? String(at.code) : "";
  return `${error instanceof Error ? error.name : "unknown"} ${code}`.trim();
}

const refused = (error: unknown) =>
  error instanceof Error &&
  error.cause instanceof Error &&
  error.cause.message === "admin-unavailable";

/**
 * One privileged read: a session verified with the provider on this request, one READ COMMITTED transaction on the
 * admin login, the actor bound to that transaction, and the database deciding. Takes no input from the request.
 */
export async function loadAdminOverview(
  incoming: Headers,
): Promise<AdminAccess> {
  if (!process.env.EDENFORGE_ADMIN_DATABASE_URL) return null;
  let database: ReturnType<typeof openDatabase> | undefined;
  let accepted = false;
  try {
    const account = await verifiedAccountForPage(incoming);
    if (!account) return null;
    database = openDatabase("EDENFORGE_ADMIN_DATABASE_URL");
    const document = await database.db.transaction(
      async (tx) => {
        await tx.execute(
          sql`select set_config('statement_timeout', '10s', true),
            set_config('edenforge.admin_actor', ${account.id}::text || ':' || pg_current_xact_id()::text, true)`,
        );
        const { rows } = await tx.execute(
          sql`select edenforge.admin_overview() as overview`,
        );
        accepted = true;
        return rows[0]?.overview;
      },
      { isolationLevel: "read committed" },
    );
    return { overview: overviewSchema.parse(document) };
  } catch (error) {
    if (accepted) {
      console.error(
        "Administration overview failed after authorization:",
        reason(error),
      );
      return { overview: null };
    }
    if (!refused(error))
      console.error(
        "Administration authority was not established:",
        reason(error),
      );
    return null;
  } finally {
    await database?.close().catch(() => {});
  }
}
