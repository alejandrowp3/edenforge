import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { sql, type SQL } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { openDatabase } from "../src/server/db/connection.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  AccountDeletedError,
  purgeAccount,
} from "../src/server/db/account-lifecycle.ts";
import { purgeTeamSharingAccount } from "../src/server/team-sharing/purge.ts";
import {
  buildCatalog,
  maximalEnvelope,
} from "./fixtures/strategy-requests-s1a.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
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
  classifyCheckpoint,
  initializeRecoveryCustody,
  issueCut,
  latestCheckpoint,
  readRecoveryCustody,
  recordActivation,
  recordCheckpoint,
} from "../src/server/db/recovery-custody.ts";
import { decryptBackup, sealBackup } from "../src/server/db/recovery.ts";
import {
  deriveRequestToken,
  requestTokenDigest,
} from "../src/server/strategy-requests/crypto.ts";

type Handle = ReturnType<typeof openDatabase>;
type Db = Handle["db"];
const writer = "synthetic-p2-writer";
const contributor = "synthetic-p2-contributor";
const outsider = "synthetic-p2-outsider";
const disclosure = { stellar: false, rarity: false, points: false };
const snapshot = { version: 1, disclosure, forms: [] };
const millis = 86_400_000;
const uuid7 = (time = Date.now()) => {
  const stamp = time.toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
};
const future = (days: number) =>
  new Date(Date.now() + days * millis).toISOString();
const key = randomBytes(32);
// A synthetic release SHA: provenance records a commit, not a label.
const releaseSha = randomBytes(20).toString("hex");
const key1 = randomBytes(32).toString("base64url");
const key2 = randomBytes(32).toString("base64url");
const ring = parseKeyring(JSON.stringify({ current: 1, keys: { 1: key1 } }));
const rotated = parseKeyring(
  JSON.stringify({ current: 2, keys: { 1: key1, 2: key2 } }),
);
const missing = parseKeyring(JSON.stringify({ current: 2, keys: { 2: key2 } }));

// Drizzle includes SQL parameters in errors. Only compare the underlying PostgreSQL message.
function databaseMessage(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  return error.cause ? databaseMessage(error.cause) : error.message;
}
async function reject(work: Promise<unknown>, message: RegExp) {
  await assert.rejects(work, (error) => {
    assert.match(databaseMessage(error), message);
    return true;
  });
}
async function run(db: Pick<Db, "execute">, query: SQL) {
  try {
    return (await db.execute(query)).rows;
  } catch (error) {
    throw new Error(databaseMessage(error));
  }
}
const as = <T>(
  db: Db,
  account: string,
  work: (tx: CollectionTransaction) => Promise<T>,
) => withCollectionSession(async () => ({ user: { id: account } }), work, db);

async function runtimeFrom(checkout: string) {
  const include = (file: string) =>
    import(pathToFileURL(join(checkout, file)).href);
  return {
    session: (await include("src/server/db/collection.ts"))
      .withCollectionSession as typeof withCollectionSession,
    cloud: (await include(
      "src/server/db/cloud.ts",
    )) as typeof import("../src/server/db/cloud.ts"),
    teams: (await include(
      "src/server/db/teams.ts",
    )) as typeof import("../src/server/db/teams.ts"),
    sharing: (await include(
      "src/server/team-sharing/service.ts",
    )) as typeof import("../src/server/team-sharing/service.ts"),
    purge: (await include("src/server/team-sharing/purge.ts"))
      .purgeTeamSharingAccount as typeof purgeTeamSharingAccount,
  };
}

async function legacyFeatures(
  runtime: Awaited<ReturnType<typeof runtimeFrom>>,
  db: Db,
  generation: string,
  label: string,
) {
  const account = "matrix-" + label;
  const session = <T>(
    fn: (tx: CollectionTransaction, id: string) => Promise<T>,
  ) => runtime.session(async () => ({ user: { id: account } }), fn, db);
  await session((tx, id) =>
    runtime.cloud.mutateCloudCollection(tx, id, {
      revision: 0,
      mutationId: randomUUID(),
      operation: {
        kind: "patch",
        patch: { forms: { aldo: { owned: true } }, points: {} },
      },
    }),
  );
  const collection = await session((tx, id) =>
    runtime.cloud.readCloudCollection(tx, id),
  );
  assert.equal(collection.collection.forms.aldo?.owned, true);
  await session((tx, id) =>
    runtime.teams.mutateTeams(tx, id, {
      commandId: uuid7(),
      generation,
      operation: { kind: "create", name: "Synthetic team" },
    }),
  );
  const teams = await session((tx, id) => runtime.teams.readTeams(tx, id));
  assert.equal(teams.teams.length, 1);
  const projection = {
    version: 1 as const,
    name: "Synthetic team share",
    slots: Array.from({ length: 6 }, () => ({ assignment: null })),
    sidekicks: { main: null, sub: null },
  };
  const share = await session((tx, id) =>
    runtime.sharing.mutateTeamShare(
      tx,
      id,
      {
        commandId: uuid7(),
        generation,
        operation: { kind: "create-guest", expiration: "7", projection },
      },
      ring,
    ),
  );
  const token = share.token;
  assert.ok(token);
  assert.ok(
    await db.transaction((tx) => runtime.sharing.resolveTeamShare(tx, token)),
  );
  process.env.EDENFORGE_TEAM_SHARING_DEVELOPMENT = "1";
  await runtime.session(
    async () => ({ user: { id: account + "-reader" } }),
    (tx, id) =>
      runtime.teams.mutateTeams(tx, id, {
        commandId: uuid7(),
        generation,
        operation: { kind: "import-share", token },
      }),
    db,
  );
  return { account, token, session };
}

