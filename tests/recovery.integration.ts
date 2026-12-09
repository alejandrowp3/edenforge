import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { openDatabase } from "../src/server/db/connection.ts";
import {
  withCollectionSession,
  writeProgress,
} from "../src/server/db/collection.ts";
import {
  backupDatabase,
  exportLedger,
  openBackup,
  recoveryTables,
  restoreDatabase,
  sealBackup,
  sealLedger,
  validateLedger,
  type Ledger,
} from "../src/server/db/recovery.ts";
import { manageShare } from "../src/server/db/shares.ts";

const key = randomBytes(32);
const digest = (id: string) => createHash("sha256").update(id).digest("hex");
const ledgerAt = (
  createdAt: string,
  partial: Partial<Ledger> = {},
): Ledger => ({
  v: 1,
  createdAt,
  deleted: [],
  active: [],
  ...partial,
});

test("recovery ledger validation rejects forged, malformed, stale and future ledgers", () => {
  const backupAt = "2026-12-04T10:00:00.000Z";
  const good = sealLedger(ledgerAt("2026-12-04T11:00:00.000Z"), key);
  assert.ok(
    validateLedger(good, key, backupAt, Date.parse("2026-12-04T12:00:00Z")),
  );
  const now = Date.parse("2026-12-04T12:00:00Z");
  assert.throws(
    () => validateLedger(good, randomBytes(32), backupAt, now),
    /signature/,
  );
  assert.throws(
    () =>
      validateLedger(
        good.replace('"deleted":[]', '"deleted":["' + "a".repeat(64) + '"]'),
        key,
        backupAt,
        now,
      ),
    /signature/,
  );
  assert.throws(() => validateLedger("{", key, backupAt, now), /JSON/);
  assert.throws(
    () => validateLedger(JSON.stringify({ v: 1 }), key, backupAt, now),
    /malformed/,
  );
  assert.throws(
    () =>
      validateLedger(
        sealLedger(ledgerAt("2026-12-04T09:00:00.000Z"), key),
        key,
        backupAt,
        now,
      ),
    /older than the backup/,
  );
  assert.throws(
    () =>
      validateLedger(
        sealLedger(ledgerAt("2026-12-05T12:00:00.000Z"), key),
        key,
        backupAt,
        now,
      ),
    /future/,
  );
});

test("backups are authenticated: a wrong key or a flipped byte is rejected", () => {
  const sealed = sealBackup(
    {
      createdAt: new Date().toISOString(),
      dump: Object.fromEntries(recoveryTables.map((t) => [t, []])),
    },
    key,
  );
  assert.ok(openBackup(sealed, key));
  assert.throws(() => openBackup(sealed, randomBytes(32)));
  const file = JSON.parse(sealed);
  const data = Buffer.from(file.data, "base64");
  data[0] ^= 1;
  assert.throws(() =>
    openBackup(JSON.stringify({ ...file, data: data.toString("base64") }), key),
  );
});

