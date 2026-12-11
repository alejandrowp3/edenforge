/**
 * P10-A operator takedown on a real database: close and delete one Strategy
 * Request by id as the migration owner, preserving the tombstone, touching
 * nothing else, refused to the runtime role and to unknown targets.
 *
 * Same disposable QA provisioning and attestation as the P4/P9b rehearsals
 * (scripts/disposable-qa); it refuses any other target. Run with the P4 harness's
 * variables:
 *   pnpm test:strategy-takedown
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import { parseKeyring } from "../src/server/team-sharing/crypto.ts";
import { mutateTeams } from "../src/server/db/teams.ts";
import { teamFenceLock } from "../src/server/db/account-lifecycle.ts";
import {
  hashRecoveryId,
  strategyBackupTables,
} from "../src/server/db/strategy-recovery-data.ts";
import {
  previewStrategySnapshot,
  resolveStrategyRequest,
  runStrategyCommand,
  strategyCode,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import { runContributorCommand } from "../src/server/strategy-requests/contributor.ts";
import {
  runReviewCommand,
  strategyRequestProposals,
} from "../src/server/strategy-requests/review.ts";
import { takedownStrategyRequest } from "../src/server/strategy-requests/takedown.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";
import type { ContributorCommand } from "../src/features/strategy-requests/contributor-api.ts";
import type { ReviewCommand } from "../src/features/strategy-requests/review-api.ts";

const ring = parseKeyring(
  JSON.stringify({
    current: 1,
    keys: { 1: randomBytes(32).toString("base64url") },
  }),
);
function v7(offsetMs = 0) {
  const stamp = (Date.now() + offsetMs).toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}
const codeOf = (error: unknown): string => {
  const mapped = strategyCode(error);
  if (mapped) return mapped[0];
  if (error instanceof Error && error.cause) return codeOf(error.cause);
  return error instanceof Error ? error.message : String(error);
};
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "(succeeded)",
    (error: unknown) => codeOf(error),
  );

const envelope = (forms: string[], note: string, guidance = "Burst on 3") => ({
  version: 1 as const,
  team: {
    version: 1 as const,
    name: "Synthetic P9b team",
    purpose: "Clear the gate",
    strategyNotes: note,
    slots: [
      { intent: "Opener", assignment: { formId: forms[0], notes: "Lead" } },
      { assignment: { formId: forms[1] } },
      { assignment: { formId: forms[2] } },
      { assignment: null },
      { assignment: null },
      { assignment: null },
    ],
    sidekicks: {
      main: { kind: "catalog" as const, formId: forms[3] },
      sub: { kind: "user-defined" as const, name: "Medic", style: "Heal" },
    },
  },
  guidance: { phases: [{ steps: [{ text: guidance, turn: 3 }] }] },
  videos: [{ id: "abcdefghijk", start: 5, note: "The opening" }],
});

test("P10-A operator takedown on a disposable database", async (t) => {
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
  const name = "edenforge_takedown_" + suffix;
  await root.db.execute(sql`create database ${sql.identifier(name)}`);
  const admin = new URL(ownerUrl);
  const player = new URL(runtimeUrl);
  admin.pathname = player.pathname = "/" + name;
  process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
  process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
  process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = "1";
  const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 4); // the race gate, maintain() and the takedown each hold one
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 24);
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

  // ------------------------------------------------ the whole schema, live
  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  const folder = join(tmpdir(), `edenforge-takedown-${suffix}`);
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
  await seedCatalog(owner.db);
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
  await maintain(
    sql`update edenforge.cloud_team_control_backing
      set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
        strategy_activation_generation=generation,
        strategy_activation_release=${"c".repeat(40)} where singleton`,
  );
  const [control] = (
    await owner.db.execute(
      sql`select generation from edenforge.cloud_team_control_backing`,
    )
  ).rows;
  const generation = String(control.generation);
  const forms = (
    await owner.db.execute(
      sql`select id from edenforge.character_forms order by id limit 6`,
    )
  ).rows.map((row) => String(row.id));

  const as = <T>(
    account: string,
    work: (tx: CollectionTransaction) => Promise<T>,
  ) =>
    withCollectionSession(
      async () => ({ user: { id: account } }),
      work,
      runtime.db,
    );
  const requester = "takedown-requester-" + suffix;
  const contributor = "takedown-contributor-" + suffix;
  const other = "takedown-other-" + suffix;

  const contribute = (
    account: string,
    operation: ContributorCommand["operation"],
  ) =>
    as(account, (tx) =>
      runContributorCommand(tx, account, {
        generation,
        commandId: v7(),
        operation,
      }),
    );
  const review = (account: string, operation: ReviewCommand["operation"]) =>
    as(account, (tx) =>
      runReviewCommand(tx, account, { generation, commandId: v7(), operation }),
    );
  const requestRow = async (id: string) =>
    (
      await maintain(
        sql`select to_jsonb(r) as row from edenforge.strategy_requests r where id=${id}::uuid`,
      )
    )[0]?.row as Record<string, unknown> | undefined;
  const count = async (table: string, id: string) =>
    Number(
      (
        await maintain(
          sql`select count(*)::int as n from edenforge.${sql.identifier(table)} where request_id=${id}::uuid`,
        )
      )[0].n,
    );
  const tombstoned = async (id: string) =>
    (
      await maintain(
        sql`select exists(select 1 from edenforge.strategy_request_deletions
          where request_digest=encode(sha256(convert_to(${id},'UTF8')),'hex')) as found`,
      )
    )[0].found === true;
  const resolve = (token: string) =>
    as(other, (tx) => resolveStrategyRequest(tx, token));

  async function makeRequest(account: string) {
    const id = v7();
    await maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${account} and kind='request'`,
    );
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
            metadata: { title: "Takedown request", description: "Synthetic." },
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
    const url = (
      await as(account, (tx) =>
        strategyRequestLink(tx, account, id, "https://edenforge.example", ring),
      )
    ).url;
    return { id, token: readRequestToken(new URL(url).hash)! };
  }
  async function propose(request: { id: string; token: string }) {
    const proposalId = v7();
    await maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${contributor}`,
    ).catch(() => undefined);
    await contribute(contributor, {
      kind: "submit",
      requestId: request.id,
      proposalId,
      token: request.token,
      expectedSnapshotVersion: 1,
      alias: "Alder",
      content: envelope(forms, "Open with the fast slot."),
    });
    return proposalId;
  }

  const kept = await makeRequest(requester);
  await propose(kept);
  const keptBefore = await requestRow(kept.id);

  await t.test(
    "close: closes, bumps the revision, stays readable as closed, idempotent",
    async () => {
      const target = await makeRequest(requester);
      await propose(target);
      const before = await requestRow(target.id);
      assert.equal(
        await takedownStrategyRequest(owner.db, target.id, "close"),
        "closed",
      );
      const after = (await requestRow(target.id))!;
      assert.equal(after.status, "closed");
      assert.equal(after.revision, Number(before!.revision) + 1);
      assert.equal(after.token_digest, before!.token_digest);
      assert.equal(after.expires_at, before!.expires_at);
      assert.equal(await count("strategy_proposals", target.id), 1);
      const resolved = await resolve(target.token);
      assert.equal((resolved as { status?: string } | null)?.status, "closed");
      // The owner's command at the old revision now conflicts.
      assert.equal(
        await refusal(
          as(requester, (tx) =>
            runStrategyCommand(
              tx,
              requester,
              {
                generation,
                commandId: v7(),
                operation: {
                  kind: "close",
                  requestId: target.id,
                  expectedRevision: Number(before!.revision),
                },
              },
              ring,
            ),
          ),
        ),
        "revision-conflict",
      );
      // A new contribution is refused.
      assert.notEqual(await refusal(propose(target)), "(succeeded)");
      assert.equal(
        await takedownStrategyRequest(owner.db, target.id, "close"),
        "already-closed",
      );
      assert.equal((await requestRow(target.id))!.revision, after.revision);
    },
  );

  await t.test(
    "delete: removes the request and its rows, writes the tombstone, idempotent",
    async () => {
      const target = await makeRequest(requester);
      const proposal = await propose(target);
      const handle = (
        await as(requester, (tx) =>
          strategyRequestProposals(tx, requester, target.id, "all"),
        )
      ).proposals.find((p) => p.proposalId === proposal)!.handle;
      await review(requester, {
        kind: "block",
        requestId: target.id,
        handle,
        expectedRevision: Number((await requestRow(target.id))!.revision),
      });
      assert.equal(await count("strategy_request_blocks", target.id), 1);
      assert.equal(
        await takedownStrategyRequest(owner.db, target.id, "delete"),
        "deleted",
      );
      assert.equal(await requestRow(target.id), undefined);
      for (const table of [
        "strategy_proposals",
        "strategy_request_contributors",
        "strategy_request_blocks",
      ])
        assert.equal(await count(table, target.id), 0, table);
      assert.ok(await tombstoned(target.id));
      assert.equal(await resolve(target.token), null);
      assert.equal(
        await takedownStrategyRequest(owner.db, target.id, "delete"),
        "already-deleted",
      );
      assert.equal(
        await takedownStrategyRequest(owner.db, target.id, "close"),
        "already-deleted",
      );
      // The id can never be created again (the tombstone holds).
      await maintain(
        sql`delete from edenforge.strategy_write_budget where owner_id=${requester}`,
      );
      const preview = await as(requester, (tx) =>
        previewStrategySnapshot(
          tx,
          requester,
          {
            kind: "create",
            requestId: target.id,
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
      ).catch((error: unknown) => codeOf(error));
      // Either the preview already refuses the deleted id, or the create does.
      if (typeof preview === "string") assert.equal(preview, "request-exists");
      else
        assert.equal(
          await refusal(
            as(requester, (tx) =>
              runStrategyCommand(
                tx,
                requester,
                {
                  generation,
                  commandId: v7(),
                  operation: {
                    kind: "create",
                    requestId: target.id,
                    metadata: { title: "Again", description: "Synthetic." },
                    disclosure: preview.disclosure,
                    snapshot: preview.snapshot,
                    expiresAt: preview.expiresAt,
                    review: preview.review,
                    linkNamespace: randomUUID(),
                  },
                },
                ring,
              ),
            ),
          ),
          "request-exists",
        );
    },
  );

  // ------------------------------------------------------------ P10-A R1 additions
  const command = (
    account: string,
    operation: Parameters<typeof runStrategyCommand>[2]["operation"],
  ) =>
    as(account, (tx) =>
      runStrategyCommand(
        tx,
        account,
        { generation, commandId: v7(), operation },
        ring,
      ),
    );

  await t.test("close stays reversible by the requester", async () => {
    const target = await makeRequest(requester);
    assert.equal(
      await takedownStrategyRequest(owner.db, target.id, "close"),
      "closed",
    );
    const closed = (await requestRow(target.id))!;
    await command(requester, {
      kind: "reopen",
      requestId: target.id,
      expectedRevision: Number(closed.revision),
    });
    const reopened = (await requestRow(target.id))!;
    assert.equal(reopened.status, "open");
    assert.equal(reopened.revision, Number(closed.revision) + 1);
  });

  await t.test(
    "delete leaves the requester's saved Cloud team untouched, and recovery carries the tombstone",
    async () => {
      const target = await makeRequest(requester);
      const proposalId = await propose(target);
      await as(requester, (tx) =>
        mutateTeams(tx, requester, {
          generation,
          commandId: v7(),
          operation: {
            kind: "import-proposal",
            requestId: target.id,
            proposalId,
            revision: 1,
          },
        }),
      );
      const library = async () =>
        await maintain(
          sql`select team_id, revision, origin, team from edenforge.teams where user_id=${requester} order by team_id`,
        );
      const before = await library();
      assert.ok(before.length >= 1);
      assert.equal(
        await takedownStrategyRequest(owner.db, target.id, "delete"),
        "deleted",
      );
      assert.deepEqual(
        await library(),
        before,
        "the saved team is the requester's own copy",
      );
      // The recovery backup set holds the deletions table, keyed by the same digest the inventory reads.
      assert.ok(
        (strategyBackupTables as readonly string[]).includes(
          "strategy_request_deletions",
        ),
      );
      const [row] = await maintain(
        sql`select request_digest from edenforge.strategy_request_deletions
          where request_digest=${hashRecoveryId(target.id)}`,
      );
      assert.equal(row?.request_digest, hashRecoveryId(target.id));
    },
  );

  /**
   * Deterministic interleaving: a held exclusive fence lock stops the takedown
   * and the competing command at their first lock; both are queued before it is
   * released. Whatever order they then take, the result is one of the two
   * serial orders, never a mixture.
   */
  async function raced<T>(
    first: () => Promise<T>,
    second: () => Promise<unknown>,
  ) {
    let a!: Promise<string>;
    let b!: Promise<string>;
    const gate = owner.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${teamFenceLock})`);
      const waiting = async () =>
        Number(
          (
            await maintain(
              sql`select count(*)::int as n from pg_locks where locktype='advisory' and not granted`,
            )
          )[0].n,
        );
      a = refusal(first());
      b = refusal(second());
      for (let i = 0; i < 200 && (await waiting()) < 2; i++)
        await new Promise((r) => setTimeout(r, 50));
      assert.ok((await waiting()) >= 2, "both are queued behind the gate");
    });
    await gate;
    return Promise.all([a, b]);
  }

  await t.test(
    "a takedown and a concurrent requester command serialize",
    async () => {
      const target = await makeRequest(requester);
      const start = Number((await requestRow(target.id))!.revision);
      const [takedown, owners] = await raced(
        () => takedownStrategyRequest(owner.db, target.id, "close"),
        () =>
          command(requester, {
            kind: "edit",
            requestId: target.id,
            expectedRevision: start,
            metadata: { title: "Edited", description: "Synthetic." },
          }),
      );
      const end = (await requestRow(target.id))!;
      assert.equal(takedown, "(succeeded)");
      assert.equal(end.status, "closed");
      if (owners === "(succeeded)") {
        // The edit ran first: the takedown closed the edited request.
        assert.equal(end.revision, start + 2);
      } else {
        // The takedown ran first: the edit's expected revision is behind.
        assert.equal(owners, "revision-conflict");
        assert.equal(end.revision, start + 1);
      }
    },
  );

  await t.test(
    "a delete and a concurrent contribution serialize; nothing is left behind",
    async () => {
      const target = await makeRequest(requester);
      await maintain(
        sql`delete from edenforge.strategy_write_budget where owner_id=${contributor}`,
      ).catch(() => undefined);
      const [takedown, submitted] = await raced(
        () => takedownStrategyRequest(owner.db, target.id, "delete"),
        () =>
          contribute(contributor, {
            kind: "submit",
            requestId: target.id,
            proposalId: v7(),
            token: target.token,
            expectedSnapshotVersion: 1,
            alias: "Alder",
            content: envelope(forms, "Racing the takedown."),
          }),
      );
      assert.equal(takedown, "(succeeded)");
      // The only two serial orders the contract allows: the submit ran first
      // (and the delete then removed it with everything else), or the delete ran
      // first and the submit found no request (`strategy_contributor_command`).
      assert.ok(
        ["(succeeded)", "request-unavailable"].includes(submitted),
        `the contribution ran before the delete or found no request (${submitted})`,
      );
      assert.equal(await requestRow(target.id), undefined);
      for (const table of [
        "strategy_proposals",
        "strategy_request_contributors",
        "strategy_request_blocks",
      ])
        assert.equal(await count(table, target.id), 0, table);
      assert.ok(await tombstoned(target.id));
    },
  );

  await t.test(
    "the command line: owner accepted, wrong host or database refused, bad input refused before connecting",
    async () => {
      const target = await makeRequest(requester);
      const cli = (...args: string[]) =>
        spawnSync(
          process.execPath,
          [
            "--conditions=react-server",
            "scripts/database.ts",
            "takedown-request",
            ...args,
          ],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              EDENFORGE_MIGRATION_DATABASE_URL: admin.href,
            },
          },
        );
      const host = admin.hostname;
      const database = admin.pathname.slice(1);
      for (const [args, label] of [
        [[target.id, "close", "elsewhere.neon.tech", database], "host"],
        [[target.id, "close", host, "edenforge_other"], "database"],
        [[target.id, "purge", host, database], "action"],
        [[target.id.toUpperCase(), "close", host, database], "id"],
      ] as const) {
        const run = cli(...args);
        assert.notEqual(run.status, 0, label);
        assert.doesNotMatch(run.stdout, /takedown: closed/, label);
      }
      assert.equal((await requestRow(target.id))!.status, "open");
      const ok = cli(target.id, "close", host, database);
      assert.equal(ok.status, 0, ok.stderr);
      assert.match(ok.stdout, /Strategy Request takedown: closed\./);
      assert.doesNotMatch(ok.stdout + ok.stderr, /postgres(ql)?:\/\//);
      assert.equal((await requestRow(target.id))!.status, "closed");
    },
  );

  await t.test("touches nothing else", async () => {
    assert.deepEqual(await requestRow(kept.id), keptBefore);
    assert.equal(await count("strategy_proposals", kept.id), 1);
    const resolved = await resolve(kept.token);
    assert.equal((resolved as { status?: string } | null)?.status, "open");
  });

  await t.test("refusals: unknown id, runtime role", async () => {
    assert.equal(
      await refusal(takedownStrategyRequest(owner.db, v7(), "delete")),
      "request-not-found",
    );
    assert.equal(
      await refusal(takedownStrategyRequest(runtime.db, kept.id, "delete")),
      "takedown-unavailable",
    );
    assert.ok(await requestRow(kept.id));
  });

  await t.test(
    "a restore-blocked, then a fenced installation refuses (fencing last: it is one-way)",
    async () => {
      await maintain(
        sql`update edenforge.cloud_team_control set state='restore-blocked'`,
      );
      assert.equal(
        await refusal(takedownStrategyRequest(owner.db, kept.id, "delete")),
        "takedown-unavailable",
      );
      await maintain(
        sql`update edenforge.cloud_team_control set state='ready'`,
      );
      await maintain(
        sql`update edenforge.cloud_team_control set state='fenced'`,
      );
      assert.equal(
        await refusal(takedownStrategyRequest(owner.db, kept.id, "close")),
        "takedown-unavailable",
      );
      assert.deepEqual(await requestRow(kept.id), keptBefore);
    },
  );
});
