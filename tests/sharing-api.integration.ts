import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { sql } from "drizzle-orm";
import { accountHeader } from "../src/features/collection/cloud-model.ts";
import { type SharePrivacy } from "../src/features/collection/hosted-share.ts";
import { openDatabase } from "../src/server/db/connection.ts";

test("hosted snapshots enforce ownership, privacy, revision, expiry, revocation and concurrent limits", async (t) => {
  const origin = new URL(process.env.NEON_AUTH_APP_ORIGIN ?? "about:blank");
  const auth = new URL(process.env.EDENFORGE_TEST_AUTH_URL ?? "about:blank");
  assert.ok(["localhost", "127.0.0.1"].includes(origin.hostname));
  assert.ok(
    auth.hostname.endsWith(".neon.tech") &&
      auth.pathname.startsWith("/edenforge_test/"),
  );
  const runtimeUrl = new URL(process.env.EDENFORGE_TEST_DATABASE_URL!);
  const adminUrl = new URL(process.env.EDENFORGE_TEST_MIGRATION_DATABASE_URL!);
  assert.equal(runtimeUrl.pathname, "/edenforge_test");
  assert.equal(adminUrl.pathname, "/edenforge_test");
  assert.equal(runtimeUrl.hostname.replace("-pooler.", "."), adminUrl.hostname);
  assert.equal(auth.hostname.replace(".neonauth.", "."), adminUrl.hostname);
  const runtime = openDatabase("EDENFORGE_TEST_DATABASE_URL");
  const admin = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL");
  t.after(async () => {
    await Promise.all([runtime.close(), admin.close()]);
  });

  const [acl] = (
    await runtime.db.execute(sql`
    select current_user as role, row_security_active('edenforge.collection_shares') as rls,
      has_column_privilege(current_user, 'edenforge.collection_shares','snapshot','SELECT') as raw_snapshot,
      has_column_privilege(current_user, 'edenforge.collection_shares','token_digest','SELECT') as raw_digest,
      has_column_privilege(current_user, 'edenforge.collection_shares','snapshot','UPDATE') as mutate_snapshot,
      has_function_privilege(current_user,'edenforge.resolve_collection_share(text)','EXECUTE') as can_resolve,
      (select prosecdef and proowner = (select relowner from pg_class where oid = 'edenforge.collection_shares'::regclass)
        from pg_proc where oid = 'edenforge.resolve_collection_share(text)'::regprocedure) as scoped_definer,
      (select count(id)::integer from edenforge.collection_shares) as unscoped_rows
  `)
  ).rows;
  assert.deepEqual(acl, {
    role: "edenforge_runtime",
    rls: true,
    raw_snapshot: false,
    raw_digest: false,
    mutate_snapshot: false,
    can_resolve: true,
    scoped_definer: true,
    unscoped_rows: 0,
  });
  const [grants] = (
    await admin.db.execute(sql`
    select exists (select from pg_proc p cross join lateral aclexplode(p.proacl) a
      where p.oid = 'edenforge.resolve_collection_share(text)'::regprocedure and a.grantee = 0) as public_grant
  `)
  ).rows;
  assert.equal(grants.public_grant, false);

  async function account() {
    const email = `share-${randomUUID()}@example.com`;
    const response = await fetch(
      `${auth.href.replace(/\/$/, "")}/sign-up/email`,
      {
        method: "POST",
        headers: { Origin: auth.origin, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Synthetic sharing account",
          email,
          password: randomBytes(24).toString("hex"),
        }),
      },
    );
    assert.ok(
      response.ok,
      `Synthetic account setup failed (${response.status}).`,
    );
    const { user } = await response.json();
    const cookie = response.headers
      .getSetCookie()
      .find((line) => /\.session_token=/.test(line))
      ?.split(";")[0];
    assert.ok(cookie);
    return { id: user.id as string, email, cookie };
  }
  const [a, b] = await Promise.all([account(), account()]);
  type Account = typeof a;
  const call = (
    path: string,
    user?: Account,
    body?: unknown,
    claimed?: string,
  ) =>
    fetch(new URL(path, origin), {
      headers: {
        Origin: origin.origin,
        "Content-Type": "application/json",
        ...(user && {
          Cookie: user.cookie,
          [accountHeader]: claimed ?? user.id,
        }),
      },
      ...(body !== undefined && { method: "POST", body: JSON.stringify(body) }),
    });
  const manage = (user?: Account, body?: unknown, claimed?: string) =>
    call("/api/shares", user, body, claimed);
  const resolve = (token: string) =>
    call("/api/shares/resolve", undefined, { token });
  const all = { rarity: true, stellar: true, points: true };
  const creation = (revision: number, privacy = all, expiration = "30") => ({
    action: "create",
    revision,
    privacy,
    expiration,
  });
  const tokenOf = (url: string) => {
    const link = new URL(url);
    assert.equal(link.origin, origin.origin);
    assert.equal(link.pathname + link.search, "/s");
    assert.match(link.hash, /^#s=[A-Za-z0-9_-]{32}$/);
    return link.hash.slice(3);
  };
  async function create(
    user: Account,
    revision: number,
    privacy?: SharePrivacy,
    expiration?: string,
  ) {
    const response = await manage(
      user,
      creation(revision, privacy, expiration),
    );
    assert.equal(response.status, 201, `Create returned ${response.status}.`);
    return tokenOf((await response.json()).url);
  }

  assert.equal((await manage(undefined, creation(0))).status, 401);
  assert.equal((await manage(a, undefined, b.id)).status, 403);
  assert.equal((await manage(a, creation(0), b.id)).status, 403);
  assert.equal(
    (await manage(a, { ...creation(0), collection: { forms: {} } })).status,
    400,
  );
  const coldRead = await call("/api/collection", a);
  assert.equal(coldRead.status, 200);
  t.diagnostic(`First GET ${coldRead.headers.get("server-timing")}`);
  const warmRead = await call("/api/collection", a);
  assert.equal(warmRead.status, 200);
  t.diagnostic(`Repeat GET ${warmRead.headers.get("server-timing")}`);
  const save = (revision: number, owned: boolean) =>
    call("/api/collection", a, {
      revision,
      mutationId: randomUUID(),
      operation: {
        kind: "patch",
        patch: {
          forms: {
            aldo: { owned, rarity: 5, stellar: true },
            amy: { owned: false, rarity: 4, stellar: true },
          },
          points: { aldo: 0, amy: 7 },
        },
      },
    });
  const firstWrite = await save(0, true);
  assert.equal(firstWrite.status, 200);
  t.diagnostic(`First POST ${firstWrite.headers.get("server-timing")}`);
  assert.equal((await manage(a, creation(0))).status, 409);
  const preview = await manage(a, {
    action: "preview",
    revision: 1,
    privacy: all,
  });
  assert.equal(preview.status, 200);
  const expected = {
    version: 1,
    collection: {
      forms: { aldo: { owned: true, rarity: 5, stellar: true } },
      points: { aldo: 0 },
    },
  };
  assert.deepEqual(await preview.json(), expected);
  const token = await create(a, 1);
  const opened = await resolve(token);
  assert.equal(opened.status, 200);
  assert.match(opened.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(opened.headers.get("referrer-policy"), "no-referrer");
  assert.match(opened.headers.get("x-robots-tag") ?? "", /noindex/);
  const text = await opened.text();
  for (const identifier of [a.id, b.id, a.email, b.email])
    assert.ok(!text.includes(identifier));
  assert.deepEqual(JSON.parse(text), expected);
  const [saved] = (
    await admin.db.execute(sql`
    select token_digest, revision from edenforge.collection_shares where user_id = ${a.id}
  `)
  ).rows;
  assert.equal(
    saved.token_digest,
    createHash("sha256").update(token).digest("hex"),
  );
  assert.equal(saved.revision, 1);
  const [link] = await (await manage(a)).json();
  assert.deepEqual(Object.keys(link).sort(), [
    "createdAt",
    "expiresAt",
    "id",
    "revokedAt",
    "status",
  ]);
  assert.ok(
    Math.abs(
      Date.parse(link.expiresAt) - Date.parse(link.createdAt) - 30 * 86_400_000,
    ) < 500,
  );
  assert.deepEqual(await (await manage(b)).json(), []);
  assert.equal(
    (await manage(b, { action: "revoke", id: link.id })).status,
    404,
  );
  assert.equal((await resolve(token)).status, 200);

  for (const field of ["rarity", "stellar", "points"] as const) {
    const privacy = { ...all, [field]: false };
    const privateToken = await create(
      a,
      1,
      privacy,
      field === "points" ? "never" : "7",
    );
    const projected = structuredClone(expected);
    if (field === "points")
      projected.collection.points = {} as typeof projected.collection.points;
    else
      delete (
        projected.collection.forms.aldo as Partial<
          typeof projected.collection.forms.aldo
        >
      )[field];
    assert.deepEqual(await (await resolve(privateToken)).json(), projected);
  }
  const options = await (await manage(a)).json();
  assert.ok(options.some((item: typeof link) => item.expiresAt === null));
  assert.ok(
    options.some(
      (item: typeof link) =>
        Math.abs(
          Date.parse(item.expiresAt) -
            Date.parse(item.createdAt) -
            7 * 86_400_000,
        ) < 500,
    ),
  );

  const nextWrite = await save(1, false);
  assert.equal(nextWrite.status, 200);
  t.diagnostic(`Repeat POST ${nextWrite.headers.get("server-timing")}`);
  assert.equal((await manage(a, creation(1))).status, 409);
  assert.deepEqual(await (await resolve(token)).json(), expected);
  const expiredToken = randomBytes(24).toString("base64url");
  const digest = createHash("sha256").update(expiredToken).digest("hex");
  await admin.db.execute(sql`
    insert into edenforge.collection_shares (user_id, token_digest, snapshot, privacy, revision, created_at, expires_at)
    values (${a.id}, ${digest}, ${JSON.stringify(expected)}::jsonb, ${JSON.stringify(all)}::jsonb, 1,
            now() - interval '2 days', now() - interval '1 day')
  `);
  assert.equal(
    (await manage(a, { action: "revoke", id: link.id })).status,
    200,
  );
  const failures = await Promise.all(
    [
      token,
      expiredToken,
      "malformed!",
      randomBytes(24).toString("base64url"),
    ].map(resolve),
  );
  for (const failure of failures) assert.equal(failure.status, 404);
  const bodies = await Promise.all(failures.map((failure) => failure.text()));
  assert.equal(new Set(bodies).size, 1);

  for (let i = 0; i < 8; i++) await create(a, 2);
  const concurrent = await Promise.all(
    Array.from({ length: 4 }, () => manage(a, creation(2))),
  );
  assert.deepEqual(
    concurrent.map((response) => response.status).sort(),
    [201, 409, 409, 409],
  );
  assert.equal(
    (await (await manage(a)).json()).filter(
      (item: typeof link) => item.status === "Active",
    ).length,
    12,
  );

  // If creation gets the revision lock first, it may publish the reviewed
  // empty snapshot. If the write wins, creation must report a stale revision.
  const [racingWrite, racingShare] = await Promise.all([
    call("/api/collection", b, {
      revision: 0,
      mutationId: randomUUID(),
      operation: {
        kind: "patch",
        patch: { forms: { amy: { owned: true } }, points: {} },
      },
    }),
    manage(b, creation(0)),
  ]);
  assert.equal(racingWrite.status, 200);
  assert.ok([201, 409].includes(racingShare.status));
  if (racingShare.status === 201) {
    const racingToken = tokenOf((await racingShare.json()).url);
    assert.deepEqual(await (await resolve(racingToken)).json(), {
      version: 1,
      collection: { forms: {}, points: {} },
    });
  }

  await admin.db.execute(sql`
    insert into edenforge.collection_shares (user_id, token_digest, snapshot, privacy, revision, created_at, expires_at)
    select ${b.id}, encode(sha256(convert_to(${randomUUID()} || n::text, 'UTF8')), 'hex'),
           ${JSON.stringify(expected)}::jsonb, ${JSON.stringify(all)}::jsonb, 1,
           now() - interval '2 days', now() - interval '1 day'
    from generate_series(1, ${racingShare.status === 201 ? 63 : 64}::integer) as n
  `);
  await create(b, 1);
  const [retained] = (
    await admin.db.execute(sql`
    select count(*)::integer as count from edenforge.collection_shares where user_id = ${b.id}
  `)
  ).rows;
  assert.equal(retained.count, 64);
});
