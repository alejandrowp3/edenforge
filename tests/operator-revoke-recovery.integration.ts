/**
 * R9 recovery rehearsal on the existing v4 contract (not the proposed v5): operator revocations through a
 * verified checkpoint, a restore of that checkpoint, and a restore of an older cut that predates one of them.
 *
 * It reuses the approved workflow unchanged, as tests/strategy-requests-recovery.integration.ts does: custody is
 * initialized, Strategy Requests are activated, each cut identity is issued against the live source, the capture
 * is cloned, its signed pair is exported from the clone and recorded as a checkpoint, and every restore runs
 * through restoreSharingDatabase into an empty, migrated and seeded target. The revocation is reapplied with the
 * real command line and its typed confirmation, as the operator would from the private operations record.
 *
 * Disposable EdenForge-QA only (same attestation and marker as test:operator-revoke). Synthetic data only.
 *   pnpm test:operator-revoke-recovery
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { sql, type SQL } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import {
  grantAdministrator,
  listAdministrators,
  revokeAdministrator,
} from "../src/server/admin/grants.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  writeProgress,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import { manageShare, resolveShare } from "../src/server/db/shares.ts";
import { mutateTeams } from "../src/server/db/teams.ts";
import { projectPublicTeam } from "../src/features/team-sharing/projection.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  mutateTeamShare,
  resolveTeamShare,
} from "../src/server/team-sharing/service.ts";
import {
  activateStrategyRequests,
  backupSharingDatabase,
  fenceAndExportSharingLedger,
  issueSharingCut,
  restoreSharingDatabase,
  rotateStrategyAfterRestore,
  verifySharingCheckpoint,
} from "../src/server/db/sharing-recovery.ts";
import {
  initializeRecoveryCustody,
  issueCut,
  readRecoveryCustody,
  recordActivation,
  recordCheckpoint,
} from "../src/server/db/recovery-custody.ts";
import {
  inspectSharedLink,
  revokeSharedLink,
} from "../src/server/sharing/operator-revoke.ts";
import {
  parseRevokeTarget,
  type RevokeFeature,
} from "../src/server/sharing/revoke-target.ts";

type Handle = ReturnType<typeof openDatabase>;
type Db = Handle["db"];
const key = randomBytes(32);
const releaseSha = randomBytes(20).toString("hex");
const ring = parseKeyring(
  JSON.stringify({
    current: 1,
    keys: { 1: randomBytes(32).toString("base64url") },
  }),
);
const uuid7 = () => {
  const stamp = Date.now().toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
};
const team = projectPublicTeam({
  version: 1,
  id: "private-source-id",
  name: "Synthetic recovery team",
  purpose: "R9 rehearsal",
  strategyNotes: "Synthetic.",
  slots: [
    { assignment: { id: "private-a", formId: "aldo" } },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
  ],
  sidekicks: { main: null, sub: null },
});

test(
  "R9 revocations through a v4 checkpoint, its restore, and an older-cut restore with reapplication",
  { timeout: 900_000 },
  async (t) => {
    const ownerUrl = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtimeUrl = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(ownerUrl.pathname, "/edenforge_test");
    await verifyDisposableQaTarget(process.env, "strategy-p4");
    assert.equal(
      runtimeUrl.hostname.replace("-pooler.", "."),
      ownerUrl.hostname,
    );
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const temporary = await mkdtemp(join(tmpdir(), "edenforge-r9-recovery-"));
    const custodyFile = join(temporary, "custody");
    const suffix = randomBytes(5).toString("hex");
    const names: string[] = [];
    const handles: Handle[] = [];
    process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT = "1";
    process.env.NEON_AUTH_COOKIE_SECRET ??= randomBytes(32).toString("hex");
    const run = async (db: Pick<Db, "execute">, query: SQL) =>
      (await db.execute(query)).rows;
    const urls = (database: string) => {
      const admin = new URL(ownerUrl),
        pooled = new URL(runtimeUrl);
      admin.pathname = pooled.pathname = "/" + database;
      return { admin, pooled };
    };
    const create = async (label: string) => {
      const name = "edenforge_r9r_" + label + "_" + suffix;
      await run(root.db, sql`create database ${sql.identifier(name)}`);
      names.push(name);
      const { admin, pooled } = urls(name);
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = pooled.href;
      const ownerHandle = openDatabase(
        "EDENFORGE_TEST_MIGRATION_DATABASE_URL",
        4,
      );
      const runtimeHandle = openDatabase("EDENFORGE_TEST_DATABASE_URL", 8);
      handles.push(ownerHandle, runtimeHandle);
      await migrate(ownerHandle.db, {
        migrationsFolder: "drizzle",
        migrationsSchema: "edenforge_migrations",
      });
      await seedCatalog(ownerHandle.db);
      const [control] = await run(
        ownerHandle.db,
        sql`select source_id,generation from edenforge.cloud_team_control_backing`,
      );
      return {
        name,
        admin: ownerHandle.db,
        runtime: runtimeHandle.db,
        adminUrl: admin,
        pooledUrl: pooled,
        target: { database: name, sourceId: String(control.source_id) },
        generation: String(control.generation),
      };
    };
    type Installation = Awaited<ReturnType<typeof create>>;
    const as = <T>(
      db: Db,
      account: string,
      work: (tx: CollectionTransaction, id: string) => Promise<T>,
    ) =>
      withCollectionSession(async () => ({ user: { id: account } }), work, db);
    /** What a visitor gets from each installation's own resolvers. */
    const opens = async (
      at: Installation,
      feature: RevokeFeature,
      token: string,
    ) => {
      if (feature === "team")
        return (
          (await at.runtime.transaction((tx) =>
            resolveTeamShare(tx, token),
          )) !== null
        );
      process.env.EDENFORGE_DATABASE_URL = at.pooledUrl.href;
      return (await resolveShare(token)).success;
    };
    const generationOf = async (at: Installation) =>
      String(
        (
          await run(
            at.admin,
            sql`select generation from edenforge.cloud_team_control_backing`,
          )
        )[0].generation,
      );
    const stateOf = async (at: Installation) =>
      String(
        (
          await run(
            at.admin,
            sql`select state from edenforge.cloud_team_control_backing`,
          )
        )[0].state,
      );
    const operate = async (db: Db, feature: RevokeFeature, id: string) => {
      const found = await inspectSharedLink(db, parseRevokeTarget(feature, id));
      assert.ok(found, `${feature} ${id} not found`);
      return revokeSharedLink(db, found);
    };
    /** The approved capture: cut identity on the live source, clone, export from the clone, record. */
    const checkpoint = async (sourceDb: Installation, label: string) => {
      await issueSharingCut(sourceDb.admin, sourceDb.target, (origin) =>
        issueCut(custodyFile, key, origin).then((issued) => issued.identity),
      );
      const cloneName = "edenforge_r9r_" + label + "_" + suffix;
      await run(
        root.db,
        sql`alter database ${sql.identifier(sourceDb.name)} allow_connections false`,
      );
      try {
        await run(
          root.db,
          sql`select pg_terminate_backend(pid,5000) from pg_stat_activity
            where datname=${sourceDb.name} and backend_type='client backend'`,
        );
        await run(
          root.db,
          sql`create database ${sql.identifier(cloneName)} template ${sql.identifier(sourceDb.name)}`,
        );
        names.push(cloneName);
      } finally {
        await run(
          root.db,
          sql`alter database ${sql.identifier(sourceDb.name)} allow_connections true`,
        );
      }
      const cloneUrl = urls(cloneName).admin;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = cloneUrl.href;
      const clone = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      handles.push(clone);
      const custody = await readRecoveryCustody(custodyFile, key);
      const pair = {
        encrypted: await backupSharingDatabase(
          clone.db,
          key,
          cloneUrl.href,
          custody,
        ),
        signed: await fenceAndExportSharingLedger(
          clone.db,
          key,
          cloneUrl.href,
          custody,
        ),
      };
      await recordCheckpoint(
        custodyFile,
        key,
        verifySharingCheckpoint(
          pair,
          key,
          await readRecoveryCustody(custodyFile, key),
        ),
      );
      return pair;
    };

    try {
      const source = await create("source");
      const latest = await create("latest");
      const older = await create("older");
      await initializeRecoveryCustody(custodyFile, source.target.sourceId, key);
      await activateStrategyRequests(
        source.admin,
        source.target,
        (lineage, generation) =>
          recordActivation(custodyFile, lineage, key, {
            activationGeneration: generation,
            activationRelease: releaseSha,
          }),
      );
      await source.admin.transaction(async (tx) => {
        await tx.execute(
          sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
        );
        await tx.execute(
          sql`update edenforge.cloud_team_control set state='ready' where state='disabled'`,
        );
      });
      const generation = await generationOf(source);
      // A1-R: an administrator of the source, which no restore may carry to a target.
      const sourceAdmin = "r9radmin" + suffix;
      await grantAdministrator(source.admin, sourceAdmin);

      // ------------------------------------------------ synthetic installation
      const alice = "r9ralice" + suffix;
      const bob = "r9rbob" + suffix;
      const reader = "r9rreader" + suffix;
      const privacy = { stellar: true, rarity: true, points: true };
      const publishCollection = (account: string) =>
        as(source.runtime, account, async (tx, user) => {
          await writeProgress(tx, user, {
            forms: { aldo: { owned: true, rarity: 4 } },
            points: {},
          });
          await tx.execute(
            sql`insert into edenforge.collection_revisions (user_id) values (${user}) on conflict do nothing`,
          );
          const [current] = (
            await tx.execute(
              sql`select revision from edenforge.collection_revisions where user_id=${user}`,
            )
          ).rows;
          const revision = Number(current.revision);
          const preview = await manageShare(
            tx,
            user,
            { action: "preview", revision, privacy },
            "https://edenforge.example",
          );
          const made = await manageShare(
            tx,
            user,
            {
              action: "create",
              revision,
              privacy,
              expiration: "never",
              review: (preview.body as { review: string }).review,
            },
            "https://edenforge.example",
          );
          assert.equal(made.status, 201);
          const body = made.body as { id: string; url: string };
          return {
            id: String(body.id),
            token: new URL(body.url).hash.slice("#s=".length),
          };
        });
      const publishTeam = async (account: string) => {
        const made = await as(source.runtime, account, (tx, user) =>
          mutateTeamShare(
            tx,
            user,
            {
              generation,
              commandId: uuid7(),
              operation: {
                kind: "create-guest",
                projection: team,
                expiration: "never",
              },
            },
            ring,
          ),
        );
        return { id: String(made.shareId), token: String(made.token) };
      };
      const copy = (token: string) =>
        as(source.runtime, reader, (tx, user) =>
          mutateTeams(tx, user, {
            generation,
            commandId: uuid7(),
            operation: { kind: "import-share", token },
          } as never),
        );
      const revokedBeforeCollection = await publishCollection(alice);
      const revokedBeforeTeam = await publishTeam(alice);
      const revokedAfterTeam = await publishTeam(alice);
      const unrelatedCollection = await publishCollection(bob);
      const unrelatedTeam = await publishTeam(bob);
      await copy(revokedBeforeTeam.token);
      await copy(revokedAfterTeam.token);
      await as(source.runtime, reader, (tx, user) =>
        writeProgress(tx, user, {
          forms: { aldo: { owned: true, rarity: 5 } },
          points: {},
        }),
      );
      /**
       * The reader's private data (saved teams and collection), read the same way on every installation: as the
       * owner under the maintenance capability, because a restored installation is still `disabled` and refuses
       * player reads until it is opened.
       */
      const readerData = async (at: Installation) =>
        at.admin.transaction(async (tx) => {
          await tx.execute(
            sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
          );
          const [row] = (
            await tx.execute(sql`select
              (select jsonb_agg(jsonb_build_array(team_id,team,revision,origin) order by team_id)
                from edenforge.teams where user_id=${reader}) as teams,
              (select jsonb_agg(to_jsonb(f) order by f.form_id)
                from edenforge.collection_forms f where f.user_id=${reader}) as forms`)
          ).rows;
          return row as { teams: unknown[] | null; forms: unknown[] | null };
        });
      const readerBefore = await readerData(source);
      assert.equal(readerBefore.teams?.length, 2);
      assert.equal(readerBefore.forms?.length, 1);

      // Revoked before the first checkpoint.
      assert.equal(
        (await operate(source.admin, "collection", revokedBeforeCollection.id))
          .outcome,
        "revoked",
      );
      assert.equal(
        (await operate(source.admin, "team", revokedBeforeTeam.id)).outcome,
        "revoked",
      );
      const cut1 = await checkpoint(source, "cut1");

      // Revoked after the first checkpoint, and kept in the private operations record.
      const recorded = await operate(source.admin, "team", revokedAfterTeam.id);
      assert.equal(recorded.outcome, "revoked");
      const cut2 = await checkpoint(source, "cut2");

      // ------------------------------------------------ A1-R: administrator records on a target (F65-01)
      await t.test(
        "a target that holds administrator records is refused and left as it was",
        async () => {
          const stale = "r9rstale" + suffix;
          await grantAdministrator(latest.admin, stale);
          const snapshot = async () => {
            const [row] = await run(
              latest.admin,
              sql`select
                (select to_jsonb(b) from edenforge.cloud_team_control_backing b) as control,
                (select jsonb_agg(to_jsonb(a)) from edenforge.administrators a) as administrators,
                (select count(*) from edenforge.collection_forms)::int
                  + (select count(*) from edenforge.collection_shares)::int
                  + (select count(*) from edenforge.teams)::int
                  + (select count(*) from edenforge.team_shares)::int
                  + (select count(*) from edenforge.strategy_requests)::int as players`,
            );
            return row;
          };
          const refused = async () => {
            const before = await snapshot();
            assert.equal(before.players, 0);
            await assert.rejects(
              restoreSharingDatabase(
                latest.admin,
                latest.target,
                async () => cut2,
                key,
                { loadCustody: () => readRecoveryCustody(custodyFile, key) },
              ),
              /holds administrator records/,
            );
            // An earlier build has no such check. Its restore begins with this statement.
            await assert.rejects(
              latest.admin.transaction(async (tx) => {
                await tx.execute(
                  sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
                );
                await tx.execute(
                  sql`update edenforge.cloud_team_control set state='restore-blocked' where singleton`,
                );
              }),
              (error: Error) =>
                /holds administrator records/.test(
                  String((error.cause as Error | undefined)?.message ?? error),
                ),
            );
            assert.deepEqual(await snapshot(), before);
            assert.equal(await stateOf(latest), "disabled");
          };
          await refused();
          // A revoked record is still a record.
          await revokeAdministrator(latest.admin, stale);
          await refused();
          // Only a deliberate act of the owner empties the table; no tool does it.
          await latest.admin.transaction(async (tx) => {
            await tx.execute(
              sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
            );
            await tx.execute(sql`delete from edenforge.administrators`);
          });
        },
      );

      // ------------------------------------------------ restore of the latest checkpoint
      await t.test(
        "a revocation before the restored checkpoint stays in force; unrelated links and copies are kept",
        async () => {
          await restoreSharingDatabase(
            latest.admin,
            latest.target,
            async () => cut2,
            key,
            { loadCustody: () => readRecoveryCustody(custodyFile, key) },
          );
          assert.equal(await stateOf(latest), "disabled");
          assert.equal((await listAdministrators(source.admin)).length, 1);
          assert.deepEqual(await listAdministrators(latest.admin), []);
          assert.equal(
            await opens(latest, "collection", revokedBeforeCollection.token),
            false,
          );
          assert.equal(
            await opens(latest, "team", revokedBeforeTeam.token),
            false,
          );
          assert.equal(
            await opens(latest, "team", revokedAfterTeam.token),
            false,
          );
          assert.equal(
            await opens(latest, "collection", unrelatedCollection.token),
            true,
          );
          assert.equal(await opens(latest, "team", unrelatedTeam.token), true);
          assert.deepEqual(await readerData(latest), readerBefore);

          // Neither the source's administrator nor anyone else holds authority here until the owner grants it.
          const adminUrl = new URL(
            process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL ?? "about:blank",
          );
          adminUrl.pathname = "/" + latest.name;
          const previous = process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL;
          process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL = adminUrl.href;
          const login = openDatabase("EDENFORGE_TEST_ADMIN_DATABASE_URL");
          handles.push(login);
          process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL = previous;
          const overview = () =>
            login.db.transaction(
              async (tx) => {
                await tx.execute(
                  sql`select set_config('edenforge.admin_actor', ${sourceAdmin}::text || ':' || pg_current_xact_id()::text, true)`,
                );
                await tx.execute(sql`select edenforge.admin_overview()`);
              },
              { isolationLevel: "read committed" },
            );
          const unavailable = (error: Error) =>
            String((error.cause as Error | undefined)?.message ?? error) ===
            "admin-unavailable";
          await latest.admin.transaction(async (tx) => {
            await tx.execute(
              sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
            );
            await tx.execute(
              sql`update edenforge.cloud_team_control set state='ready' where state='disabled'`,
            );
          });
          await assert.rejects(overview(), unavailable);
          await grantAdministrator(latest.admin, sourceAdmin);
          await overview();
        },
      );

      // ------------------------------------------------ restore of an older cut
      await t.test(
        "an older cut brings back a later revocation until the operator reapplies it, before the installation is exposed",
        async () => {
          // The existing v4 rule: an older cut needs explicit authorization and ends restore-blocked.
          await assert.rejects(
            restoreSharingDatabase(
              older.admin,
              older.target,
              async () => cut1,
              key,
              {
                loadCustody: () => readRecoveryCustody(custodyFile, key),
              },
            ),
            /older than the latest verified checkpoint/,
          );
          await restoreSharingDatabase(
            older.admin,
            older.target,
            async () => cut1,
            key,
            {
              loadCustody: () => readRecoveryCustody(custodyFile, key),
              rotate: true,
            },
          );
          assert.equal(await stateOf(older), "restore-blocked");
          assert.deepEqual(await listAdministrators(older.admin), []);
          // The operator command does not run in restore-blocked.
          await assert.rejects(
            operate(older.admin, "team", revokedAfterTeam.id),
            /revoke-unavailable/,
          );
          await rotateStrategyAfterRestore(
            older.admin,
            older.target,
            await readRecoveryCustody(custodyFile, key),
            ring,
          );
          assert.equal(await stateOf(older), "disabled");

          // The limitation: the cut predates the revocation, so the link is live again in this installation, and
          // both resolvers already serve links in `disabled`.
          const [row] = await run(
            older.admin,
            sql`select revoked_at from edenforge.team_shares where id=${revokedAfterTeam.id}::uuid`,
          );
          assert.equal(row.revoked_at, null);
          assert.equal(
            await opens(older, "team", revokedAfterTeam.token),
            true,
            "the older cut did not bring the link back; the limitation was not demonstrated",
          );
          // Revocations before the cut are still in force.
          assert.equal(
            await opens(older, "team", revokedBeforeTeam.token),
            false,
          );
          assert.equal(
            await opens(older, "collection", revokedBeforeCollection.token),
            false,
          );

          // Reapplication from the operations record: the real command, the same typed confirmation.
          const reapply = (input: string) =>
            spawnSync(
              process.execPath,
              [
                "--conditions=react-server",
                "scripts/database.ts",
                "revoke-link",
                "team",
                recorded.outcome === "revoked" ? recorded.shareId : "",
                older.adminUrl.hostname,
                older.name,
              ],
              {
                encoding: "utf8",
                input,
                timeout: 120_000,
                env: {
                  PATH: process.env.PATH,
                  SystemRoot: process.env.SystemRoot,
                  // Undefined on Neon. On a disposable PostgreSQL it preloads the stand-in driver (tests/local).
                  NODE_OPTIONS: process.env.NODE_OPTIONS,
                  EDENFORGE_MIGRATION_DATABASE_URL: older.adminUrl.href,
                } as unknown as NodeJS.ProcessEnv,
              },
            );
          const cancelled = reapply("\n");
          assert.equal(cancelled.status, 3, cancelled.stderr);
          assert.equal(
            await opens(older, "team", revokedAfterTeam.token),
            true,
          );
          const done = reapply(`${revokedAfterTeam.id}\n`);
          assert.equal(done.status, 0, done.stderr);
          assert.match(
            done.stdout,
            new RegExp(
              ` revoke-link team revoked share=${revokedAfterTeam.id} `,
            ),
          );
          assert.doesNotMatch(done.stdout + done.stderr, /[a-f0-9]{64}/);
          assert.ok(
            !(done.stdout + done.stderr).includes(revokedAfterTeam.token),
          );
          // A new revocation time: the original one is not recoverable from an older cut.
          assert.ok(
            !done.stdout.includes(
              `revoked-at=${recorded.outcome === "revoked" ? recorded.revokedAt : ""}`,
            ),
          );

          assert.equal(
            await opens(older, "team", revokedAfterTeam.token),
            false,
          );
          assert.equal(
            await opens(older, "collection", unrelatedCollection.token),
            true,
          );
          assert.equal(await opens(older, "team", unrelatedTeam.token), true);
          // The legitimate copies and the reader's own data are those of the cut, untouched by reapplication.
          assert.deepEqual(await readerData(older), readerBefore);
          assert.equal(await stateOf(older), "disabled");
        },
      );
    } finally {
      await Promise.allSettled(handles.map((handle) => handle.close()));
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerUrl.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
      for (const name of names.reverse())
        await run(
          root.db,
          sql`drop database if exists ${sql.identifier(name)} with (force)`,
        ).catch(() => []);
      await root.close();
      await rm(temporary, { recursive: true, force: true });
    }
  },
);
