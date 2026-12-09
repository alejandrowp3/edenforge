import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { withCollectionSession } from "../src/server/db/collection.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import {
  mutateTeamShare,
  resolveTeamShare,
} from "../src/server/team-sharing/service.ts";

// Rollback compatibility of the PREVIOUS Cloud Teams runtime (approved checkout 2c00177, identical server code to the
// Production rollback deployment 14e6beb) against the migrated schema (0012). Disposable Development database only.
function uuidv7() {
  const t = Date.now().toString(16).padStart(12, "0");
  return t.slice(0, 8) + "-" + t.slice(8) + "-7" + randomUUID().slice(15);
}

test(
  "previous Cloud Teams runtime on schema 0012 and the guards that keep unsafe tools out",
  { timeout: 300_000 },
  async () => {
    const owner = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    assert.equal(owner.pathname, "/edenforge_test");
    assert.equal(
      owner.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
    );
    const runtime = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.equal(runtime.pathname, "/edenforge_test");
    assert.equal(runtime.hostname.replace("-pooler.", "."), owner.hostname);
    const historical = process.env.EDENFORGE_HISTORICAL_CHECKOUT;
    assert.ok(historical, "Set EDENFORGE_HISTORICAL_CHECKOUT");
    const head = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: historical,
      encoding: "utf8",
    });
    assert.equal(
      head.stdout.trim(),
      "2c00177f60d0919880f85a35e2b54f12ee7298b4",
    );
    assert.equal(
      spawnSync("git", ["diff", "--quiet"], { cwd: historical }).status,
      0,
    );

    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const handles: ReturnType<typeof openDatabase>[] = [];
    const temp = await mkdtemp(join(tmpdir(), "edenforge-teams-rollback-"));
    const name = "edenforge_teams_rollback_" + randomBytes(6).toString("hex");
    try {
      const journal = JSON.parse(
        await readFile("drizzle/meta/_journal.json", "utf8"),
      );
      journal.entries = journal.entries.filter(
        (e: { idx: number }) => e.idx <= 9,
      );
      await mkdir(join(temp, "meta"));
      await writeFile(
        join(temp, "meta", "_journal.json"),
        JSON.stringify(journal),
      );
      for (const e of journal.entries)
        await copyFile(
          join("drizzle", e.tag + ".sql"),
          join(temp, e.tag + ".sql"),
        );
      // This suite is about the previous runtime on schema 0012, so its upgrade
      // stops there. Migration 0013 deliberately ends that runtime, which the P2
      // rehearsal proves separately.
      const schemaThree = join(temp, "s3");
      const full = JSON.parse(
        await readFile("drizzle/meta/_journal.json", "utf8"),
      ) as { entries: { idx: number; tag: string }[] };
      const through12 = full.entries.filter((e) => e.idx <= 12);
      await mkdir(join(schemaThree, "meta"), { recursive: true });
      await writeFile(
        join(schemaThree, "meta", "_journal.json"),
        JSON.stringify({ ...full, entries: through12 }),
      );
      for (const e of through12)
        await copyFile(
          join("drizzle", e.tag + ".sql"),
          join(schemaThree, e.tag + ".sql"),
        );
      await root.db.execute(sql`create database ${sql.identifier(name)}`);
      const endpoint = new URL(owner);
      endpoint.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = endpoint.href;
      const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      handles.push(admin);
      await migrate(admin.db, {
        migrationsFolder: temp,
        migrationsSchema: "edenforge_migrations",
      });
      await admin.db.execute(
        sql`update edenforge.cloud_team_control set state='ready' where singleton`,
      );
      const runtimeUrl = new URL(runtime);
      runtimeUrl.pathname = "/" + name;
      process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
      const app = openDatabase("EDENFORGE_TEST_DATABASE_URL");
      handles.push(app);
      const oldCollection = await import(
        pathToFileURL(join(historical, "src/server/db/collection.ts")).href
      );
      const oldTeams = await import(
        pathToFileURL(join(historical, "src/server/db/teams.ts")).href
      );
      const user = "synthetic-rollback-user";
      const as = (fn: (tx: never, id: string) => Promise<unknown>) =>
        oldCollection.withCollectionSession(
          async () => ({ user: { id: user } }),
          fn,
          app.db,
        );
      const read = () =>
        as((tx) => oldTeams.readTeams(tx, user)) as Promise<{
          generation: string;
          teams: { team: { id: string; name: string }; revision: number }[];
        }>;
      const send = (generation: string, operation: object) =>
        as((tx, id) =>
          oldTeams.mutateTeams(tx, id, {
            generation,
            commandId: uuidv7(),
            operation,
          }),
        );

      // Before migration, the old runtime creates a team (this is the Production starting state).
      const before = await read();
      const created0 = (await send(before.generation, {
        kind: "create",
        name: "Pre-migration",
      })) as {
        teams: { teamId: string; revision: number }[];
      };
      const keep = created0.teams[0];
      await migrate(admin.db, {
        migrationsFolder: schemaThree,
        migrationsSchema: "edenforge_migrations",
      });

      // 1. Old reads, create, edit, duplicate, delete and exact retry still work on 0012.
      const after = await read();
      assert.equal(after.generation, before.generation);
      assert.equal(after.teams.length, 1);
      const edit = (id: string, revision: number, name: string) =>
        send(after.generation, {
          kind: "edit",
          teamId: id,
          revision,
          edit: { kind: "details", details: { name } },
        });
      const edited = (await edit(
        keep.teamId,
        keep.revision,
        "Edited on 0012",
      )) as { teams: { revision: number }[] };
      assert.equal(edited.teams[0].revision, keep.revision + 1);
      const fresh = (await send(after.generation, {
        kind: "create",
        name: "Created on 0012",
      })) as {
        teams: { teamId: string; revision: number }[];
      };
      const copy = (await send(after.generation, {
        kind: "duplicate",
        teamId: fresh.teams[0].teamId,
        revision: fresh.teams[0].revision,
      })) as { teams: { teamId: string }[] };
      assert.equal(copy.teams.length, 1);
      const retry = {
        generation: after.generation,
        commandId: uuidv7(),
        operation: { kind: "create", name: "Retried" },
      };
      const a = await as((tx, id) => oldTeams.mutateTeams(tx, id, retry));
      const b = await as((tx, id) => oldTeams.mutateTeams(tx, id, retry));
      assert.deepEqual(a, b);
      await send(after.generation, {
        kind: "delete",
        teamId: fresh.teams[0].teamId,
        revision: fresh.teams[0].revision,
      });
      const marker = await admin.db.execute(
        sql`select count(*)::int as n from edenforge.team_deletions where user_id=${user} and team_id=${fresh.teams[0].teamId}::uuid`,
      );
      assert.equal(marker.rows[0].n, 1);
      // A stale revision is still refused rather than overwritten.
      await assert.rejects(edit(keep.teamId, keep.revision, "Stale"));

      // 2. Team Sharing created by the 2.0 runtime does not break, or get changed by, the old runtime.
      const ring = parseKeyring(
        JSON.stringify({
          current: 1,
          keys: { "1": randomBytes(32).toString("base64url") },
        }),
      );
      const published = await withCollectionSession(
        async () => ({ user: { id: user } }),
        (tx, id) =>
          mutateTeamShare(
            tx,
            id,
            {
              generation: after.generation,
              commandId: uuidv7(),
              operation: {
                kind: "create-guest" as const,
                expiration: "30" as const,
                projection: {
                  version: 1 as const,
                  name: "Published",
                  slots: Array.from({ length: 6 }, () => ({
                    assignment: null,
                  })),
                  sidekicks: { main: null, sub: null },
                },
              },
            },
            ring,
          ),
        app.db,
      );
      await edit(keep.teamId, keep.revision + 1, "Edited again");
      assert.ok(
        await app.db.transaction((tx) =>
          resolveTeamShare(tx, published.token!),
        ),
      );
      // Deleting every team does not revoke or alter a published share: shares are independent snapshots.
      for (const t of (await read()).teams)
        await send(after.generation, {
          kind: "delete",
          teamId: t.team.id,
          revision: t.revision,
        });
      assert.ok(
        await app.db.transaction((tx) =>
          resolveTeamShare(tx, published.token!),
        ),
      );

      // 3. A non-ready control state (disabled, restore-blocked, fenced) makes the old runtime refuse, not write.
      const count = async () =>
        Number(
          (
            await admin.db.execute(
              sql`select count(*)::int as n from edenforge.teams where user_id=${user}`,
            )
          ).rows[0].n,
        );
      const rows = await count();
      for (const state of ["disabled", "restore-blocked"]) {
        await admin.db.execute(
          sql`update edenforge.cloud_team_control_backing set state=${state} where singleton`,
        );
        // Refusal may be a clean 503 or a failed account check; either way nothing is written.
        await assert.rejects(read());
        await assert.rejects(
          send(after.generation, { kind: "create", name: "Blocked" }),
        );
        assert.equal(await count(), rows);
        await admin.db.execute(
          sql`update edenforge.cloud_team_control_backing set state='ready' where singleton`,
        );
      }

      // 4. Previous operator tools are refused on the migrated schema, so purge and backup cannot skip Team Sharing.
      const tool = (args: string[]) =>
        spawnSync(process.execPath, ["--conditions=react-server", ...args], {
          cwd: historical,
          env: {
            NODE_ENV: "test",
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            TEMP: process.env.TEMP,
            TMP: process.env.TMP,
            EDENFORGE_MIGRATION_DATABASE_URL: endpoint.href,
            EDENFORGE_BACKUP_KEY: randomBytes(32).toString("base64"),
          },
          encoding: "utf8",
          timeout: 30_000,
        });
      const purge = tool([
        "scripts/database.ts",
        "purge-account",
        user,
        owner.hostname,
        name,
      ]);
      assert.notEqual(purge.status, 0);
      const backup = tool([
        "scripts/recovery.ts",
        "backup",
        join(temp, "old-backup"),
      ]);
      assert.notEqual(backup.status, 0);
      const survivors = await admin.db.execute(
        sql`select (select count(*)::int from edenforge.team_shares where user_id=${user}) as shares`,
      );
      assert.equal(survivors.rows[0].shares, 1);
      // 5. A fenced source refuses the old runtime and can never be reopened (the database enforces it).
      await admin.db.execute(
        sql`update edenforge.cloud_team_control_backing set state='fenced' where singleton`,
      );
      await assert.rejects(read());
      await assert.rejects(
        send(after.generation, { kind: "create", name: "Blocked" }),
      );
      assert.equal(await count(), rows);
      await assert.rejects(
        admin.db.execute(
          sql`update edenforge.cloud_team_control_backing set state='ready' where singleton`,
        ),
        (error: Error) => /cannot reopen/.test(String(error.cause)),
      );
    } finally {
      const closed = await Promise.allSettled(handles.map((h) => h.close()));
      let failed = false;
      try {
        await root.db.execute(
          sql`drop database ${sql.identifier(name)} with (force)`,
        );
      } catch {
        failed = true;
      } finally {
        await root.close();
        await rm(temp, { recursive: true, force: true });
      }
      if (failed || closed.some((r) => r.status === "rejected"))
        throw new Error("Disposable database cleanup incomplete");
    }
  },
);
