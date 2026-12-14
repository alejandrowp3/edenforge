/**
 * R9 operator link revocation and Strategy Request lookup on a real database.
 *
 * Links are published through the shipped owner services and opened through the shipped resolvers, so every
 * "before" and "after" is what a visitor would get. The operator commands run both as functions and as the real
 * command line, with its confirmation, exit codes and output.
 *
 * Disposable EdenForge-QA only: the same attestation and marker as the takedown rehearsal (scripts/disposable-qa).
 * Each run creates its own database and drops it afterwards. Synthetic accounts and content only.
 *   pnpm test:operator-revoke
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { sql, type SQL } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  writeProgress,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import {
  accountLock,
  teamFenceLock,
} from "../src/server/db/account-lifecycle.ts";
import { manageShare, resolveShare } from "../src/server/db/shares.ts";
import { mutateTeams, readTeams } from "../src/server/db/teams.ts";
import { projectPublicTeam } from "../src/features/team-sharing/projection.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  mutateTeamShare,
  resolveTeamShare,
} from "../src/server/team-sharing/service.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";
import {
  inspectSharedLink,
  revokeSharedLink,
} from "../src/server/sharing/operator-revoke.ts";
import {
  parseRequestReference,
  parseRevokeTarget,
  type RevokeFeature,
  type RevokeResult,
} from "../src/server/sharing/revoke-target.ts";
import { findStrategyRequest } from "../src/server/strategy-requests/find-request.ts";
import {
  previewStrategySnapshot,
  runStrategyCommand,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import { requestTokenDigest } from "../src/server/strategy-requests/crypto.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";

type Handle = ReturnType<typeof openDatabase>;
type Db = Handle["db"];

const ring = parseKeyring(
  JSON.stringify({
    current: 1,
    keys: { 1: randomBytes(32).toString("base64url") },
  }),
);
const v7 = () => {
  const stamp = Date.now().toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
};
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const codeOf = (error: unknown): string => {
  let at = error;
  while (at instanceof Error && at.cause) at = at.cause;
  if (at && typeof at === "object" && "code" in at)
    return String((at as { code: unknown }).code);
  return at instanceof Error ? at.message : String(at);
};
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "(succeeded)",
    (error: unknown) => codeOf(error),
  );
const source = projectPublicTeam({
  version: 1,
  id: "private-source-id",
  name: "Synthetic R9 team",
  purpose: "Operator revocation",
  strategyNotes: "Synthetic notes.",
  slots: [
    {
      intent: "Opener",
      assignment: { id: "private-a", formId: "aldo", notes: "Lead" },
    },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
  ],
  sidekicks: { main: { kind: "catalog", formId: "amy" }, sub: null },
});

test(
  "R9 operator revocation and request lookup on a disposable database",
  { timeout: 900_000 },
  async (t) => {
    const ownerUrl = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtimeUrl = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    // Before anything is provisioned: the authorized EdenForge-QA project, the server's own attestation and the
    // harness's disposable marker. Any other target is refused here.
    await verifyDisposableQaTarget(process.env, "strategy-p4");
    assert.equal(
      runtimeUrl.hostname.replace("-pooler.", "."),
      ownerUrl.hostname,
    );
    assert.equal(ownerUrl.pathname, "/edenforge_test");

    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const suffix = randomBytes(5).toString("hex");
    const name = "edenforge_revoke_" + suffix;
    const admin = new URL(ownerUrl);
    const player = new URL(runtimeUrl);
    admin.pathname = player.pathname = "/" + name;
    const handles: Handle[] = [];
    // Every held transaction registers its release here, so a failed assertion cannot leave one open.
    const releases = new Set<() => void>();
    let created = false;
    try {
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      created = true;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
      // The collection resolver opens its own runtime connection, as the deployed route does.
      process.env.EDENFORGE_DATABASE_URL = player.href;
      process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT = "1";
      process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = "1";
      process.env.NEON_AUTH_COOKIE_SECRET ??= randomBytes(32).toString("hex");
      const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 8);
      const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 16);
      handles.push(owner, runtime);
      await migrate(owner.db, {
        migrationsFolder: "drizzle",
        migrationsSchema: "edenforge_migrations",
      });
      await seedCatalog(owner.db);
      const maintain = (statement: SQL) =>
        owner.db.transaction(async (tx) => {
          await tx.execute(
            sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
          );
          return (await tx.execute(statement)).rows;
        });
      const setState = (state: "ready" | "disabled") =>
        maintain(sql`update edenforge.cloud_team_control set state=${state}`);
      await setState("ready");
      await maintain(
        sql`update edenforge.cloud_team_control_backing
          set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
            strategy_activation_generation=generation,
            strategy_activation_release=${"c".repeat(40)} where singleton`,
      );
      const generation = String(
        (
          await owner.db.execute(
            sql`select generation from edenforge.cloud_team_control_backing where singleton`,
          )
        ).rows[0].generation,
      );
      const forms = (
        await owner.db.execute(
          sql`select id from edenforge.character_forms order by id limit 4`,
        )
      ).rows.map((row) => String(row.id));

      // ------------------------------------------------ shipped services
      const as = <T>(
        account: string,
        work: (tx: CollectionTransaction, id: string) => Promise<T>,
      ) =>
        withCollectionSession(
          async () => ({ user: { id: account } }),
          work,
          runtime.db,
        );
      const privacy = { stellar: true, rarity: true, points: true };
      const publishCollection = (account: string) =>
        as(account, async (tx, user) => {
          await writeProgress(tx, user, {
            forms: { [forms[0]]: { owned: true, rarity: 4 } },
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
          const review = (preview.body as { review: string }).review;
          const made = await manageShare(
            tx,
            user,
            {
              action: "create",
              revision,
              privacy,
              expiration: "never",
              review,
            },
            "https://edenforge.example",
          );
          assert.equal(made.status, 201, JSON.stringify(made.body));
          const body = made.body as { id: string; url: string };
          return {
            id: String(body.id),
            token: new URL(body.url).hash.slice("#s=".length),
          };
        });
      const teamCommand = (account: string, operation: unknown, id = v7()) =>
        as(account, (tx, user) =>
          mutateTeamShare(
            tx,
            user,
            { generation, commandId: id, operation },
            ring,
          ),
        );
      const publishTeam = async (account: string, commandId = v7()) => {
        const made = await teamCommand(
          account,
          { kind: "create-guest", projection: source, expiration: "30" },
          commandId,
        );
        return { id: String(made.shareId), token: String(made.token) };
      };
      const opens = {
        collection: async (token: string) =>
          (await resolveShare(token)).success,
        team: async (token: string) =>
          (await runtime.db.transaction((tx) =>
            resolveTeamShare(tx, token),
          )) !== null,
      };
      const importShare = (account: string, token: string) =>
        as(account, (tx, user) =>
          mutateTeams(tx, user, {
            generation,
            commandId: v7(),
            operation: { kind: "import-share", token },
          } as never),
        );
      const teamsOf = async (account: string) =>
        (await as(account, (tx, user) => readTeams(tx, user))).teams;
      const table = (feature: RevokeFeature) =>
        feature === "team"
          ? sql`edenforge.team_shares`
          : sql`edenforge.collection_shares`;
      const revokedAt = async (feature: RevokeFeature, id: string) =>
        (
          await maintain(
            sql`select revoked_at from ${table(feature)} where id=${id}::uuid`,
          )
        )[0]?.revoked_at as Date | string | null | undefined;
      type Row = Record<string, string | null>;
      /** Every link and every saved team, for "nothing else changed". */
      const everything = async () =>
        (await maintain(sql`select 'team' as k,id::text,user_id,token_digest,revoked_at::text,expires_at::text,md5(projection::text) as body
              from edenforge.team_shares
            union all select 'collection',id::text,user_id,token_digest,revoked_at::text,expires_at::text,md5(snapshot::text)
              from edenforge.collection_shares
            union all select 'team-copy',team_id::text,user_id,null,null,null,md5(team::text) from edenforge.teams
            order by 1,2`)) as Row[];
      const operate = async (
        db: Db,
        feature: RevokeFeature,
        identifier: string,
      ): Promise<RevokeResult> => {
        const found = await inspectSharedLink(
          db,
          parseRevokeTarget(feature, identifier),
        );
        return found
          ? revokeSharedLink(db, found)
          : { outcome: "not-found" as const };
      };
      /** A transaction that takes one lock and keeps it until released; registered for cleanup. */
      const hold = async (lock: SQL) => {
        let release!: () => void;
        const released = new Promise<void>((resolve) => (release = resolve));
        let taken!: () => void;
        const ready = new Promise<void>((resolve) => (taken = resolve));
        const done = owner.db.transaction(async (tx) => {
          await tx.execute(lock);
          taken();
          await released;
        });
        releases.add(release);
        await Promise.race([ready, done]);
        return async () => {
          release();
          releases.delete(release);
          await done;
        };
      };
      /** Bounded wait (15 s) until at least `sessions` sessions in this database are blocked on advisory locks. */
      const waitingOnLock = async (sessions = 1) => {
        for (let attempt = 0; attempt < 60; attempt++) {
          const [row] =
            await maintain(sql`select count(*)::int as n from pg_locks l
            join pg_database d on d.oid=l.database
            where l.locktype='advisory' and not l.granted and d.datname=current_database()`);
          if (Number(row.n) >= sessions) return true;
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        return false;
      };
      /**
       * Fixes the order of two concurrent operations with locks rather than timing: `first` starts and is observed
       * blocked behind `gate`; `second` starts and is observed blocked behind `first`; then the gate opens.
       */
      const inOrder = async <A, B>(
        gate: SQL,
        first: () => Promise<A>,
        second: () => Promise<B>,
      ): Promise<[A, B]> => {
        const unlock = await hold(gate);
        let a: Promise<A> | undefined;
        let b: Promise<B> | undefined;
        try {
          a = first();
          a.catch(() => undefined);
          assert.ok(await waitingOnLock(1), "the first operation never waited");
          b = second();
          b.catch(() => undefined);
          assert.ok(
            await waitingOnLock(2),
            "the second operation never waited behind the first",
          );
        } finally {
          await unlock();
        }
        return Promise.all([a, b]) as Promise<[A, B]>;
      };
      /** Proves the revocation is blocked by `lock`, changes nothing meanwhile, and completes once released. */
      const blockedBy = async (
        lock: SQL,
        feature: RevokeFeature,
        id: string,
      ) => {
        const found = await inspectSharedLink(
          owner.db,
          parseRevokeTarget(feature, id),
        );
        assert.ok(found);
        const unlock = await hold(lock);
        let settled = false;
        const pending = revokeSharedLink(owner.db, found).finally(
          () => (settled = true),
        );
        try {
          assert.ok(await waitingOnLock(), "the revocation never waited");
          assert.equal(settled, false);
          assert.equal(await revokedAt(feature, id), null);
        } finally {
          await unlock();
        }
        assert.equal((await pending).outcome, "revoked");
      };

      // ------------------------------------------------ fixtures
      const alice = "r9alice" + suffix;
      const bob = "r9bob" + suffix;
      const reader = "r9reader" + suffix;
      const bobCollection = await publishCollection(bob);
      const bobTeam = await publishTeam(bob);
      const bystanders = async () => {
        assert.equal(await opens.collection(bobCollection.token), true);
        assert.equal(await opens.team(bobTeam.token), true);
      };

      await t.test(
        "1-4, 19: both features resolve before and are unavailable after revocation, by id and by reference; nothing else changes",
        async () => {
          const collection = await publishCollection(alice);
          const team = await publishTeam(alice);
          // A legitimate private copy made while the link was live.
          await importShare(reader, team.token);
          const copiesBefore = JSON.stringify(await teamsOf(reader));
          assert.equal(await opens.collection(collection.token), true);
          assert.equal(await opens.team(team.token), true);

          const before = await everything();
          // The snapshot really covers saved teams (the owner reads them under the maintenance capability).
          assert.ok(
            before.some(
              (row) => row.k === "team-copy" && row.user_id === reader,
            ),
          );
          const byId = await operate(owner.db, "collection", collection.id);
          assert.equal(byId.outcome, "revoked");
          const byReference = await operate(
            owner.db,
            "team",
            `team-${sha256(team.token)}`,
          );
          assert.ok(byReference.outcome === "revoked");
          assert.equal(byReference.shareId, team.id);
          assert.equal(byReference.accountMark, sha256(alice).slice(0, 12));

          assert.equal(await opens.collection(collection.token), false);
          assert.equal(await opens.team(team.token), false);
          // The private copy survives, and only the two revoked_at values changed.
          assert.equal(JSON.stringify(await teamsOf(reader)), copiesBefore);
          const after = await everything();
          assert.equal(after.length, before.length);
          const diff = before.filter(
            (row, index) =>
              JSON.stringify(row) !== JSON.stringify(after[index]),
          );
          assert.deepEqual(
            diff.map((row) => row.id).sort(),
            [collection.id, team.id].sort(),
          );
          for (const [index, row] of before.entries())
            if (diff.includes(row)) {
              assert.equal(row.revoked_at, null);
              assert.deepEqual(
                { ...after[index], revoked_at: null },
                { ...row },
              );
            }
          await bystanders();
        },
      );

      await t.test(
        "5: a second revocation is already-revoked, keeps the original time and writes nothing",
        async () => {
          const team = await publishTeam(alice);
          const first = await operate(owner.db, "team", team.id);
          assert.ok(first.outcome === "revoked");
          const before = await everything();
          await new Promise((resolve) => setTimeout(resolve, 50));
          const again = await operate(
            owner.db,
            "team",
            `team-${sha256(team.token)}`,
          );
          assert.deepEqual(again, { ...first, outcome: "already-revoked" });
          assert.deepEqual(await everything(), before);
        },
      );

      await t.test(
        "6: expired links of both features are revoked while their records exist",
        async () => {
          const collection = await publishCollection(alice);
          const team = await publishTeam(alice);
          for (const [feature, id] of [
            ["collection", collection.id],
            ["team", team.id],
          ] as const)
            await maintain(
              sql`update ${table(feature)} set created_at=clock_timestamp()-interval '2 days',
                expires_at=clock_timestamp()-interval '1 day' where id=${id}::uuid`,
            );
          assert.equal(await opens.collection(collection.token), false);
          assert.equal(await opens.team(team.token), false);
          for (const [feature, id] of [
            ["collection", collection.id],
            ["team", team.id],
          ] as const) {
            const found = await inspectSharedLink(
              owner.db,
              parseRevokeTarget(feature, id),
            );
            assert.equal(found?.summary.state, "expired");
            assert.equal(
              (await revokeSharedLink(owner.db, found!)).outcome,
              "revoked",
            );
            assert.ok(await revokedAt(feature, id));
          }
        },
      );

      await t.test(
        "7: missing and wrong-feature identifiers are not found, or refused before connecting",
        async () => {
          const before = await everything();
          for (const [feature, identifier] of [
            ["team", sha256("no such link")],
            ["collection", randomUUID()],
            ["collection", bobTeam.id],
            ["team", bobCollection.id],
            ["collection", sha256(bobTeam.token)],
          ] as const)
            assert.deepEqual(await operate(owner.db, feature, identifier), {
              outcome: "not-found",
            });
          assert.throws(
            () =>
              parseRevokeTarget("collection", `team-${sha256(bobTeam.token)}`),
            /reference-mismatch/,
          );
          assert.deepEqual(await everything(), before);
          await bystanders();
        },
      );

      await t.test("8: the runtime role is refused", async () => {
        const before = await everything();
        assert.notEqual(
          await refusal(operate(runtime.db, "team", bobTeam.id)),
          "(succeeded)",
        );
        const inspected = await inspectSharedLink(
          owner.db,
          parseRevokeTarget("team", bobTeam.id),
        );
        assert.notEqual(
          await refusal(revokeSharedLink(runtime.db, inspected!)),
          "(succeeded)",
        );
        assert.notEqual(
          await refusal(findStrategyRequest(runtime.db, sha256("x"))),
          "(succeeded)",
        );
        assert.deepEqual(await everything(), before);
        await bystanders();
      });

      await t.test("9: REPEATABLE READ is refused", async () => {
        const team = await publishTeam(alice);
        const inspected = await inspectSharedLink(
          owner.db,
          parseRevokeTarget("team", team.id),
        );
        await owner.db.execute(
          sql`alter role current_user in database ${sql.identifier(name)} set default_transaction_isolation='repeatable read'`,
        );
        const repeatable = openDatabase(
          "EDENFORGE_TEST_MIGRATION_DATABASE_URL",
          2,
        );
        try {
          const [level] = (
            await repeatable.db.execute(
              sql`select current_setting('transaction_isolation') as level`,
            )
          ).rows;
          assert.equal(level.level, "repeatable read");
          assert.equal(
            await refusal(
              inspectSharedLink(
                repeatable.db,
                parseRevokeTarget("team", team.id),
              ),
            ),
            "unsupported-isolation",
          );
          assert.equal(
            await refusal(revokeSharedLink(repeatable.db, inspected!)),
            "unsupported-isolation",
          );
        } finally {
          await repeatable.close();
          await owner.db.execute(
            sql`alter role current_user in database ${sql.identifier(name)} reset default_transaction_isolation`,
          );
        }
        assert.equal(await revokedAt("team", team.id), null);
        assert.equal(await opens.team(team.token), true);
      });

      await t.test(
        "11: allowed in ready and in disabled; the confirmed link is revalidated",
        async () => {
          const team = await publishTeam(alice);
          const other = await publishTeam(alice);
          await setState("disabled");
          try {
            assert.equal(
              (await operate(owner.db, "team", team.id)).outcome,
              "revoked",
            );
          } finally {
            await setState("ready");
          }
          // An inspection whose link no longer matches is refused, never redirected to another link.
          const inspected = await inspectSharedLink(
            owner.db,
            parseRevokeTarget("team", other.id),
          );
          assert.equal(
            await refusal(
              revokeSharedLink(owner.db, {
                ...inspected!,
                digest: sha256("a different link"),
              }),
            ),
            "link-changed",
          );
          assert.equal(
            await refusal(
              revokeSharedLink(owner.db, { ...inspected!, owner: bob }),
            ),
            "link-changed",
          );
          assert.equal(await revokedAt("team", other.id), null);
          assert.equal(await opens.team(other.token), true);
        },
      );

      await t.test(
        "12-14: waits behind the recovery fence, the owner's account lock and the team item lock",
        async () => {
          const fenced = await publishTeam(alice);
          await blockedBy(
            sql`select pg_advisory_xact_lock(${teamFenceLock})`,
            "team",
            fenced.id,
          );
          // Owner commands and the resolver hold the account lock shared; the operator needs it exclusive.
          const account = await publishCollection(alice);
          await blockedBy(
            sql`select pg_advisory_xact_lock_shared(${accountLock(alice)})`,
            "collection",
            account.id,
          );
          const item = await publishTeam(alice);
          await blockedBy(
            sql`select pg_advisory_xact_lock_shared(hashtextextended(${sha256(item.token)},983048))`,
            "team",
            item.id,
          );
        },
      );

      await t.test(
        "15: a concurrent owner revoke settles to one revocation, in either order",
        async () => {
          for (let round = 0; round < 4; round++) {
            const team = await publishTeam(alice);
            const collection = await publishCollection(alice);
            const work: Promise<unknown>[] = [];
            const ownerSide = () => [
              teamCommand(alice, { kind: "revoke", shareId: team.id }),
              as(alice, (tx, user) =>
                manageShare(
                  tx,
                  user,
                  { action: "revoke", id: collection.id },
                  "https://edenforge.example",
                ),
              ),
            ];
            const operatorSide = () => [
              operate(owner.db, "team", team.id),
              operate(owner.db, "collection", collection.id),
            ];
            if (round % 2) work.push(...ownerSide(), ...operatorSide());
            else work.push(...operatorSide(), ...ownerSide());
            const settled = await Promise.allSettled(work);
            for (const result of settled)
              assert.equal(
                result.status,
                "fulfilled",
                result.status === "rejected" ? codeOf(result.reason) : "",
              );
            const stamped = await revokedAt("team", team.id);
            assert.ok(stamped);
            assert.ok(await revokedAt("collection", collection.id));
            // Whoever came second saw the first one's revocation, and its time is kept.
            const again = await operate(owner.db, "team", team.id);
            assert.ok(again.outcome === "already-revoked");
            assert.equal(
              again.revokedAt,
              new Date(String(stamped)).toISOString(),
            );
            assert.equal(await opens.team(team.token), false);
            assert.equal(await opens.collection(collection.token), false);
          }
        },
      );

      await t.test(
        "16: a concurrent replay of the owner's publication never brings the link back, in either order",
        async () => {
          const count = async () =>
            Number(
              (
                await maintain(
                  sql`select count(*)::int as n from edenforge.team_shares where user_id=${alice}`,
                )
              )[0].n,
            );
          const replay = (commandId: string) =>
            teamCommand(
              alice,
              { kind: "create-guest", projection: source, expiration: "30" },
              commandId,
            ).then(
              (reply) => ({ shareId: String(reply.shareId) }),
              (error: unknown) => ({ code: codeOf(error) }),
            );
          for (const order of [
            "replay-first",
            "revoke-first",
            "replay-first",
            "revoke-first",
          ] as const) {
            const commandId = v7();
            const team = await publishTeam(alice, commandId);
            const links = await count();
            const found = await inspectSharedLink(
              owner.db,
              parseRevokeTarget("team", team.id),
            );
            const revoke = () => revokeSharedLink(owner.db, found!);
            const [replay1, revoke1] =
              order === "replay-first"
                ? // The replay holds the owner's account lock shared while it waits on its own command lock.
                  await inOrder(
                    sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([alice, commandId])},983046))`,
                    () => replay(commandId),
                    revoke,
                  )
                : // The revocation holds the account lock exclusively while it waits on the link's lock.
                  await inOrder(
                    sql`select pg_advisory_xact_lock(hashtextextended(${sha256(team.token)},983048))`,
                    revoke,
                    () => replay(commandId),
                  ).then(([r, p]) => [p, r] as const);
            assert.equal(revoke1.outcome, "revoked", order);
            // Before the revocation the replay returns the same link; after it, the link is unavailable. Never a
            // new or revived link.
            if (order === "replay-first")
              assert.deepEqual(replay1, { shareId: team.id });
            else assert.deepEqual(replay1, { code: "share-unavailable" });
            assert.equal(await count(), links, order);
            assert.equal(await opens.team(team.token), false, order);
            assert.deepEqual(await replay(commandId), {
              code: "share-unavailable",
            });
          }
        },
      );

      await t.test(
        "17: a concurrent copy completes before the revocation or is refused after it; copies stay",
        async () => {
          for (const order of [
            "copy-first",
            "revoke-first",
            "copy-first",
            "revoke-first",
          ] as const) {
            const team = await publishTeam(alice);
            const before = (await teamsOf(reader)).length;
            const found = await inspectSharedLink(
              owner.db,
              parseRevokeTarget("team", team.id),
            );
            const copy = () =>
              importShare(reader, team.token).then(
                () => "copied",
                (error: unknown) => codeOf(error),
              );
            const revoke = () => revokeSharedLink(owner.db, found!);
            // Both orders use the link's own lock as the gate. The copy reaches it holding the owner's account lock
            // shared; the revocation reaches it holding that lock exclusively.
            const gate = sql`select pg_advisory_xact_lock(hashtextextended(${sha256(team.token)},983048))`;
            const [copy1, revoke1] =
              order === "copy-first"
                ? await inOrder(gate, copy, revoke)
                : await inOrder(gate, revoke, copy).then(
                    ([r, c]) => [c, r] as const,
                  );
            assert.equal(revoke1.outcome, "revoked", order);
            assert.equal(
              copy1,
              order === "copy-first" ? "copied" : "share-unavailable",
            );
            assert.equal(
              (await teamsOf(reader)).length,
              before + (order === "copy-first" ? 1 : 0),
            );
            assert.equal(
              await refusal(importShare(reader, team.token)),
              "share-unavailable",
            );
          }
        },
      );

      await t.test(
        "18: a concurrent account purge and revocation serialize without deadlock",
        async () => {
          const purges: string[] = [];
          for (let round = 0; round < 3; round++) {
            const victim = `r9victim${round}${suffix}`;
            const team = await publishTeam(victim);
            const collection = await publishCollection(victim);
            const inspected = await Promise.all([
              inspectSharedLink(owner.db, parseRevokeTarget("team", team.id)),
              inspectSharedLink(
                owner.db,
                parseRevokeTarget("collection", collection.id),
              ),
            ]);
            let purge: Promise<unknown>;
            let operator: Promise<string>[];
            const revokeBoth = () =>
              inspected.map((found) =>
                refusal(revokeSharedLink(owner.db, found!)),
              );
            if (round % 2) {
              purge = purgeTeamSharingAccount(owner.db, victim);
              operator = revokeBoth();
            } else {
              operator = revokeBoth();
              purge = purgeTeamSharingAccount(owner.db, victim);
            }
            await purge;
            // The operator either revoked first or found the link gone; it never reports a revocation it did
            // not make.
            for (const outcome of await Promise.all(operator)) {
              assert.ok(
                outcome === "(succeeded)" || outcome === "link-changed",
                outcome,
              );
              purges.push(outcome);
            }
            const [left] =
              await maintain(sql`select (select count(*)::int from edenforge.team_shares where user_id=${victim})
              + (select count(*)::int from edenforge.collection_shares where user_id=${victim}) as n`);
            assert.equal(Number(left.n), 0);
            assert.equal(await opens.team(team.token), false);
            assert.equal(await opens.collection(collection.token), false);
            await bystanders();
          }
          t.diagnostic(`18 operator outcomes: ${purges.join(", ")}`);
        },
      );

      // ------------------------------------------------ Strategy Request lookup (F50-04)
      const makeRequest = async (account: string) => {
        const id = v7();
        const preview = await as(account, (tx) =>
          previewStrategySnapshot(
            tx,
            account,
            {
              kind: "create",
              requestId: id,
              source: "guest-published",
              disclosure: { stellar: true, rarity: true, points: false },
              expiresInDays: 7,
              collection: {
                forms: Object.fromEntries(
                  forms.map((form) => [form, { owned: true, stellar: false }]),
                ),
                points: {},
              },
            },
            ring,
          ),
        );
        await as(account, (tx) =>
          runStrategyCommand(
            tx,
            account,
            {
              generation,
              commandId: v7(),
              operation: {
                kind: "create",
                requestId: id,
                metadata: { title: "Synthetic lookup", description: "R9." },
                disclosure: preview.disclosure,
                snapshot: preview.snapshot,
                expiresAt: preview.expiresAt,
                review: preview.review,
                linkNamespace: randomUUID(),
              },
            },
            ring,
          ),
        );
        const link = await as(account, (tx) =>
          strategyRequestLink(
            tx,
            account,
            id,
            "https://edenforge.example",
            ring,
          ),
        );
        return {
          id,
          token: readRequestToken(new URL(link.url).hash)!,
          linkGeneration: link.linkGeneration,
        };
      };
      const requests = async () =>
        JSON.stringify(
          await maintain(
            sql`select to_jsonb(r) as row from edenforge.strategy_requests r order by id`,
          ),
        );

      await t.test(
        "F50-04: open, closed, expired, replaced and unknown references; read only",
        async () => {
          const open = await makeRequest(alice);
          const closed = await makeRequest(bob);
          const expired = await makeRequest(alice);
          const replaced = await makeRequest(bob);
          await as(bob, (tx) =>
            runStrategyCommand(
              tx,
              bob,
              {
                generation,
                commandId: v7(),
                operation: {
                  kind: "close",
                  requestId: closed.id,
                  expectedRevision: 1,
                },
              },
              ring,
            ),
          );
          // The one sanctioned path to an expired row: the restore-blocked maintenance window.
          await owner.db.transaction(async (tx) => {
            await tx.execute(
              sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
            );
            await tx.execute(sql`set local edenforge.restore_v3='on'`);
            await tx.execute(
              sql`update edenforge.cloud_team_control set state='restore-blocked'`,
            );
            await tx.execute(
              sql`update edenforge.strategy_requests set expires_at=statement_timestamp()-interval '1 day' where id=${expired.id}::uuid`,
            );
            await tx.execute(
              sql`update edenforge.cloud_team_control set state='ready'`,
            );
          });
          await as(bob, (tx) =>
            runStrategyCommand(
              tx,
              bob,
              {
                generation,
                commandId: v7(),
                operation: {
                  kind: "replace",
                  requestId: replaced.id,
                  expectedRevision: 1,
                  expectedLinkGeneration: replaced.linkGeneration,
                },
              },
              ring,
            ),
          );
          const current = await as(bob, (tx) =>
            strategyRequestLink(
              tx,
              bob,
              replaced.id,
              "https://edenforge.example",
              ring,
            ),
          );
          const currentToken = readRequestToken(new URL(current.url).hash)!;
          const before = await requests();
          const find = (token: string) =>
            findStrategyRequest(
              owner.db,
              parseRequestReference(`request-${requestTokenDigest(token)}`),
            );
          assert.deepEqual(await find(open.token), {
            outcome: "found",
            requestId: open.id,
            status: "open",
          });
          assert.deepEqual(await find(closed.token), {
            outcome: "found",
            requestId: closed.id,
            status: "closed",
          });
          assert.deepEqual(await find(expired.token), {
            outcome: "found",
            requestId: expired.id,
            status: "expired",
          });
          // The earlier reference of a replaced link is not retained.
          assert.deepEqual(await find(replaced.token), {
            outcome: "not-found",
          });
          assert.deepEqual(await find(currentToken), {
            outcome: "found",
            requestId: replaced.id,
            status: "open",
          });
          assert.deepEqual(
            await findStrategyRequest(owner.db, sha256("unknown")),
            { outcome: "not-found" },
          );
          for (const bad of [
            `team-${requestTokenDigest(open.token)}`,
            `collection-${requestTokenDigest(open.token)}`,
          ])
            assert.throws(
              () => parseRequestReference(bad),
              /reference-mismatch/,
            );
          for (const bad of [
            open.token,
            `https://edenforge.example/r#r=${open.token}`,
            requestTokenDigest(open.token).slice(0, 20),
            open.id,
          ])
            assert.throws(
              () => parseRequestReference(bad),
              /invalid-reference/,
            );
          assert.equal(await requests(), before, "the lookup wrote nothing");
        },
      );

      // ------------------------------------------------ the real command line (F50-01, F50-03, F50-04)
      await t.test(
        "20: CLI confirmation, cancellation, exit codes and output discipline",
        async () => {
          const host = admin.hostname;
          const cli = (args: string[], input = "") =>
            spawnSync(
              process.execPath,
              ["--conditions=react-server", "scripts/database.ts", ...args],
              {
                encoding: "utf8",
                input,
                timeout: 120_000,
                // Only what the command needs: no other secret reaches the child.
                env: {
                  PATH: process.env.PATH,
                  SystemRoot: process.env.SystemRoot,
                  // Undefined on Neon. On a disposable PostgreSQL it preloads the stand-in driver (tests/local).
                  NODE_OPTIONS: process.env.NODE_OPTIONS,
                  EDENFORGE_MIGRATION_DATABASE_URL: admin.href,
                } as unknown as NodeJS.ProcessEnv,
              },
            );
          const team = await publishTeam(alice);
          const collection = await publishCollection(alice);
          const reference = `team-${sha256(team.token)}`;
          const clean = (run: ReturnType<typeof cli>, label: string) => {
            const out = run.stdout + run.stderr;
            assert.ok(!out.includes(team.token), `${label}: token`);
            assert.ok(!out.includes(collection.token), `${label}: token`);
            assert.doesNotMatch(out, /[a-f0-9]{64}/, `${label}: digest`);
            assert.ok(!out.includes(alice), `${label}: account id`);
            assert.ok(!out.includes(source.name), `${label}: content`);
            assert.doesNotMatch(out, /postgres(ql)?:\/\//, `${label}: url`);
            if (admin.password)
              assert.ok(!out.includes(admin.password), `${label}: secret`);
          };
          const revoke = (identifier: string, input = "", feature = "team") =>
            cli(["revoke-link", feature, identifier, host, name], input);

          // Refused before connecting; a pasted link or token is not repeated.
          for (const [args, label] of [
            [["revoke-link", "team", `/t#s=${team.token}`, host, name], "link"],
            [["revoke-link", "team", team.token, host, name], "token"],
            [["revoke-link", "request", team.id, host, name], "feature"],
            [["revoke-link", "collection", reference, host, name], "mismatch"],
            [
              ["revoke-link", "team", team.id, "elsewhere.neon.tech", name],
              "host",
            ],
            [
              ["revoke-link", "team", team.id, host, "edenforge_other"],
              "database",
            ],
            [
              [
                "find-request",
                `https://edenforge.example/r#r=${team.token}`,
                host,
                name,
              ],
              "find link",
            ],
          ] as const) {
            const run = cli([...args]);
            assert.equal(run.status, 1, `${label}: ${run.stderr}`);
            assert.equal(run.stdout, "", label);
            assert.match(
              run.stderr,
              /refused: (?:[a-z-]+|Supply the direct host and database name\.)\n$/,
              label,
            );
            clean(run, label);
          }

          // Cancellation: another id, "yes", empty answer, end of input. Nothing changes.
          const before = await everything();
          for (const [input, label] of [
            [`${collection.id}\n`, "another id"],
            ["yes\n", "yes"],
            ["\n", "empty"],
            ["", "end of input"],
          ] as const) {
            const run = revoke(reference, input);
            assert.equal(run.status, 3, `${label}: ${run.stderr}`);
            assert.equal(run.stdout, "", label);
            assert.match(run.stderr, /Revocation is irreversible/, label);
            assert.ok(run.stderr.includes(`team share ${team.id}`), label);
            assert.match(
              run.stderr,
              /Cancelled\. Nothing was changed\./,
              label,
            );
            clean(run, label);
          }
          assert.deepEqual(await everything(), before);
          assert.equal(await opens.team(team.token), true);

          // Confirmed by typing the share id shown.
          const confirmed = revoke(reference, `${team.id}\n`);
          assert.equal(confirmed.status, 0, confirmed.stderr);
          assert.match(
            confirmed.stdout,
            new RegExp(
              `^\\S+Z revoke-link team revoked share=${team.id} revoked-at=\\S+Z account=${sha256(alice).slice(0, 12)}\\n$`,
            ),
          );
          clean(confirmed, "confirmed");
          assert.equal(await opens.team(team.token), false);
          const stamped = await revokedAt("team", team.id);

          // Already revoked: no prompt, original time, exit 0.
          const again = revoke(team.id);
          assert.equal(again.status, 0, again.stderr);
          assert.match(again.stdout, / already-revoked share=/);
          assert.doesNotMatch(again.stderr, /Type the share id/);
          assert.ok(
            again.stdout.includes(
              `revoked-at=${new Date(String(stamped)).toISOString()}`,
            ),
          );
          clean(again, "again");

          // Not found: exit 2, honest wording, no prompt.
          const missing = revoke(sha256("missing"));
          assert.equal(missing.status, 2, missing.stderr);
          assert.match(missing.stdout, / revoke-link team not-found\n$/);
          assert.match(missing.stderr, /not evidence that no such link/);
          assert.doesNotMatch(missing.stderr, /Type the share id/);

          // The collection feature through the same path.
          const coll = revoke(
            collection.id,
            `${collection.id}\n`,
            "collection",
          );
          assert.equal(coll.status, 0, coll.stderr);
          assert.match(coll.stdout, / revoke-link collection revoked /);
          assert.equal(await opens.collection(collection.token), false);
          clean(coll, "collection");

          // find-request: found, not found.
          const request = await makeRequest(alice);
          const found = cli([
            "find-request",
            `request-${requestTokenDigest(request.token)}`,
            host,
            name,
          ]);
          assert.equal(found.status, 0, found.stderr);
          assert.match(
            found.stdout,
            new RegExp(
              `^\\S+Z find-request found request=${request.id} status=open\\n$`,
            ),
          );
          const said = found.stdout + found.stderr;
          assert.ok(!said.includes(request.token));
          assert.doesNotMatch(said, /[a-f0-9]{64}/);
          assert.ok(!said.includes("Synthetic lookup"));
          assert.ok(!said.includes(alice));
          const unknown = cli(["find-request", sha256("unknown"), host, name]);
          assert.equal(unknown.status, 2, unknown.stderr);
          assert.match(unknown.stdout, / find-request not-found\n$/);
        },
      );

      await t.test(
        "10: restore-blocked, then fenced, refuse both steps (fencing last: it is one-way)",
        async () => {
          const team = await publishTeam(alice);
          const inspected = await inspectSharedLink(
            owner.db,
            parseRevokeTarget("team", team.id),
          );
          const before = await everything();
          await maintain(
            sql`update edenforge.cloud_team_control set state='restore-blocked'`,
          );
          assert.equal(
            await refusal(operate(owner.db, "team", team.id)),
            "revoke-unavailable",
          );
          assert.equal(
            await refusal(revokeSharedLink(owner.db, inspected!)),
            "revoke-unavailable",
          );
          // The read-only lookup works in every state.
          assert.deepEqual(
            await findStrategyRequest(owner.db, sha256("unknown")),
            { outcome: "not-found" },
          );
          await setState("ready");
          await maintain(
            sql`update edenforge.cloud_team_control set state='fenced'`,
          );
          assert.equal(
            await refusal(operate(owner.db, "team", team.id)),
            "revoke-unavailable",
          );
          assert.equal(
            await refusal(revokeSharedLink(owner.db, inspected!)),
            "revoke-unavailable",
          );
          assert.deepEqual(
            await findStrategyRequest(owner.db, sha256("unknown")),
            { outcome: "not-found" },
          );
          assert.deepEqual(await everything(), before);
        },
      );
    } finally {
      for (const release of releases) release();
      await Promise.allSettled(handles.map((handle) => handle.close()));
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerUrl.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
      if (created)
        await root.db
          .execute(
            sql`drop database if exists ${sql.identifier(name)} with (force)`,
          )
          .catch(() => undefined);
      await root.close();
    }
  },
);
