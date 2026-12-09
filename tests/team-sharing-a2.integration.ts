import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { bridgeRuntime } from "../src/server/db/capability.ts";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  mutateCloudCollection,
  readCloudCollection,
} from "../src/server/db/cloud.ts";
import { manageShare } from "../src/server/db/shares.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import { projectPublicTeam } from "../src/features/team-sharing/projection.ts";
import {
  parseKeyring,
  teamShareTokenDigest,
} from "../src/server/team-sharing/crypto.ts";
import {
  mutateTeamShare,
  resolveTeamShare,
  listTeamShares,
  previewCloudTeam,
} from "../src/server/team-sharing/service.ts";
import { mutateTeams } from "../src/server/db/teams.ts";
import {
  accountLock,
  teamFenceLock,
  purgeAccount,
} from "../src/server/db/account-lifecycle.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";

const uuid7 = () => {
  const t = Date.now().toString(16).padStart(12, "0");
  return t.slice(0, 8) + "-" + t.slice(8) + "-7" + randomUUID().slice(15);
};
const projection = projectPublicTeam({
  version: 1,
  id: "private-id",
  name: "Synthetic",
  strategyNotes: "Plan",
  slots: Array.from({ length: 6 }, () => ({ assignment: null })),
  sidekicks: { main: null, sub: null },
});
test(
  "A2 lifecycle on a disposable Neon database",
  { timeout: 300000 },
  async () => {
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtime = new URL(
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
    const name = "edenforge_a2_" + randomBytes(6).toString("hex");
    let admin: ReturnType<typeof openDatabase> | undefined;
    let app: ReturnType<typeof openDatabase> | undefined;
    let created = false;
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
      await seedCatalog(admin.db);
      process.env.NEON_AUTH_COOKIE_SECRET ??= randomBytes(32).toString("hex");
      const generation = String(
        (
          await admin.db.execute(
            sql`select generation from edenforge.cloud_team_control_backing where singleton`,
          )
        ).rows[0].generation,
      );
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='ready'`,
      );
      const ring = parseKeyring(
        JSON.stringify({
          current: 1,
          keys: { "1": randomBytes(32).toString("base64url") },
        }),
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
      // At capability 4 the legacy entry point is no longer the incomplete v2
      // purge it was fenced for being: it routes through the Sharing purge, which
      // restore itself depends on. It still refuses a malformed account id, and
      // purging an account that never existed is a safe no-op.
      await assert.rejects(
        purgeAccount(admin.db, "bad id"),
        /Invalid account ID/,
      );
      await purgeAccount(admin.db, "synthetic-old-maintenance");
      const account = "synthetic-a2";
      const command = {
        generation,
        commandId: uuid7(),
        operation: { kind: "create-guest", projection, expiration: "30" },
      };
      const [a, b] = await Promise.all([
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
      ]);
      assert.equal(a.token, b.token);
      assert.equal(a.shareId, b.shareId);
      assert.ok(a.token);
      assert.deepEqual(
        (await app.db.transaction((tx) => resolveTeamShare(tx, a.token!)))
          ?.projection,
        projection,
      );
      assert.equal(
        (await session("synthetic-other", (tx, id) => listTeamShares(tx, id)))
          .length,
        0,
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            {
              ...command,
              operation: { ...command.operation, expiration: "7" },
            },
            ring,
          ),
        ),
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            {
              ...command,
              commandId: uuid7(),
              operation: {
                ...command.operation,
                projection: { ...projection, name: "\ud800" },
              },
            },
            ring,
          ),
        ),
        (error: unknown) =>
          error instanceof Error &&
          error.message === "projection-invalid-encoding",
      );
      const newKey = randomBytes(32).toString("base64url");
      const oldKey = ring.keys.get(1)!.toString("base64url");
      const rotated = parseKeyring(
        JSON.stringify({ current: 2, keys: { "1": oldKey, "2": newKey } }),
      );
      assert.equal(
        (
          await session(account, (tx, id) =>
            mutateTeamShare(tx, id, command, rotated),
          )
        ).token,
        a.token,
      );
      const wrongKey = parseKeyring(
        JSON.stringify({
          current: 1,
          keys: { "1": randomBytes(32).toString("base64url") },
        }),
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(tx, id, command, wrongKey),
        ),
      );
      const noOldKey = parseKeyring(
        JSON.stringify({ current: 2, keys: { "2": newKey } }),
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(tx, id, command, noOldKey),
        ),
      );
      await assert.rejects(
        session(account, (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            { ...command, generation: randomUUID() },
            ring,
          ),
        ),
      );
      const stale = {
        ...command,
        commandId: "00000000-0000-7000-8000-000000000000",
      };
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, stale, ring)),
      );
      const revoke = {
        generation,
        commandId: uuid7(),
        operation: { kind: "revoke", shareId: a.shareId },
      };
      await session(account, (tx, id) => mutateTeamShare(tx, id, revoke));
      assert.equal(
        await app.db.transaction((tx) => resolveTeamShare(tx, a.token!)),
        null,
      );
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
      );
      const data = JSON.stringify(
        (
          await admin.db.execute(
            sql`select row_to_json(t) as row from edenforge.team_share_receipts t`,
          )
        ).rows,
      );
      assert.ok(!data.includes(a.token!));
      const databaseNow = async () =>
        Number(
          (
            await admin!.db.execute(
              sql`select floor(extract(epoch from clock_timestamp())*1000) as now`,
            )
          ).rows[0].now,
        );
      const waitForExpiry = async (deadline: number) => {
        const timeout = performance.now() + 30000;
        while ((await databaseNow()) < deadline) {
          if (performance.now() >= timeout)
            throw new Error("database clock did not reach deadline");
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      };
      // A command that expires while blocked on its command lock is rejected after lock acquisition.
      const waitAccount = "synthetic-expiring";
      const issued = (await databaseNow()) - 7 * 24 * 60 * 60 * 1000 + 12000;
      const stamp = issued.toString(16).padStart(12, "0");
      const expiringId =
        stamp.slice(0, 8) +
        "-" +
        stamp.slice(8) +
        "-7" +
        randomUUID().slice(15);
      const lockName = JSON.stringify([waitAccount, expiringId]);
      let releaseLock!: () => void;
      let reportLocked!: () => void;
      const locked = new Promise<void>((resolve) => {
        reportLocked = resolve;
      });
      const released = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      const holder = app.db.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${lockName},983046))`,
        );
        reportLocked();
        await released;
      });
      await locked;
      const blocked = session(waitAccount, (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: expiringId }, ring),
      ).then(
        () => "unexpected-success",
        (error: unknown) =>
          error instanceof Error && "code" in error
            ? error.code
            : "unexpected-error",
      );
      try {
        let observed = false;
        const waitLimit = performance.now() + 10000;
        while (performance.now() < waitLimit) {
          const row = (
            await admin.db.execute(
              sql`select exists(select 1 from pg_locks where database=(select oid from pg_database where datname=current_database()) and locktype='advisory' and not granted) as waiting`,
            )
          ).rows[0];
          if (row.waiting) {
            observed = true;
            break;
          }
        }
        assert.equal(
          observed,
          true,
          "command must wait on the held advisory lock",
        );
        await waitForExpiry(issued + 7 * 24 * 60 * 60 * 1000);
      } finally {
        releaseLock();
        await holder;
      }
      assert.equal(await blocked, "command-outside-window");
      assert.equal(
        Number(
          (
            await admin.db.execute(
              sql`select count(*) as n from edenforge.team_shares where user_id=${waitAccount}`,
            )
          ).rows[0].n,
        ),
        0,
      );
      // Existing Collection and hosted sharing operate against the migrated schema.
      const collectionAccount = "synthetic-collection";
      const saved = await session(collectionAccount, (tx, id) =>
        mutateCloudCollection(tx, id, {
          revision: 0,
          mutationId: randomUUID(),
          operation: {
            kind: "patch",
            patch: { forms: { aldo: { owned: true } }, points: { aldo: 7 } },
          },
        }),
      );
      assert.equal(saved.snapshot.revision, 1);
      assert.equal(
        (
          await session(collectionAccount, (tx, id) =>
            readCloudCollection(tx, id),
          )
        ).collection.points.aldo,
        7,
      );
      const privacy = { stellar: false, rarity: false, points: true };
      const existingShare = await session(collectionAccount, async (tx, id) => {
        const preview = await manageShare(
          tx,
          id,
          { action: "preview", revision: 1, privacy },
          "http://localhost:3000",
        );
        return manageShare(
          tx,
          id,
          {
            action: "create",
            revision: 1,
            privacy,
            review: (preview.body as { review: string }).review,
            expiration: "never",
          },
          "http://localhost:3000",
        );
      });
      assert.equal(existingShare.status, 201);
      const existingToken = new URL(
        (existingShare.body as { url: string }).url,
      ).hash.slice(3);
      const existingDigest = (await import("node:crypto"))
        .createHash("sha256")
        .update(existingToken)
        .digest("hex");
      // Resolution now runs behind the capability-4 guard, so the raw call
      // declares the runtime the same way the application paths do.
      assert.ok(
        await app.db.transaction(async (tx) => {
          await tx.execute(bridgeRuntime);
          return (
            await tx.execute(
              sql`select edenforge.resolve_collection_share_with_privacy(${existingDigest}) as value`,
            )
          ).rows[0].value;
        }),
      );
      // Cloud publication is bound to the confirmed revision and immutable projection.
      const cloudAccount = "synthetic-cloud";
      const teamResult = await session(cloudAccount, (tx, id) =>
        mutateTeams(tx, id, {
          generation,
          commandId: uuid7(),
          operation: { kind: "create", name: "Cloud source" },
        }),
      );
      const teamId = teamResult.teams![0].teamId;
      const review = await session(cloudAccount, (tx, id) =>
        previewCloudTeam(
          tx,
          id,
          { teamId, revision: 1, expiration: "30" },
          ring,
        ),
      );
      const cloudCommand = {
        generation,
        commandId: uuid7(),
        operation: {
          kind: "create-cloud",
          teamId,
          revision: 1,
          expiration: "30",
          review: review.review,
        },
      };
      const cloudShare = await session(cloudAccount, (tx, id) =>
        mutateTeamShare(tx, id, cloudCommand, ring),
      );
      await session(cloudAccount, (tx, id) =>
        mutateTeams(tx, id, {
          generation,
          commandId: uuid7(),
          operation: {
            kind: "edit",
            teamId,
            revision: 1,
            edit: { kind: "details", details: { name: "Changed source" } },
          },
        }),
      );
      await assert.rejects(
        session(cloudAccount, (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            { ...cloudCommand, commandId: uuid7() },
            ring,
          ),
        ),
      );
      await assert.rejects(
        session("synthetic-other", (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            { ...cloudCommand, commandId: uuid7() },
            ring,
          ),
        ),
      );
      assert.equal(
        (
          await app.db.transaction((tx) =>
            resolveTeamShare(tx, cloudShare.token!),
          )
        )?.projection.name,
        "Cloud source",
      );
      await assert.rejects(
        session("synthetic-other", (tx) => listTeamShares(tx, account)),
      );
      await session(cloudAccount, (tx, id) =>
        mutateTeams(tx, id, {
          generation,
          commandId: uuid7(),
          operation: { kind: "delete", teamId, revision: 2 },
        }),
      );
      assert.equal(
        (
          await app.db.transaction((tx) =>
            resolveTeamShare(tx, cloudShare.token!),
          )
        )?.projection.name,
        "Cloud source",
      );
      const expiringAccount = "synthetic-share-expiry";
      const expiringCommand = { ...command, commandId: uuid7() };
      const expiringShare = await session(expiringAccount, (tx, id) =>
        mutateTeamShare(tx, id, expiringCommand, ring),
      );
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`update edenforge.team_shares set created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 day' where user_id=${expiringAccount}`,
        );
      });
      assert.equal(
        await app.db.transaction((tx) =>
          resolveTeamShare(tx, expiringShare.token!),
        ),
        null,
      );
      await assert.rejects(
        session(expiringAccount, (tx, id) =>
          mutateTeamShare(tx, id, expiringCommand, ring),
        ),
      );

      // Queue both lock orders deliberately and observe pending advisory locks in PostgreSQL.
      const waitForWaiters = async (number: number) => {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
          const row = (
            await admin!.db.execute(
              sql`select count(*) as n from pg_locks where database=(select oid from pg_database where datname=current_database()) and locktype='advisory' and not granted`,
            )
          ).rows[0];
          if (Number(row.n) >= number) return;
        }
        throw new Error("Expected advisory lock wait was not observed");
      };
      for (const revokeFirst of [false, true]) {
        const raceAccount =
          "synthetic-resolver-" +
          (revokeFirst ? "revoke-first" : "resolve-first");
        const publication = await session(raceAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        );
        const digest = teamShareTokenDigest(publication.token!);
        let release!: () => void;
        let ready!: () => void;
        const readyPromise = new Promise<void>((resolve) => {
          ready = resolve;
        });
        const releasePromise = new Promise<void>((resolve) => {
          release = resolve;
        });
        const holder = app.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${digest},983048))`,
          );
          ready();
          await releasePromise;
        });
        await readyPromise;
        const resolveSnapshot = () =>
          app!.db.transaction((tx) => resolveTeamShare(tx, publication.token!));
        const revokeSnapshot = () =>
          session(raceAccount, (tx, id) =>
            mutateTeamShare(
              tx,
              id,
              {
                generation,
                commandId: uuid7(),
                operation: { kind: "revoke", shareId: publication.shareId },
              },
              ring,
            ),
          );
        let resolving: ReturnType<typeof resolveSnapshot>;
        let revoking: ReturnType<typeof revokeSnapshot>;
        try {
          if (revokeFirst) {
            revoking = revokeSnapshot();
            await waitForWaiters(1);
            resolving = resolveSnapshot();
          } else {
            resolving = resolveSnapshot();
            await waitForWaiters(1);
            revoking = revokeSnapshot();
          }
          await waitForWaiters(2);
        } finally {
          release();
          await holder;
        }
        const [seen] = await Promise.all([resolving!, revoking!]);
        assert.equal(seen === null, revokeFirst);
      }
      // An account purge and a creation serialize through the account lifecycle lock.
      for (const purgeFirst of [false, true]) {
        const raceAccount =
          "synthetic-purge-" + (purgeFirst ? "first" : "last");
        let release!: () => void;
        let ready!: () => void;
        const readyPromise = new Promise<void>((resolve) => {
          ready = resolve;
        });
        const releasePromise = new Promise<void>((resolve) => {
          release = resolve;
        });
        const holder = app.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(${accountLock(raceAccount)})`,
          );
          ready();
          await releasePromise;
        });
        await readyPromise;
        const creating = () =>
          session(raceAccount, (tx, id) =>
            mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
          ).then(
            (result) => ({ ok: true as const, result }),
            () => ({ ok: false as const }),
          );
        const purging = () => purgeTeamSharingAccount(admin!.db, raceAccount);
        let creation: ReturnType<typeof creating>;
        let purge: ReturnType<typeof purging>;
        try {
          if (purgeFirst) {
            purge = purging();
            await waitForWaiters(1);
            creation = creating();
          } else {
            creation = creating();
            await waitForWaiters(1);
            purge = purging();
          }
          await waitForWaiters(2);
        } finally {
          release();
          await holder;
        }
        const [created] = await Promise.all([creation!, purge!]);
        assert.equal(created.ok, !purgeFirst);
        if (created.ok)
          assert.equal(
            await app.db.transaction((tx) =>
              resolveTeamShare(tx, created.result.token!),
            ),
            null,
          );
      }
      // Retry and revoke are serialized by the owner inventory lock in both orders.
      for (const revokeFirst of [false, true]) {
        const raceAccount =
          "synthetic-retry-" + (revokeFirst ? "revoke-first" : "retry-first");
        const original = { ...command, commandId: uuid7() };
        const publication = await session(raceAccount, (tx, id) =>
          mutateTeamShare(tx, id, original, ring),
        );
        let release!: () => void;
        let ready!: () => void;
        const readyPromise = new Promise<void>((resolve) => {
          ready = resolve;
        });
        const releasePromise = new Promise<void>((resolve) => {
          release = resolve;
        });
        const holder = app.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${raceAccount},983047))`,
          );
          ready();
          await releasePromise;
        });
        await readyPromise;
        const retry = () =>
          session(raceAccount, (tx, id) =>
            mutateTeamShare(tx, id, original, ring),
          ).then(
            (result) => ({ ok: true as const, result }),
            () => ({ ok: false as const }),
          );
        const revoke = () =>
          session(raceAccount, (tx, id) =>
            mutateTeamShare(
              tx,
              id,
              {
                generation,
                commandId: uuid7(),
                operation: { kind: "revoke", shareId: publication.shareId },
              },
              ring,
            ),
          );
        let retried: ReturnType<typeof retry>;
        let revoked: ReturnType<typeof revoke>;
        try {
          if (revokeFirst) {
            revoked = revoke();
            await waitForWaiters(1);
            retried = retry();
          } else {
            retried = retry();
            await waitForWaiters(1);
            revoked = revoke();
          }
          await waitForWaiters(2);
        } finally {
          release();
          await holder;
        }
        const [result] = await Promise.all([retried!, revoked!]);
        assert.equal(result.ok, !revokeFirst);
        if (result.ok) assert.equal(result.result.token, publication.token);
      }
      // A write queued behind a recovery fence observes the new blocked state.
      let releaseFence!: () => void;
      let fenceReady!: () => void;
      const fenceReadyPromise = new Promise<void>((resolve) => {
        fenceReady = resolve;
      });
      const fenceReleasePromise = new Promise<void>((resolve) => {
        releaseFence = resolve;
      });
      const fencer = admin.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
        fenceReady();
        await fenceReleasePromise;
        await tx.execute(
          sql`update edenforge.cloud_team_control_backing set state='restore-blocked'`,
        );
      });
      await fenceReadyPromise;
      const blockedWrite = session("synthetic-fence", (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
      ).then(
        () => false,
        () => true,
      );
      try {
        await waitForWaiters(1);
      } finally {
        releaseFence();
        await fencer;
      }
      assert.equal(await blockedWrite, true);
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='ready'`,
      );
      // A write that entered first completes before the exclusive fence is installed.
      let releaseWrite!: () => void;
      let writeReady!: () => void;
      const writeReadyPromise = new Promise<void>((resolve) => {
        writeReady = resolve;
      });
      const writeReleasePromise = new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
      const precedingWrite = session(
        "synthetic-before-fence",
        async (tx, id) => {
          writeReady();
          await writeReleasePromise;
          return mutateTeamShare(
            tx,
            id,
            { ...command, commandId: uuid7() },
            ring,
          );
        },
      );
      await writeReadyPromise;
      const followingFence = admin.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
        await tx.execute(
          sql`update edenforge.cloud_team_control_backing set state='restore-blocked'`,
        );
      });
      try {
        await waitForWaiters(1);
      } finally {
        releaseWrite();
      }
      const [written] = await Promise.all([precedingWrite, followingFence]);
      assert.ok(written.token);
      assert.equal(
        await app.db.transaction((tx) => resolveTeamShare(tx, written.token!)),
        null,
      );
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='ready'`,
      );
      // Pruning an expired receipt cannot reopen the expired command.
      const expiredAccount = "synthetic-expired-cleanup";
      const expiredId = "00000000-0000-7000-8000-000000000000";
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`insert into edenforge.team_share_receipts(user_id,command_id,generation,request_hash,expires_at,operation,share_id,key_version) values (${expiredAccount},${expiredId}::uuid,${generation}::uuid,repeat('0',64),to_timestamp(0)+interval '7 days','create',${randomUUID()}::uuid,1)`,
        );
      });
      const pruned = await session(expiredAccount, (tx) =>
        tx.execute(
          sql`delete from edenforge.team_share_receipts where user_id=${expiredAccount} returning command_id`,
        ),
      );
      assert.equal(pruned.rows.length, 1);
      await assert.rejects(
        session(expiredAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: expiredId }, ring),
        ),
      );
      // Stored snapshots with unexpected private fields fail strict validation.
      const invalidAccount = "synthetic-invalid-snapshot";
      const invalidPublication = await session(invalidAccount, (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
      );
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`update edenforge.team_shares set projection=projection||'{"private":"synthetic"}'::jsonb where user_id=${invalidAccount}`,
        );
      });
      assert.equal(
        await app.db.transaction((tx) =>
          resolveTeamShare(tx, invalidPublication.token!),
        ),
        null,
      );
      // An expiring retry and receipt cleanup serialize in both queue orders.
      for (const cleanupFirst of [false, true]) {
        const raceAccount =
          "synthetic-cleanup-" + (cleanupFirst ? "first" : "last");
        const issued = (await databaseNow()) - 7 * 24 * 60 * 60 * 1000 + 12000;
        const stamp = issued.toString(16).padStart(12, "0");
        const expiringCommand = {
          ...command,
          commandId:
            stamp.slice(0, 8) +
            "-" +
            stamp.slice(8) +
            "-7" +
            randomUUID().slice(15),
        };
        await session(raceAccount, (tx, id) =>
          mutateTeamShare(tx, id, expiringCommand, ring),
        );
        let release!: () => void;
        let ready!: () => void;
        const readyPromise = new Promise<void>((resolve) => {
          ready = resolve;
        });
        const releasePromise = new Promise<void>((resolve) => {
          release = resolve;
        });
        const holder = app.db.transaction(async (tx) => {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${raceAccount},983047))`,
          );
          ready();
          await releasePromise;
        });
        await readyPromise;
        const retry = () =>
          session(raceAccount, (tx, id) =>
            mutateTeamShare(tx, id, expiringCommand, ring),
          ).then(
            () => "unexpected-success",
            (error: unknown) =>
              error instanceof Error && "code" in error
                ? error.code
                : "unexpected-error",
          );
        const cleanup = () =>
          session(raceAccount, (tx, id) =>
            mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
          );
        let retried: ReturnType<typeof retry>;
        let cleaned: ReturnType<typeof cleanup>;
        try {
          if (cleanupFirst) {
            cleaned = cleanup();
            await waitForWaiters(1);
            retried = retry();
          } else {
            retried = retry();
            await waitForWaiters(1);
            cleaned = cleanup();
          }
          await waitForWaiters(2);
          await waitForExpiry(issued + 7 * 24 * 60 * 60 * 1000);
        } finally {
          release();
          await holder;
        }
        const [rejected] = await Promise.all([retried!, cleaned!]);
        assert.equal(rejected, "command-outside-window");
        assert.equal(
          Number(
            (
              await admin.db.execute(
                sql`select count(*) as n from edenforge.team_share_receipts where user_id=${raceAccount} and command_id=${expiringCommand.commandId}::uuid`,
              )
            ).rows[0].n,
          ),
          0,
        );
      }
      // The resolver has no PUBLIC execute privilege, and runtime cannot modify snapshots.
      const grants = (
        await admin.db.execute(
          sql`select has_function_privilege('public','edenforge.resolve_team_share(text)','execute') as public_execute, has_column_privilege('edenforge_runtime','edenforge.team_shares','projection','update') as snapshot_update`,
        )
      ).rows[0];
      assert.equal(grants.public_execute, false);
      assert.equal(grants.snapshot_update, false);
      await assert.rejects(
        session("synthetic-other", (tx) =>
          tx.execute(
            sql`update edenforge.team_shares set projection='{}'::jsonb`,
          ),
        ),
      );
      // An insert failure after publication must roll back the publication as well.
      await admin.db.execute(
        sql`create function edenforge.a2_test_fail_receipt() returns trigger language plpgsql as 'begin raise exception ''synthetic receipt failure''; end'`,
      );
      await admin.db.execute(
        sql`create trigger a2_test_fail_receipt before insert on edenforge.team_share_receipts for each row execute function edenforge.a2_test_fail_receipt()`,
      );
      const rollbackAccount = "synthetic-rollback";
      await assert.rejects(
        session(rollbackAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      assert.equal(
        Number(
          (
            await admin.db.execute(
              sql`select count(*) as n from edenforge.team_shares where user_id=${rollbackAccount}`,
            )
          ).rows[0].n,
        ),
        0,
      );
      await admin.db.execute(
        sql`drop trigger a2_test_fail_receipt on edenforge.team_share_receipts`,
      );
      await admin.db.execute(
        sql`drop function edenforge.a2_test_fail_receipt()`,
      );
      // Concurrent creators competing for the final active slot cannot exceed quota.
      const quotaAccount = "synthetic-quota";
      for (let i = 0; i < 11; i++)
        await session(quotaAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        );
      const quotaResults = await Promise.allSettled(
        [0, 1].map(() =>
          session(quotaAccount, (tx, id) =>
            mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
          ),
        ),
      );
      assert.equal(
        quotaResults.filter((r) => r.status === "fulfilled").length,
        1,
      );
      assert.equal(
        quotaResults.filter((r) => r.status === "rejected").length,
        1,
      );
      assert.equal(
        Number(
          (
            await admin.db.execute(
              sql`select count(*) as n from edenforge.team_shares where user_id=${quotaAccount} and revoked_at is null`,
            )
          ).rows[0].n,
        ),
        12,
      );
      // The retained quota prunes only inactive publications, preserving live snapshots.
      const retainedAccount = "synthetic-retained";
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`insert into edenforge.team_shares(user_id,token_digest,projection,created_at,expires_at) select ${retainedAccount},encode(sha256(convert_to('retained-'||n::text,'UTF8')),'hex'),${JSON.stringify(projection)}::jsonb,clock_timestamp()-interval '2 days',clock_timestamp()-interval '1 day' from generate_series(1,63) as n`,
        );
      });
      const retainedLive = await session(retainedAccount, (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
      );
      await session(retainedAccount, (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
      );
      assert.equal(
        Number(
          (
            await admin.db.execute(
              sql`select count(*) as n from edenforge.team_shares where user_id=${retainedAccount}`,
            )
          ).rows[0].n,
        ),
        64,
      );
      assert.ok(
        await app.db.transaction((tx) =>
          resolveTeamShare(tx, retainedLive.token!),
        ),
      );
      // An inconsistent receipt counter is rejected rather than repaired silently.
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`update edenforge.team_share_receipt_counts set receipts=3 where user_id=${retainedAccount}`,
        );
      });
      await assert.rejects(
        session(retainedAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      // Fill the general receipt budget with synthetic unexpired receipts; revocation has a separate reserve.
      const quotaList = await session(quotaAccount, (tx, id) =>
        listTeamShares(tx, id),
      );
      const target = String(quotaList[0].id);
      const filler = JSON.stringify(Array.from({ length: 244 }, () => uuid7()));
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`insert into edenforge.team_share_receipts(user_id,command_id,generation,request_hash,expires_at,operation,share_id,key_version) select ${quotaAccount},value::uuid,${generation}::uuid,repeat('0',64),to_timestamp((('x'||substring(replace(value,'-',''),1,12))::bit(48)::bigint)::double precision/1000)+interval '7 days','create',${target}::uuid,1 from jsonb_array_elements_text(${filler}::jsonb)`,
        );
        await tx.execute(
          sql`update edenforge.team_share_receipt_counts set receipts=256 where user_id=${quotaAccount}`,
        );
      });
      await assert.rejects(
        session(quotaAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      const reserved = await session(quotaAccount, (tx, id) =>
        mutateTeamShare(
          tx,
          id,
          {
            generation,
            commandId: uuid7(),
            operation: { kind: "revoke", shareId: target },
          },
          ring,
        ),
      );
      assert.equal(reserved.revoked, true);
      const sizes = (
        await admin.db.execute(
          sql`select octet_length(${JSON.stringify(projection)}::text) as input_bytes, octet_length(${JSON.stringify(projection)}::jsonb::text) as jsonb_bytes`,
        )
      ).rows[0];
      assert.ok(
        Number(sizes.input_bytes) > 0 && Number(sizes.jsonb_bytes) < 81920,
      );
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='restore-blocked'`,
      );
      await assert.rejects(
        session(quotaAccount, (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      assert.equal(
        await app.db.transaction((tx) => resolveTeamShare(tx, a.token!)),
        null,
      );
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='disabled'`,
      );
      const live = await session(account, (tx, id) =>
        mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
      );
      assert.ok(live.token);
      await purgeTeamSharingAccount(admin.db, account);
      assert.equal(
        await app.db.transaction((tx) => resolveTeamShare(tx, live.token!)),
        null,
      );
      await assert.rejects(
        session(account, (tx, id) => mutateTeamShare(tx, id, command, ring)),
      );
      assert.equal(
        Number(
          (
            await admin.db.execute(
              sql`select count(*) as n from edenforge.team_shares where user_id=${account}`,
            )
          ).rows[0].n,
        ),
        0,
      );
      // Missing recovery control cannot expose or mutate private state.
      await admin.db.execute(
        sql`truncate edenforge.cloud_team_control_backing`,
      );
      await assert.rejects(
        session("synthetic-missing-control", (tx, id) =>
          mutateTeamShare(tx, id, { ...command, commandId: uuid7() }, ring),
        ),
      );
      const missingControlResolution = await app.db
        .transaction((tx) => resolveTeamShare(tx, cloudShare.token!))
        .catch(() => null);
      assert.equal(missingControlResolution, null);
    } finally {
      await Promise.allSettled([app?.close(), admin?.close()]);
      if (created)
        await root.db.execute(
          sql`drop database ${sql.identifier(name)} with (force)`,
        );
      await root.close();
    }
  },
);
