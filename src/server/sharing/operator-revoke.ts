import "server-only";
import { sql, type SQL } from "drizzle-orm";
import {
  accountDigest,
  accountLock,
  teamFenceLock,
} from "../db/account-lifecycle.ts";
import { strategyCapability } from "../db/capability.ts";
import type { CollectionTransaction } from "../db/collection.ts";
import type { openDatabase } from "../db/connection.ts";

import type {
  LinkSummary,
  RevokeFeature,
  RevokeResult,
  RevokeTarget,
} from "./revoke-target.ts";

type Db = ReturnType<typeof openDatabase>["db"];

// Fixed per feature: the table and the revocation timestamp each owner path already uses.
const tables = {
  collection: {
    table: sql`edenforge.collection_shares`,
    now: sql`statement_timestamp()`,
  },
  team: { table: sql`edenforge.team_shares`, now: sql`clock_timestamp()` },
} as const;

/**
 * What the inspection identified, carried in memory from the confirmation to the revocation. `owner` and
 * `digest` are never printed; they are what the final transaction revalidates against.
 */
export type InspectedLink = {
  feature: RevokeFeature;
  summary: LinkSummary;
  owner: string;
  digest: string;
};

const stamp = (value: unknown) => new Date(String(value)).toISOString();

/**
 * The isolation, owner, capability and state checks shared by both transactions. The revocation takes the
 * shared recovery fence between the isolation check and the control read, as the purge and the takedown do; the
 * inspection takes no lock.
 */
async function operatorControl(tx: CollectionTransaction, fence: boolean) {
  const [isolation] = (
    await tx.execute(
      sql`select current_setting('transaction_isolation') as isolation`,
    )
  ).rows;
  if (isolation?.isolation !== "read committed")
    throw new Error("unsupported-isolation");
  if (fence)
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
    throw new Error("revoke-unavailable");
  await tx.execute(
    sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
  );
}

/**
 * Step 1 of the operator revocation (R9, F50-01): identify the link in a READ ONLY transaction that takes no
 * advisory lock and is finished before the operator is asked anything. Nothing is written.
 */
export async function inspectSharedLink(
  db: Db,
  target: RevokeTarget,
): Promise<InspectedLink | null> {
  const { table } = tables[target.feature];
  return db.transaction(
    async (tx) => {
      await operatorControl(tx, false);
      const match: SQL =
        target.by === "id"
          ? sql`id=${target.id}::uuid`
          : sql`token_digest=${target.digest}`;
      const [row] = (
        await tx.execute(sql`select id,user_id,token_digest,created_at,expires_at,revoked_at,
          case when revoked_at is not null then 'revoked'
            when expires_at<=statement_timestamp() then 'expired' else 'active' end as state,
          left(encode(sha256(convert_to(user_id,'UTF8')),'hex'),12) as mark
          from ${table} where ${match}`)
      ).rows;
      if (!row) return null;
      return {
        feature: target.feature,
        owner: String(row.user_id),
        digest: String(row.token_digest),
        summary: {
          shareId: String(row.id),
          state: row.state as LinkSummary["state"],
          createdAt: stamp(row.created_at),
          expiresAt: row.expires_at === null ? null : stamp(row.expires_at),
          revokedAt: row.revoked_at === null ? null : stamp(row.revoked_at),
          accountMark: String(row.mark),
        },
      };
    },
    { accessMode: "read only" },
  );
}

// Step 2: the revocation itself, after the operator confirmed the inspected link. It runs only as the migration
// owner on a capability-4 installation that is ready or disabled, with the same maintenance capability and lock
// order as the account purge and the Strategy Request takedown: fence, owner account, item. It revalidates that
// the share id still names the same link (same token digest, same owner) under those locks, so neither a report
// reference nor an id can resolve to a different link between confirmation and execution. It sets `revoked_at`,
// the owner's own irreversible revocation, and nothing else: no other link, account, team, collection, copy or
// receipt is touched. An expired link is revoked too, while its record exists.
export async function revokeSharedLink(
  db: Db,
  inspected: InspectedLink,
): Promise<RevokeResult> {
  const { table, now } = tables[inspected.feature];
  const id = inspected.summary.shareId;
  return db.transaction(async (tx) => {
    await operatorControl(tx, true);
    // Same order as the purge and the takedown: the owner's account lock first (excludes the owner's commands
    // and the team resolver, which hold it shared), then the link's own lock and the row itself.
    await tx.execute(
      sql`select pg_advisory_xact_lock(${accountLock(inspected.owner)})`,
    );
    if (inspected.feature === "team")
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${inspected.digest},983048))`,
      );
    const [row] = (
      await tx.execute(
        sql`select user_id,token_digest,revoked_at,left(${accountDigest(inspected.owner)},12) as mark
          from ${table} where id=${id}::uuid for update`,
      )
    ).rows;
    // Pruned, purged or no longer the confirmed link: change nothing.
    if (
      !row ||
      String(row.user_id) !== inspected.owner ||
      String(row.token_digest) !== inspected.digest
    )
      throw new Error("link-changed");
    const accountMark = String(row.mark);
    if (row.revoked_at !== null)
      return {
        outcome: "already-revoked",
        shareId: id,
        revokedAt: stamp(row.revoked_at),
        accountMark,
      };
    await tx.execute(
      sql`update ${table} set revoked_at=${now} where id=${id}::uuid and revoked_at is null`,
    );
    const [check] = (
      await tx.execute(
        sql`select revoked_at from ${table} where id=${id}::uuid`,
      )
    ).rows;
    if (!check || check.revoked_at === null)
      throw new Error("revoke-incomplete");
    return {
      outcome: "revoked",
      shareId: id,
      revokedAt: stamp(check.revoked_at),
      accountMark,
    };
  });
}
