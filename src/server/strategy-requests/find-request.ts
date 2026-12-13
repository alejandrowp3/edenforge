import "server-only";
import { sql } from "drizzle-orm";
import { strategyCapability } from "../db/capability.ts";
import type { openDatabase } from "../db/connection.ts";

import type { FindResult, RequestStatus } from "../sharing/revoke-target.ts";

/**
 * Operator lookup from a Strategy Request report reference to the request id the takedown command takes (R9,
 * F50-04). Migration owner only, one READ ONLY transaction, one equality match on the stored link digest. It
 * returns the id and the status the public page would show, and nothing else; it takes no action. A replaced
 * link's earlier reference is not retained, so it is not found.
 */
export async function findStrategyRequest(
  db: ReturnType<typeof openDatabase>["db"],
  digest: string,
): Promise<FindResult> {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error("invalid-reference");
  return db.transaction(
    async (tx) => {
      const [control] = (
        await tx.execute(sql`select schema_capability,recovery_capability,
          current_user=session_user as same_login,
          pg_get_userbyid((select relowner from pg_class where oid='edenforge.cloud_team_control_backing'::regclass))=current_user as owner
          from edenforge.cloud_team_control_backing where singleton`)
      ).rows;
      if (
        !control ||
        control.schema_capability !== strategyCapability ||
        control.recovery_capability !== strategyCapability ||
        control.owner !== true ||
        control.same_login !== true
      )
        throw new Error("find-unavailable");
      const [row] = (
        await tx.execute(sql`select id,
          case when expires_at<=statement_timestamp() then 'expired'
            when status='closed' then 'closed' else 'open' end as status
          from edenforge.strategy_requests where token_digest=${digest}`)
      ).rows;
      return row
        ? {
            outcome: "found",
            requestId: String(row.id),
            status: row.status as RequestStatus,
          }
        : { outcome: "not-found" };
    },
    { accessMode: "read only" },
  );
}