// Database scenarios need a disposable, migrated and seeded database. Never point this at
// production: it empties every player table.
const target = process.env.EDENFORGE_RECOVERY_TEST_DATABASE_URL;
const confirmed = process.env.EDENFORGE_RECOVERY_TEST_CONFIRM === "disposable";
test(
  "recovery restores atomically, fails closed and never resurrects",
  { skip: !target || !confirmed },
  async (t) => {
    process.env.EDENFORGE_MIGRATION_DATABASE_URL = target;
    process.env.NEON_AUTH_COOKIE_SECRET ??= "recovery-test-signing-secret";
    const { db, close } = openDatabase("EDENFORGE_MIGRATION_DATABASE_URL");
    t.after(close);
    // This is the historical v1 test, never a current-schema recovery tool.
    const endpoint = new URL(target!);
    assert.equal(
      endpoint.hostname.split(".")[0],
      process.env.EDENFORGE_P2_DISPOSABLE_COMPUTE ?? "ep-round-water-bbcg0p0g",
    );
    assert.match(endpoint.pathname, /^\/edenforge_historical_[a-f0-9]+$/);
    const journal = await db.execute(
      sql`select count(*)::int as n from edenforge_migrations.__drizzle_migrations`,
    );
    assert.equal(
      Number(journal.rows[0].n),
      5,
      "v1 recovery requires migrations through 0004",
    );
    const relation = await db.execute(
      sql`select relkind from pg_class where oid = 'edenforge.deleted_accounts'::regclass`,
    );
    assert.equal(
      relation.rows[0].relkind,
      "r",
      "v1 requires the historical deletion table",
    );
    const empty = () =>
      db.execute(
        sql`truncate edenforge.collection_forms, edenforge.identity_progress, edenforge.collection_revisions, edenforge.collection_shares, edenforge.deleted_accounts`,
      );
    const counts = async () =>
      Object.fromEntries(
        await Promise.all(
          recoveryTables.map(async (table) => [
            table,
            Number(
              (
                await db.execute(
                  sql`select count(*) n from ${sql.raw(`edenforge.${table}`)}`,
                )
              ).rows[0].n,
            ),
          ]),
        ),
      );
    const session = <T>(
      id: string,
      work: Parameters<typeof withCollectionSession<T>>[1],
    ) => withCollectionSession(async () => ({ user: { id } }), work, db);
    async function seed(id: string) {
      await session(id, (tx, user) =>
        writeProgress(tx, user, {
          forms: { aldo: { owned: true, rarity: 4 } },
          points: {},
        }),
      );
      return session(id, async (tx, user) => {
        await tx.execute(
          sql`insert into edenforge.collection_revisions (user_id) values (${user}) on conflict do nothing`,
        );
        const [row] = (
          await tx.execute(
            sql`select revision from edenforge.collection_revisions where user_id = ${user}`,
          )
        ).rows;
        const privacy = { stellar: true, rarity: true, points: true };
        const revision = Number(row.revision);
        const preview = await manageShare(
          tx,
          user,
          { action: "preview", revision, privacy },
          "http://localhost:3000",
        );
        const created = await manageShare(
          tx,
          user,
          {
            action: "create",
            revision,
            privacy,
            expiration: "never",
            review: (preview.body as { review: string }).review,
          },
          "http://localhost:3000",
        );
        return (created.body as { id: string }).id;
      });
    }

    await empty();
    const doomed = `recovery-${randomUUID()}`;
    const kept = `recovery-${randomUUID()}`;
    const pruned = `recovery-${randomUUID()}`;
    const keptLink = await seed(kept);
    await seed(doomed);
    const prunedLink = await seed(pruned);

    // The backup runs in one read-only repeatable-read transaction.
    let isolation: unknown;
    const spy = {
      ...db,
      transaction: (fn: never, config: unknown) => (
        (isolation = config),
        (db.transaction as unknown as (f: unknown, c: unknown) => unknown)(
          fn,
          config,
        )
      ),
    } as typeof db;
    const backup = await backupDatabase(spy);
    assert.deepEqual(isolation, {
      isolationLevel: "repeatable read",
      accessMode: "read only",
    });
    const before = await counts();
    assert.ok(before.collection_shares >= 3);

    // Live state moves on: one account is deleted, one link is revoked and then pruned.
    const live = await exportLedger(db);
    const ledger: Ledger = {
      ...live,
      createdAt: new Date(Date.parse(backup.createdAt) + 1000).toISOString(),
      deleted: [digest(doomed)],
      active: live.active.filter((id) => id !== prunedLink),
    };

    // Refuses non-empty targets.
    await assert.rejects(restoreDatabase(db, backup.dump, ledger), /non-empty/);

    // A failure after replay rolls everything back to empty.
    await empty();
    await assert.rejects(
      restoreDatabase(db, backup.dump, ledger, {
        afterReplay: () => {
          throw new Error("injected failure");
        },
      }),
      /injected failure/,
    );
    assert.deepEqual(
      Object.values(await counts()),
      [0, 0, 0, 0, 0],
      "A failed restore left data behind.",
    );

    // A successful restore applies the ledger inside the same transaction.
    const result = await restoreDatabase(db, backup.dump, ledger);
    assert.equal(result.accountsPurged, 1);
    const rows = async (id: string) =>
      Number(
        (
          await db.execute(
            sql`select (select count(*) from edenforge.collection_revisions where user_id = ${id}) + (select count(*) from edenforge.collection_forms where user_id = ${id}) as n`,
          )
        ).rows[0].n,
      );
    assert.equal(await rows(doomed), 0, "A deleted account was resurrected.");
    assert.ok((await rows(kept)) > 0);
    const state = async (id: string) =>
      (
        await db.execute(
          sql`select revoked_at is null as active from edenforge.collection_shares where id = ${id}`,
        )
      ).rows[0]?.active;
    assert.equal(await state(prunedLink), false, "A pruned link came back.");
    assert.equal(await state(keptLink), true);
    assert.equal(
      Number(
        (
          await db.execute(
            sql`select count(*) n from edenforge.deleted_accounts where account_digest = ${digest(doomed)}`,
          )
        ).rows[0].n,
      ),
      1,
    );
    await empty();
  },
);
