/**
 * A1-R platform administration on ordinary PostgreSQL: the role, the authority checks, the counts, the operator
 * command line, account purge and db:verify (docs/platform-administration-a1r-plan.md, sections 12 and 13).
 *
 * Disposable local or CI PostgreSQL only, and only there: it needs the test-only neon_auth stand-in that
 * tests/local/init.sql creates. Nothing here is evidence about managed Neon Auth or the Neon pooler.
 * Synthetic accounts only.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { sql, type SQL } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import {
  grantAdministrator,
  revokeAdministrator,
} from "../src/server/admin/grants.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { hosts } from "./local/env.mjs";

type Db = ReturnType<typeof openDatabase>["db"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Isolation = "read committed" | "repeatable read" | "serializable";
type Links = { active: number; revoked: number; expired: number };
type Overview = {
  version: number;
  generatedAt: string;
  registrations:
    | { available: false; reason: string }
    | {
        available: true;
        total: number;
        today: number;
        yesterday: number | null;
        last7: number;
        last30: number;
        daily: { day: string; count: number }[];
      };
  cloudCollections: { accounts: number };
  teams: { teams: number; accounts: number };
  collectionLinks: Links;
  teamLinks: Links;
  strategyRequests: { open: number; closed: number; expired: number };
  proposals: {
    total: number;
    active: number;
    withdrawn: number;
    hidden: number;
  };
  activePublicLinks: number;
  database: { logicalBytes: number };
};

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
/** The database's own words for a refusal it raised; otherwise the SQLSTATE. */
const codeOf = (error: unknown): string => {
  let at = error;
  while (at instanceof Error && at.cause) at = at.cause;
  const code =
    at && typeof at === "object" && "code" in at ? String(at.code) : "";
  return code && code !== "P0001"
    ? code
    : at instanceof Error
      ? at.message
      : String(at);
};
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "(succeeded)",
    (error: unknown) => codeOf(error),
  );
const unavailable = "admin-unavailable";

const bind = (tx: Tx, actor: string, local = true) =>
  tx.execute(
    sql`select set_config('edenforge.admin_actor', ${actor}::text || ':' || pg_current_xact_id()::text, ${local})`,
  );
const read = async (tx: Tx) =>
  (await tx.execute(sql`select edenforge.admin_overview() as overview`)).rows[0]
    .overview as Overview;
/** One privileged call, as the application server will make it. */
const overview = (
  db: Db,
  actor: string,
  isolationLevel: Isolation = "read committed",
) =>
  db.transaction(
    async (tx) => {
      await bind(tx, actor);
      return read(tx);
    },
    { isolationLevel },
  );
