import "server-only";
import { sql } from "drizzle-orm";
import { accountLock, teamFenceLock } from "../db/account-lifecycle.ts";
import { strategyCapability } from "../db/capability.ts";
import type { openDatabase } from "../db/connection.ts";

import { parseTakedownTarget, type TakedownAction } from "./takedown-target.ts";

export type TakedownOutcome =
  "closed" | "already-closed" | "deleted" | "already-deleted";

// Operator takedown of one Strategy Request by id (technical plan §8, P10).
// Runs only as the migration owner on a capability-4 installation that is
// ready or disabled, through the same maintenance capability and lock order
// as the account purge. `close` is the owner's own close (reversible by the
// owner); `delete` is irreversible and writes the request tombstone in the same
// transaction, exactly like the owner's delete, so recovery v4 records it.
// No other row, account or feature is touched.
export async function takedownStrategyRequest(
  db: ReturnType<typeof openDatabase>["db"],
  requestId: string,
  action: TakedownAction,
): Promise<TakedownOutcome> {
  const target = parseTakedownTarget(requestId, action);
  return db.transaction(async (tx) => {
    const [isolation] = (
      await tx.execute(
        sql`select current_setting('transaction_isolation') as isolation`,
      )
    ).rows;
    if (isolation?.isolation !== "read committed")
      throw new Error("unsupported-isolation");
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`,
    );
    const [control] = (
      await tx.execute(sql`select state,schema_capability,recovery_capability,
      current_user=session_user as same_login,
      pg_get_userbyid((select relowner from pg_class where oid='edenforge.cloud_team_control_backing'::regclass))=current_user as owner
      from edenforge.cloud_team_control_backing where singleton`)
    ).rows;
    if (
      !control ||
      control.schema_capability !== strategyCapability ||
      control.recovery_capability !== strategyCapability ||
      control.owner !== true ||
      control.same_login !== true ||
      !["ready", "disabled"].includes(String(control.state))
    )
      throw new Error("takedown-unavailable");
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
    );
    const digest = sql`encode(sha256(convert_to(${target.requestId},'UTF8')),'hex')`;
    const [found] = (
      await tx.execute(
        sql`select owner_id from edenforge.strategy_requests where id=${target.requestId}::uuid`,
      )
    ).rows;
    if (!found) {
      const [gone] = (
        await tx.execute(
          sql`select exists(select 1 from edenforge.strategy_request_deletions where request_digest=${digest}) as deleted`,
        )
      ).rows;
      if (gone?.deleted === true) return "already-deleted";
      throw new Error("request-not-found");
    }
    const owner = String(found.owner_id);
    // Same order as the purge: the owner's account lock first (excludes the
    // owner's commands and contributors' commands, which hold it shared), then
    // the request's creation lock and the row itself.
    await tx.execute(sql`select pg_advisory_xact_lock(${accountLock(owner)})`);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${target.requestId},983050))`,
    );
    const [row] = (
      await tx.execute(
        sql`select owner_id,status from edenforge.strategy_requests where id=${target.requestId}::uuid for update`,
      )
    ).rows;
    if (!row || String(row.owner_id) !== owner)
      throw new Error("request-changed");
    if (target.action === "close") {
      if (row.status === "closed") return "already-closed";
      await tx.execute(sql`update edenforge.strategy_requests
        set status='closed',closed_at=statement_timestamp(),
          revision=revision+1,updated_at=statement_timestamp()
        where id=${target.requestId}::uuid and status='open'`);
      const [check] = (
        await tx.execute(
          sql`select status from edenforge.strategy_requests where id=${target.requestId}::uuid`,
        )
      ).rows;
      if (check?.status !== "closed") throw new Error("takedown-incomplete");
      return "closed";
    }
    await tx.execute(sql`insert into edenforge.strategy_request_deletions(request_digest)
      values (${digest}) on conflict do nothing`);
    await tx.execute(
      sql`delete from edenforge.strategy_requests where id=${target.requestId}::uuid`,
    );
    const [verification] = (
      await tx.execute(sql`select
        not exists(select 1 from edenforge.strategy_requests where id=${target.requestId}::uuid)
        and not exists(select 1 from edenforge.strategy_proposals where request_id=${target.requestId}::uuid)
        and not exists(select 1 from edenforge.strategy_request_contributors where request_id=${target.requestId}::uuid)
        and not exists(select 1 from edenforge.strategy_request_blocks where request_id=${target.requestId}::uuid)
        and exists(select 1 from edenforge.strategy_request_deletions where request_digest=${digest})
        as complete`)
    ).rows;
    if (verification?.complete !== true) throw new Error("takedown-incomplete");
    return "deleted";
  });
}
