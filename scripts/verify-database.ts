// Read-only post-migration verification. Needs EDENFORGE_MIGRATION_DATABASE_URL (direct, owner)
// and EDENFORGE_DATABASE_URL (pooled, runtime role). Writes nothing.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { openDatabase } from "../src/server/db/connection.ts";
import { cloudAccountTables } from "../src/server/db/account-lifecycle.ts";

import {
  bridgeRuntime,
  isBridgeCapability,
  strategyCapability,
} from "../src/server/db/capability.ts";
import { strategyTables } from "../src/server/db/strategy-recovery-data.ts";

const journal = (
  JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8")) as {
    entries: { tag: string }[];
  }
).entries;
// The schema this release expects, and the one earlier schema the capability
// bridge still supports, both read from the journal rather than counted by
// hand, so a new migration cannot leave this check behind.
const releaseMigrations = journal.length;
const bridgeMigrations = journal.findIndex((entry) =>
  entry.tag.endsWith("_strategy_requests_foundation"),
);
assert.ok(
  bridgeMigrations > 0,
  "The Strategy Requests migration is missing from the journal",
);
const owner = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
const runtime = openDatabase("EDENFORGE_DATABASE_URL");
const rows = async (
  db: Pick<typeof owner.db, "execute">,
  query: ReturnType<typeof sql>,
) => (await db.execute(query)).rows as Record<string, unknown>[];
/** A1-R: the admin login may execute the overview and nothing else, and no other login may execute it. */
async function verifyAdministration(db: Pick<typeof owner.db, "execute">) {
  // NOLOGIN is not checked: it is the documented emergency state.
  const [role] = await rows(
    db,
    sql`select rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolinherit, rolreplication,
      (select count(*) from pg_auth_members where member = r.oid)::int memberships,
      (select count(*) from pg_auth_members m where m.roleid = r.oid
        and m.member <> (select oid from pg_roles where rolname = current_user))::int other_members
      from pg_roles r where rolname = 'edenforge_admin'`,
  );
  assert.deepEqual(role, {
    rolsuper: false,
    rolcreaterole: false,
    rolcreatedb: false,
    rolbypassrls: false,
    rolinherit: false,
    rolreplication: false,
    memberships: 0,
    other_members: 0,
  });
  const [relations] = await rows(
    db,
    sql`select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('edenforge', 'neon_auth') and c.relkind in ('r', 'v', 'm', 'p', 'f')
        and (has_table_privilege('edenforge_admin', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
          or has_any_column_privilege('edenforge_admin', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES'))`,
  );
  assert.equal(relations.n, 0, "The admin role holds a table privilege.");
  for (const [fn, admin] of [
    ["admin_overview()", true],
    ["admin_actor()", false],
  ] as const) {
    const [acl] = await rows(
      db,
      sql`select has_function_privilege('edenforge_admin', ${`edenforge.${fn}`}, 'EXECUTE') admin,
        has_function_privilege('edenforge_runtime', ${`edenforge.${fn}`}, 'EXECUTE') runtime,
        has_function_privilege('public', ${`edenforge.${fn}`}, 'EXECUTE') public`,
    );
    assert.deepEqual(acl, { admin, runtime: false, public: false }, fn);
  }
  const [table] = await rows(
    db,
    sql`select relrowsecurity rls, relforcerowsecurity forced,
      (select count(*) from pg_policy where polrelid = c.oid)::int policies,
      has_table_privilege('edenforge_runtime', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') runtime
      from pg_class c where oid = 'edenforge.administrators'::regclass`,
  );
  assert.deepEqual(table, {
    rls: true,
    forced: true,
    policies: 0,
    runtime: false,
  });
  const [guard] = await rows(
    db,
    sql`select tgenabled from pg_trigger where tgname = 'refuse_restore_over_administrators'
      and tgrelid = 'edenforge.cloud_team_control_backing'::regclass`,
  );
  assert.equal(
    guard?.tgenabled,
    "O",
    "A restore over administrator records must be refused.",
  );
}
const tables = [
  "collection_forms",
  "identity_progress",
  "collection_revisions",
  "collection_shares",
];
try {
  const [state] = await rows(
    owner.db,
    sql`select (select count(*) from edenforge_migrations.__drizzle_migrations)::int migrations,
      (select count(*) from edenforge.character_forms)::int forms,
      (select count(*) from edenforge.character_identities)::int identities,
      to_regclass('edenforge.cloud_team_control') is not null as cloud_teams`,
  );
  const [sharing] = await rows(
    owner.db,
    sql`select to_regclass('edenforge.team_shares') is not null as present`,
  );
  const [control] = sharing.present
    ? await rows(
        owner.db,
        sql`select schema_capability,recovery_capability from edenforge.cloud_team_control_backing where singleton`,
      )
    : [];
  if (sharing.present)
    assert.ok(
      isBridgeCapability(control?.schema_capability) &&
        control.schema_capability === control.recovery_capability,
    );
  const strategy = control?.schema_capability === strategyCapability;
  // The applied journal must match this checkout exactly. A capability-4
  // installation holds all of it; a capability-3 one is still on the bridge and
  // holds everything before Strategy Requests and nothing after.
  assert.equal(
    state.migrations,
    sharing.present && !strategy ? bridgeMigrations : releaseMigrations,
    sharing.present && !strategy
      ? "A capability-3 installation must hold exactly the pre-Strategy-Requests schema"
      : "The applied schema must match this checkout's journal exactly",
  );
  assert.ok(Number(state.forms) >= 322);
  assert.ok(Number(state.identities) >= 211);
  tables.push(state.cloud_teams ? "account_deletions" : "deleted_accounts");
  if (state.cloud_teams) {
    tables.push(...cloudAccountTables);
    const [acl] = await rows(
      owner.db,
      sql`select
      has_table_privilege('edenforge_runtime','edenforge.cloud_team_control','UPDATE') as control_write,
      has_table_privilege('edenforge_runtime','edenforge.team_deletions','UPDATE') as marker_update,
      has_table_privilege('edenforge_runtime','edenforge.team_deletions','DELETE') as marker_delete`,
    );
    assert.deepEqual(acl, {
      control_write: false,
      marker_update: false,
      marker_delete: false,
    });
  }

  const protectedTables = [
    ...tables,
    ...(sharing.present
      ? ["team_shares", "team_share_receipts", "team_share_receipt_counts"]
      : []),
    ...(strategy ? strategyTables : []),
  ];
  if (strategy) {
    const [integrity] = await rows(
      owner.db,
      sql`select not exists(
      select 1 from edenforge.strategy_requests r
      left join edenforge.strategy_request_contributors c on c.request_id=r.id
      group by r.id,r.next_handle having r.next_handle <= max(c.handle)
    ) as valid`,
    );
    assert.equal(
      integrity.valid,
      true,
      "Invalid strategy contributor handle allocation",
    );
  }
  for (const table of protectedTables) {
    const [flags] = await rows(
      owner.db,
      sql`select relrowsecurity rls, relforcerowsecurity forced from pg_class where oid = ${`edenforge.${table}`}::regclass`,
    );
    assert.ok(flags.rls, `${table} must enable row-level security.`);
    // The owner purges shares and records deletions, so those two tables are not forced.
    if (
      [
        "collection_forms",
        "identity_progress",
        "collection_revisions",
        ...cloudAccountTables,
        "team_shares",
        "team_share_receipts",
        "team_share_receipt_counts",
        ...strategyTables,
      ].includes(table)
    )
      assert.ok(flags.forced, `${table} must force row-level security.`);
    for (const privilege of ["TRUNCATE", "TRIGGER", "REFERENCES"]) {
      const [grant] = await rows(
        owner.db,
        sql`select has_table_privilege('edenforge_runtime', ${`edenforge.${table}`}, ${privilege}) as allowed`,
      );
      assert.equal(
        grant.allowed,
        false,
        `Runtime holds ${privilege} on ${table}.`,
      );
    }
  }
  const [role] = await rows(
    owner.db,
    sql`select rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls,
      (select count(*) from pg_auth_members where member = r.oid)::int memberships
      from pg_roles r where rolname = 'edenforge_runtime'`,
  );
  assert.ok(role.rolcanlogin);
  assert.ok(
    !role.rolsuper &&
      !role.rolcreaterole &&
      !role.rolcreatedb &&
      !role.rolbypassrls,
  );
  assert.equal(role.memberships, 0);
  for (const fn of [
    "resolve_collection_share(text)",
    "resolve_collection_share_with_privacy(text)",
  ]) {
    const [acl] = await rows(
      owner.db,
      sql`select has_function_privilege('edenforge_runtime', ${`edenforge.${fn}`}, 'EXECUTE') runtime,
        has_function_privilege('public', ${`edenforge.${fn}`}, 'EXECUTE') public`,
    );
    assert.equal(acl.public, false, `PUBLIC can execute ${fn}.`);
    assert.equal(acl.runtime, true, `Runtime cannot execute ${fn}.`);
  }
  if (strategy) {
    // Every proposal mutation has to carry a durable command receipt, so the
    // primitives that write one without a receipt are closed to the runtime and
    // reachable only from the SECURITY DEFINER command that writes it.
    for (const fn of [
      "strategy_submit_proposal(uuid,uuid,text,integer,uuid,text,jsonb)",
      "strategy_enroll_contributor(uuid,uuid,text,integer)",
      "strategy_command_actor(uuid)",
      "strategy_is_guest(text)",
      "strategy_guest_guard()",
    ]) {
      const [acl] = await rows(
        owner.db,
        sql`select has_function_privilege('edenforge_runtime', ${`edenforge.${fn}`}, 'EXECUTE') runtime,
          has_function_privilege('public', ${`edenforge.${fn}`}, 'EXECUTE') public`,
      );
      assert.equal(acl.public, false, `PUBLIC can execute ${fn}.`);
      assert.equal(acl.runtime, false, `Runtime can still execute ${fn}.`);
    }
    for (const fn of [
      "strategy_proposal_command(uuid,uuid,text,uuid,text,uuid,integer,jsonb)",
      "strategy_marker_command(uuid,uuid,text,uuid,uuid,integer,jsonb)",
      "strategy_request_command(uuid,uuid,text,uuid,integer,jsonb)",
      "strategy_contribution_snapshot(uuid)",
      "strategy_request_proposals(uuid,text,uuid)",
      "strategy_request_roster(uuid)",
      "strategy_accepts_guests(text)",
    ]) {
      const [acl] = await rows(
        owner.db,
        sql`select has_function_privilege('edenforge_runtime', ${`edenforge.${fn}`}, 'EXECUTE') runtime,
          has_function_privilege('public', ${`edenforge.${fn}`}, 'EXECUTE') public`,
      );
      assert.equal(acl.public, false, `PUBLIC can execute ${fn}.`);
      assert.equal(acl.runtime, true, `Runtime cannot execute ${fn}.`);
    }
  }

  // The runtime role itself, through the application connection.
  await runtime.db.transaction(async (tx) => {
    await tx.execute(bridgeRuntime);
    const [seen] = await rows(
      tx,
      sql`select current_user as name, (select count(*) from edenforge.character_forms)::int forms`,
    );
    assert.equal(seen.name, "edenforge_runtime");
    assert.equal(seen.forms, state.forms);
    for (const table of protectedTables) {
      if (table === "strategy_request_deletions") {
        const [privilege] = await rows(
          tx,
          sql`select has_any_column_privilege('edenforge_runtime','edenforge.strategy_request_deletions','select') as allowed`,
        );
        assert.equal(privilege.allowed, false);
        continue;
      }
      const [visible] = await rows(
        tx,
        sql`select count(*)::int n from ${sql.raw(`edenforge.${table}`)}`,
      );
      assert.equal(visible.n, 0, `${table} leaked rows without an account.`);
    }

    const [none] = await rows(
      tx,
      sql`select edenforge.resolve_collection_share_with_privacy(${"0".repeat(64)}) as snapshot`,
    );
    assert.equal(none.snapshot, null);
  });
  if (strategy) await verifyAdministration(owner.db);
  console.log("Database verification passed.", state);
} finally {
  await Promise.all([owner.close(), runtime.close()]);
}
