import "server-only";
import { eq, sql } from "drizzle-orm";
import { purgeTeamSharingAccount } from "../team-sharing/purge.ts";
import type { openDatabase } from "./connection.ts";
import {
  collectionForms,
  collectionRevisions,
  collectionShares,
  identityProgress,
} from "./schema.ts";

export const teamFenceLock = 983042;
export const cloudAccountTables = [
  "teams",
  "team_receipts",
  "team_receipt_counts",
  "team_deletions",
] as const;

export class AccountDeletedError extends Error {}

export const accountDigest = (account: string) =>
  sql`encode(sha256(convert_to(${account}, 'UTF8')), 'hex')`;
export const accountLock = (account: string) =>
  sql`hashtextextended(${account}, 983041)`;

export async function purgeAccount(
  db: ReturnType<typeof openDatabase>["db"],
  account: string,
) {
  if (!/^[A-Za-z0-9_-]{1,255}$/.test(account))
    throw new Error("Invalid account ID.");
  // Capability 4 always needs the full purge, even when Strategy Requests is off.
  // On S3 the legacy entry point remains fenced; the CLI uses the Sharing purge.
  const [sharing] = (
    await db.execute(
      sql`select to_regclass('edenforge.strategy_requests') is not null as strategy`,
    )
  ).rows;
  if (sharing.strategy) return purgeTeamSharingAccount(db, account);
  await db.transaction(async (tx) => {
    const [model] = (
      await tx.execute(
        sql`select to_regclass('edenforge.cloud_team_control') is not null as cloud`,
      )
    ).rows;
    const tombstones = model.cloud ? "account_deletions" : "deleted_accounts";
    const tables = model.cloud ? cloudAccountTables : [];
    if (model.cloud)
      await tx.execute(
        sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`,
      );
    const owned = [
      "collection_forms",
      "identity_progress",
      "collection_revisions",
      "collection_shares",
      tombstones,
      ...tables,
    ];
    const [permission] = (
      await tx.execute(sql`
      select count(*) = ${owned.length} and bool_and(relowner = (select oid from pg_roles where rolname = current_user)) as owns_tables
      from pg_class join pg_namespace on pg_namespace.oid=pg_class.relnamespace
      where nspname='edenforge' and relname in (select jsonb_array_elements_text(${JSON.stringify(owned)}::jsonb))
    `)
    ).rows;
    if (!permission.owns_tables)
      throw new Error(
        "Use the application migration owner for account deletion.",
      );
    // Acquire the lock before reading or deleting any account rows. Older, in-flight
    // requests finish first. New requests see the tombstone after acquiring their lock.
    await tx.execute(sql`select pg_advisory_xact_lock(${accountLock(account)}),
      set_config('edenforge.user_id', ${account}, true)`);
    await tx.execute(sql`insert into ${sql.identifier("edenforge")}.${sql.identifier(tombstones)} (account_digest)
      values (${accountDigest(account)}) on conflict do nothing`);
    for (const table of tables) {
      const target = sql`edenforge.${sql.identifier(table)}`;
      await tx.execute(sql`delete from ${target} where user_id=${account}`);
      const [remaining] = (
        await tx.execute(
          sql`select exists(select 1 from ${target} where user_id=${account}) as found`,
        )
      ).rows;
      if (remaining.found)
        throw new Error("Cloud team account purge verification failed.");
    }
    await tx
      .delete(collectionShares)
      .where(eq(collectionShares.userId, account));
    await tx.delete(collectionForms).where(eq(collectionForms.userId, account));
    await tx
      .delete(identityProgress)
      .where(eq(identityProgress.userId, account));
    await tx
      .delete(collectionRevisions)
      .where(eq(collectionRevisions.userId, account));
    const [remaining] = (
      await tx.execute(sql`select exists(
      select 1 from ${collectionShares} where user_id = ${account}
      union all select 1 from ${collectionForms} where user_id = ${account}
      union all select 1 from ${identityProgress} where user_id = ${account}
      union all select 1 from ${collectionRevisions} where user_id = ${account}
    ) as found`)
    ).rows;
    if (remaining.found) throw new Error("Account purge verification failed.");
  });
}
