/**
 * P10-B F-P10B-02 and B7: Strategy Requests with a complete, a rotated, a
 * partial, an absent and an invalid EDENFORGE_TEAM_SHARE_KEYRING, on a real
 * database.
 *
 * The capability gate must run before any key material is read, so a missing
 * or invalid keyring never masks "strategy-requests-unavailable" on S3 or on an
 * unactivated S4. Existing links keep resolving through their stored digests,
 * a removed key version refuses re-copy, Replace works with a valid current
 * key, and every operation that needs key material is refused, not failed,
 * when there is no valid current key. Operations that need no key material
 * keep working.
 *
 * Same disposable QA provisioning and attestation as the P4/P9b rehearsals
 * (scripts/disposable-qa); it refuses any other target. Run with the P4
 * harness's variables:
 *   pnpm test:strategy-keyring
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyDisposableQaTarget } from "../scripts/disposable-qa/attest.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../src/server/db/collection.ts";
import {
  previewStrategySnapshot,
  resolveStrategyRequest,
  runStrategyCommand,
  strategyCode,
  strategyRequestDetail,
  strategyRequestLink,
} from "../src/server/strategy-requests/service.ts";
import { readRequestToken } from "../src/features/strategy-requests/api.ts";

const key = () => randomBytes(32).toString("base64url");
const k1 = key();
const k2 = key();
const complete = JSON.stringify({ current: 1, keys: { 1: k1 } });
const rotated = JSON.stringify({ current: 2, keys: { 1: k1, 2: k2 } });
const historicalRemoved = JSON.stringify({ current: 2, keys: { 2: k2 } });
const invalid = "not-a-keyring";
const origin = "https://edenforge.example";

function v7(offsetMs = 0) {
  const stamp = (Date.now() + offsetMs).toString(16).padStart(12, "0");
  return (
    stamp.slice(0, 8) + "-" + stamp.slice(8) + "-7" + randomUUID().slice(15)
  );
}
/** The code the HTTP layer would answer with, or the raw message when it maps to none (a 500). */
const codeOf = (error: unknown): string => {
  const mapped = strategyCode(error);
  if (mapped) return `${mapped[0]}:${mapped[1]}`;
  return `unmapped:${error instanceof Error ? error.message : String(error)}`;
};
const outcome = (work: Promise<unknown>) =>
  work.then(
    () => "ok",
    (error: unknown) => codeOf(error),
  );
/** Runs `work` with the keyring variable set to `value`, or absent for undefined. */
async function withKeyring<T>(
  value: string | undefined,
  work: () => Promise<T>,
) {
  const before = process.env.EDENFORGE_TEAM_SHARE_KEYRING;
  if (value === undefined) delete process.env.EDENFORGE_TEAM_SHARE_KEYRING;
  else process.env.EDENFORGE_TEAM_SHARE_KEYRING = value;
  try {
    return await work();
  } finally {
    if (before === undefined) delete process.env.EDENFORGE_TEAM_SHARE_KEYRING;
    else process.env.EDENFORGE_TEAM_SHARE_KEYRING = before;
  }
}

