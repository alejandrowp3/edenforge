import "server-only";
import { sql } from "drizzle-orm";
import {
  accountDigest,
  accountLock,
  teamFenceLock,
} from "../db/account-lifecycle.ts";
import type { openDatabase } from "../db/connection.ts";

const ownedTables = [
  "team_share_receipts",
  "team_share_receipt_counts",
  "team_shares",
  "team_receipts",
  "team_receipt_counts",
  "team_deletions",
  "teams",
  "collection_shares",
  "collection_forms",
  "identity_progress",
  "collection_revisions",
] as const;

// A2-specific transaction, not a wrapper around the incomplete v2 purge.
// No CLI or application route enables this before the A3 operating procedure.
export async function purgeTeamSharingAccount(
  db: ReturnType<typeof openDatabase>["db"],
  account: string,
) {
  if (!/^[A-Za-z0-9_-]{1,255}$/.test(account))
    throw new Error("invalid-account");
  return db.transaction(async (tx) => {
    const isolation = (
      await tx.execute(
        sql`select current_setting('transaction_isolation') as isolation`,
      )
    ).rows[0];
    if (isolation?.isolation !== "read committed")
      throw new Error("unsupported-isolation");
    await tx.execute(
      sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`,
    );
    const [control] = (
      await tx.execute(sql`select state,schema_capability,
      current_user=session_user as same_login,
      pg_get_userbyid((select relowner from pg_class where oid='edenforge.cloud_team_control_backing'::regclass))=current_user as owner
      from edenforge.cloud_team_control_backing where singleton`)
    ).rows;
    if (
      !control ||
      control.schema_capability !== 3 ||
      control.owner !== true ||
      control.same_login !== true ||
      !["ready", "disabled"].includes(String(control.state))
    )
      throw new Error("team-share-purge-unavailable");
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability','team-sharing-v3',true)`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(${accountLock(account)}),set_config('edenforge.user_id',${account},true)`,
    );
    await tx.execute(
      sql`insert into edenforge.account_deletions(account_digest) values (${accountDigest(account)}) on conflict do nothing`,
    );
    for (const table of ownedTables) {
      await tx.execute(
        sql`delete from edenforge.${sql.identifier(table)} where user_id=${account}`,
      );
      const row = (
        await tx.execute(
          sql`select exists(select 1 from edenforge.${sql.identifier(table)} where user_id=${account}) as found`,
        )
      ).rows[0];
      if (row.found) throw new Error("team-share-purge-incomplete");
    }
  });
}
