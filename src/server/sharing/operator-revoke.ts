import "server-only";
import { sql } from "drizzle-orm";
import {
  accountDigest,
  accountLock,
  teamFenceLock,
} from "../db/account-lifecycle.ts";
import { strategyCapability } from "../db/capability.ts";
import type { openDatabase } from "../db/connection.ts";

import type { RevokeResult, RevokeTarget } from "./revoke-target.ts";

// Fixed per feature: the table and the revocation timestamp each owner path already uses.
const tables = {
  collection: {
    table: sql`edenforge.collection_shares`,
    now: sql`statement_timestamp()`,
  },
  team: { table: sql`edenforge.team_shares`, now: sql`clock_timestamp()` },
} as const;

// Operator revocation of one Collection Sharing or Team Sharing link (R9).
// Runs only as the migration owner on a capability-4 installation that is ready
// or disabled, through the same maintenance capability and lock order as the
// account purge and the Strategy Request takedown: fence, owner account, item.
// It sets `revoked_at`, the owner's own irreversible revocation, and nothing
// else: no other link, account, team, collection, copy or receipt is touched.
// An expired link is revoked too, while its record exists. A link that is not
// found is reported as not found; nothing is written.
export async function revokeSharedLink(
  db: ReturnType<typeof openDatabase>["db"],
  target: RevokeTarget,
): Promise<RevokeResult> {
  const { table, now } = tables[target.feature];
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
      throw new Error("revoke-unavailable");
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
    );
    const match =
      target.by === "id"
        ? sql`id=${target.id}::uuid`
        : sql`token_digest=${target.digest}`;
    const [found] = (
      await tx.execute(
        sql`select id,user_id,token_digest from ${table} where ${match}`,
      )
    ).rows;
    if (!found) return { outcome: "not-found" };
    const id = String(found.id);
    const owner = String(found.user_id);
    // Same order as the purge and the takedown: the owner's account lock first
    // (excludes the owner's commands and the team resolver, which hold it
    // shared), then the link's own lock and the row itself.
    await tx.execute(sql`select pg_advisory_xact_lock(${accountLock(owner)})`);
    if (target.feature === "team")
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${String(found.token_digest)},983048))`,
      );
    const [row] = (
      await tx.execute(
        sql`select user_id,revoked_at,left(${accountDigest(owner)},12) as mark
          from ${table} where id=${id}::uuid for update`,
      )
    ).rows;
    // Pruned, purged or re-owned between the lookup and the lock: change nothing.
    if (!row || String(row.user_id) !== owner) throw new Error("link-changed");
    const accountMark = String(row.mark);
    const stamp = (value: unknown) => new Date(String(value)).toISOString();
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
