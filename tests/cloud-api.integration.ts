import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import {
  accountHeader,
  maxMutationBytes,
  snapshotSchema,
  type CloudOperation,
} from "../src/features/collection/cloud-model.ts";

test("authenticated cloud API isolates users and commits revision-checked operations", async (t) => {
  const origin = new URL(process.env.NEON_AUTH_APP_ORIGIN ?? "about:blank");
  const auth = new URL(process.env.EDENFORGE_TEST_AUTH_URL ?? "about:blank");
  if (
    !["localhost", "127.0.0.1"].includes(origin.hostname) ||
    !auth.hostname.endsWith(".neon.tech") ||
    !auth.pathname.startsWith("/edenforge_test/")
  )
    throw new Error(
      "Use a localhost app and development Auth on edenforge_test.",
    );
  const url = new URL("/api/collection", origin);
  const sessionUrl = auth.href.replace(/\/$/, "");

  async function syntheticAccount() {
    const response = await fetch(`${sessionUrl}/sign-up/email`, {
      method: "POST",
      headers: { Origin: auth.origin, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "EdenForge cloud test",
        email: `cloud-${randomUUID()}@example.com`,
        password: randomBytes(24).toString("hex"),
      }),
    });
    assert.ok(
      response.ok,
      `Could not create synthetic account: ${response.status}`,
    );
    const { user } = await response.json();
    const cookie = response.headers
      .getSetCookie()
      .find((line) => /\.session_token=/.test(line))
      ?.split(";")[0];
    assert.ok(cookie);
    return { cookie, id: user.id as string };
  }
  type Account = Awaited<ReturnType<typeof syntheticAccount>>;
  const headers = (user: Account, expected = user.id) => ({
    Cookie: user.cookie,
    [accountHeader]: expected,
    Origin: origin.origin,
    "Content-Type": "application/json",
  });
  const read = (user: Account) => fetch(url, { headers: headers(user) });
  const mutation = (revision: number, operation: CloudOperation) => ({
    revision,
    operation,
    mutationId: randomUUID(),
  });
  const save = (user: Account, body: unknown, expected?: string) =>
    fetch(url, {
      method: "POST",
      headers: headers(user, expected),
      body: JSON.stringify(body),
    });
  const patch = (id: string): CloudOperation => ({
    kind: "patch",
    patch: { forms: { [id]: { owned: true, stellar: false } }, points: {} },
  });

  const [a, b] = await Promise.all([syntheticAccount(), syntheticAccount()]);
  assert.equal((await fetch(url)).status, 401);
  assert.equal(
    (await fetch(url, { headers: { ...headers(a), Cookie: "invalid=x" } }))
      .status,
    401,
  );
  assert.equal((await fetch(url, { headers: headers(a, b.id) })).status, 403);
  assert.equal((await save(a, mutation(0, patch("aldo")), b.id)).status, 403);
  assert.equal(
    (
      await save(
        a,
        mutation(0, { kind: "replace", collection: { forms: {}, points: {} } }),
        b.id,
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: { ...headers(a), Origin: "https://example.com" },
        body: "{}",
      })
    ).status,
    403,
  );

  const start = await read(a);
  assert.match(start.headers.get("cache-control") ?? "", /no-store/);
  assert.equal(snapshotSchema.parse(await start.json()).revision, 0);
  t.diagnostic(`GET ${start.headers.get("server-timing")}`);
  const initial = mutation(0, {
    kind: "patch",
    patch: {
      forms: {
        aldo: { owned: true, rarity: 5, stellar: true },
        "test-history": { owned: false },
      },
      points: { aldo: 0 },
    },
  });
  const written = await save(a, initial);
  assert.equal(written.status, 200);
  t.diagnostic(`POST ${written.headers.get("server-timing")}`);
  assert.deepEqual(await (await save(a, initial)).json(), await written.json());
  assert.equal(snapshotSchema.parse(await (await read(b)).json()).revision, 0);

  for (const [left, right] of [
    [patch("aldo"), patch("aldo")],
    [patch("aldo"), patch("amy")],
    [
      patch("amy"),
      {
        kind: "replace",
        collection: { forms: { "imported-form": { owned: true } }, points: {} },
      },
    ],
  ] as [CloudOperation, CloudOperation][]) {
    const { revision } = snapshotSchema.parse(await (await read(a)).json());
    const concurrent = await Promise.all([
      save(a, mutation(revision, left)),
      save(a, mutation(revision, right)),
    ]);
    assert.deepEqual(
      concurrent.map((response) => response.status).sort(),
      [200, 409],
    );
    assert.equal(
      snapshotSchema.parse(
        await concurrent.find((response) => response.status === 409)!.json(),
      ).revision,
      revision + 1,
    );
  }
  assert.equal((await save(a, initial)).status, 409);
  const before = snapshotSchema.parse(await (await read(a)).json());
  assert.equal(
    (
      await save(a, {
        ...mutation(before.revision, patch("aldo")),
        operation: {
          kind: "patch",
          patch: { forms: { aldo: { rarity: 22 } }, points: {} },
        },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await fetch(url, {
        method: "POST",
        headers: headers(a),
        body: " ".repeat(maxMutationBytes + 1),
      })
    ).status,
    413,
  );
  const large = {
    forms: Object.fromEntries(
      Array.from({ length: 2500 }, (_, index) => [
        `history-${index}`,
        { owned: false },
      ]),
    ),
    points: {},
  };
  const imported = await save(
    a,
    mutation(before.revision, { kind: "replace", collection: large }),
  );
  assert.equal(imported.status, 200);
  const limit = snapshotSchema.parse(await imported.json());
  assert.equal(
    (await save(a, mutation(limit.revision, patch("aldo")))).status,
    413,
  );
  assert.deepEqual(snapshotSchema.parse(await (await read(a)).json()), limit);
  assert.deepEqual(
    snapshotSchema.parse(await (await read(b)).json()).collection,
    { forms: {}, points: {} },
  );

  const signOut = new URL("/api/auth/sign-out", origin);
  assert.equal(
    (await fetch(signOut, { method: "POST", headers: headers(b, a.id) }))
      .status,
    403,
  );
  assert.equal((await read(b)).status, 200);
  const revoked = await fetch(signOut, {
    method: "POST",
    headers: headers(a),
  });
  assert.ok(revoked.ok);
  assert.equal(revoked.headers.getSetCookie().length, 0);
  assert.equal((await read(a)).status, 401);
  assert.equal((await read(b)).status, 200);
  const callback = await fetch(
    new URL("/auth/complete?audit_parameter=discard", origin),
    { redirect: "manual" },
  );
  assert.equal(
    new URL(callback.headers.get("location")!, origin).href,
    new URL("/?auth=error", origin).href,
  );
  assert.equal(callback.headers.get("referrer-policy"), "no-referrer");
});
