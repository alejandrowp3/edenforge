import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { seedCatalog } from "../src/server/db/catalog.ts";
import {
  withCollectionSession,
  writeProgress,
} from "../src/server/db/collection.ts";
import { bridgeRuntime } from "../src/server/db/capability.ts";
import { openDatabase } from "../src/server/db/connection.ts";
import { collectionForms, identityProgress } from "../src/server/db/schema.ts";
import type { Collection } from "../src/features/collection/model.ts";

function pgCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  return "code" in error && typeof error.code === "string"
    ? error.code
    : pgCode(error.cause);
}

function testEndpoint() {
  const runtimeUrl = URL.parse(process.env.EDENFORGE_TEST_DATABASE_URL ?? "");
  const migrationUrl = URL.parse(
    process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL ?? "",
  );
  if (
    runtimeUrl?.pathname !== "/edenforge_test" ||
    migrationUrl?.pathname !== "/edenforge_test" ||
    runtimeUrl.hostname.replace("-pooler.", ".") !== migrationUrl.hostname
  ) {
    throw new Error(
      "Configure both test URLs for edenforge_test on the same development endpoint.",
    );
  }
}

test("Neon development database enforces collection isolation and atomic writes", async (t) => {
  // Tests can only target the dedicated test database on one Neon development endpoint.
  testEndpoint();

  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL");
  const parallel = openDatabase("EDENFORGE_TEST_DATABASE_URL");
  const migration = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  t.after(async () => {
    await Promise.all([runtime.close(), parallel.close(), migration.close()]);
  });

  const first = performance.now();
  await runtime.db.execute(sql`select 1`);
  t.diagnostic(
    `First pooled query: ${(performance.now() - first).toFixed(0)} ms`,
  );

  const samples = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    await runtime.db.execute(sql`select 1`);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  t.diagnostic(`Warm pooled query median: ${samples[2].toFixed(0)} ms`);

  await migrate(migration.db, {
    migrationsFolder: "drizzle",
    migrationsSchema: "edenforge_migrations",
  });
  const seeded = await seedCatalog(migration.db);
  const repeated = await seedCatalog(migration.db);
  assert.ok(seeded.forms > 0);
  assert.deepEqual(repeated.changed, { forms: 0, identities: 0 });
  t.diagnostic(
    `Catalog: ${seeded.forms} forms, ${seeded.identities} identities; second seed changed no rows`,
  );

  const [role] = (
    await runtime.db.execute(sql`
    select current_user as name, r.rolsuper as superuser, r.rolbypassrls as bypass,
      not exists (select 1 from pg_auth_members where member = r.oid) as no_memberships,
      (select count(*) = 3 from pg_class c join pg_namespace n on c.relnamespace = n.oid
       where n.nspname = 'edenforge' and c.relname in ('collection_forms', 'identity_progress', 'collection_revisions')
         and c.relrowsecurity and c.relforcerowsecurity and c.relowner <> r.oid) as protected
    from pg_roles r where r.rolname = current_user
  `)
  ).rows;
  assert.deepEqual(role, {
    name: "edenforge_runtime",
    superuser: false,
    bypass: false,
    no_memberships: true,
    protected: true,
  });

  const userA = randomUUID();
  const userB = randomUUID();
  // Stand-ins for a verified server session. They exist only inside this test process.
  const asUser = (id: string) => async () => ({ user: { id } });
  const queryForms = (db: typeof runtime.db) =>
    db.select().from(collectionForms);
  const read = (id: string) =>
    withCollectionSession(
      asUser(id),
      async (tx) => ({
        forms: await tx.select().from(collectionForms),
        points: await tx.select().from(identityProgress),
      }),
      runtime.db,
    );
  const write = (id: string, patch: Collection, db = runtime.db) =>
    withCollectionSession(
      asUser(id),
      (tx, account) => writeProgress(tx, account, patch),
      db,
    );

  await assert.rejects(
    withCollectionSession(
      async () => null,
      async () => assert.fail("Guest reached SQL"),
      runtime.db,
    ),
    /Authentication required/,
  );
  await assert.rejects(
    runtime.db.transaction(async (tx) => {
      // Negotiate the bridge as a guest so this assertion reaches RLS on S4.
      await tx.execute(bridgeRuntime);
      return tx
        .insert(collectionForms)
        .values({ userId: userA, formId: "aldo", owned: true });
    }),
    (error) => pgCode(error) === "42501",
  );

  await write(userA, {
    forms: { aldo: { owned: true, rarity: 5, stellar: true } },
    points: {},
  });
  assert.equal((await read(userA)).forms[0].owned, true);
  const patch = {
    forms: {
      aldo: { owned: false },
      "unknown-form": { owned: true, stellar: false },
    },
    points: { aldo: 82, "unknown-identity": 255 },
  };
  await write(userA, patch);
  const beforeRetry = await read(userA);
  await write(userA, patch);
  assert.deepEqual(await read(userA), beforeRetry);
  const aldo = beforeRetry.forms.find((form) => form.formId === "aldo");
  assert.ok(
    aldo &&
      !aldo.owned &&
      aldo.stellar &&
      aldo.rarity === 5 &&
      aldo.catalogFormId === "aldo",
  );
  assert.equal(
    beforeRetry.forms.find((form) => form.formId === "unknown-form")
      ?.catalogFormId,
    null,
  );
  assert.equal(
    beforeRetry.forms.find((form) => form.formId === "unknown-form")?.stellar,
    false,
  );
  assert.equal(
    beforeRetry.points.find((entry) => entry.identityId === "unknown-identity")
      ?.catalogIdentityId,
    null,
  );

  assert.deepEqual(await read(userB), { forms: [], points: [] });
  assert.deepEqual(await queryForms(runtime.db), []);
  assert.deepEqual(await runtime.db.select().from(identityProgress), []);
  const asB = <T>(operation: Parameters<typeof withCollectionSession<T>>[1]) =>
    withCollectionSession(asUser(userB), operation, runtime.db);
  assert.deepEqual(
    await asB((tx) =>
      tx
        .delete(collectionForms)
        .where(eq(collectionForms.userId, userA))
        .returning(),
    ),
    [],
  );
  assert.deepEqual(
    await asB((tx) =>
      tx
        .delete(identityProgress)
        .where(eq(identityProgress.userId, userA))
        .returning(),
    ),
    [],
  );
  assert.deepEqual(
    await asB((tx) =>
      tx
        .update(collectionForms)
        .set({ owned: true })
        .where(eq(collectionForms.userId, userA))
        .returning(),
    ),
    [],
  );
  assert.deepEqual(
    await asB((tx) =>
      tx
        .update(identityProgress)
        .set({ points: 1 })
        .where(eq(identityProgress.userId, userA))
        .returning(),
    ),
    [],
  );
  await assert.rejects(
    asB((tx) =>
      tx
        .insert(collectionForms)
        .values({ userId: userA, formId: "forged", owned: true }),
    ),
    (error) => pgCode(error) === "42501",
  );
  await assert.rejects(
    asB((tx) =>
      tx
        .insert(identityProgress)
        .values({ userId: userA, identityId: "forged", points: 1 }),
    ),
    (error) => pgCode(error) === "42501",
  );
  await assert.rejects(
    withCollectionSession(
      asUser(userA),
      (tx) =>
        tx
          .update(collectionForms)
          .set({ userId: userB })
          .where(eq(collectionForms.userId, userA)),
      runtime.db,
    ),
    (error) => pgCode(error) === "42501",
  );
  await assert.rejects(
    withCollectionSession(
      asUser(userA),
      (tx) =>
        tx
          .update(identityProgress)
          .set({ userId: userB })
          .where(eq(identityProgress.userId, userA)),
      runtime.db,
    ),
    (error) => pgCode(error) === "42501",
  );

  await assert.rejects(
    withCollectionSession(
      asUser(userA),
      async (tx, account) => {
        await writeProgress(tx, account, {
          forms: { rollback: { owned: true, stellar: true } },
          points: {},
        });
        await tx
          .insert(identityProgress)
          .values({ userId: account, identityId: "aldo", points: 256 });
      },
      runtime.db,
    ),
    (error) => pgCode(error) === "23514",
  );
  assert.deepEqual(await read(userA), beforeRetry);
  assert.deepEqual(await queryForms(runtime.db), []);

  await Promise.all([
    write(userA, patch),
    write(userA, patch, parallel.db),
    write(
      userB,
      { forms: { aldo: { owned: true, rarity: 4 } }, points: { aldo: 3 } },
      parallel.db,
    ),
  ]);
  assert.deepEqual(await read(userA), beforeRetry);
  assert.equal((await read(userB)).forms[0].rarity, 4);

  const start = performance.now();
  const compareAndSet = (owned: boolean, db: typeof runtime.db) =>
    withCollectionSession(
      asUser(userA),
      (tx, account) =>
        tx
          .update(collectionForms)
          .set({ owned, revision: sql`${collectionForms.revision} + 1` })
          .where(
            and(
              eq(collectionForms.userId, account),
              eq(collectionForms.formId, "aldo"),
              eq(collectionForms.revision, aldo.revision),
            ),
          )
          .returning({ revision: collectionForms.revision }),
      db,
    );
  const competing = await Promise.all([
    compareAndSet(true, runtime.db),
    compareAndSet(false, parallel.db),
  ]);
  assert.deepEqual(competing.flat(), [{ revision: aldo.revision + 1 }]);
  assert.equal((await read(userB)).forms[0].rarity, 4);
  t.diagnostic(
    `Two competing transactions with a revision check: ${(performance.now() - start).toFixed(0)} ms`,
  );
});