/** A write by the migration owner, which the recovery guard only accepts from the maintenance tools. */
const maintain = (db: Db, ...statements: SQL[]) =>
  db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('edenforge.maintenance_capability', 'strategy-requests-v4', true)`,
    );
    for (const statement of statements) await tx.execute(statement);
  });
const setState = (db: Db, state: string) =>
  maintain(
    db,
    sql`update edenforge.cloud_team_control_backing set state=${state} where singleton`,
  );
const rows = async (db: Db, query: SQL) =>
  (await db.execute(query)).rows as Record<string, unknown>[];

/** Everything the player runtime may do, so that "unchanged" means compared rather than assumed. */
const runtimePrivileges = sql`
  select 'role' as kind, rolname::text as object, concat_ws(',', rolcanlogin, rolsuper, rolinherit, rolcreaterole,
      rolcreatedb, rolbypassrls, rolreplication,
      (select count(*) from pg_auth_members where member = r.oid)) as privilege
    from pg_roles r where rolname = 'edenforge_runtime'
  union all select 'schema', n.nspname, p from pg_namespace n cross join unnest(array['USAGE','CREATE']) p
    where n.nspname in ('edenforge','edenforge_migrations','neon_auth','public')
      and has_schema_privilege('edenforge_runtime', n.oid, p)
  union all select 'table', c.oid::regclass::text, p from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
    where n.nspname in ('edenforge','edenforge_migrations','neon_auth','public') and c.relkind in ('r','v','m','p','f')
      and has_table_privilege('edenforge_runtime', c.oid, p)
  union all select 'column', c.oid::regclass::text || '.' || a.attname, p from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    cross join unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p
    where n.nspname in ('edenforge','edenforge_migrations','neon_auth','public') and c.relkind in ('r','v','m','p','f')
      and has_column_privilege('edenforge_runtime', c.oid, a.attnum, p)
  union all select 'function', p.oid::regprocedure::text, 'EXECUTE' from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'edenforge' and has_function_privilege('edenforge_runtime', p.oid, 'EXECUTE')
  order by 1, 2, 3`;

test(
  "A1-R platform administration on a disposable database",
  { timeout: 600_000 },
  async (t) => {
    const ownerBase = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtimeBase = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    const adminBase = new URL(
      process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL ?? "about:blank",
    );
    assert.equal(
      process.env.EDENFORGE_TEST_TARGET,
      "disposable-postgres",
      "Local or CI PostgreSQL only.",
    );
    assert.equal(ownerBase.hostname, hosts.direct);

    const handles: ReturnType<typeof openDatabase>[] = [];
    const temporary = mkdtempSync(join(tmpdir(), "edenforge-a1r-"));
    t.after(async () => {
      await Promise.all(handles.map((handle) => handle.close()));
      rmSync(temporary, { recursive: true, force: true });
    });
    const urls = (database: string) => {
      const [owner, runtime, admin] = [ownerBase, runtimeBase, adminBase].map(
        (base) => {
          const url = new URL(base);
          url.pathname = "/" + database;
          return url.href;
        },
      );
      return { owner, runtime, admin };
    };
    const open = (
      database: string,
      kind: "owner" | "runtime" | "admin",
      max = 1,
    ) => {
      const variable = {
        owner: "EDENFORGE_TEST_MIGRATION_DATABASE_URL",
        runtime: "EDENFORGE_TEST_DATABASE_URL",
        admin: "EDENFORGE_TEST_ADMIN_DATABASE_URL",
      } as const;
      process.env[variable[kind]] = urls(database)[kind];
      const handle = openDatabase(variable[kind], max);
      handles.push(handle);
      return handle.db;
    };
    /** The real command line, with the environment an operator or an older build would give it. */
    const script = (args: string[], database: string, cwd = process.cwd()) =>
      spawnSync(
        process.execPath,
        ["--conditions=react-server", resolve(args[0]), ...args.slice(1)],
        {
          cwd,
          encoding: "utf8",
          env: {
            ...process.env,
            EDENFORGE_MIGRATION_DATABASE_URL: urls(database).owner,
            EDENFORGE_DATABASE_URL: urls(database).runtime,
          },
        },
      );
    const cli = (database: string, ...args: string[]) =>
      script(
        ["scripts/database.ts", ...args, ownerBase.hostname, database],
        database,
      );

    // The admin database has the test-only neon_auth stand-in; the runner's own database has no neon_auth at all.
    const main = "edenforge_admin_test";
    const plain = "edenforge_test";
    const owner = open(main, "owner", 4);
    const runtime = open(main, "runtime");
    const admin = open(main, "admin");

    // ------------------------------------------------ the schema before and after 0016
    const journal = JSON.parse(
      readFileSync("drizzle/meta/_journal.json", "utf8"),
    ) as {
      entries: { tag: string }[];
    };
    const at = journal.entries.findIndex(
      (entry) => entry.tag === "0016_platform_administration",
    );
    assert.ok(at > 0);
    const before = join(temporary, "drizzle");
    cpSync("drizzle", before, { recursive: true });
    writeFileSync(
      join(before, "meta", "_journal.json"),
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }),
    );
    const apply = (folder: string) =>
      migrate(owner, {
        migrationsFolder: folder,
        migrationsSchema: "edenforge_migrations",
      });
    await apply(before);
    const runtimeBefore = await rows(owner, runtimePrivileges);
    // Only 0016 itself: the migrations after it do grant the player runtime what they add.
    const through = join(temporary, "drizzle-0016");
    cpSync("drizzle", through, { recursive: true });
    writeFileSync(
      join(through, "meta", "_journal.json"),
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, at + 1) }),
    );
    await apply(through);
    const runtimeAfter = await rows(owner, runtimePrivileges);
    await apply("drizzle");
    await seedCatalog(owner);

    await t.test(
      "the migration changes nothing the player runtime may do",
      async () => {
        assert.ok(runtimeBefore.length > 50);
        assert.deepEqual(runtimeAfter, runtimeBefore);
      },
    );

    await t.test(
      "the admin login can execute the overview and reach nothing else",
      async () => {
        const relations = await rows(
          owner,
          sql`select c.oid::regclass::text as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('edenforge','neon_auth','edenforge_migrations') and c.relkind in ('r','v','m','p','f')`,
        );
        assert.ok(relations.length > 20);
        for (const { name } of relations)
          assert.equal(
            await refusal(
              admin.execute(sql.raw(`select * from ${name} limit 0`)),
            ),
            "42501",
            String(name),
          );
        assert.equal(
          await refusal(
            admin.execute(
              sql`insert into edenforge.administrators (account_id) values ('self')`,
            ),
          ),
          "42501",
        );
        const executable = await rows(
          owner,
          sql`select p.proname::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'edenforge' and has_function_privilege('edenforge_admin', p.oid, 'EXECUTE') order by 1`,
        );
        // The other three were already executable by PUBLIC before 0016, and are inert for this login: two are trigger
        // functions, and the guard refuses every role but the runtime.
        assert.deepEqual(
          executable.map((row) => row.name),
          [
            "admin_overview",
            "keep_source_fenced",
            "legacy_account_guard",
            "recovery_write_guard",
          ],
        );
        for (const fn of ["keep_source_fenced", "recovery_write_guard"])
          assert.equal(
            await refusal(admin.execute(sql.raw(`select edenforge.${fn}()`))),
            "0A000",
            fn,
          );
        assert.match(
          await refusal(
            admin.execute(sql`select edenforge.legacy_account_guard()`),
          ),
          /recovery and purge tools/,
        );
        assert.equal(
          await refusal(admin.execute(sql`select edenforge.admin_actor()`)),
          "42501",
        );
        assert.equal(
          await refusal(
            runtime.execute(sql`select edenforge.admin_overview()`),
          ),
          "42501",
        );
        assert.equal(
          await refusal(
            runtime.execute(sql`select * from edenforge.administrators`),
          ),
          "42501",
        );
        // Each pooled variable accepts only its own login.
        const held = process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL;
        process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL = urls(main).runtime;
        assert.throws(
          () => openDatabase("EDENFORGE_TEST_ADMIN_DATABASE_URL"),
          /pooled edenforge_admin URL/,
        );
        process.env.EDENFORGE_TEST_ADMIN_DATABASE_URL = held;
        process.env.EDENFORGE_TEST_DATABASE_URL = urls(main).admin;
        assert.throws(
          () => openDatabase("EDENFORGE_TEST_DATABASE_URL"),
          /pooled edenforge_runtime URL/,
        );
        process.env.EDENFORGE_TEST_DATABASE_URL = urls(main).runtime;
      },
    );

    await t.test("no migration creates or writes the provider schema", () => {
      for (const file of readdirSync("drizzle").filter((name) =>
        name.endsWith(".sql"),
      ))
        for (const line of readFileSync(join("drizzle", file), "utf8").split(
          "\n",
        )) {
          const code = line.replace(/--.*$/, "");
          if (code.includes("neon_auth"))
            assert.match(code, /^\s*FROM neon_auth\."user" u\s*$/, file);
        }
    });

    const actor = randomUUID();
    const grant = () => cli(main, "admin", "grant", actor);

    await t.test(
      "nothing grants authority by itself, and an ungranted actor is refused",
      async () => {
        assert.deepEqual(
          await rows(owner, sql`select * from edenforge.administrators`),
          [],
        );
        await setState(owner, "ready");
        assert.equal(await refusal(overview(admin, actor)), unavailable);
      },
    );

    await t.test("the operator grants from the command line", async () => {
      const first = grant();
      assert.equal(first.status, 0, first.stderr);
      assert.match(first.stdout, /Administrator grant: granted\./);
      assert.match(grant().stdout, /already-granted/);
      assert.match(
        cli(main, "admin", "list").stdout,
        new RegExp(`^${actor} granted \\S+$`, "m"),
      );
      assert.equal(cli(main, "admin", "grant", "not an id").status, 1);
      const elsewhere = script(
        [
          "scripts/database.ts",
          "admin",
          "grant",
          actor,
          ownerBase.hostname,
          plain,
        ],
        main,
      );
      assert.equal(elsewhere.status, 1);
      assert.match(elsewhere.stderr, /direct host and database name/);
      const gone = randomUUID();
      await maintain(
        owner,
        sql`insert into edenforge.account_deletions (account_digest) values (${digest(gone)})`,
      );
      const deleted = cli(main, "admin", "grant", gone);
      assert.equal(deleted.status, 1);
      assert.match(deleted.stderr, /account-deleted/);
      assert.equal((await overview(admin, actor)).version, 1);
    });

    await t.test(
      "authority needs the admin login, READ COMMITTED and an actor bound to this transaction",
      async () => {
        assert.equal(await refusal(admin.transaction(read)), unavailable);
        assert.equal(await refusal(overview(admin, randomUUID())), unavailable);
        assert.equal(
          await refusal(overview(admin, actor, "repeatable read")),
          unavailable,
        );
        assert.equal(
          await refusal(overview(admin, actor, "serializable")),
          unavailable,
        );
        // The migration owner is not the admin login, even with a well-formed binding.
        assert.equal(await refusal(overview(owner, actor)), unavailable);
        // A value left at session level carries another transaction's id.
        await admin.transaction((tx) => bind(tx, actor, false));
        assert.equal(await refusal(admin.transaction(read)), unavailable);
        const stale = await admin.transaction(async (tx) => {
          await bind(tx, actor);
          return (
            await tx.execute(
              sql`select current_setting('edenforge.admin_actor') as value`,
            )
          ).rows[0].value;
        });
        assert.equal(
          await refusal(
            admin.transaction(async (tx) => {
              await tx.execute(
                sql`select set_config('edenforge.admin_actor', ${stale}, true)`,
              );
              return read(tx);
            }),
          ),
          unavailable,
        );
        await admin.execute(sql`reset edenforge.admin_actor`);
      },
    );

    const zeroLinks = { active: 0, revoked: 0, expired: 0 };
    await t.test(
      "a new installation reports zeros and no invented days",
      async () => {
        const { generatedAt, database, ...counts } = await overview(
          admin,
          actor,
        );
        assert.match(generatedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
        assert.ok(database.logicalBytes > 0);
        assert.deepEqual(counts, {
          version: 1,
          registrations: {
            available: true,
            total: 0,
            today: 0,
            yesterday: null,
            last7: 0,
            last30: 0,
            daily: [],
          },
          cloudCollections: { accounts: 0 },
          teams: { teams: 0, accounts: 0 },
          collectionLinks: zeroLinks,
          teamLinks: zeroLinks,
          strategyRequests: { open: 0, closed: 0, expired: 0 },
          proposals: { total: 0, active: 0, withdrawn: 0, hidden: 0 },
          activePublicLinks: 0,
        });
      },
    );

    /** A synthetic provider account created at UTC midnight today, moved by the interval. */
    const register = async (offset: string, id: string = randomUUID()) => {
      await owner.transaction(async (tx) => {
        await tx.execute(sql`set local role neon_auth_standin`);
        await tx.execute(sql`insert into neon_auth."user" (id, "createdAt", email, name) values (${id},
        (date_trunc('day', now() at time zone 'utc') + ${offset}::interval) at time zone 'utc',
        ${"sentinel-" + id + "@example.invalid"}, ${"sentinel-" + id})`);
      });
      return id;
    };
    const registrations = async () => {
      const found = (await overview(admin, actor)).registrations;
      assert.ok(found.available);
      return found;
    };

    await t.test(
      "registrations count surviving accounts by UTC day",
      async () => {
        await register("0 days");
        const young = await registrations();
        assert.equal(young.yesterday, null);
        assert.equal(young.daily.length, 1);
        await register("-1 millisecond");
        await register("-6 days");
        await register("-7 days");
        await register("-29 days");
        await register("-30 days");
        // Application data purged, provider account not deleted yet: not a surviving account.
        const purged = await register("0 days");
        await maintain(
          owner,
          sql`insert into edenforge.account_deletions (account_digest) values (${digest(purged)})`,
        );
        const found = await registrations();
        const { daily, ...totals } = found;
        assert.deepEqual(totals, {
          available: true,
          total: 6,
          today: 1,
          yesterday: 1,
          last7: 3,
          last30: 5,
        });
        assert.equal(daily.length, 30);
        assert.deepEqual(
          [daily[0].count, daily[28].count, daily[29].count],
          [1, 1, 1],
        );
        assert.equal(
          daily.reduce((sum, day) => sum + day.count, 0),
          5,
        );
        const [today] = await rows(
          owner,
          sql`select to_char(now() at time zone 'utc', 'YYYY-MM-DD') as day`,
        );
        assert.equal(daily[29].day, today.day);
        // The session's time zone does not move a day boundary.
        const shifted = await admin.transaction(async (tx) => {
          await tx.execute(sql`set local time zone 'Pacific/Kiritimati'`);
          await bind(tx, actor);
          return read(tx);
        });
        assert.deepEqual(shifted.registrations, found);
      },
    );

    await t.test(
      "content and link counts follow the application's own states",
      async () => {
        const id = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
        const hex = (n: number) => String(n).repeat(64);
        const team = {
          version: 1,
          id: id(1),
          slots: [0, 0, 0, 0, 0, 0],
          sidekicks: {},
        };
        const projection = JSON.stringify({
          version: 1,
          name: "Synthetic",
          slots: [0, 0, 0, 0, 0, 0],
          sidekicks: {},
        });
        const share = (n: number, expires: SQL, revoked: SQL) =>
          sql`insert into edenforge.collection_shares (user_id, token_digest, snapshot, privacy, revision, created_at, expires_at, revoked_at)
        values ('saved', ${hex(n)}, '{}', '{}', 1, now() - interval '2 days', ${expires}, ${revoked})`;
        const request = (n: number, status: string, expires: string) =>
          sql`insert into edenforge.strategy_requests (id, owner_id, title, description, status, closed_at, expires_at, key_version, token_digest, snapshot, next_handle)
        values (${id(n)}, 'saved', 'Synthetic', '', ${status}, case when ${status} = 'closed' then now() end,
          now() + ${expires}::interval, 1, ${hex(n)}, '{"version":1}', 10)`;
        await maintain(
          owner,
          // Revision 0 is the lock row a publish attempt leaves; it is not a saved collection.
          sql`insert into edenforge.collection_revisions (user_id, revision) values ('saved', 1), ('only-locked', 0)`,
          sql`insert into edenforge.teams (user_id, team_id, revision, team) values ('saved', ${id(1)}, 1, ${JSON.stringify(team)}::jsonb)`,
          sql`insert into edenforge.teams (user_id, team_id, revision, team) values ('saved', ${id(2)}, 1, ${JSON.stringify({ ...team, id: id(2) })}::jsonb)`,
          share(1, sql`null`, sql`null`),
          share(2, sql`now() - interval '1 day'`, sql`null`),
          share(3, sql`now() - interval '1 day'`, sql`now()`),
          sql`insert into edenforge.team_shares (user_id, token_digest, projection) values ('saved', ${hex(4)}, ${projection}::jsonb)`,
          // Expired rows cannot be published through the application's guard.
          sql`alter table edenforge.strategy_requests disable trigger strategy_expiry_guard`,
          request(1, "open", "1 day"),
          request(2, "closed", "1 day"),
          request(3, "open", "-1 day"),
          // Closed and past its date: the application shows it as closed.
          request(4, "closed", "-1 day"),
          sql`alter table edenforge.strategy_requests enable trigger strategy_expiry_guard`,
          sql`insert into edenforge.strategy_request_contributors (request_id, contributor_id, handle) values (${id(1)}, 'c', 1), (${id(1)}, 'd', 2)`,
          sql`insert into edenforge.strategy_proposals (id, request_id, contributor_id, alias, content, snapshot_version, state, hidden)
        values (${id(5)}, ${id(1)}, 'c', 'x', '{"version":1}', 1, 'active', true),
          (${id(6)}, ${id(1)}, 'd', 'y', '{"version":1,"withdrawn":true}', 1, 'withdrawn', false)`,
        );
        const found = await overview(admin, actor);
        assert.deepEqual(
          [
            found.cloudCollections,
            found.teams,
            found.collectionLinks,
            found.teamLinks,
          ],
          [
            { accounts: 1 },
            { teams: 2, accounts: 1 },
            { active: 1, revoked: 1, expired: 1 },
            { active: 1, revoked: 0, expired: 0 },
          ],
        );
        assert.deepEqual(found.strategyRequests, {
          open: 1,
          closed: 2,
          expired: 1,
        });
        assert.deepEqual(found.proposals, {
          total: 2,
          active: 1,
          withdrawn: 1,
          hidden: 1,
        });
        assert.equal(found.activePublicLinks, 3);
        // Counts only: no account, provider field or content leaves the function.
        const text = JSON.stringify(found);
        assert.doesNotMatch(
          text,
          /sentinel|saved|Synthetic|[0-9a-f]{8}-[0-9a-f]{4}-|[0-9a-f]{64}/,
        );
      },
    );

    await t.test(
      "registrations are unavailable, never zero, when the provider table cannot be read",
      async () => {
        const asProvider = (statement: SQL) =>
          owner.transaction(async (tx) => {
            await tx.execute(sql`set local role neon_auth_standin`);
            await tx.execute(statement);
          });
        await asProvider(
          sql`revoke select on neon_auth."user" from neondb_owner`,
        );
        try {
          const found = await overview(admin, actor);
          assert.deepEqual(found.registrations, {
            available: false,
            reason: "user-table-unavailable",
          });
          assert.equal(found.teams.teams, 2);
        } finally {
          await asProvider(
            sql`grant select on neon_auth."user" to neondb_owner`,
          );
        }
        // Ordinary PostgreSQL, like a fresh restore target, has no neon_auth schema at all.
        const bare = open(plain, "owner");
        const login = open(plain, "admin");
        const granted = cli(plain, "admin", "grant", actor);
        assert.equal(granted.status, 0, granted.stderr);
        await setState(bare, "ready");
        const found = await overview(login, actor);
        assert.deepEqual(found.registrations, {
          available: false,
          reason: "user-table-unavailable",
        });
        assert.equal(found.teams.teams, 0);
        await setState(bare, "disabled");
      },
    );

    await t.test(
      "a held, fenced or disabled installation refuses every call",
      async () => {
        // With administrators present nothing can enter restore-blocked, so the
        // guard is lifted here to check the authority check on its own.
        const guard = (action: "disable" | "enable") =>
          owner.execute(
            sql`alter table edenforge.cloud_team_control_backing ${sql.raw(action)} trigger refuse_restore_over_administrators`,
          );
        assert.match(
          await refusal(setState(owner, "restore-blocked")),
          /holds administrator records/,
        );
        await guard("disable");
        for (const state of ["disabled", "restore-blocked"]) {
          await setState(owner, state);
          assert.equal(
            await refusal(overview(admin, actor)),
            unavailable,
            state,
          );
          await setState(owner, "ready");
        }
        await guard("enable");
        assert.equal((await overview(admin, actor)).version, 1);
      },
    );

    await t.test(
      "a purged account's authority ends, even while a live grant remains",
      async () => {
        const other = randomUUID();
        await grantAdministrator(owner, other);
        assert.equal((await overview(admin, other)).version, 1);
        await maintain(
          owner,
          sql`insert into edenforge.account_deletions (account_digest) values (${digest(other)})`,
        );
        assert.equal(await refusal(overview(admin, other)), unavailable);
      },
    );

    await t.test(
      "account purge removes that account's grants and no other",
      async () => {
        const target = randomUUID();
        await grantAdministrator(owner, target);
        await revokeAdministrator(owner, target);
        await grantAdministrator(owner, target);
        const purged = cli(main, "purge-account", target);
        assert.equal(purged.status, 0, purged.stderr);
        const left = await rows(
          owner,
          sql`select account_id from edenforge.administrators`,
        );
        assert.ok(!left.some((row) => row.account_id === target));
        assert.ok(left.some((row) => row.account_id === actor));
        // An account that was never an administrator purges as before.
        const ordinary = cli(main, "purge-account", randomUUID());
        assert.equal(ordinary.status, 0, ordinary.stderr);
        // A new table holding accounts has to be added to the purge lists, and then to this one.
        const holding = await rows(
          owner,
          sql`select table_name::text as name from information_schema.columns where table_schema = 'edenforge'
        and column_name in ('user_id','owner_id','contributor_id','account_id') order by 1`,
        );
        assert.deepEqual(
          holding.map((row) => row.name),
          [
            "administrators",
            "collection_forms",
            "collection_revisions",
            "collection_shares",
            "identity_progress",
            "strategy_command_counts",
            "strategy_commands",
            "strategy_proposals",
            "strategy_request_blocks",
            "strategy_request_contributors",
            "strategy_requests",
            "strategy_write_budget",
            "team_deletions",
            "team_receipt_counts",
            "team_receipts",
            "team_share_receipt_counts",
            "team_share_receipts",
            "team_shares",
            "teams",
          ],
        );
      },
    );

    await t.test(
      "db:verify passes; a build from before 0016 refuses the longer journal",
      async () => {
        const current = script(["scripts/verify-database.ts"], main);
        assert.equal(current.status, 0, current.stderr);
        // The same check code with the previous build's journal: an operator-tool limit, not a runtime one.
        const earlier = join(temporary, "earlier");
        mkdirSync(join(earlier, "drizzle", "meta"), { recursive: true });
        cpSync(
          join(before, "meta", "_journal.json"),
          join(earlier, "drizzle", "meta", "_journal.json"),
        );
        const previous = script(["scripts/verify-database.ts"], main, earlier);
        assert.notEqual(previous.status, 0);
        assert.match(previous.stderr, /journal exactly/);
        // And its db:migrate finds nothing to do.
        await apply(before);
        const [count] = await rows(
          owner,
          sql`select count(*)::int as n from edenforge_migrations.__drizzle_migrations`,
        );
        assert.equal(count.n, journal.entries.length);
      },
    );

    await t.test(
      "revocation applies to the next call on an open connection",
      async () => {
        const backend = async () =>
          (await rows(admin, sql`select pg_backend_pid() as pid`))[0].pid;
        const pid = await backend();
        assert.equal((await overview(admin, actor)).version, 1);
        const revoked = cli(main, "admin", "revoke", actor);
        assert.match(revoked.stdout, /Administrator revoke: revoked\./);
        assert.equal(await refusal(overview(admin, actor)), unavailable);
        assert.equal(await backend(), pid);
        assert.match(
          cli(main, "admin", "revoke", actor).stdout,
          /not-an-administrator/,
        );
      },
    );

    await t.test(
      "a call already past the check completes; the one after it is refused",
      async () => {
        await grantAdministrator(owner, actor);
        let call: Promise<Overview> | undefined;
        await owner.transaction(async (tx) => {
          // Holds the overview at a count it reads after the authority check.
          await tx.execute(
            sql`lock table edenforge.strategy_proposals in access exclusive mode`,
          );
          call = overview(admin, actor);
          for (let attempt = 0; ; attempt++) {
            const [waiting] = await rows(
              owner,
              sql`select count(*)::int as n from pg_stat_activity
            where usename = 'edenforge_admin' and wait_event_type = 'Lock'`,
            );
            if (waiting.n) break;
            assert.ok(attempt < 200, "The call never reached the lock.");
            await new Promise((done) => setTimeout(done, 25));
          }
          await revokeAdministrator(owner, actor);
        });
        assert.equal((await call!).version, 1);
        assert.equal(await refusal(overview(admin, actor)), unavailable);
      },
    );

    await t.test(
      "the emergency stop ends sessions and new logins",
      async () => {
        await grantAdministrator(owner, actor);
        assert.equal((await overview(admin, actor)).version, 1);
        await revokeAdministrator(owner, actor);
        try {
          await owner.execute(sql`alter role edenforge_admin nologin`);
          await owner.execute(
            sql`select pg_terminate_backend(pid, 5000) from pg_stat_activity where usename = 'edenforge_admin'`,
          );
          assert.notEqual(await refusal(overview(admin, actor)), "(succeeded)");
          assert.notEqual(
            await refusal(overview(open(main, "admin"), actor)),
            "(succeeded)",
          );
        } finally {
          await owner.execute(sql`alter role edenforge_admin login`);
        }
        // Login restored, authority not: the grant stays revoked until the operator grants again.
        assert.equal(
          await refusal(overview(open(main, "admin"), actor)),
          unavailable,
        );
      },
    );

    // Last: a fenced source never reopens.
    await t.test("a fenced installation refuses every call", async () => {
      await grantAdministrator(owner, actor);
      const login = open(main, "admin");
      assert.equal((await overview(login, actor)).version, 1);
      await setState(owner, "fenced");
      assert.equal(await refusal(overview(login, actor)), unavailable);
    });
  },
);