test(
  "P2 foundation on disposable Neon Development databases",
  { timeout: 480_000 },
  async (t) => {
    const ownerUrl = new URL(
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
    );
    const runtimeUrl = new URL(
      process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
    );
    assert.match(
      ownerUrl.hostname,
      /^ep-[a-z0-9-]+\.c-[0-9]+\.us-east-1\.aws\.neon\.tech$/,
    );
    assert.equal(
      ownerUrl.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE,
    );
    assert.notEqual(ownerUrl.hostname.split(".")[0], "ep-round-water-bbcg0p0g");
    assert.equal(
      runtimeUrl.hostname.replace("-pooler.", "."),
      ownerUrl.hostname,
    );
    assert.equal(ownerUrl.pathname, "/edenforge_test");
    assert.equal(runtimeUrl.pathname, ownerUrl.pathname);
    const bridgePath = process.env.EDENFORGE_P2_BRIDGE_CHECKOUT;
    const historicalPath = process.env.EDENFORGE_P2_R20_CHECKOUT;
    assert.ok(bridgePath && historicalPath);
    const historicalHead = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: historicalPath,
      encoding: "utf8",
    }).trim();
    assert.equal(historicalHead, "ca650d3e09894c48b988461e16265db8b8ac6038");
    execFileSync("git", ["diff", "--quiet", "HEAD"], { cwd: historicalPath });
    const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
    const temporary = await mkdtemp(join(tmpdir(), "edenforge-p2-"));
    const custodyFile = join(temporary, "custody");
    const journal = JSON.parse(
      await readFile("drizzle/meta/_journal.json", "utf8"),
    ) as {
      entries: { idx: number; tag: string }[];
    };
    // This suite is the historical P2 audit. It is pinned to the schema P2
    // shipped: capability 3 at journal entry 12 and capability 4 at entry 14.
    // Later migrations are rehearsed by the increment that adds them, and P4
    // closes `strategy_submit_proposal` to the runtime at entry 15, which is a
    // deliberate restriction of exactly what this suite exercises directly.
    const stage = async (label: string, last: number) => {
      const folder = join(temporary, label);
      await mkdir(join(folder, "meta"), { recursive: true });
      const entries = journal.entries.filter((entry) => entry.idx <= last);
      await writeFile(
        join(folder, "meta", "_journal.json"),
        JSON.stringify({ ...journal, entries }),
      );
      for (const entry of entries)
        await cp(
          join("drizzle", entry.tag + ".sql"),
          join(folder, entry.tag + ".sql"),
        );
      return folder;
    };
    const s3 = await stage("s3", 12);
    const s4 = await stage("s4", 14);
    const names: string[] = [];
    const handles: Handle[] = [];
    const suffix = randomBytes(5).toString("hex");
    const create = async (label: string, capability = 4) => {
      const name = "edenforge_p2_" + label + "_" + suffix;
      await run(root.db, sql`create database ${sql.identifier(name)}`);
      names.push(name);
      const a = new URL(ownerUrl),
        r = new URL(runtimeUrl);
      a.pathname = r.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = a.href;
      process.env.EDENFORGE_TEST_DATABASE_URL = r.href;
      const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 12);
      handles.push(admin, runtime);
      await upgrade(admin.db, capability === 3 ? s3 : s4);
      const [control] = await run(
        admin.db,
        sql`select source_id,generation from edenforge.cloud_team_control_backing`,
      );
      return {
        name,
        admin: admin.db,
        adminHandle: admin,
        runtime: runtime.db,
        endpoint: a.href,
        environment: {
          EDENFORGE_MIGRATION_DATABASE_URL: a.href,
          EDENFORGE_DATABASE_URL: r.href,
        },
        target: { database: name, sourceId: String(control.source_id) },
        generation: String(control.generation),
      };
    };
    async function upgrade(db: Db, migrationsFolder = "drizzle") {
      try {
        await migrate(db, {
          migrationsFolder,
          migrationsSchema: "edenforge_migrations",
        });
      } catch (error) {
        throw new Error(databaseMessage(error));
      }
    }
    const loadCustody = () => readRecoveryCustody(custodyFile, key);
    // The operator flow: take the pair, verify it, then advance the authority.
    const checkpoint = async (
      pair: { encrypted: string; signed: string },
      file = custodyFile,
    ) =>
      recordCheckpoint(
        file,
        key,
        verifySharingCheckpoint(
          pair,
          key,
          await readRecoveryCustody(file, key),
        ),
      );
    /**
     * Take a capture the supported way: issue a cut identity against the live
     * source first, then clone it. The clone carries the identity in its own
     * control row, so when its artifacts are generated no longer matters.
     */
    async function captureClone(
      original: Awaited<ReturnType<typeof create>>,
      label: string,
      capability = 4,
      custody = custodyFile,
    ) {
      const name = "edenforge_p2_" + label + "_" + suffix;
      // Only a test database generated by this run is eligible as a source.
      assert.ok(names.includes(original.name));
      if (capability === 4)
        await issueSharingCut(original.admin, original.target, (origin) =>
          issueCut(custody, key, origin).then((issued) => issued.identity),
        );
      await run(
        root.db,
        sql`alter database ${sql.identifier(original.name)} allow_connections false`,
      );
      try {
        await run(
          root.db,
          sql`select pg_terminate_backend(pid,5000) from pg_stat_activity
        where datname=${original.name} and backend_type='client backend'`,
        );
        await run(
          root.db,
          sql`create database ${sql.identifier(name)} template ${sql.identifier(original.name)}`,
        );
        names.push(name);
      } finally {
        await run(
          root.db,
          sql`alter database ${sql.identifier(original.name)} allow_connections true`,
        );
      }
      const endpoint = new URL(ownerUrl);
      endpoint.pathname = "/" + name;
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = endpoint.href;
      return { name, endpoint: endpoint.href, capability, custody };
    }

    /** Generate a capture's artifacts, whenever the operator gets to it. */
    async function exportCut(
      capture: Awaited<ReturnType<typeof captureClone>>,
      register = true,
    ) {
      process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = capture.endpoint;
      const clone = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
      try {
        const custody =
          capture.capability === 4
            ? await readRecoveryCustody(capture.custody, key)
            : undefined;
        const pair = {
          encrypted: await backupSharingDatabase(
            clone.db,
            key,
            capture.endpoint,
            custody,
          ),
          signed: await fenceAndExportSharingLedger(
            clone.db,
            key,
            capture.endpoint,
            custody,
          ),
        };
        // Every v4 cut this run takes becomes the latest verified checkpoint,
        // in the order it was captured, exactly as an operator would record it.
        if (capture.capability === 4 && register)
          await checkpoint(pair, capture.custody);
        return pair;
      } finally {
        await clone.close();
      }
    }

    const cloneCut = async (
      original: Awaited<ReturnType<typeof create>>,
      label: string,
      capability = 4,
    ) => exportCut(await captureClone(original, label, capability));
    const command = (
      db: Db,
      generation: string,
      kind: string,
      id: string,
      revision: number | null,
      input: object,
      cmd = uuid7(),
      actor = writer,
    ) =>
      as(
        db,
        actor,
        async (tx) =>
          (
            await run(
              tx,
              sql`select edenforge.strategy_request_command(
      ${generation}::uuid,${cmd}::uuid,${kind},${id}::uuid,${revision}::integer,${JSON.stringify(input)}::jsonb
    ) as result`,
            )
          )[0].result,
      );
    const maintain = <T>(
      db: Db,
      work: (tx: CollectionTransaction) => Promise<T>,
    ) =>
      db.transaction(async (tx) => {
        await run(
          tx,
          sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
        );
        return work(tx);
      });

    // Age synthetic rows without waiting a day, using the same owner and fence
    // as restore. Keep the state change inside this fixture-only transaction.
    const ageInRecovery = async (db: Db, update: SQL) =>
      maintain(db, async (tx) => {
        await run(tx, sql`select pg_advisory_xact_lock(983042)`);
        const [control] = await run(
          tx,
          sql`select state from edenforge.cloud_team_control_backing where singleton`,
        );
        assert.ok(control.state === "ready" || control.state === "disabled");
        await run(
          tx,
          sql`update edenforge.cloud_team_control_backing set state='restore-blocked' where singleton`,
        );
        await run(tx, sql`set local edenforge.restore_v3='on'`);
        await run(tx, update);
        await run(
          tx,
          sql`update edenforge.cloud_team_control_backing set state=${String(control.state)} where singleton`,
        );
      });
    const resolve = (db: Db, token: string) =>
      db.transaction(async (tx) => {
        await run(tx, sql`set local edenforge.runtime_capability='4'`);
        return (
          await run(
            tx,
            sql`select edenforge.resolve_strategy_request(${requestTokenDigest(token)}) as result`,
          )
        )[0].result;
      });
    try {
      const source = await create("source", 3);
      const s3Target = await create("legacy", 3);
      await initializeRecoveryCustody(custodyFile, source.target.sourceId, key);
      const v3 = await cloneCut(source, "v3cut", 3);
      await restoreSharingDatabase(
        s3Target.admin,
        s3Target.target,
        async () => v3,
        key,
        { loadCustody },
      );
      await upgrade(source.admin);
      const target = await create("target");
      const [capability] = await run(
        source.admin,
        sql`select schema_capability,recovery_capability from edenforge.cloud_team_control_backing`,
      );
      assert.deepEqual(capability, {
        schema_capability: 4,
        recovery_capability: 4,
      });
      await restoreSharingDatabase(
        target.admin,
        target.target,
        async () => v3,
        key,
        { loadCustody },
      );
      assert.equal(
        (
          await run(
            target.admin,
            sql`select count(*)::int as n from edenforge.strategy_requests`,
          )
        )[0].n,
        0,
      );
      t.diagnostic(
        "S3 → S4 migration; authenticated v3 → S3 and v3 → empty S4 passed",
      );

      // Every capture starts with an issued identity, this one included.
      await issueSharingCut(target.admin, target.target, (origin) =>
        issueCut(custodyFile, key, origin).then((issued) => issued.identity),
      );
      const pre = {
        encrypted: await backupSharingDatabase(
          target.admin,
          key,
          target.endpoint,
          await loadCustody(),
        ),
        signed: await fenceAndExportSharingLedger(
          target.admin,
          key,
          target.endpoint,
          await loadCustody(),
        ),
      };
      await checkpoint(pre);
      const negative = await create("negative");
      await reject(
        restoreSharingDatabase(
          negative.admin,
          negative.target,
          async () => pre,
          key,
        ),
        /custody/,
      );
      await reject(
        restoreSharingDatabase(
          s3Target.admin,
          s3Target.target,
          async () => pre,
          key,
          { loadCustody },
        ),
        /capability/,
      );
      await reject(
        restoreSharingDatabase(
          negative.admin,
          negative.target,
          async () => ({ ...pre, signed: v3.signed }),
          key,
          { loadCustody },
        ),
        /version mismatch/,
      );
      await restoreSharingDatabase(
        negative.admin,
        negative.target,
        async () => pre,
        key,
        { loadCustody },
      );
      await activateStrategyRequests(
        source.admin,
        source.target,
        (lineage, generation) =>
          recordActivation(custodyFile, lineage, key, {
            activationGeneration: generation,
            activationRelease: releaseSha,
          }),
      );
      const after = await create("after");
      await reject(
        restoreSharingDatabase(after.admin, after.target, async () => v3, key, {
          loadCustody,
        }),
        /custody/,
      );
      await reject(
        restoreSharingDatabase(
          after.admin,
          after.target,
          async () => pre,
          key,
          { loadCustody },
        ),
        /activation/,
      );
      t.diagnostic(
        "V4 pre-activation restore, mixed/missing provenance refusals, and both pre-activation refusals on a fresh target passed",
      );

      const id = uuid7(),
        namespace = randomUUID();
      const token1 = deriveRequestToken(ring, 1, writer, id, 1, namespace);
      const createPayload = {
        title: "Synthetic request",
        description: "",
        expiresAt: future(30),
        keyVersion: 1,
        linkNamespace: namespace,
        tokenDigest: requestTokenDigest(token1),
        snapshot,
      };
      const createId = uuid7();
      const jobs = await Promise.all(
        Array.from({ length: 50 }, () =>
          command(
            source.runtime,
            source.generation,
            "create",
            id,
            null,
            createPayload,
            createId,
          ),
        ),
      );
      for (const result of jobs) assert.deepEqual(result, jobs[0]);
      await reject(
        command(
          source.runtime,
          source.generation,
          "create",
          id,
          null,
          { ...createPayload, title: "different" },
          createId,
        ),
        /command-conflict/,
      );
      const [counts] = await run(
        source.admin,
        sql`select (select count(*)::int from edenforge.strategy_commands) as receipts,
      (select count from edenforge.strategy_write_budget where owner_id=${writer}) as budget`,
      );
      assert.deepEqual(counts, { receipts: 1, budget: 1 });
      assert.equal(
        ((await resolve(source.runtime, token1)) as { status: string }).status,
        "open",
      );
      t.diagnostic(
        "50 concurrent identical commands returned one result, wrote one receipt, and consumed one quota unit",
      );

      const old = await cloneCut(source, "old");
      const closure = async (kind: string, revision: number, input = {}) => {
        const cmd = uuid7();
        await command(
          source.runtime,
          source.generation,
          kind,
          id,
          revision,
          input,
          cmd,
        );
        return { kind, revision, input, cmd };
      };
      const contributors = Array.from({ length: 5 }, (_, index) =>
        index === 0 ? contributor : contributor + "-" + index,
      );
      const proposalIds = contributors.map(() =>
        Array.from({ length: 4 }, () => uuid7()),
      );
      const submit = (
        actor: string,
        proposal: string,
        token = token1,
        version = 1,
        envelope = { version: 1 },
      ) =>
        as(source.runtime, actor, (tx) =>
          run(
            tx,
            sql`
      select edenforge.strategy_submit_proposal(${source.generation}::uuid,${id}::uuid,
        ${requestTokenDigest(token)},${version}::int,${proposal}::uuid,'Synthetic alias',${JSON.stringify(envelope)}::jsonb) as handle
    `,
          ),
        );

      const allocation = async (actor: string) =>
        (
          await run(
            source.admin,
            sql`
          select next_handle,
            (select count(*)::int from edenforge.strategy_request_contributors where request_id=r.id) as identities,
            (select count from edenforge.strategy_write_budget
             where owner_id=${actor} and kind='proposal' and day=(statement_timestamp() at time zone 'UTC')::date) as budget
          from edenforge.strategy_requests r where id=${id}::uuid`,
          )
        )[0];
      const pristine = await allocation(outsider);
      await reject(
        as(source.runtime, outsider, (tx) =>
          run(
            tx,
            sql`
          select edenforge.strategy_enroll_contributor(${source.generation}::uuid,${id}::uuid,
            ${requestTokenDigest(token1)},1)`,
          ),
        ),
        /permission denied/,
      );
      assert.deepEqual(await allocation(outsider), pristine);
      // This reaches the INSERT constraint after enrollment and the budget upsert.
      await reject(
        submit(outsider, uuid7(), token1, 1, { version: 2 }),
        /check constraint/,
      );
      assert.deepEqual(await allocation(outsider), pristine);
      const overBudget = "synthetic-proposal-budget";
      await maintain(source.admin, (tx) =>
        run(
          tx,
          sql`
        insert into edenforge.strategy_write_budget(owner_id,day,kind,count)
        values(${overBudget},(statement_timestamp() at time zone 'UTC')::date,'proposal',20)`,
        ),
      );
      const cappedAllocation = await allocation(overBudget);
      await reject(submit(overBudget, uuid7()), /quota-exceeded/);
      assert.deepEqual(await allocation(overBudget), cappedAllocation);
      const enrollment = await Promise.all(
        contributors.flatMap((actor, index) =>
          proposalIds[index].map(async (proposal) => {
            try {
              return (await submit(actor, proposal))[0].handle;
            } catch (error) {
              assert.match(databaseMessage(error), /limit-reached/);
              return null;
            }
          }),
        ),
      );
      assert.equal(enrollment.filter((handle) => handle !== null).length, 15);
      assert.deepEqual(
        [...new Set(enrollment.filter((handle) => handle !== null))].sort(),
        [1, 2, 3, 4, 5],
      );
      const seededContributorRows = await run(
        source.admin,
        sql`
      select contributor_id,handle from edenforge.strategy_request_contributors where request_id=${id}::uuid order by handle`,
      );
      assert.equal(seededContributorRows.length, 5);
      for (const [index, actor] of contributors.entries()) {
        const row = seededContributorRows.find(
          (item) => item.contributor_id === actor,
        );
        assert.ok(row);
        assert.deepEqual(
          enrollment
            .slice(index * 4, index * 4 + 4)
            .filter((value) => value !== null),
          Array(3).fill(row.handle),
        );
        assert.equal((await allocation(actor)).budget, 3);
      }
      const [proposal] = await run(
        source.admin,
        sql`select id from edenforge.strategy_proposals
      where request_id=${id}::uuid and contributor_id=${contributor} order by id limit 1`,
      );
      const proposalId = String(proposal.id);
      const beforeDuplicate = await allocation(contributor);
      await reject(submit(contributor, proposalId), /proposal-exists/);
      assert.deepEqual(await allocation(contributor), beforeDuplicate);
      await reject(
        command(
          source.runtime,
          source.generation,
          "close",
          id,
          1,
          {},
          uuid7(Date.now() - 8 * millis),
        ),
        /command-expired/,
      );
      const readable = (actor: string) =>
        as(
          source.runtime,
          actor,
          async (tx) =>
            (
              await run(
                tx,
                sql`
      select id from edenforge.strategy_proposals where id=${proposalId}::uuid
    `,
              )
            ).length,
        );
      assert.equal(await readable(writer), 1);
      assert.equal(await readable(contributor), 1);
      assert.equal(await readable(outsider), 0);

      const edit = await closure("edit", 1, {
        title: "Synthetic edited title",
        description: "edited",
      });
      const refresh = await closure("refresh", 2, {
        expectedSnapshotVersion: 1,
        snapshot,
      });
      const tokens = [token1];
      const replace = async (revision: number, oldGeneration: number) => {
        const token = deriveRequestToken(
          rotated,
          2,
          writer,
          id,
          oldGeneration + 1,
          namespace,
        );
        tokens.push(token);
        return closure("replace", revision, {
          expectedLinkGeneration: oldGeneration,
          keyVersion: 2,
          tokenDigest: requestTokenDigest(token),
        });
      };
      const firstReplacement = await replace(3, 1);
      const close = await closure("close", 4);
      const reopen = await closure("reopen", 5);

      const moderated = (tx: CollectionTransaction) =>
        run(
          tx,
          sql`
        select * from edenforge.strategy_moderated_proposals(${id}::uuid)`,
        );
      const inspectModerated = (actor: string) =>
        as(source.runtime, actor, moderated);
      const statusFor = (tx: CollectionTransaction) =>
        run(
          tx,
          sql`
        select edenforge.strategy_proposal_status(${proposalId}::uuid) as status`,
        );
      const statusAs = async (actor: string) =>
        (await as(source.runtime, actor, statusFor))[0].status;
      assert.equal(await statusAs(contributor), "active");
      assert.deepEqual(await inspectModerated(writer), []);

      const hide = await closure("hide", 6, { proposalId });
      assert.equal(await readable(writer), 0);
      assert.equal(await readable(contributor), 1);
      const [hiddenProposal] = await inspectModerated(writer);
      const handle = seededContributorRows.find(
        (row) => row.contributor_id === contributor,
      )?.handle;
      assert.deepEqual(hiddenProposal, {
        proposal_id: proposalId,
        alias: "Synthetic alias",
        content: { version: 1 },
        snapshot_version: 1,
        revision: 1,
        state: "active",
        handle,
        hidden: true,
        blocked: false,
      });
      assert.equal(await statusAs(contributor), "not-shown");
      assert.equal(await statusAs(outsider), null);
      assert.equal(await statusAs(writer), null);
      assert.deepEqual(await inspectModerated(outsider), []);
      assert.deepEqual(await inspectModerated(contributor), []);
      await reject(
        command(
          source.runtime,
          source.generation,
          "restore",
          id,
          7,
          { proposalId },
          uuid7(),
          outsider,
        ),
        /request-unavailable/,
      );
      await source.runtime.transaction(async (tx) => {
        await run(tx, sql`set local edenforge.runtime_capability='4'`);
        assert.deepEqual(await moderated(tx), []);
        assert.deepEqual(await statusFor(tx), [{ status: null }]);
        assert.deepEqual(
          await run(
            tx,
            sql`select content from edenforge.strategy_proposals where id=${proposalId}::uuid`,
          ),
          [],
        );
      });
      const requestPayload = await resolve(source.runtime, tokens.at(-1)!);
      assert.deepEqual(Object.keys(requestPayload as object).sort(), [
        "constraints",
        "description",
        "expiresAt",
        "id",
        "snapshot",
        "snapshotVersion",
        "status",
        "title",
        "videos",
      ]);

      const block = await closure("block", 7, { contributorId: contributor });
      const restore = await closure("restore", 8, { proposalId });
      assert.equal(await readable(writer), 0);
      assert.equal(await readable(contributor), 1);
      const blocked = await inspectModerated(writer);
      assert.equal(blocked.length, 3);
      assert.deepEqual(
        blocked.find((row) => row.proposal_id === proposalId),
        { ...hiddenProposal, hidden: false, blocked: true },
      );
      assert.deepEqual(
        await as(source.runtime, writer, (tx) =>
          run(
            tx,
            sql`
        select proposal_id from edenforge.strategy_moderated_proposals(${id}::uuid,${String(blocked[0].proposal_id)}::uuid)`,
          ),
        ),
        blocked.slice(1).map(({ proposal_id }) => ({ proposal_id })),
      );
      assert.equal(await statusAs(contributor), "not-shown");
      const beforeBlockedSubmit = await allocation(contributor);
      await reject(
        submit(contributor, uuid7(), tokens.at(-1), 2),
        /not-accepting/,
      );
      assert.deepEqual(await allocation(contributor), beforeBlockedSubmit);
      const unblock = await closure("unblock", 9, {
        contributorId: contributor,
      });
      assert.equal(await readable(writer), 1);
      assert.equal(await statusAs(contributor), "active");
      assert.deepEqual(await inspectModerated(writer), []);
      assert.deepEqual(
        await command(
          source.runtime,
          source.generation,
          "create",
          id,
          null,
          createPayload,
          createId,
        ),
        jobs[0],
      );
      assert.equal(await resolve(source.runtime, token1), null);

      // Age the synthetic receipt and quota day, then execute a fresh command to run pruning.
      await maintain(source.admin, async (tx) => {
        await run(
          tx,
          sql`update edenforge.strategy_commands set expires_at='2000-01-01' where command_id=${createId}::uuid`,
        );
        await run(
          tx,
          sql`update edenforge.strategy_write_budget set day=day-1 where owner_id=${writer} and kind='request'`,
        );
      });
      await replace(10, 2);
      await replace(11, 3);
      await reject(
        command(
          source.runtime,
          source.generation,
          "create",
          id,
          null,
          createPayload,
          createId,
        ),
        /request-exists/,
      );
      assert.equal(
        (
          await run(
            source.admin,
            sql`select count(*)::int as n from edenforge.strategy_commands where command_id=${createId}::uuid`,
          )
        )[0].n,
        0,
      );
      assert.deepEqual(
        await run(
          source.admin,
          sql`select contributor_id,handle from edenforge.strategy_request_contributors where request_id=${id}::uuid order by handle`,
        ),
        seededContributorRows,
      );
      for (const stale of tokens.slice(0, -1))
        assert.equal(await resolve(source.runtime, stale), null);

      const capped = "synthetic-receipt-capacity";
      const capacityIds = JSON.stringify(
        Array.from({ length: 256 }, () => uuid7()),
      );
      await maintain(source.admin, async (tx) => {
        await run(
          tx,
          sql`insert into edenforge.strategy_commands
          (owner_id,command_id,operation,subject_id,request_hash,result,expires_at)
          select ${capped}, command_id::uuid, 'close', ${id}::uuid, ${"a".repeat(64)}, '{}'::jsonb,
            statement_timestamp()+interval '10 minutes' from jsonb_array_elements_text(${capacityIds}::jsonb) as t(command_id)`,
        );
        await run(
          tx,
          sql`insert into edenforge.strategy_command_counts values (${capped},256)`,
        );
      });
      await reject(
        command(
          source.runtime,
          source.generation,
          "create",
          uuid7(),
          null,
          createPayload,
          uuid7(),
          capped,
        ),
        /receipt-capacity/,
      );
      assert.equal(
        (
          await run(
            source.admin,
            sql`select count(*)::int as n from edenforge.strategy_commands where owner_id=${capped}`,
          )
        )[0].n,
        256,
      );
      const expiryActor = "synthetic-expiry";
      const expiryId = uuid7();
      const expiryNamespace = randomUUID();
      const expiryToken = deriveRequestToken(
        ring,
        1,
        expiryActor,
        expiryId,
        1,
        expiryNamespace,
      );
      const expiryPayload = {
        ...createPayload,
        linkNamespace: expiryNamespace,
        tokenDigest: requestTokenDigest(expiryToken),
      };
      await reject(
        command(
          source.runtime,
          source.generation,
          "create",
          expiryId,
          null,
          { ...expiryPayload, expiresAt: future(91) },
          uuid7(),
          expiryActor,
        ),
        /expiry-outside-window/,
      );
      await command(
        source.runtime,
        source.generation,
        "create",
        expiryId,
        null,
        expiryPayload,
        uuid7(),
        expiryActor,
      );

      await reject(
        maintain(source.admin, (tx) =>
          run(
            tx,
            sql`
        insert into edenforge.strategy_requests
          (id,owner_id,title,description,expires_at,key_version,token_digest,snapshot)
        values(${uuid7()}::uuid,${expiryActor},'Synthetic expiry check','',statement_timestamp()+interval '91 days',
          1,${"b".repeat(64)},${JSON.stringify(snapshot)}::jsonb)`,
          ),
        ),
        /expiry-outside-window/,
      );
      await reject(
        maintain(source.admin, async (tx) => {
          // A maintenance owner cannot use either marker to bypass the ready-state check.
          await run(tx, sql`set local edenforge.restore_v3='on'`);
          return run(
            tx,
            sql`update edenforge.strategy_requests
          set expires_at=statement_timestamp()+interval '91 days' where id=${expiryId}::uuid`,
          );
        }),
        /expiry-outside-window/,
      );
      await reject(
        maintain(source.admin, (tx) =>
          run(
            tx,
            sql`
        update edenforge.strategy_requests set expires_at=expires_at-interval '1 hour'
        where id=${expiryId}::uuid`,
          ),
        ),
        /expiry-shortened/,
      );
      await ageInRecovery(
        source.admin,
        sql`update edenforge.strategy_requests
      set created_at=statement_timestamp()-interval '89 days',expires_at=statement_timestamp()+interval '1 day'
      where id=${expiryId}::uuid`,
      );
      await command(
        source.runtime,
        source.generation,
        "extend",
        expiryId,
        1,
        { expiresAt: future(30) },
        uuid7(),
        expiryActor,
      );
      assert.equal(
        (
          await run(
            source.admin,
            sql`select expires_at-created_at > interval '90 days' as extended
      from edenforge.strategy_requests where id=${expiryId}::uuid`,
          )
        )[0].extended,
        true,
      );
      await reject(
        command(
          source.runtime,
          source.generation,
          "extend",
          expiryId,
          2,
          { expiresAt: future(7) },
          uuid7(),
          expiryActor,
        ),
        /expiry-shortened/,
      );
      await reject(
        command(
          source.runtime,
          source.generation,
          "extend",
          expiryId,
          2,
          { expiresAt: future(91) },
          uuid7(),
          expiryActor,
        ),
        /expiry-outside-window/,
      );
      await command(
        source.runtime,
        source.generation,
        "close",
        expiryId,
        2,
        {},
        uuid7(),
        expiryActor,
      );
      await ageInRecovery(
        source.admin,
        sql`update edenforge.strategy_requests set expires_at=statement_timestamp()-interval '1 day' where id=${expiryId}::uuid`,
      );

      await reject(
        maintain(source.admin, (tx) =>
          run(
            tx,
            sql`
        update edenforge.strategy_requests set status='open',closed_at=NULL where id=${expiryId}::uuid`,
          ),
        ),
        /expiry-required/,
      );
      // Test the write trigger independently of the request command's explicit window check.
      await run(
        source.admin,
        sql`create function edenforge.test_status_only_reopen(target uuid)
        returns void language sql security definer set search_path=pg_catalog,pg_temp as $body$
          update edenforge.strategy_requests set status='open',closed_at=NULL where id=target
        $body$`,
      );
      try {
        await run(
          source.admin,
          sql`revoke all on function edenforge.test_status_only_reopen(uuid) from public`,
        );
        await run(
          source.admin,
          sql`grant execute on function edenforge.test_status_only_reopen(uuid) to edenforge_runtime`,
        );
        await reject(
          as(source.runtime, expiryActor, async (tx) => {
            await run(
              tx,
              sql`set local edenforge.maintenance_capability='strategy-requests-v4'`,
            );
            await run(tx, sql`set local edenforge.restore_v3='on'`);
            return run(
              tx,
              sql`select edenforge.test_status_only_reopen(${expiryId}::uuid)`,
            );
          }),
          /expiry-required/,
        );
      } finally {
        await run(
          source.admin,
          sql`drop function edenforge.test_status_only_reopen(uuid)`,
        );
      }
      assert.deepEqual(await resolve(source.runtime, expiryToken), {
        title: "Synthetic request",
        status: "closed",
      });

      await reject(
        command(
          source.runtime,
          source.generation,
          "reopen",
          expiryId,
          3,
          {},
          uuid7(),
          expiryActor,
        ),
        /expiry-required/,
      );
      await command(
        source.runtime,
        source.generation,
        "reopen",
        expiryId,
        3,
        { expiresAt: future(7) },
        uuid7(),
        expiryActor,
      );
      await ageInRecovery(
        source.admin,
        sql`update edenforge.strategy_requests set expires_at=statement_timestamp()-interval '1 day' where id=${expiryId}::uuid`,
      );
      assert.deepEqual(await resolve(source.runtime, expiryToken), {
        title: "Synthetic request",
        status: "expired",
      });
      t.diagnostic(
        "Private enrollment, atomic contributor quotas, moderated and author reads, and expiry as owner and through SECURITY DEFINER passed",
      );

      // Cross-account and unauthenticated RLS checks, including restricted columns and private helpers.
      for (const table of [
        "strategy_requests",
        "strategy_request_contributors",
        "strategy_proposals",
        "strategy_request_blocks",
        "strategy_commands",
        "strategy_command_counts",
        "strategy_write_budget",
      ]) {
        const tableRef = sql`edenforge.${sql.identifier(table)}`;
        assert.equal(
          (
            await as(source.runtime, outsider, (tx) =>
              run(tx, sql`select count(*)::int as n from ${tableRef}`),
            )
          )[0].n,
          0,
        );
        await reject(
          as(source.runtime, outsider, (tx) =>
            run(tx, sql`delete from ${tableRef}`),
          ),
          /permission denied/,
        );
      }
      await reject(
        as(source.runtime, outsider, (tx) =>
          run(tx, sql`select * from edenforge.strategy_request_deletions`),
        ),
        /permission denied/,
      );
      await reject(
        as(source.runtime, contributor, (tx) =>
          run(tx, sql`select hidden from edenforge.strategy_proposals`),
        ),
        /permission denied/,
      );
      await reject(
        as(source.runtime, outsider, (tx) =>
          run(
            tx,
            sql`select edenforge.strategy_command_actor(${source.generation}::uuid)`,
          ),
        ),
        /permission denied/,
      );
      await reject(
        as(source.runtime, outsider, (tx) =>
          run(
            tx,
            sql`select edenforge.strategy_submit_proposal(
      ${source.generation}::uuid,${id}::uuid,${"0".repeat(64)},2,
      ${uuid7()}::uuid,'Synthetic alias','{"version":1}'::jsonb)`,
          ),
        ),
        /not-accepting/,
      );
      await reject(
        command(
          source.runtime,
          source.generation,
          "close",
          id,
          12,
          {},
          uuid7(),
          outsider,
        ),
        /request-unavailable/,
      );

      const maximalProposal = maximalEnvelope(
        buildCatalog(1, { key: "catalog-current" }),
        "japanese",
      );
      const [otherProposal] = await run(
        source.admin,
        sql`select id from edenforge.strategy_proposals
      where request_id=${id}::uuid and contributor_id=${contributors[1]} order by id limit 1`,
      );
      await maintain(source.admin, async (tx) => {
        await run(
          tx,
          sql`update edenforge.strategy_proposals set alias='Renamed alias',state='withdrawn',
        content='{"version":1,"withdrawn":true}'::jsonb where id=${String(otherProposal.id)}::uuid`,
        );
        // The cut carries a maximum-size accepted proposal, so backup and
        // restore are proven on the largest payload the editor can produce.
        await run(
          tx,
          sql`update edenforge.strategy_proposals
        set hidden=true,content=${JSON.stringify(maximalProposal)}::jsonb
        where id=${proposalId}::uuid`,
        );
        await run(
          tx,
          sql`insert into edenforge.strategy_request_blocks(request_id,contributor_id) values(${id}::uuid,${contributor})`,
        );
        await run(
          tx,
          sql`insert into edenforge.strategy_request_deletions(request_digest) values(${"a".repeat(64)})`,
        );
      });
      const latest = await cloneCut(source, "latest");
      const bad = await create("tampering");
      const inventory = decryptBackup(latest.encrypted, key) as {
        strategy: Record<string, Record<string, unknown>[]>;
      };
      const variants: Record<
        string,
        (rows: typeof inventory.strategy) => void
      > = {
        deleted(rows) {
          rows.strategy_request_deletions.pop();
        },
        withdrawn(rows) {
          rows.strategy_proposals.find(
            (row) => row.state === "withdrawn",
          )!.content = { version: 1 };
        },
        replaced(rows) {
          rows.strategy_requests[0].token_digest = "b".repeat(64);
        },
        closed(rows) {
          rows.strategy_requests[0].status = "closed";
          rows.strategy_requests[0].closed_at = new Date().toISOString();
        },
        hidden(rows) {
          rows.strategy_proposals.find((row) => row.hidden === true)!.hidden =
            false;
        },
        blocked(rows) {
          rows.strategy_request_blocks.pop();
        },
      };
      for (const change of Object.values(variants)) {
        const attempt = structuredClone(inventory);
        change(attempt.strategy);
        await reject(
          restoreSharingDatabase(
            bad.admin,
            bad.target,
            async () => ({ ...latest, encrypted: sealBackup(attempt, key) }),
            key,
            { loadCustody },
          ),
          /inventory|cut/,
        );
      }
      await reject(
        restoreSharingDatabase(
          bad.admin,
          bad.target,
          async () => ({ ...latest, signed: "{}" }),
          key,
          { loadCustody },
        ),
        /Invalid|expected/,
      );
      assert.deepEqual(
        (
          await run(
            bad.admin,
            sql`select state,(select count(*)::int from edenforge.strategy_requests) as requests
      from edenforge.cloud_team_control_backing`,
          )
        )[0],
        { state: "restore-blocked", requests: 0 },
      );

      // Retire the original synthetic source before recovering, keeping only the signed external custody and clones.
      await run(
        root.db,
        sql`drop database ${sql.identifier(source.name)} with (force)`,
      );
      names.splice(names.indexOf(source.name), 1);
      await reject(
        restoreSharingDatabase(bad.admin, bad.target, async () => v3, key, {
          loadCustody,
        }),
        /custody/,
      );
      await reject(
        restoreSharingDatabase(bad.admin, bad.target, async () => pre, key, {
          loadCustody,
        }),
        /activation/,
      );
      await restoreSharingDatabase(
        after.admin,
        after.target,
        async () => latest,
        key,
        { loadCustody },
      );
      // F25-3. The largest payload the editor accepts survives the cut and the
      // restore unchanged, and the stored jsonb stays inside the column check.
      const [restoredProposal] = await run(
        after.admin,
        sql`select content,octet_length(content::text) as stored
      from edenforge.strategy_proposals where id=${proposalId}::uuid`,
      );
      assert.deepEqual(restoredProposal.content, maximalProposal);
      assert.equal(
        Buffer.byteLength(JSON.stringify(restoredProposal.content)),
        Buffer.byteLength(JSON.stringify(maximalProposal)),
      );
      assert.ok(
        Number(restoredProposal.stored) <= 131_072 &&
          Number(restoredProposal.stored) >
            Buffer.byteLength(JSON.stringify(maximalProposal)),
      );
      t.diagnostic(
        "F25-3: a maximum-size proposal persists, backs up and restores byte for byte at " +
          restoredProposal.stored +
          " stored jsonb bytes",
      );

      const latestToken = tokens.at(-1)!;
      const [persisted] = await run(
        after.admin,
        sql`select key_version,link_generation,link_namespace
      from edenforge.strategy_requests where id=${id}::uuid`,
      );
      const rederive = (keyring: typeof ring) =>
        deriveRequestToken(
          keyring,
          Number(persisted.key_version),
          writer,
          id,
          Number(persisted.link_generation),
          String(persisted.link_namespace),
        );
      assert.equal(
        requestTokenDigest(rederive(rotated)),
        requestTokenDigest(latestToken),
      );
      assert.ok(await resolve(after.runtime, latestToken));
      assert.throws(() => rederive(ring), /key-unavailable/);
      assert.ok(await resolve(after.runtime, expiryToken));
      assert.deepEqual(await resolve(after.runtime, expiryToken), {
        title: "Synthetic request",
        status: "expired",
      });
      assert.deepEqual(
        await run(
          after.admin,
          sql`select contributor_id,handle from edenforge.strategy_request_contributors where request_id=${id}::uuid order by handle`,
        ),
        seededContributorRows,
      );
      assert.deepEqual(
        (
          await run(
            after.admin,
            sql`select
      (select count(*)::int from edenforge.strategy_commands) as receipts,
      (select count(*)::int from edenforge.strategy_command_counts) as counts`,
          )
        )[0],
        { receipts: 0, counts: 0 },
      );

      await restoreSharingDatabase(
        bad.admin,
        bad.target,
        async () => old,
        key,
        { loadCustody, rotate: true },
      );
      assert.equal(await resolve(bad.runtime, token1), null);
      await reject(
        run(
          bad.admin,
          sql`update edenforge.cloud_team_control_backing set state='ready'`,
        ),
        /constraint/,
      );
      assert.equal(
        await rotateStrategyAfterRestore(
          bad.admin,
          bad.target,
          await loadCustody(),
          missing,
        ),
        1,
      );
      const [restored] = await run(
        bad.admin,
        sql`select b.generation,r.link_generation,r.link_namespace
      from edenforge.cloud_team_control_backing b cross join edenforge.strategy_requests r where r.id=${id}::uuid`,
      );
      assert.notEqual(restored.generation, source.generation);
      assert.equal(restored.link_generation, 2);
      assert.notEqual(restored.link_namespace, namespace);
      const newToken = deriveRequestToken(
        missing,
        2,
        writer,
        id,
        2,
        String(restored.link_namespace),
      );
      assert.ok(await resolve(bad.runtime, newToken));
      for (const stale of tokens)
        assert.equal(await resolve(bad.runtime, stale), null);

      // A fresh command after restore changes state before old command attempts. Recovery generation
      // must be checked before receipts, deadline, subject existence, expected revisions or budget.
      await command(bad.runtime, String(restored.generation), "edit", id, 2, {
        title: "After recovery",
        description: "",
      });
      const replayed = [
        { kind: "create", revision: null, input: createPayload, cmd: createId },
        edit,
        refresh,
        firstReplacement,
        close,
        reopen,
        hide,
        restore,
        block,
        unblock,
      ];
      const [beforeReplay] = await run(
        bad.admin,
        sql`select
      (select revision from edenforge.strategy_requests where id=${id}::uuid) as revision,
      (select count(*)::int from edenforge.strategy_commands) as receipts,
      (select count from edenforge.strategy_write_budget where owner_id=${writer} and kind='request') as budget`,
      );
      for (const item of replayed)
        await reject(
          command(
            bad.runtime,
            source.generation,
            item.kind,
            id,
            item.revision,
            item.input,
            item.cmd,
          ),
          /stale-generation/,
        );
      assert.deepEqual(
        (
          await run(
            bad.admin,
            sql`select
      (select revision from edenforge.strategy_requests where id=${id}::uuid) as revision,
      (select count(*)::int from edenforge.strategy_commands) as receipts,
      (select count from edenforge.strategy_write_budget where owner_id=${writer} and kind='request') as budget`,
          )
        )[0],
        beforeReplay,
      );

      await seedCatalog(after.admin);
      const verify = execFileSync(
        process.execPath,
        ["--conditions=react-server", "scripts/verify-database.ts"],
        {
          env: { ...process.env, ...after.environment },
          encoding: "utf8",
        },
      );
      assert.match(verify, /Database verification passed/);

      // The restored digest still resolves without its original key. Replace with the current
      // key of that reduced ring so future copies re-derive normally.
      const [recovered] = await run(
        after.admin,
        sql`select generation,r.revision
        from edenforge.cloud_team_control_backing cross join edenforge.strategy_requests r
        where r.id=${id}::uuid`,
      );
      const latestGeneration = Number(persisted.link_generation);
      const reissued = deriveRequestToken(
        ring,
        ring.current,
        writer,
        id,
        latestGeneration + 1,
        String(persisted.link_namespace),
      );
      await command(
        after.runtime,
        String(recovered.generation),
        "replace",
        id,
        Number(recovered.revision),
        {
          expectedLinkGeneration: latestGeneration,
          keyVersion: ring.current,
          tokenDigest: requestTokenDigest(reissued),
        },
      );
      assert.equal(await resolve(after.runtime, latestToken), null);
      assert.ok(await resolve(after.runtime, reissued));
      await purgeTeamSharingAccount(after.admin, contributor);
      const [alloc] = await run(
        after.admin,
        sql`select next_handle from edenforge.strategy_requests where id=${id}::uuid`,
      );
      const [gen] = await run(
        after.admin,
        sql`select generation from edenforge.cloud_team_control_backing`,
      );
      const proposalAfterPurge = uuid7();
      const submitAfterRestore = (generation: string) =>
        as(after.runtime, "synthetic-replacement", (tx) =>
          run(
            tx,
            sql`
          select edenforge.strategy_submit_proposal(${generation}::uuid,${id}::uuid,
            ${requestTokenDigest(reissued)},2,${proposalAfterPurge}::uuid,'Synthetic alias','{"version":1}'::jsonb) as handle
        `,
          ),
        );
      await reject(submitAfterRestore(source.generation), /stale-generation/);
      const [newContributor] = await submitAfterRestore(String(gen.generation));
      assert.equal(newContributor.handle, alloc.next_handle);
      await assert.rejects(
        as(after.runtime, contributor, async () => true),
        AccountDeletedError,
      );
      await purgeAccount(after.admin, writer);
      await purgeAccount(after.admin, writer);
      assert.equal(await resolve(after.runtime, reissued), null);
      assert.equal(
        (
          await run(
            after.admin,
            sql`select count(*)::int as n from edenforge.strategy_request_deletions`,
          )
        )[0].n,
        2,
      );
      t.diagnostic(
        "Exact-cut tamper refusals, recovery with source deleted, token rotation, ten stale command types, db:verify and both purge paths passed",
      );

      await t.test("functional rollback matrix", async () => {
        const rb = await runtimeFrom(bridgePath);
        const r20 = await runtimeFrom(historicalPath);
        const compatibility = await create("compat", 3);
        await seedCatalog(compatibility.admin);
        await run(
          compatibility.admin,
          sql`update edenforge.cloud_team_control_backing set state='ready'`,
        );
        const r20s3 = await legacyFeatures(
          r20,
          compatibility.runtime,
          compatibility.generation,
          "r20-s3",
        );
        const rbs3 = await legacyFeatures(
          rb,
          compatibility.runtime,
          compatibility.generation,
          "rb-s3",
        );
        await rb.purge(compatibility.admin, rbs3.account);
        assert.equal(
          await compatibility.runtime.transaction((tx) =>
            rb.sharing.resolveTeamShare(tx, rbs3.token),
          ),
          null,
        );
        await upgrade(compatibility.admin);
        const blockedWrite = () =>
          r20s3.session((tx, id) =>
            r20.cloud.mutateCloudCollection(tx, id, {
              revision: 1,
              mutationId: randomUUID(),
              operation: {
                kind: "patch",
                patch: { forms: { aldo: { owned: false } }, points: {} },
              },
            }),
          );
        const noLegacyWrite = async () => {
          const before = await run(
            compatibility.admin,
            sql`select
        (select count(*)::int from edenforge.collection_revisions) as collection,
        (select count(*)::int from edenforge.teams) as teams,
        (select count(*)::int from edenforge.team_shares) as shares,
        (select revision from edenforge.collection_revisions where user_id=${r20s3.account}) as revision`,
          );
          await reject(blockedWrite(), /capability-4|recovery fence/);
          await reject(
            r20s3.session((tx, id) => r20.cloud.readCloudCollection(tx, id)),
            /capability-4|recovery fence/,
          );
          await reject(
            r20s3.session((tx, id) => r20.teams.readTeams(tx, id)),
            /capability-4|recovery fence/,
          );
          await reject(
            compatibility.runtime.transaction((tx) =>
              r20.sharing.resolveTeamShare(tx, r20s3.token),
            ),
            /capability-4|recovery fence/,
          );
          await reject(
            r20.purge(compatibility.admin, r20s3.account),
            /purge-unavailable/,
          );
          assert.deepEqual(
            await run(
              compatibility.admin,
              sql`select
        (select count(*)::int from edenforge.collection_revisions) as collection,
        (select count(*)::int from edenforge.teams) as teams,
        (select count(*)::int from edenforge.team_shares) as shares,
        (select revision from edenforge.collection_revisions where user_id=${r20s3.account}) as revision`,
            ),
            before,
          );
        };
        await noLegacyWrite();
        const rbs4 = await legacyFeatures(
          rb,
          compatibility.runtime,
          compatibility.generation,
          "rb-s4",
        );
        // The compatibility fixture has a distinct synthetic installation identity.
        const compatCustody = join(temporary, "compat-custody");
        await initializeRecoveryCustody(
          compatCustody,
          compatibility.target.sourceId,
          key,
        );
        await activateStrategyRequests(
          compatibility.admin,
          compatibility.target,
          (lineage, generation) =>
            recordActivation(compatCustody, lineage, key, {
              activationGeneration: generation,
              activationRelease: releaseSha,
            }),
        );
        await noLegacyWrite();

        const retainedId = uuid7();
        const retainedNamespace = randomUUID();
        const retainedAccount = "matrix-retained-request";
        const retainedDigest = requestTokenDigest(
          deriveRequestToken(
            ring,
            1,
            retainedAccount,
            retainedId,
            1,
            retainedNamespace,
          ),
        );
        await command(
          compatibility.runtime,
          compatibility.generation,
          "create",
          retainedId,
          null,
          {
            ...createPayload,
            linkNamespace: retainedNamespace,
            tokenDigest: retainedDigest,
          },
          uuid7(),
          retainedAccount,
        );
        const retainedRows = () =>
          run(
            compatibility.admin,
            sql`select to_jsonb(r) as row from edenforge.strategy_requests r where id=${retainedId}::uuid`,
          );
        const retainedBefore = await retainedRows();
        for (const flag of ["1", "0"]) {
          process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = flag;
          await legacyFeatures(
            rb,
            compatibility.runtime,
            compatibility.generation,
            "rb-s4a-" + flag,
          );
        }
        await run(
          compatibility.admin,
          sql`update edenforge.cloud_team_control_backing set state='disabled'`,
        );
        assert.deepEqual(await retainedRows(), retainedBefore);
        const disabled = await rbs4
          .session((tx, id) => rb.cloud.readCloudCollection(tx, id))
          .catch(() => null);
        assert.ok(
          disabled,
          "Collection continues in Cloud Teams disabled state",
        );
        await reject(
          rbs4.session((tx, id) => rb.teams.readTeams(tx, id)),
          /teams-unavailable/,
        );
        for (const state of ["restore-blocked", "fenced"]) {
          await run(
            compatibility.admin,
            sql`update edenforge.cloud_team_control_backing set state=${state}`,
          );
          await reject(
            rbs4.session((tx, id) => rb.cloud.readCloudCollection(tx, id)),
            /recovery fence/,
          );
          await reject(
            rb.purge(compatibility.admin, rbs3.account),
            /team-share-purge-unavailable/,
          );
        }
        t.diagnostic(
          "R2.0 S3 and RB S3/S4/S4A exercise Collection, Teams, Sharing and copy; R2.0 S4/S4A fails closed; maintenance states checked",
        );
      });

      // F24-2 and F24-3, proven last so their refusals cannot disturb anything.
      const activated = await loadCustody();
      assert.ok(activated.activatedAt && activated.activationGeneration);
      assert.equal(activated.activationRelease, releaseSha);

      // The authority, not the operator's memory, decides whether a cut is
      // current. `old` and `latest` are two successive verified checkpoints.
      assert.equal(
        classifyCheckpoint(activated, {
          ledgerDigest: "0".repeat(64),
          backupDigest: "0".repeat(64),
        }).standing,
        "unknown",
      );
      assert.equal(
        latestCheckpoint(activated)?.ledgerDigest,
        activated.checkpoints.at(-1)?.ledgerDigest,
      );
      // Verifying `old` again, after `latest` has already advanced the record,
      // records it as the older cut it is: registration order never decides
      // which cut is current (F24-3a).
      const oldPair = verifySharingCheckpoint(old, key, activated);
      const reregistered = await checkpoint(old);
      assert.equal(
        latestCheckpoint(reregistered)?.ledgerDigest,
        latestCheckpoint(activated)?.ledgerDigest,
      );
      assert.equal(
        reregistered.checkpoints.length,
        activated.checkpoints.length,
      );
      assert.equal(classifyCheckpoint(reregistered, oldPair).standing, "older");
      // One cut's ledger offered with another cut's backup is refused before it
      // can reach the authority, and again at restore (F24-3b).
      const mixed = { encrypted: old.encrypted, signed: latest.signed };
      await reject(
        (async () =>
          verifySharingCheckpoint(mixed, key, await loadCustody()))(),
        /inventory mismatch|does not describe|complete fence/,
      );
      const unauthorized = await create("unauthorized");
      await reject(
        restoreSharingDatabase(
          unauthorized.admin,
          unauthorized.target,
          async () => old,
          key,
          { loadCustody },
        ),
        /older than the latest verified checkpoint/,
      );
      await reject(
        restoreSharingDatabase(
          unauthorized.admin,
          unauthorized.target,
          async () => mixed,
          key,
          { loadCustody },
        ),
        /inventory mismatch|does not describe|complete fence/,
      );
      await reject(
        restoreSharingDatabase(
          unauthorized.admin,
          unauthorized.target,
          async () => latest,
          key,
          { loadCustody, rotate: true },
        ),
        /latest verified checkpoint; older-cut authorization does not apply/,
      );
      // An authority that has never verified this pair cannot authorize it,
      // however correctly it is signed and whatever provenance it carries.
      const emptyAuthority = join(temporary, "custody-no-checkpoints");
      await initializeRecoveryCustody(emptyAuthority, activated.source, key);
      await recordActivation(emptyAuthority, activated.source, key, {
        activatedAt: activated.activatedAt,
        activationGeneration: activated.activationGeneration,
        activationRelease: activated.activationRelease!,
      });
      await reject(
        restoreSharingDatabase(
          unauthorized.admin,
          unauthorized.target,
          async () => latest,
          key,
          { loadCustody: () => readRecoveryCustody(emptyAuthority, key) },
        ),
        /not in the authoritative record/,
      );
      // Recording a verified pair again is a safe retry, not a new cut.
      const recorded = activated.checkpoints.length;
      await checkpoint(latest);
      assert.equal((await loadCustody()).checkpoints.length, recorded);
      // Re-running a rotation that already completed is refused, not repeated.
      assert.equal(
        await rotateStrategyAfterRestore(
          bad.admin,
          bad.target,
          await loadCustody(),
          missing,
        ).catch((error: unknown) => databaseMessage(error)),
        "No authorized older-cut rotation is pending",
      );
      t.diagnostic(
        "F24-3: an unauthorized older cut, misapplied authorization, an unverified pair and repeated operations are refused or idempotent",
      );

      // Provenance is the agreement of two authorities, and permanent.
      await reject(
        run(
          after.admin,
          sql`update edenforge.cloud_team_control_backing
            set strategy_activation_release=${"0".repeat(40)}`,
        ),
        /permanent/,
      );
      await reject(
        run(
          after.admin,
          sql`update edenforge.cloud_team_control_backing
            set strategy_activation_generation=null,strategy_requests_activated_at=null`,
        ),
        /permanent/,
      );
      // An activation interrupted between the custody write and the database
      // commit leaves custody ahead of the database, and the retry closes the
      // gap instead of recording a second, conflicting activation.
      const halfway = await create("halfway");
      const halfwayCustody = join(temporary, "custody-halfway");
      await initializeRecoveryCustody(
        halfwayCustody,
        halfway.target.sourceId,
        key,
      );
      const recordHalfway = (lineage: string, generation: string) =>
        recordActivation(halfwayCustody, lineage, key, {
          activationGeneration: generation,
          activationRelease: releaseSha,
        });
      await reject(
        activateStrategyRequests(
          halfway.admin,
          halfway.target,
          async (lineage, generation) => {
            await recordHalfway(lineage, generation);
            throw new Error("Injected failure before the activation commit");
          },
        ),
        /Injected failure before the activation commit/,
      );
      assert.ok((await readRecoveryCustody(halfwayCustody, key)).activatedAt);
      const [uncommitted] = await run(
        halfway.admin,
        sql`select strategy_requests_activated_at as at
          from edenforge.cloud_team_control_backing`,
      );
      assert.equal(uncommitted.at, null);
      await activateStrategyRequests(
        halfway.admin,
        halfway.target,
        recordHalfway,
      );
      const settledCustody = await readRecoveryCustody(halfwayCustody, key);
      const [committed] = await run(
        halfway.admin,
        sql`select strategy_requests_activated_at as at,
            strategy_activation_release as release
          from edenforge.cloud_team_control_backing`,
      );
      assert.equal(
        new Date(String(committed.at)).toISOString(),
        settledCustody.activatedAt,
      );
      assert.equal(committed.release, releaseSha);

      // An activation interrupted after the custody write retries safely.
      assert.deepEqual(
        await recordActivation(custodyFile, activated.source, key, {
          activationGeneration: activated.activationGeneration,
          activationRelease: releaseSha,
        }),
        await loadCustody(),
      );
      await reject(
        recordActivation(custodyFile, activated.source, key, {
          activationGeneration: activated.activationGeneration,
          activationRelease: "f".repeat(40),
        }),
        /provenance differs/,
      );
      // Tampered custody fails its signature; mismatched provenance is refused.
      const tamperedFile = join(temporary, "custody-tampered");
      const signedRecord = JSON.parse(await readFile(custodyFile, "utf8")) as {
        record: Record<string, unknown>;
        signature: string;
      };
      await writeFile(
        tamperedFile,
        JSON.stringify({
          ...signedRecord,
          record: {
            ...signedRecord.record,
            activationRelease: "a".repeat(40),
          },
        }),
        { mode: 0o600 },
      );
      await reject(readRecoveryCustody(tamperedFile, key), /custody signature/);
      const mismatchedFile = join(temporary, "custody-mismatched");
      await initializeRecoveryCustody(mismatchedFile, activated.source, key);
      await recordActivation(mismatchedFile, activated.source, key, {
        activatedAt: activated.activatedAt,
        activationGeneration: randomUUID(),
        activationRelease: "b".repeat(40),
      });
      await reject(
        backupSharingDatabase(
          after.admin,
          key,
          after.endpoint,
          await readRecoveryCustody(mismatchedFile, key),
        ),
        /custody does not match/,
      );
      t.diagnostic(
        "F24-2: provenance is immutable in the database, retried safely off it, and refused when tampered or mismatched",
      );

      // §19.2 — which cut is latest is decided when the data was captured, not
      // when its artifacts were generated (F24-3a). This runs on an
      // installation of its own, so every step of the capture workflow is
      // exercised end to end rather than inferred from earlier state.
      const orderCustody = join(temporary, "custody-cut-order");
      const origin = await create("cutorder");
      await initializeRecoveryCustody(
        orderCustody,
        origin.target.sourceId,
        key,
      );
      const orderLoad = () => readRecoveryCustody(orderCustody, key);
      await activateStrategyRequests(
        origin.admin,
        origin.target,
        (lineage, generation) =>
          recordActivation(orderCustody, lineage, key, {
            activationGeneration: generation,
            activationRelease: releaseSha,
          }),
      );
      const orderId = uuid7(),
        orderNamespace = randomUUID();
      const orderToken = deriveRequestToken(
        ring,
        1,
        writer,
        orderId,
        1,
        orderNamespace,
      );
      await command(
        origin.runtime,
        origin.generation,
        "create",
        orderId,
        null,
        {
          title: "Cut order request",
          description: "",
          expiresAt: future(30),
          keyVersion: 1,
          linkNamespace: orderNamespace,
          tokenDigest: requestTokenDigest(orderToken),
          snapshot,
        },
      );
      const withClone = async <T>(
        capture: Awaited<ReturnType<typeof captureClone>>,
        work: (db: Db, expected: typeof origin.target) => Promise<T>,
      ) => {
        process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = capture.endpoint;
        const handle = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
        try {
          return await work(handle.db, {
            ...origin.target,
            database: capture.name,
          });
        } finally {
          await handle.close();
        }
      };
      const requestLink = async (db: Db) =>
        (
          await run(
            db,
            sql`select token_digest, link_generation, link_namespace, revision
              from edenforge.strategy_requests where id=${orderId}::uuid`,
          )
        )[0];

      // 1. Clone A is captured while the source's request link is live.
      const live = await requestLink(origin.admin);
      assert.match(String(live.token_digest), /^[a-f0-9]{64}$/);
      const captureA = await captureClone(origin, "cuta", 4, orderCustody);
      assert.deepEqual(
        await withClone(captureA, (db) => requestLink(db)),
        live,
      );

      // 2. The source then moves on: that link is replaced, so what clone A
      //    holds is no longer what the installation serves.
      const replacedToken = deriveRequestToken(
        ring,
        ring.current,
        writer,
        orderId,
        Number(live.link_generation) + 1,
        String(live.link_namespace),
      );
      await command(
        origin.runtime,
        origin.generation,
        "replace",
        orderId,
        Number(live.revision),
        {
          expectedLinkGeneration: Number(live.link_generation),
          keyVersion: ring.current,
          tokenDigest: requestTokenDigest(replacedToken),
        },
      );
      assert.ok(await resolve(origin.runtime, replacedToken));

      // 3. Clone B is captured after the change and registered: it is latest.
      const captureB = await captureClone(origin, "cutb", 4, orderCustody);
      assert.equal(
        Number(
          (await withClone(captureB, (db) => requestLink(db))).link_generation,
        ),
        Number(live.link_generation) + 1,
      );
      const pairB = await exportCut(captureB);
      const withB = await orderLoad();
      const verifiedB = verifySharingCheckpoint(pairB, key, withB);
      assert.equal(
        latestCheckpoint(withB)?.ledgerDigest,
        verifiedB.ledgerDigest,
      );

      // 4. Only now are clone A's artifacts generated, so its signed ledger is
      //    the newer of the two by generation time.
      const pairA = await exportCut(captureA, false);
      const verifiedA = verifySharingCheckpoint(pairA, key, await orderLoad());
      assert.ok(verifiedA.sequence < verifiedB.sequence);
      assert.ok(Date.parse(verifiedA.cutAt) > Date.parse(verifiedB.cutAt));

      // 5. It still cannot become the latest cut: ledger generation time buys
      //    nothing, because order belongs to the capture.
      const withA = await recordCheckpoint(orderCustody, key, verifiedA);
      assert.equal(
        latestCheckpoint(withA)?.ledgerDigest,
        verifiedB.ledgerDigest,
      );
      assert.equal(classifyCheckpoint(withA, verifiedA).standing, "older");

      // 6. Exporting the already fenced clone A again mints fresh artifacts
      //    under the same capture, and the fenced clone cannot be issued a
      //    newer identity, so neither route promotes its old data.
      const reexported = await exportCut(captureA, false);
      assert.notEqual(reexported.signed, pairA.signed);
      await reject(
        (async () =>
          recordCheckpoint(
            orderCustody,
            key,
            verifySharingCheckpoint(reexported, key, await orderLoad()),
          ))(),
        /already registered; re-exporting it cannot make it newer/,
      );
      await reject(
        withClone(captureA, (db, expected) =>
          issueSharingCut(db, expected, (capture) =>
            issueCut(orderCustody, key, capture).then(
              (issued) => issued.identity,
            ),
          ),
        ),
        /open recovery source can be issued a cut identity/,
      );
      assert.equal(
        latestCheckpoint(await orderLoad())?.ledgerDigest,
        verifiedB.ledgerDigest,
      );

      // 7. The latest cut still restores, carrying the replaced link with it.
      const toB = await create("cutbrestore");
      await restoreSharingDatabase(
        toB.admin,
        toB.target,
        async () => pairB,
        key,
        { loadCustody: orderLoad },
      );
      assert.ok(await resolve(toB.runtime, replacedToken));

      // 8. An older cut still restores only when explicitly authorized, and
      //    that authorization still leaves the installation fenced for
      //    rotation rather than open.
      const toA = await create("cutarestore");
      await reject(
        restoreSharingDatabase(toA.admin, toA.target, async () => pairA, key, {
          loadCustody: orderLoad,
        }),
        /older than the latest verified checkpoint/,
      );
      await restoreSharingDatabase(
        toA.admin,
        toA.target,
        async () => pairA,
        key,
        { loadCustody: orderLoad, rotate: true },
      );
      const [restoreFence] = await run(
        toA.admin,
        sql`select state, strategy_rotation_pending as pending
          from edenforge.cloud_team_control_backing`,
      );
      assert.equal(String(restoreFence.state), "restore-blocked");
      assert.equal(restoreFence.pending, true);

      // 9. Rotation reopens it, and every link superseded on the way stays
      //    invalid afterwards: an older cut never resurrects a revoked link.
      await rotateStrategyAfterRestore(
        toA.admin,
        toA.target,
        await orderLoad(),
        ring,
      );
      const [reopened] = await run(
        toA.admin,
        sql`select state, strategy_rotation_pending as pending
          from edenforge.cloud_team_control_backing`,
      );
      assert.equal(reopened.pending, false);
      assert.equal(await resolve(toA.runtime, orderToken), null);
      assert.equal(await resolve(toA.runtime, replacedToken), null);
      t.diagnostic(
        "§19.2: an older capture exported after a newer one, and a re-export of a fenced clone, are both refused the latest checkpoint, while latest restore, authorized older-cut restore and link revocation are unchanged",
      );
    } finally {
      for (const handle of handles.reverse()) await handle.close();
      try {
        for (const name of names.reverse())
          await run(
            root.db,
            sql`drop database if exists ${sql.identifier(name)} with (force)`,
          );
      } finally {
        await root.close();
        await rm(temporary, { recursive: true, force: true });
      }
    }
  },
);
