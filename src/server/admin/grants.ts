import "server-only";
import { sql } from "drizzle-orm";
import {
  accountDigest,
  accountLock,
  teamFenceLock,
} from "../db/account-lifecycle.ts";
import type { openDatabase } from "../db/connection.ts";

// Administrator grants, for the trusted command line only (`pnpm db:admin`). No application route imports this:
// the web has no way to create, promote or remove an administrator. Runs as the migration owner.
type Db = ReturnType<typeof openDatabase>["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export type AdminCommand =
  | {
      action: "grant" | "revoke";
      account: string;
      host: string;
      database: string;
    }
  | { action: "list"; host: string; database: string };

/** Checked before any connection. A refusal never repeats an argument. */
export function parseAdminCommand(args: string[]): AdminCommand {
  const [action, ...rest] = args;
  if (action === "list" && rest.length === 2)
    return { action, host: rest[0], database: rest[1] };
  if ((action === "grant" || action === "revoke") && rest.length === 3) {
    if (!/^[A-Za-z0-9_-]{1,255}$/.test(rest[0]))
      throw new Error("invalid-account");
    return { action, account: rest[0], host: rest[1], database: rest[2] };
  }
  throw new Error("invalid-arguments");
}

/** Takes the locks of an account purge in the same order, so a grant cannot land in the middle of one. */
async function forAccount<T>(
  db: Db,
  account: string,
  work: (tx: Tx) => Promise<T>,
) {
  return db.transaction(
    async (tx) => {
      // Names these as the maintenance tools: the recovery write guard refuses an owner session that does not.
      await tx.execute(
        sql`select set_config('edenforge.maintenance_capability', 'strategy-requests-v4', true)`,
      );
      await tx.execute(
        sql`select pg_advisory_xact_lock_shared(${teamFenceLock})`,
      );
      await tx.execute(
        sql`select pg_advisory_xact_lock(${accountLock(account)})`,
      );
      return work(tx);
    },
    { isolationLevel: "read committed" },
  );
}

export function grantAdministrator(db: Db, account: string) {
  return forAccount(db, account, async (tx) => {
    const [deleted] = (
      await tx.execute(sql`select exists(select 1 from edenforge.account_deletions
        where account_digest=${accountDigest(account)}) as found`)
    ).rows;
    if (deleted.found) throw new Error("account-deleted");
    const granted = (
      await tx.execute(sql`insert into edenforge.administrators (account_id) values (${account})
        on conflict (account_id) where revoked_at is null do nothing returning account_id`)
    ).rows;
    return granted.length ? ("granted" as const) : ("already-granted" as const);
  });
}

export function revokeAdministrator(db: Db, account: string) {
  return forAccount(db, account, async (tx) => {
    const revoked = (
      await tx.execute(sql`update edenforge.administrators set revoked_at=statement_timestamp()
        where account_id=${account} and revoked_at is null returning account_id`)
    ).rows;
    return revoked.length
      ? ("revoked" as const)
      : ("not-an-administrator" as const);
  });
}

export async function listAdministrators(db: Db) {
  const { rows } =
    await db.execute(sql`select account_id, granted_at, revoked_at
    from edenforge.administrators order by granted_at, account_id`);
  const iso = (value: unknown) => new Date(String(value)).toISOString();
  return rows.map((row) => ({
    account: String(row.account_id),
    grantedAt: iso(row.granted_at),
    revokedAt: row.revoked_at === null ? null : iso(row.revoked_at),
  }));
}
