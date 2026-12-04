import "server-only";
import { eq, sql } from "drizzle-orm";
import type { openDatabase } from "./connection.ts";
import {
  collectionForms,
  collectionRevisions,
  collectionShares,
  deletedAccounts,
  identityProgress,
} from "./schema.ts";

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
  await db.transaction(async (tx) => {
    const [permission] = (
      await tx.execute(sql`
      select bool_and(relowner = (select oid from pg_roles where rolname = current_user)) as owns_tables
      from pg_class where oid in ('edenforge.collection_forms'::regclass,
        'edenforge.identity_progress'::regclass, 'edenforge.collection_revisions'::regclass,
        'edenforge.collection_shares'::regclass, 'edenforge.deleted_accounts'::regclass)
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
    await tx
      .insert(deletedAccounts)
      .values({ accountDigest: accountDigest(account) })
      .onConflictDoNothing();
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
