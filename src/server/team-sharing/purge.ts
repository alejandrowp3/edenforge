import "server-only";
import { sql } from "drizzle-orm";
import {
  accountDigest,
  accountLock,
  teamFenceLock,
} from "../db/account-lifecycle.ts";
import { isBridgeCapability, strategyCapability } from "../db/capability.ts";
import type { CollectionTransaction } from "../db/collection.ts";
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
      await tx.execute(sql`select state,schema_capability,recovery_capability,
      current_user=session_user as same_login,
      pg_get_userbyid((select relowner from pg_class where oid='edenforge.cloud_team_control_backing'::regclass))=current_user as owner
      from edenforge.cloud_team_control_backing where singleton`)
    ).rows;
    if (
      !control ||
      !isBridgeCapability(control.schema_capability) ||
      control.recovery_capability !== control.schema_capability ||
      control.owner !== true ||
      control.same_login !== true ||
      !["ready", "disabled"].includes(String(control.state))
    )
      throw new Error("team-share-purge-unavailable");
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability',${control.schema_capability === strategyCapability ? "strategy-requests-v4" : "team-sharing-v3"},true)`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(${accountLock(account)}),set_config('edenforge.user_id',${account},true)`,
    );
    await tx.execute(
      sql`insert into edenforge.account_deletions(account_digest) values (${accountDigest(account)}) on conflict do nothing`,
    );
    if (control.schema_capability === strategyCapability)
      await purgeStrategyRows(tx, account);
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
    // Absent until migration 0016: the current tool also purges a database that has not had it yet.
    const [administration] = (
      await tx.execute(
        sql`select to_regclass('edenforge.administrators') is not null as present`,
      )
    ).rows;
    if (administration.present) {
      await tx.execute(
        sql`delete from edenforge.administrators where account_id=${account}`,
      );
      const [remaining] = (
        await tx.execute(
          sql`select exists(select 1 from edenforge.administrators where account_id=${account}) as found`,
        )
      ).rows;
      if (remaining.found) throw new Error("team-share-purge-incomplete");
    }
  });
}

const contributorTables = [
  "strategy_request_blocks",
  "strategy_proposals",
  "strategy_request_contributors",
] as const;
const ownerTables = [
  "strategy_commands",
  "strategy_command_counts",
  "strategy_write_budget",
] as const;

async function purgeStrategyRows(tx: CollectionTransaction, account: string) {
  for (const table of contributorTables) {
    const ref = sql`edenforge.${sql.identifier(table)}`;
    await tx.execute(sql`delete from ${ref} where contributor_id=${account}
      or request_id in (select id from edenforge.strategy_requests where owner_id=${account})`);
    const [row] = (
      await tx.execute(sql`select exists(select 1 from ${ref}
      where contributor_id=${account} or request_id in
        (select id from edenforge.strategy_requests where owner_id=${account})) as remaining`)
    ).rows;
    if (row.remaining) throw new Error("strategy-purge-incomplete");
  }
  for (const table of ownerTables) {
    const ref = sql`edenforge.${sql.identifier(table)}`;
    await tx.execute(sql`delete from ${ref} where owner_id=${account}`);
    const [row] = (
      await tx.execute(sql`select exists(select 1 from ${ref}
      where owner_id=${account}) as remaining`)
    ).rows;
    if (row.remaining) throw new Error("strategy-purge-incomplete");
  }
  const requestIds = (
    await tx.execute(sql`
    select id from edenforge.strategy_requests where owner_id=${account} order by id
  `)
  ).rows;
  for (const { id } of requestIds)
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${String(id)},983050))`,
    );
  const rows = (
    await tx.execute(sql`
    delete from edenforge.strategy_requests where owner_id=${account}
    returning encode(sha256(convert_to(id::text,'UTF8')),'hex') as digest
  `)
  ).rows;
  for (const { digest } of rows)
    await tx.execute(sql`insert into edenforge.strategy_request_deletions(request_digest)
      values (${String(digest)}) on conflict do nothing`);
  const [verification] = (
    await tx.execute(sql`select
    not exists(select 1 from edenforge.strategy_requests where owner_id=${account})
    and (select count(*) from edenforge.strategy_request_deletions where request_digest in
      (select jsonb_array_elements_text(${JSON.stringify(rows.map((row) => row.digest))}::jsonb)))
      = ${rows.length}::int as complete`)
  ).rows;
  if (!verification.complete) throw new Error("strategy-purge-incomplete");
}
