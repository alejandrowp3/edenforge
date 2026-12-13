/**
 * R9 operator link revocation on a real database: revoke one Collection Sharing
 * or Team Sharing link as the migration owner, touching nothing else, refused
 * to the runtime role and honest about a missing link.
 *
 * NOT YET RUN. Written against the schema as read at 872cf04; it needs an
 * isolated integration-test database, which has not been requested yet.
 *
 * Same disposable QA provisioning and attestation as the takedown rehearsal
 * (scripts/disposable-qa); it refuses any other target. Synthetic rows only:
 * links are inserted directly by the owner, so no token ever exists.
 *   pnpm test:operator-revoke
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { teamFenceLock } from "../src/server/db/account-lifecycle.ts";
import { revokeSharedLink } from "../src/server/sharing/operator-revoke.ts";
import { parseRevokeTarget } from "../src/server/sharing/revoke-target.ts";

const digestOf = (label: string) =>
  createHash("sha256").update(label).digest("hex");
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "(succeeded)",
    (error: unknown) => {
      let at = error;
      while (at instanceof Error && at.cause) at = at.cause;
      return at instanceof Error ? at.message : String(at);
    },
  );

test("R9 operator link revocation on a disposable database", async (t) => {
  const ownerUrl = new URL(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtimeUrl = new URL(
    process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
  );
  await verifyDisposableQaTarget(process.env, "strategy-p4");
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), ownerUrl.hostname);
  assert.equal(ownerUrl.pathname, "/edenforge_test");

  const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const suffix = randomBytes(5).toString("hex");
  const name = "edenforge_revoke_" + suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`);
  const admin = new URL(ownerUrl);
  const player = new URL(runtimeUrl);
  admin.pathname = player.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
  const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 4);
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 4);
  t.after(async () => {
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerUrl.href;
    process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
    await Promise.all([owner.close(), runtime.close()]);
    await root.db
      .execute(
        sql`select pg_terminate_backend(pid,5000) from pg_stat_activity where datname=${name}`,
      )
      .catch(() => undefined);
    await root.db.execute(sql`drop database if exists ${sql.identifier(name)}`);
    await root.close();
  });

  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  const folder = join(tmpdir(), `edenforge-revoke-${suffix}`);
  mkdirSync(join(folder, "meta"), { recursive: true });
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify(journal));
  for (const entry of journal.entries)
    copyFileSync(
      join("drizzle", entry.tag + ".sql"),
      join(folder, entry.tag + ".sql"),
    );
  await migrate(owner.db, {
    migrationsFolder: folder,
    migrationsSchema: "edenforge_migrations",
  });
  const maintain = (statement: ReturnType<typeof sql>) =>
    owner.db.transaction(async (tx) => {
      await tx.execute(
        sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
      );
      return (await tx.execute(statement)).rows;
    });
  await maintain(
    sql`update edenforge.cloud_team_control set state='ready' where state='disabled'`,
  );

  // ------------------------------------------------ synthetic links
  const alice = "revoke-alice-" + suffix;
  const bob = "revoke-bob-" + suffix;
  const projection = JSON.stringify({
    version: 1,
    name: "Synthetic team",
    slots: [null, null, null, null, null, null],
    sidekicks: {},
  });
  const team = async (account: string, label: string, expired = false) =>
    String(
      (
        await maintain(sql`insert into edenforge.team_shares(user_id,token_digest,projection,created_at,expires_at)
          values (${account},${digestOf(label)},${projection}::jsonb,
            clock_timestamp()-interval '2 days',
            ${expired ? sql`clock_timestamp()-interval '1 day'` : sql`null`})
          returning id`)
      )[0].id,
    );
  const collection = async (account: string, label: string) =>
    String(
      (
        await maintain(sql`insert into edenforge.collection_shares(user_id,token_digest,snapshot,privacy,revision)
          values (${account},${digestOf(label)},'{}'::jsonb,'{}'::jsonb,0) returning id`)
      )[0].id,
    );
  const teamA = await team(alice, "team-a");
  const teamA2 = await team(alice, "team-a2");
  const teamExpired = await team(alice, "team-expired", true);
  const teamB = await team(bob, "team-b");
  const collectionA = await collection(alice, "collection-a");
  const collectionB = await collection(bob, "collection-b");

  const state = async () =>
    JSON.stringify(
      await maintain(sql`select 'team' as feature,id,user_id,token_digest,revoked_at,expires_at,projection::text as body
          from edenforge.team_shares
        union all select 'collection',id,user_id,token_digest,revoked_at,expires_at,snapshot::text
          from edenforge.collection_shares order by 1,2`),
    );
  const revokedAt = async (feature: "team" | "collection", id: string) =>
    (
      await maintain(
        feature === "team"
          ? sql`select revoked_at from edenforge.team_shares where id=${id}::uuid`
          : sql`select revoked_at from edenforge.collection_shares where id=${id}::uuid`,
      )
    )[0]?.revoked_at;
  const accountMark = (account: string) => digestOf(account).slice(0, 12);

  await t.test("a missing link is not found and nothing changes", async () => {
    const before = await state();
    for (const target of [
      parseRevokeTarget("team", digestOf("no-such-link")),
      parseRevokeTarget("collection", "3f2b6c1e-8a4d-4c7b-9e21-0123456789ab"),
      // A team's id or digest is not a collection link.
      parseRevokeTarget("collection", teamA),
      parseRevokeTarget("collection", `collection-${digestOf("team-a")}`),
    ])
      assert.deepEqual(await revokeSharedLink(owner.db, target), {
        outcome: "not-found",
      });
    assert.equal(await state(), before);
  });

  await t.test("the runtime role cannot run it", async () => {
    const before = await state();
    const code = await refusal(
      revokeSharedLink(runtime.db, parseRevokeTarget("team", teamA)),
    );
    assert.notEqual(code, "(succeeded)");
    assert.equal(await state(), before);
  });

  await t.test(
    "a team link by id: revoked once, then already revoked",
    async () => {
      const first = await revokeSharedLink(
        owner.db,
        parseRevokeTarget("team", teamA),
      );
      assert.ok(first.outcome === "revoked");
      assert.equal(first.shareId, teamA);
      assert.equal(first.accountMark, accountMark(alice));
      const stamped = await revokedAt("team", teamA);
      assert.ok(stamped);
      const before = await state();
      const again = await revokeSharedLink(
        owner.db,
        parseRevokeTarget("team", `team-${digestOf("team-a")}`),
      );
      assert.deepEqual(again, { ...first, outcome: "already-revoked" });
      assert.equal(await state(), before);
      // Alice's other links and Bob's links are untouched.
      for (const id of [teamA2, teamExpired, teamB])
        assert.equal(await revokedAt("team", id), null);
      for (const id of [collectionA, collectionB])
        assert.equal(await revokedAt("collection", id), null);
    },
  );

  await t.test(
    "an expired link is revoked while its record exists",
    async () => {
      const result = await revokeSharedLink(
        owner.db,
        parseRevokeTarget("team", teamExpired),
      );
      assert.equal(result.outcome, "revoked");
      assert.ok(await revokedAt("team", teamExpired));
    },
  );

  await t.test("a collection link by report reference", async () => {
    const result = await revokeSharedLink(
      owner.db,
      parseRevokeTarget("collection", `collection-${digestOf("collection-a")}`),
    );
    assert.ok(result.outcome === "revoked");
    assert.equal(result.shareId, collectionA);
    assert.ok(await revokedAt("collection", collectionA));
    assert.equal(await revokedAt("collection", collectionB), null);
    const again = await revokeSharedLink(
      owner.db,
      parseRevokeTarget("collection", collectionA),
    );
    assert.equal(again.outcome, "already-revoked");
  });

  await t.test(
    "it waits for the fence and for the owner's account",
    async () => {
      // An exclusive fence, as a restore or purge holds it, blocks the command
      // until it is released; nothing is revoked in the meantime.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const taken = new Promise<void>((resolve) => (locked = resolve));
      const fence = owner.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
        locked();
        await held;
      });
      await taken;
      let settled = false;
      const pending = revokeSharedLink(
        owner.db,
        parseRevokeTarget("team", teamA2),
      ).finally(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 1500));
      assert.equal(settled, false);
      assert.equal(await revokedAt("team", teamA2), null);
      release();
      await fence;
      assert.equal((await pending).outcome, "revoked");
    },
  );

  await t.test(
    "refused when the installation is not ready or disabled",
    async () => {
      const before = await state();
      await maintain(
        sql`update edenforge.cloud_team_control_backing set state='fenced' where singleton`,
      );
      t.after(() =>
        maintain(
          sql`update edenforge.cloud_team_control_backing set state='ready' where singleton`,
        ).catch(() => undefined),
      );
      assert.equal(
        await refusal(
          revokeSharedLink(owner.db, parseRevokeTarget("team", teamB)),
        ),
        "revoke-unavailable",
      );
      await maintain(
        sql`update edenforge.cloud_team_control_backing set state='ready' where singleton`,
      );
      assert.equal(await state(), before);
    },
  );
});
