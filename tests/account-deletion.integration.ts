import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import {
  AccountDeletedError,
  purgeAccount,
} from "../src/server/db/account-lifecycle.ts";
import {
  withCollectionSession,
  writeProgress,
} from "../src/server/db/collection.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { manageShare } from "../src/server/db/shares.ts";

// Synthetic account IDs only; no Auth identities are created or needed.
test("account deletion fences concurrent collection writes and share creation", async (t) => {
  for (const name of [
    "EDENFORGE_TEST_DATABASE_URL",
    "EDENFORGE_TEST_MIGRATION_DATABASE_URL",
  ])
    assert.equal(
      new URL(process.env[name] ?? "about:blank").pathname,
      "/edenforge_test",
    );
  process.env.NEON_AUTH_COOKIE_SECRET ??= "test-only-review-signing-secret";
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL", 8);
  const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  t.after(async () => {
    await Promise.all([runtime.close(), admin.close()]);
  });
  const privacy = { stellar: true, rarity: true, points: true };
  const origin = "http://localhost:3000";

  for (let round = 0; round < 4; round++) {
    const victim = `fence-${randomUUID()}`;
    const bystander = `fence-${randomUUID()}`;
    const session = <T>(
      id: string,
      work: Parameters<typeof withCollectionSession<T>>[1],
    ) =>
      withCollectionSession(async () => ({ user: { id } }), work, runtime.db);
    const write = (id: string, rarity: number) =>
      session(id, (tx, user) =>
        writeProgress(tx, user, {
          forms: { aldo: { owned: true, rarity } },
          points: {},
        }),
      );
    const share = (id: string) =>
      session(id, async (tx, user) => {
        const [row] = (
          await tx.execute(sql`insert into edenforge.collection_revisions (user_id)
            values (${user}) on conflict do nothing returning revision`)
        ).rows;
        const [current] = (
          await tx.execute(
            sql`select revision from edenforge.collection_revisions where user_id = ${user}`,
          )
        ).rows;
        const revision = Number((row ?? current).revision);
        const preview = await manageShare(
          tx,
          user,
          { action: "preview", revision, privacy },
          origin,
        );
        const review = (preview.body as { review: string }).review;
        return manageShare(
          tx,
          user,
          { action: "create", revision, privacy, expiration: "never", review },
          origin,
        );
      });

    await write(victim, 3);
    await write(bystander, 4);
    await share(bystander);
    const racers = Array.from({ length: 12 }, (_, i) =>
      i % 2 ? write(victim, 2 + (i % 4)) : share(victim),
    );
    // Start the purge while the racers are in flight.
    const purge = purgeAccount(admin.db, victim);
    const settled = await Promise.allSettled([...racers, purge]);
    for (const result of settled)
      if (result.status === "rejected")
        assert.ok(
          result.reason instanceof AccountDeletedError,
          `Unexpected failure: ${String(result.reason)}`,
        );
    assert.equal(
      settled.at(-1)?.status,
      "fulfilled",
      "Purge did not complete.",
    );

    const count = async (id: string) =>
      Number(
        (
          await admin.db.execute(sql`select
            (select count(*) from edenforge.collection_forms where user_id = ${id})
          + (select count(*) from edenforge.identity_progress where user_id = ${id})
          + (select count(*) from edenforge.collection_revisions where user_id = ${id})
          + (select count(*) from edenforge.collection_shares where user_id = ${id}) as n`)
        ).rows[0].n,
      );
    assert.equal(
      await count(victim),
      0,
      "A racing request outlived the purge.",
    );
    await assert.rejects(write(victim, 5), AccountDeletedError);
    await assert.rejects(share(victim), AccountDeletedError);
    assert.equal(await count(victim), 0);
    assert.ok((await count(bystander)) > 0, "Bystander data was affected.");
    await purgeAccount(admin.db, victim); // repeat is safe
    await purgeAccount(admin.db, bystander);
  }
});
