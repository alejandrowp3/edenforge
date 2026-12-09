import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import { mutateTeams, readTeams, TeamFailure } from "../src/server/db/teams.ts";
import { projectPublicTeam } from "../src/features/team-sharing/projection.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import { mutateTeamShare } from "../src/server/team-sharing/service.ts";

const uuid7 = () => {
  const t = Date.now().toString(16).padStart(12, "0");
  return t.slice(0, 8) + "-" + t.slice(8) + "-7" + randomUUID().slice(15);
};
const source = projectPublicTeam({
  version: 1,
  id: "private-source-id",
  name: "Synthetic copy source",
  purpose: "Boss rush",
  strategyNotes: "Open with the opener.",
  slots: [
    {
      intent: "Opener",
      assignment: { id: "private-a", formId: "aldo", notes: "Lead" },
    },
    { assignment: { id: "private-b", formId: "retired-form" } },
    { assignment: null },
    { assignment: null },
    { assignment: null },
    { assignment: null },
  ],
  sidekicks: {
    main: { kind: "catalog", formId: "amy" },
    sub: { kind: "user-defined", name: "Family friend" },
  },
});

test(
  "Cloud copy of a shared team on a disposable Neon database",
  { timeout: 300000 },
  async () => {
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtime = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.equal(runtime.pathname, owner.pathname);
    process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT = "1";
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const name = "edenforge_copy_" + randomBytes(6).toString("hex");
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
      app = openDatabase("EDENFORGE_TEST_DATABASE_URL", 6);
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
      const publish = async (expiration: "7" | "30" | "never" = "30") => {
        const result = await session("copy-owner", (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            {
              generation,
              commandId: uuid7(),
              operation: {
                kind: "create-guest",
                projection: source,
                expiration,
              },
            },
            ring,
          ),
        );
        return { token: result.token!, shareId: result.shareId! };
      };
      const importShare = (
        user: string,
        token: string,
        commandId = uuid7(),
        gen = generation,
      ) =>
        session(user, (tx, id) =>
          mutateTeams(tx, id, {
            generation: gen,
            commandId,
            operation: { kind: "import-share", token },
          } as never),
        );
      const teamsOf = async (user: string) =>
        (await session(user, (tx, id) => readTeams(tx, id))).teams;
      const count = async (table: string, user: string) =>
        Number(
          (
            await admin!.db.execute(
              sql`select count(*) as n from ${sql.raw("edenforge." + table)} where user_id=${user}`,
            )
          ).rows[0].n,
        );

      const first = await publish();
      const before = (
        await admin.db.execute(
          sql`select projection, revoked_at from edenforge.team_shares where id=${first.shareId}::uuid`,
        )
      ).rows[0];

      // Copy: content is preserved, every identifier is new, and nothing else is touched.
      const commandId = uuid7();
      const [a, b] = await Promise.all([
        importShare("copy-reader", first.token, commandId),
        importShare("copy-reader", first.token, commandId),
      ]);
      assert.equal(a.teams?.[0].teamId, b.teams?.[0].teamId);
      assert.equal(a.teams?.[0].revision, 1);
      const copies = await teamsOf("copy-reader");
      assert.equal(copies.length, 1, "a replay never duplicates");
      const copy = copies[0].team;
      assert.equal(copy.name, source.name);
      assert.equal(copy.purpose, source.purpose);
      assert.equal(copy.strategyNotes, source.strategyNotes);
      assert.deepEqual(copy.sidekicks, source.sidekicks);
      assert.equal(copy.slots[0].intent, "Opener");
      assert.equal(copy.slots[0].assignment?.formId, "aldo");
      assert.equal(copy.slots[0].assignment?.notes, "Lead");
      assert.equal(copy.slots[1].assignment?.formId, "retired-form");
      const ids = copy.slots.flatMap(({ assignment }) =>
        assignment ? [assignment.id] : [],
      );
      assert.equal(new Set(ids).size, 2);
      assert.ok(!ids.includes("private-a") && copy.id !== "private-source-id");
      assert.equal(await count("collection_forms", "copy-reader"), 0);
      assert.equal((await teamsOf("copy-owner")).length, 0);
      assert.equal((await teamsOf("copy-other")).length, 0);
      const after = (
        await admin.db.execute(
          sql`select projection, revoked_at from edenforge.team_shares where id=${first.shareId}::uuid`,
        )
      ).rows[0];
      assert.deepEqual(after, before, "the source link is unchanged");

      // The copy is an ordinary team: it can be edited without touching the source.
      await session("copy-reader", (tx, id) =>
        mutateTeams(tx, id, {
          generation,
          commandId: uuid7(),
          operation: {
            kind: "edit",
            teamId: copy.id,
            revision: 1,
            edit: { kind: "details", details: { name: "Edited copy" } },
          },
        } as never),
      );
      assert.equal((await teamsOf("copy-reader"))[0].team.name, "Edited copy");
      assert.deepEqual(
        (
          await admin.db.execute(
            sql`select projection from edenforge.team_shares where id=${first.shareId}::uuid`,
          )
        ).rows[0].projection,
        before.projection,
      );

      // A second command is a second, separate copy; nothing is overwritten.
      await importShare("copy-reader", first.token);
      assert.equal((await teamsOf("copy-reader")).length, 2);

      // Refusals leave nothing behind: bad token, stale generation, sharing off.
      await assert.rejects(
        importShare("copy-reader", "A".repeat(32)),
        (error: unknown) =>
          error instanceof TeamFailure && error.code === "share-unavailable",
      );
      await assert.rejects(
        importShare("copy-reader", first.token, uuid7(), randomUUID()),
        (error: unknown) =>
          error instanceof TeamFailure && error.code === "stale-generation",
      );
      process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT = "0";
      await assert.rejects(
        importShare("copy-reader", first.token),
        (error: unknown) =>
          error instanceof TeamFailure &&
          error.code === "team-sharing-unavailable",
      );
      process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT = "1";
      assert.equal((await teamsOf("copy-reader")).length, 2);

      // Revocation: no new copy, but the earlier copies survive and the earlier command still replays.
      await session("copy-owner", (tx, id) =>
        mutateTeamShare(
          tx,
          id,
          {
            generation,
            commandId: uuid7(),
            operation: { kind: "revoke", shareId: first.shareId },
          },
          ring,
        ),
      );
      await assert.rejects(
        importShare("copy-reader", first.token),
        (error: unknown) =>
          error instanceof TeamFailure &&
          error.code === "share-unavailable" &&
          error.status === 404,
      );
      assert.equal((await teamsOf("copy-reader")).length, 2);
      const replay = await importShare("copy-reader", first.token, commandId);
      assert.equal(replay.teams?.[0].teamId, a.teams?.[0].teamId);
      assert.equal((await teamsOf("copy-reader")).length, 2);

      // Expiry is authoritative too.
      const expiring = await publish("7");
      await admin.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability','strategy-requests-v4',true)`,
        );
        await tx.execute(
          sql`update edenforge.team_shares set created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 day' where id=${expiring.shareId}::uuid`,
        );
      });
      await assert.rejects(
        importShare("copy-reader", expiring.token),
        (error: unknown) =>
          error instanceof TeamFailure && error.code === "share-unavailable",
      );

      // Capacity is the account's own 50-team limit and is checked in the same transaction.
      const live = await publish();
      for (let index = (await teamsOf("copy-full")).length; index < 50; index++)
        await session("copy-full", (tx, id) =>
          mutateTeams(tx, id, {
            generation,
            commandId: uuid7(),
            operation: { kind: "create", name: `Filler ${index}` },
          } as never),
        );
      await assert.rejects(
        importShare("copy-full", live.token),
        (error: unknown) =>
          error instanceof TeamFailure && error.code === "team-capacity",
      );
      assert.equal((await teamsOf("copy-full")).length, 50);

      // Concurrent revoke and import serialise in either order, without deadlock or a partial copy.
      for (let round = 0; round < 6; round++) {
        const target = await publish();
        const before = (await teamsOf("copy-race")).length;
        const revoke = () =>
          session("copy-owner", (tx, id) =>
            mutateTeamShare(
              tx,
              id,
              {
                generation,
                commandId: uuid7(),
                operation: { kind: "revoke", shareId: target.shareId },
              },
              ring,
            ),
          );
        const [imported] = await Promise.allSettled(
          round % 2
            ? [importShare("copy-race", target.token), revoke()]
            : [importShare("copy-race", target.token), revoke()].reverse(),
        ).then((results) => (round % 2 ? results : results.reverse()));
        const total = (await teamsOf("copy-race")).length;
        assert.equal(total, before + (imported.status === "fulfilled" ? 1 : 0));
        await assert.rejects(importShare("copy-race", target.token));
      }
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