test(
  "managed Neon Auth sessions scope collection transactions",
  {
    skip:
      !process.env.EDENFORGE_TEST_AUTH_URL &&
      "No isolated Neon Auth URL configured",
  },
  async (t) => {
    testEndpoint();
    const auth = new URL(process.env.EDENFORGE_TEST_AUTH_URL!);
    assert.ok(
      auth.protocol === "https:" && auth.hostname.endsWith(".neon.tech"),
    );
    const base = auth.toString().replace(/\/$/, "");
    const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL");
    t.after(() => runtime.close());

    async function session(cookie: string) {
      const response = await fetch(`${base}/get-session`, {
        headers: { cookie },
        cache: "no-store",
      });
      if (!response.ok) return null;
      const body = await response.json();
      return typeof body?.user?.id === "string"
        ? { user: { id: body.user.id } }
        : null;
    }

    async function createSyntheticUser() {
      const response = await fetch(`${base}/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: auth.origin },
        body: JSON.stringify({
          name: "EdenForge test",
          email: `edenforge-${randomUUID()}@example.com`,
          password: randomBytes(24).toString("hex"),
        }),
      });
      assert.ok(
        response.ok,
        `Synthetic sign-up returned HTTP ${response.status}`,
      );
      const cookie = response.headers
        .getSetCookie()
        .map((value) => value.split(";")[0])
        .join("; ");
      assert.ok(cookie, "Missing session cookie");
      return cookie;
    }

    assert.equal(await session(""), null);
    await assert.rejects(
      withCollectionSession(
        () => session(""),
        async () => assert.fail("Guest reached SQL"),
        runtime.db,
      ),
      /Authentication required/,
    );
    const [cookieA, cookieB] = await Promise.all([
      createSyntheticUser(),
      createSyntheticUser(),
    ]);
    await withCollectionSession(
      () => session(cookieA),
      (tx, userId) =>
        writeProgress(tx, userId, {
          forms: { aldo: { owned: true } },
          points: {},
        }),
      runtime.db,
    );
    const read = (cookie: string) =>
      withCollectionSession(
        () => session(cookie),
        (tx) => tx.select({ id: collectionForms.formId }).from(collectionForms),
        runtime.db,
      );
    assert.deepEqual(await read(cookieA), [{ id: "aldo" }]);
    assert.deepEqual(await read(cookieB), []);
  },
);