test("Strategy Requests keyring handling on disposable databases", async (t) => {
  const ownerUrl = new URL(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "about:blank",
  );
  const runtimeUrl = new URL(
    process.env.EDENFORGE_TEST_DATABASE_URL ?? "about:blank",
  );
  await verifyDisposableQaTarget(process.env, "strategy-p4");
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), ownerUrl.hostname);
  assert.equal(ownerUrl.pathname, "/edenforge_test");
  process.env.EDENFORGE_STRATEGY_REQUESTS_DEVELOPMENT = "1";

  const root = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  const suffix = randomBytes(5).toString("hex");
  const journal = JSON.parse(
    readFileSync("drizzle/meta/_journal.json", "utf8"),
  ) as { entries: { idx: number; tag: string }[] };
  const opened: { close: () => Promise<void> }[] = [];
  const made: string[] = [];
  t.after(async () => {
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = ownerUrl.href;
    process.env.EDENFORGE_TEST_DATABASE_URL = runtimeUrl.href;
    await Promise.all(opened.map((db) => db.close()));
    for (const name of made) {
      await root.db
        .execute(
          sql`select pg_terminate_backend(pid,5000) from pg_stat_activity where datname=${name}`,
        )
        .catch(() => undefined);
      await root.db.execute(
        sql`drop database if exists ${sql.identifier(name)}`,
      );
    }
    await root.close();
  });

  /** A new database at the given journal prefix; activated when asked. */
  async function database(label: string, lastIdx: number, activate: boolean) {
    const name = `edenforge_keyring_${label}_${suffix}`;
    await root.db.execute(sql`create database ${sql.identifier(name)}`);
    made.push(name);
    const admin = new URL(ownerUrl);
    const player = new URL(runtimeUrl);
    admin.pathname = player.pathname = "/" + name;
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL = admin.href;
    process.env.EDENFORGE_TEST_DATABASE_URL = player.href;
    const owner = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 2);
    const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 4);
    opened.push(owner, runtime);
    const folder = join(tmpdir(), `edenforge-keyring-${label}-${suffix}`);
    mkdirSync(join(folder, "meta"), { recursive: true });
    const entries = journal.entries.filter((entry) => entry.idx <= lastIdx);
    writeFileSync(
      join(folder, "meta", "_journal.json"),
      JSON.stringify({ ...journal, entries }),
    );
    for (const entry of entries)
      copyFileSync(
        join("drizzle", entry.tag + ".sql"),
        join(folder, entry.tag + ".sql"),
      );
    await migrate(owner.db, {
      migrationsFolder: folder,
      migrationsSchema: "edenforge_migrations",
    });
    await seedCatalog(owner.db);
    const procedure =
      lastIdx <= 12 ? "team-sharing-v3" : "strategy-requests-v4";
    const maintain = (statement: ReturnType<typeof sql>) =>
      owner.db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability',${procedure},true)`,
        );
        return (await tx.execute(statement)).rows;
      });
    await maintain(
      sql`update edenforge.cloud_team_control set state='ready' where state='disabled'`,
    );
    if (activate)
      await maintain(
        sql`update edenforge.cloud_team_control_backing
          set strategy_lineage_id=source_id, strategy_requests_activated_at=statement_timestamp(),
            strategy_activation_generation=generation,
            strategy_activation_release=${"c".repeat(40)} where singleton`,
      );
    const generation = String(
      (
        await owner.db.execute(
          sql`select generation from edenforge.cloud_team_control_backing`,
        )
      ).rows[0].generation,
    );
    const as = <T>(
      account: string,
      work: (tx: CollectionTransaction) => Promise<T>,
    ) =>
      withCollectionSession(
        async () => ({ user: { id: account } }),
        work,
        runtime.db,
      );
    return { owner, runtime, maintain, generation, as };
  }

  const s3 = await database("s3", 12, false);
  const s4 = await database("s4", Number.MAX_SAFE_INTEGER, false);
  const s4a = await database("s4a", Number.MAX_SAFE_INTEGER, true);
  const forms = (
    await s4a.owner.db.execute(
      sql`select id from edenforge.character_forms order by id limit 3`,
    )
  ).rows.map((row) => String(row.id));
  const requester = "keyring-requester-" + suffix;
  const stranger = "keyring-stranger-" + suffix;
  const visitor = "keyring-visitor-" + suffix;
  const db = s4a;

  // Every call below omits the ring argument, as the routes do, so the keyring
  // comes from the environment exactly as it does in a deployment.
  const preview = (account: string, requestId: string) =>
    db.as(account, (tx) =>
      previewStrategySnapshot(tx, account, {
        kind: "create",
        requestId,
        source: "guest-published",
        disclosure: { stellar: true, rarity: true, points: false },
        expiresInDays: 7,
        collection: {
          forms: Object.fromEntries(
            forms.map((form) => [form, { owned: true, stellar: false }]),
          ),
          points: {},
        },
      }),
    );
  const command = (
    account: string,
    operation: Parameters<typeof runStrategyCommand>[2]["operation"],
    commandId = v7(),
  ) =>
    db.as(account, (tx) =>
      runStrategyCommand(tx, account, {
        generation: db.generation,
        commandId,
        operation,
      }),
    );
  const link = (account: string, requestId: string) =>
    db.as(account, (tx) => strategyRequestLink(tx, account, requestId, origin));
  const detail = (account: string, requestId: string) =>
    db.as(account, (tx) => strategyRequestDetail(tx, account, requestId));
  const resolve = (token: string) =>
    db.as(visitor, (tx) => resolveStrategyRequest(tx, token));
  const tokenOf = (url: string) => readRequestToken(new URL(url).hash)!;
  async function create(title: string) {
    const requestId = v7();
    await db.maintain(
      sql`delete from edenforge.strategy_write_budget where owner_id=${requester} and kind='request'`,
    );
    const reviewed = await preview(requester, requestId);
    const commandId = v7();
    const operation = {
      kind: "create" as const,
      requestId,
      metadata: { title, description: "Synthetic keyring request." },
      disclosure: reviewed.disclosure,
      snapshot: reviewed.snapshot,
      expiresAt: reviewed.expiresAt,
      review: reviewed.review,
      linkNamespace: randomUUID(),
    };
    const result = await command(requester, operation, commandId);
    const url = (await link(requester, requestId)).url;
    return { requestId, operation, commandId, result, token: tokenOf(url) };
  }

  await t.test("1. complete keyring: create, link, detail and resolve", () =>
    withKeyring(complete, async () => {
      const made = await create("Complete keyring");
      assert.equal(
        (await detail(requester, made.requestId)).keyVersionAvailable,
        true,
      );
      assert.equal(
        ((await resolve(made.token)) as { title?: string } | null)?.title,
        "Complete keyring",
      );
    }),
  );

  // Requests made under key version 1, used by the rotation steps below.
  const kept = await withKeyring(complete, () => create("Kept under key 1"));
  const replaced = await withKeyring(complete, () => create("Replaced later"));

  await t.test(
    "2. rotation with the old key retained: old links re-copy and resolve, new requests use key 2",
    () =>
      withKeyring(rotated, async () => {
        assert.equal(
          tokenOf((await link(requester, kept.requestId)).url),
          kept.token,
        );
        assert.equal(
          (await detail(requester, kept.requestId)).keyVersionAvailable,
          true,
        );
        assert.ok(await resolve(kept.token));
        const fresh = await create("Made under key 2");
        const row = (
          await db.maintain(
            sql`select key_version from edenforge.strategy_requests where id=${fresh.requestId}::uuid`,
          )
        )[0];
        assert.equal(Number(row.key_version), 2);
        assert.ok(await resolve(fresh.token));
      }),
  );

  await t.test(
    "3. historical key removed: links resolve, re-copy refused, Replace works with the current key",
    () =>
      withKeyring(historicalRemoved, async () => {
        assert.ok(
          await resolve(kept.token),
          "the stored digest still resolves",
        );
        assert.equal(
          (await detail(requester, kept.requestId)).keyVersionAvailable,
          false,
        );
        assert.equal(
          await outcome(link(requester, kept.requestId)),
          "link-unavailable:409",
        );
        const before = Number(replaced.result.revision);
        const swapped = await command(requester, {
          kind: "replace",
          requestId: replaced.requestId,
          expectedRevision: before,
          expectedLinkGeneration: 1,
        });
        assert.equal(swapped.linkGeneration, 2);
        const url = (await link(requester, replaced.requestId)).url;
        assert.ok(await resolve(tokenOf(url)), "the replaced link resolves");
        assert.equal(
          await resolve(replaced.token),
          null,
          "the old link is gone",
        );
      }),
  );

  for (const [label, value] of [
    ["absent", undefined],
    ["invalid", invalid],
  ] as const)
    await t.test(
      `4. keyring ${label}: key operations refused as unavailable, the rest keeps working`,
      () =>
        withKeyring(value, async () => {
          const unavailable = "strategy-requests-unavailable:503";
          // Reads and public resolution need no key material.
          const read = await detail(requester, kept.requestId);
          assert.equal(read.keyVersionAvailable, false);
          assert.ok(await resolve(kept.token));
          // Operations that derive or verify key material are refused.
          assert.equal(
            await outcome(link(requester, kept.requestId)),
            unavailable,
          );
          assert.equal(await outcome(preview(requester, v7())), unavailable);
          assert.equal(
            await outcome(
              command(requester, {
                kind: "replace",
                requestId: kept.requestId,
                expectedRevision: Number(read.revision),
                expectedLinkGeneration: 1,
              }),
            ),
            unavailable,
          );
          assert.equal(
            await outcome(
              command(requester, { ...kept.operation, requestId: v7() }),
            ),
            unavailable,
          );
          // Unknown and foreign requests stay indistinguishable from each other.
          assert.equal(
            await outcome(link(requester, v7())),
            "request-unavailable:404",
          );
          assert.equal(
            await outcome(link(stranger, kept.requestId)),
            "request-unavailable:404",
          );
          // Commands that need no key material still run.
          const edited = await command(requester, {
            kind: "edit",
            requestId: kept.requestId,
            expectedRevision: Number(read.revision),
            metadata: {
              title: `Edited without keyring (${label})`,
              description: "Synthetic.",
            },
          });
          assert.equal(edited.revision, Number(read.revision) + 1);
          // Nothing was written by the refused operations.
          const row = (
            await db.maintain(
              sql`select key_version, link_generation from edenforge.strategy_requests where id=${kept.requestId}::uuid`,
            )
          )[0];
          assert.equal(Number(row.key_version), 1);
          assert.equal(Number(row.link_generation), 1);
        }),
    );

  await t.test(
    "5. a create that committed replays its original result once a valid keyring is back",
    async () => {
      const made = await withKeyring(complete, () => create("Replay"));
      // The same command id while the keyring is gone: refused, not re-executed.
      assert.equal(
        await withKeyring(undefined, () =>
          outcome(command(requester, made.operation, made.commandId)),
        ),
        "strategy-requests-unavailable:503",
      );
      const replay = await withKeyring(complete, () =>
        command(requester, made.operation, made.commandId),
      );
      assert.deepEqual(replay, made.result);
    },
  );

  for (const [label, target] of [
    ["S3", s3],
    ["unactivated S4", s4],
  ] as const)
    for (const [keyringLabel, value] of [
      ["absent", undefined],
      ["invalid", invalid],
      ["complete", complete],
    ] as const)
      await t.test(
        `6. ${label} with the keyring ${keyringLabel}: every operation answers strategy-requests-unavailable`,
        () =>
          withKeyring(value, async () => {
            const account = `keyring-${label.replace(/\W/g, "")}-${suffix}`;
            const requestId = v7();
            const unavailable = "strategy-requests-unavailable:503";
            const on = <T>(work: (tx: CollectionTransaction) => Promise<T>) =>
              outcome(target.as(account, work));
            assert.equal(
              await on((tx) =>
                strategyRequestLink(tx, account, requestId, origin),
              ),
              unavailable,
            );
            assert.equal(
              await on((tx) => strategyRequestDetail(tx, account, requestId)),
              unavailable,
            );
            assert.equal(
              await on((tx) =>
                previewStrategySnapshot(tx, account, {
                  kind: "create",
                  requestId,
                  source: "guest-published",
                  disclosure: { stellar: true, rarity: true, points: false },
                  expiresInDays: 7,
                  collection: { forms: {}, points: {} },
                }),
              ),
              unavailable,
            );
            assert.equal(
              await on((tx) =>
                runStrategyCommand(tx, account, {
                  generation: target.generation,
                  commandId: v7(),
                  operation: { kind: "close", requestId, expectedRevision: 1 },
                }),
              ),
              unavailable,
            );
          }),
      );
});
