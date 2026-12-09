import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { openDatabase } from "../src/server/db/connection.ts";
import { withCollectionSession } from "../src/server/db/collection.ts";
import { mutateTeams, readTeams, TeamFailure } from "../src/server/db/teams.ts";
import {
  AccountDeletedError,
  purgeAccount,
} from "../src/server/db/account-lifecycle.ts";
import {
  teamCommandSchema,
  teamCommandWindowMs,
  type TeamCommand,
} from "../src/features/team-builder/cloud-contract.ts";
import { createTeam } from "../src/features/team-builder/operations.ts";

function commandId(now = Date.now()) {
  const prefix = now.toString(16).padStart(12, "0");
  const tail = randomUUID();
  return prefix.slice(0, 8) + "-" + prefix.slice(8) + "-7" + tail.slice(15);
}
const failure = (code: string) => (error: unknown) =>
  error instanceof TeamFailure && error.code === code;

test("Cloud team transactions under live runtime RLS", async (t) => {
  const runtimeUrl = new URL(
    process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
  );
  const ownerUrl = new URL(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const expected =
    process.env.EDENFORGE_TEAMS_TEST_DATABASE ?? "edenforge_test";
  assert.match(
    expected,
    /^(edenforge_test|edenforge_team_reserve_[a-f0-9]{10})$/,
  );
  assert.equal(runtimeUrl.pathname, "/" + expected);
  assert.equal(ownerUrl.pathname, "/" + expected);
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), ownerUrl.hostname);
  assert.equal(
    ownerUrl.hostname.split(".")[0],
    process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
  );
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 6);
  const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 2);
  const a = "teams-" + randomUUID(),
    b = "teams-" + randomUUID(),
    capacity = "teams-" + randomUUID(),
    purged = "teams-" + randomUUID();
  let ownsDevelopmentGate = false;
  // Capability 4 asks operator statements to name the procedure they belong
  // to, so every maintenance write here declares it.
  const maintain = (statement: Parameters<typeof admin.db.execute>[0]) =>
    admin.db.transaction(async (tx) => {
      await tx.execute(
        sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
      );
      return tx.execute(statement);
    });
  t.after(async () => {
    try {
      for (const user of [a, b, capacity, purged])
        await purgeAccount(admin.db, user);
      if (ownsDevelopmentGate)
        await maintain(
          sql`update edenforge.cloud_team_control set state='disabled' where state='ready'`,
        );
    } finally {
      await Promise.all([admin.close(), runtime.close()]);
    }
  });
  const [control] = (
    await maintain(
      sql`update edenforge.cloud_team_control set state='ready' where state='disabled' returning generation`,
    )
  ).rows;
  assert.ok(control, "The isolated Cloud Teams gate is already in use.");
  ownsDevelopmentGate = true;
  const generation = String(control.generation);
  const [clock] = (
    await maintain(
      sql`select floor(extract(epoch from clock_timestamp())*1000) as ms`,
    )
  ).rows;
  const measured = performance.now();
  const now = () => Number(clock.ms) + Math.floor(performance.now() - measured);
  const command = (
    operation: TeamCommand["operation"],
    id = commandId(now()),
  ) => teamCommandSchema.parse({ commandId: id, generation, operation });
  const session = <T>(
    user: string,
    fn: Parameters<typeof withCollectionSession<T>>[1],
  ) =>
    withCollectionSession(async () => ({ user: { id: user } }), fn, runtime.db);
  const send = (user: string, change: TeamCommand) =>
    session(user, (tx, id) => mutateTeams(tx, id, change));
  const list = (user: string) => session(user, readTeams);
  const [role] = (
    await runtime.db.execute(
      sql`select current_user as name,row_security_active('edenforge.teams') as rls,(select rolbypassrls from pg_roles where rolname=current_user) as bypass`,
    )
  ).rows;
  assert.deepEqual(role, {
    name: "edenforge_runtime",
    rls: true,
    bypass: false,
  });
  const create = command({ kind: "create", name: "Synthetic" });
  const replies = await Promise.all([send(a, create), send(a, create)]);
  assert.deepEqual(replies[0], replies[1]);
  assert.deepEqual(await send(a, create), replies[0]);
  await assert.rejects(
    send(a, { ...create, operation: { kind: "create", name: "Different" } }),
    failure("command-id-reused"),
  );
  const id = replies[0].teams![0].teamId;
  assert.equal((await list(a)).teams.length, 1);
  assert.equal((await list(b)).teams.length, 0);
  const [outside] = (
    await runtime.db.execute(
      sql`select count(*)::int as rows from edenforge.teams`,
    )
  ).rows;
  assert.equal(outside.rows, 0);
  await assert.rejects(
    send(b, command({ kind: "delete", teamId: id, revision: 1 })),
    failure("team-unavailable"),
  );
  const change = (
    revision: number,
    edit: Extract<TeamCommand["operation"], { kind: "edit" }>["edit"],
  ) => command({ kind: "edit", teamId: id, revision, edit });
  const noOp = await send(a, change(1, { kind: "details", details: {} }));
  assert.equal(noOp.teams![0].revision, 1);
  const cross = await Promise.allSettled([
    send(a, change(1, { kind: "details", details: { name: "One" } })),
    send(a, change(1, { kind: "details", details: { name: "Two" } })),
  ]);
  assert.equal(cross.filter((row) => row.status === "fulfilled").length, 1);
  assert.equal(
    cross.filter(
      (row) =>
        row.status === "rejected" && failure("stale-revision")(row.reason),
    ).length,
    1,
  );
  const sidekick = {
    kind: "user-defined",
    name: "Synthetic Sidekick",
  } as const;
  await send(
    a,
    change(2, {
      kind: "sidekick",
      position: "main",
      reference: sidekick,
      expected: null,
    }),
  );
  await send(
    a,
    change(3, {
      kind: "moveSidekick",
      from: "main",
      expectedFrom: sidekick,
      expectedTo: null,
      method: "move",
    }),
  );
  assert.deepEqual((await list(a)).teams[0].team.sidekicks, {
    main: null,
    sub: sidekick,
  });
  await assert.rejects(
    send(a, command({ kind: "delete", teamId: id, revision: 3 })),
    failure("stale-revision"),
  );
  const copy = {
    kind: "copy-guest",
    libraryId: "guest-fixture",
    teams: [{ revision: 1, team: createTeam("guest-team", "Guest copy") }],
  } as const;
  const first = await send(a, command({ ...copy, teams: [...copy.teams] }));
  const previous = first.teams![0].teamId;
  await send(a, command({ kind: "delete", teamId: previous, revision: 1 }));
  let confirmation: string | undefined;
  await assert.rejects(
    send(a, command({ ...copy, teams: [...copy.teams] })),
    (error) => {
      if (error instanceof TeamFailure && error.code === "copy-confirmation") {
        confirmation = (error.detail as { confirmation: string }).confirmation;
        return true;
      }
      return false;
    },
  );
  assert.ok(confirmation);
  const next = await send(
    a,
    command({ ...copy, teams: [...copy.teams], confirmation }),
  );
  assert.notEqual(next.teams![0].teamId, previous);
  const independent = next.teams![0].teamId;
  const different = await Promise.all([
    send(a, change(4, { kind: "intent", position: 0, intent: "Front" })),
    send(
      a,
      command({
        kind: "edit",
        teamId: independent,
        revision: 1,
        edit: { kind: "details", details: { name: "Independent" } },
      }),
    ),
  ]);
  assert.deepEqual(
    different.map((result) => result.teams![0].revision),
    [5, 2],
  );
  const deleteEdit = await Promise.allSettled([
    send(a, command({ kind: "delete", teamId: independent, revision: 2 })),
    send(
      a,
      command({
        kind: "edit",
        teamId: independent,
        revision: 2,
        edit: { kind: "details", details: { name: "In a race" } },
      }),
    ),
  ]);
  assert.equal(
    deleteEdit.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    deleteEdit.filter(
      (result) =>
        result.status === "rejected" &&
        (failure("team-unavailable")(result.reason) ||
          failure("stale-revision")(result.reason)),
    ).length,
    1,
  );
  const batch = command({
    kind: "copy-guest",
    libraryId: "batch",
    teams: Array.from({ length: 50 }, (_, index) => ({
      revision: 1,
      team: createTeam("guest-" + index, "Team " + index),
    })),
  });
  const quota = await Promise.allSettled([
    send(capacity, batch),
    send(capacity, command({ kind: "create", name: "Concurrent" })),
  ]);
  assert.equal(quota.filter((r) => r.status === "fulfilled").length, 1);
  const size = (await list(capacity)).teams.length;
  assert.ok(size === 1 || size === 50);
  const expired = command(
    { kind: "create", name: "Expired" },
    commandId(now() - teamCommandWindowMs - 60_000),
  );
  await admin.db.transaction(async (tx) => {
    await tx.execute(
      sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
    );
    await tx.execute(sql`insert into edenforge.team_receipts(user_id,command_id,request_hash,expires_at,result)
      values (${b},${expired.commandId}::uuid,repeat('a',64),clock_timestamp()-interval '1 minute','{}')`);
    await tx.execute(
      sql`insert into edenforge.team_receipt_counts values (${b},1)`,
    );
  });
  await send(b, command({ kind: "create", name: "Prune expired receipt" }));
  const [pruned] = (
    await maintain(
      sql`select count(*)::int as remaining from edenforge.team_receipts where user_id=${b} and command_id=${expired.commandId}::uuid`,
    )
  ).rows;
  assert.equal(pruned.remaining, 0);
  await assert.rejects(send(b, expired), failure("command-outside-window"));
  await assert.rejects(send(a, expired), failure("command-outside-window"));
  const boundary = command(
    { kind: "create", name: "Deadline" },
    commandId(now() - teamCommandWindowMs + 1600),
  );
  let unlock!: () => void;
  let locked!: () => void;
  const waiting = new Promise<void>((done) => {
    unlock = done;
  });
  const hasLock = new Promise<void>((done) => {
    locked = done;
  });
  const blocker = admin.db.transaction(async (tx) => {
    await tx.execute(
      sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([a, boundary.commandId])},983044))`,
    );
    locked();
    await waiting;
  });
  await hasLock;
  const pending = assert.rejects(
    send(a, boundary),
    failure("command-outside-window"),
  );
  try {
    await maintain(sql`select pg_sleep(2)`);
  } finally {
    unlock();
  }
  await Promise.all([blocker, pending]);
  await send(
    b,
    command({
      kind: "copy-guest",
      libraryId: "reserve",
      teams: Array.from({ length: 49 }, (_, index) => ({
        revision: 1,
        team: createTeam("reserve-" + index, "Reserve " + index),
      })),
    }),
  );
  await admin.db.transaction(async (tx) => {
    await tx.execute(
      sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
    );
    await tx.execute(sql`insert into edenforge.team_receipts(user_id,command_id,request_hash,expires_at,result)
      select ${b},gen_random_uuid(),repeat('a',64),clock_timestamp()+interval '1 day','{}' from generate_series(1,254)`);
    await tx.execute(
      sql`update edenforge.team_receipt_counts set receipts=256 where user_id=${b}`,
    );
  });
  const reserveLibrary = (await list(b)).teams;
  const reserveTeam = reserveLibrary[0];
  await assert.rejects(
    send(
      b,
      command({
        kind: "edit",
        teamId: reserveTeam.team.id,
        revision: reserveTeam.revision,
        edit: { kind: "details", details: { name: "Receipt quota" } },
      }),
    ),
    failure("receipt-capacity"),
  );
  const deleteCommands = reserveLibrary.map(({ team, revision }) =>
    command({ kind: "delete", teamId: team.id, revision }),
  );
  assert.equal(deleteCommands.length, 50);
  const [removed, recreate] = await Promise.allSettled([
    send(b, deleteCommands[0]),
    send(b, command({ kind: "create", name: "Cannot recycle quota" })),
  ]);
  assert.equal(removed.status, "fulfilled");
  assert.ok(
    recreate.status === "rejected" &&
      ["receipt-capacity", "team-capacity"].some((code) =>
        failure(code)(recreate.reason),
      ),
  );
  for (const item of deleteCommands.slice(1)) await send(b, item);
  assert.equal((await list(b)).teams.length, 0);
  assert.deepEqual(
    await send(b, deleteCommands[0]),
    removed.status === "fulfilled" ? removed.value : undefined,
  );
  const [atCap] = (
    await maintain(
      sql`select receipts from edenforge.team_receipt_counts where user_id=${b}`,
    )
  ).rows;
  assert.equal(atCap.receipts, 306);
  await assert.rejects(
    send(b, command({ kind: "create", name: "Reserve exhausted" })),
    failure("receipt-capacity"),
  );
  await assert.rejects(
    send(a, { ...create, generation: randomUUID() }),
    failure("stale-generation"),
  );
  await maintain(
    sql`delete from edenforge.team_receipts where user_id=${a} and command_id=${create.commandId}::uuid`,
  );
  const before = (await list(a)).teams.length;
  await assert.rejects(send(a, create), failure("receipt-integrity"));
  assert.equal((await list(a)).teams.length, before);
  const purgeRace = await Promise.allSettled([
    send(purged, command({ kind: "create", name: "Purge race" })),
    purgeAccount(admin.db, purged),
  ]);
  assert.equal(purgeRace[1].status, "fulfilled");
  await assert.rejects(list(purged), AccountDeletedError);
  console.log(
    "Runtime RLS, concurrent replay, quota, stale edits, Sidekick atomicity, deleted import, lost receipt and purge passed",
  );
});
