import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import {
  mutateTeamShare,
  resolveTeamShare,
  listTeamShares,
} from "../src/server/team-sharing/service.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";

const uuid7 = () => {
  const t = Date.now().toString(16).padStart(12, "0");
  return t.slice(0, 8) + "-" + t.slice(8) + "-7" + randomUUID().slice(15);
};
const projection = {
  version: 1,
  name: "Synthetic",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })),
  sidekicks: { main: null, sub: null },
};
test(
  "R1 receipt integrity, permissions and recovery against cumulative schema",
  { timeout: 180_000 },
  async () => {
    const owner = new URL(
        process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
      ),
      runtime = new URL(
        process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
      );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.equal(
      owner.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
    );
    assert.equal(runtime.pathname, owner.pathname);
    assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const name = "edenforge_r1_" + randomBytes(6).toString("hex");
    let created = false;
    let admin: ReturnType<typeof openDatabase> | undefined;
    let app: ReturnType<typeof openDatabase> | undefined;
    try {
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      created = true;
      owner.pathname = "/" + name;
      runtime.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = owner.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = runtime.href;
      admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 4);
      app = openDatabase("EDENFORGE_TEST_DATABASE_URL", 4);
      await migrate(admin.db, {
        migrationsFolder: "drizzle",
        migrationsSchema: "edenforge_migrations",
      });
      const generation = String(
        (
          await admin.db.execute(
            sql`select generation from edenforge.cloud_team_control_backing where singleton`,
          )
        ).rows[0].generation,
      );
      const k1 = randomBytes(32).toString("base64url"),
        k2 = randomBytes(32).toString("base64url");
      const ring = parseKeyring(
          JSON.stringify({ current: 1, keys: { "1": k1 } }),
        ),
        rotated = parseKeyring(
          JSON.stringify({ current: 2, keys: { "1": k1, "2": k2 } }),
        );
      const session = <T>(
        user: string,
        fn: Parameters<typeof withCollectionSession<T>>[1],
      ) =>
        withCollectionSession(
          async () => ({ user: { id: user } }),
          fn,
          app!.db,
        );
      const account = "synthetic-r1",
        command = {
          generation,
          commandId: uuid7(),
          operation: { kind: "create-guest", expiration: "30", projection },
        };
      const pub = await session(account, (tx, id) =>
        mutateTeamShare(tx, id, command, ring),
      );
      assert.ok(pub.token);
      assert.ok(
        await app.db.transaction((tx) => resolveTeamShare(tx, pub.token!)),
      );
      const original = (
        await admin.db.execute(
          sql`select expires_at from edenforge.team_share_receipts where user_id=${account} and command_id=${command.commandId}::uuid`,
        )
      ).rows[0].expires_at;
      const corrupt = async (update: ReturnType<typeof sql>) =>
        admin!.db.transaction(async (tx) => {
          await tx.execute(
            sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
          );
          await tx.execute(update);
        });
      for (const delta of ["-8 days", "1 day"]) {
        await corrupt(
          sql`update edenforge.team_share_receipts set expires_at=${String(original)}::timestamptz+${delta}::interval where user_id=${account} and command_id=${command.commandId}::uuid`,
        );
        await assert.rejects(
          session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
          /receipt-integrity/,
        );
        await assert.rejects(
          session(account, (tx, id) =>
            mutateTeamShare(
              tx,
              id,
              { ...command, commandId: uuid7() },
              rotated,
            ),
          ),
          /receipt-integrity/,
        );
        assert.equal(
          (
            await session(account, (tx) =>
              tx.execute(
                sql`delete from edenforge.team_share_receipts where user_id=${account} returning command_id`,
              ),
            )
          ).rows.length,
          0,
        );
        await corrupt(
          sql`update edenforge.team_share_receipts set expires_at=${String(original)}::timestamptz where user_id=${account} and command_id=${command.commandId}::uuid`,
        );
      }
      await corrupt(
        sql`update edenforge.team_share_receipts set generation=${randomUUID()}::uuid where user_id=${account} and command_id=${command.commandId}::uuid`,
      );
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
        /receipt-integrity/,
      );
      await corrupt(
        sql`update edenforge.team_share_receipts set generation=${generation}::uuid where user_id=${account} and command_id=${command.commandId}::uuid`,
      );
      await corrupt(
        sql`update edenforge.team_share_receipts set operation='revoke',key_version=null where user_id=${account} and command_id=${command.commandId}::uuid`,
      );
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
        /receipt-integrity/,
      );
      await corrupt(
        sql`update edenforge.team_share_receipts set operation='create',key_version=1 where user_id=${account} and command_id=${command.commandId}::uuid`,
      );
      assert.equal(
        (
          await session(account, (tx, id) =>
            mutateTeamShare(tx, id, command, rotated),
          )
        ).token,
        pub.token,
      );
      const revokeCommand = {
        generation,
        commandId: uuid7(),
        operation: { kind: "revoke", shareId: pub.shareId },
      };
      await session(account, (tx, id) =>
        mutateTeamShare(tx, id, revokeCommand, ring),
      );
      await corrupt(
        sql`update edenforge.team_share_receipts set share_id=${randomUUID()}::uuid where user_id=${account} and command_id=${revokeCommand.commandId}::uuid`,
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(tx, id, revokeCommand, ring),
        ),
        /receipt-integrity/,
      );
      await corrupt(
        sql`update edenforge.team_share_receipts set share_id=${pub.shareId}::uuid where user_id=${account} and command_id=${revokeCommand.commandId}::uuid`,
      );
      assert.equal(
        (
          await session(account, (tx, id) =>
            mutateTeamShare(tx, id, revokeCommand, ring),
          )
        ).revoked,
        true,
      );
      for (const value of [sql`null`, sql`clock_timestamp()`]) {
        const updated: number = await session<number>(
          account,
          async (tx): Promise<number> =>
            (
              await tx.execute(
                sql`update edenforge.team_shares set revoked_at=${value} where id=${pub.shareId}::uuid returning id`,
              )
            ).rows.length,
        );
        assert.equal(updated, 0);
      }
      await session(account, (tx) =>
        tx.execute(
          sql`delete from edenforge.team_shares where user_id=${account} and id=${pub.shareId}::uuid`,
        ),
      );
      await corrupt(
        sql`update edenforge.team_share_receipts set expires_at=clock_timestamp()-interval '1 day' where user_id=${account} and command_id=${command.commandId}::uuid`,
      );
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
        /receipt-integrity/,
      );
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, command, rotated)),
        /receipt-integrity/,
      );
      const prunedEarly = await session(account, (tx) =>
        tx.execute(
          sql`delete from edenforge.team_share_receipts where user_id=${account} and command_id=${command.commandId}::uuid returning command_id`,
        ),
      );
      assert.equal(prunedEarly.rows.length, 0);
      await corrupt(
        sql`update edenforge.team_share_receipts set expires_at=${String(original)}::timestamptz where user_id=${account} and command_id=${command.commandId}::uuid`,
      );
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
        /share-unavailable/,
      );
      await session(account, (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
      );
      const active = await session(account, (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
      );
      assert.ok(
        await app.db.transaction((tx) => resolveTeamShare(tx, active.token!)),
      );
      for (const col of [
        "user_id",
        "token_digest",
        "projection",
        "created_at",
        "expires_at",
      ]) {
        await assert.rejects(
          session(account, (tx) =>
            tx.execute(
              sql`update edenforge.team_shares set ${sql.identifier(col)}=${sql.identifier(col)} where id=${active.shareId}::uuid`,
            ),
          ),
        );
      }
      assert.equal(
        (
          await session(account, (tx) =>
            tx.execute(
              sql`delete from edenforge.team_shares where id=${active.shareId}::uuid returning id`,
            ),
          )
        ).rows.length,
        0,
      );
      assert.equal(
        (
          await session(account, (tx) =>
            tx.execute(
              sql`delete from edenforge.team_share_receipts where user_id=${account} returning command_id`,
            ),
          )
        ).rows.length,
        0,
      );
      await assert.rejects(
        session(account, (tx) =>
          tx.execute(
            sql`update edenforge.team_share_receipts set request_hash=request_hash where user_id=${account}`,
          ),
        ),
      );
      await assert.rejects(
        session("synthetic-other", (tx) =>
          tx.execute(
            sql`insert into edenforge.team_shares(user_id,token_digest,projection) values (${account},repeat('a',64),${JSON.stringify(projection)}::jsonb)`,
          ),
        ),
      );
      const grants = (
        await admin.db.execute(
          sql`select has_table_privilege('edenforge_runtime','edenforge.team_shares','TRUNCATE') as trunc,has_table_privilege('edenforge_runtime','edenforge.team_share_receipts','TRUNCATE') as receipt_trunc,has_table_privilege('edenforge_runtime','edenforge.team_share_receipt_counts','TRUNCATE') as count_trunc,has_function_privilege('public','edenforge.team_share_owner(text)','EXECUTE') as owner_public,has_function_privilege('public','edenforge.resolve_team_share(text)','EXECUTE') as resolver_public,has_table_privilege('edenforge_runtime','edenforge.cloud_team_control_backing','UPDATE') as maintenance`,
        )
      ).rows[0];
      assert.deepEqual(grants, {
        trunc: false,
        receipt_trunc: false,
        count_trunc: false,
        owner_public: false,
        resolver_public: false,
        maintenance: false,
      });
      await app.db.transaction(async (tx) => {
        await tx.execute(sql`set transaction isolation level repeatable read`);
        await assert.rejects(
          mutateTeamShare(tx, account, command, ring),
          /unsupported-isolation/,
        );
        await assert.rejects(
          resolveTeamShare(tx, active.token!),
          /unsupported-isolation/,
        );
      });
      // Establish an old REPEATABLE READ snapshot, wait behind account deletion, then reject its stale caller.
      const staleAccount = "synthetic-stale-r1";
      let unblock!: () => void;
      let acquired!: () => void;
      let snapshotTaken!: () => void;
      const blockerReady = new Promise<void>((resolve) => {
        acquired = resolve;
      });
      const unblockPromise = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      const snapshotReady = new Promise<void>((resolve) => {
        snapshotTaken = resolve;
      });
      const blocker = admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${staleAccount},983041))`,
        );
        acquired();
        await unblockPromise;
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`insert into edenforge.account_deletions(account_digest) values (encode(sha256(convert_to(${staleAccount},'UTF8')),'hex'))`,
        );
      });
      await blockerReady;
      const stale = app.db.transaction(async (tx) => {
        await tx.execute(sql`set transaction isolation level repeatable read`);
        await tx.execute(
          sql`select generation from edenforge.cloud_team_control_backing where singleton`,
        );
        snapshotTaken();
        await tx.execute(
          sql`select pg_advisory_xact_lock_shared(hashtextextended(${staleAccount},983041))`,
        );
        await assert.rejects(
          mutateTeamShare(
            tx,
            staleAccount,
            { ...command, commandId: uuid7() },
            ring,
          ),
          /unsupported-isolation/,
        );
      });
      await snapshotReady;
      try {
        const deadline = Date.now() + 15000;
        let waiting = false;
        while (Date.now() < deadline) {
          const row = (
            await admin.db.execute(
              sql`select exists(select 1 from pg_locks where database=(select oid from pg_database where datname=current_database()) and locktype='advisory' and not granted) as waiting`,
            )
          ).rows[0];
          if (row.waiting) {
            waiting = true;
            break;
          }
        }
        assert.equal(waiting, true);
      } finally {
        unblock();
      }
      await Promise.all([blocker, stale]);
      await assert.rejects(
        session(staleAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      const incompatible = {
        transaction: (
          fn: Parameters<
            ReturnType<typeof openDatabase>["db"]["transaction"]
          >[0],
        ) => admin!.db.transaction(fn, { isolationLevel: "repeatable read" }),
      } as unknown as ReturnType<typeof openDatabase>["db"];
      await assert.rejects(
        purgeTeamSharingAccount(incompatible, account),
        /unsupported-isolation/,
      );
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='restore-blocked'`,
      );
      assert.equal(
        await app.db.transaction((tx) => resolveTeamShare(tx, active.token!)),
        null,
      );
      await assert.rejects(
        session(account, (tx, id) => listTeamShares(tx, id)),
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            {
              generation,
              commandId: uuid7(),
              operation: { kind: "revoke", shareId: active.shareId },
            },
            ring,
          ),
        ),
      );
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='fenced'`,
      );
      assert.equal(
        await app.db.transaction((tx) => resolveTeamShare(tx, active.token!)),
        null,
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      await assert.rejects(
        admin.db.execute(
          sql`update edenforge.cloud_team_control_backing set state='ready'`,
        ),
      );
      console.log(
        "R1: deadline, generation, operation, key rotation, pruned receipt, permissions, isolation and active recovery fence passed",
      );
    } finally {
      await Promise.allSettled([app?.close(), admin?.close()]);
      try {
        if (created)
          await root.db.execute(
            sql`drop database ${sql.identifier(name)} with (force)`,
          );
      } finally {
        await root.close();
      }
    }
  },
);
