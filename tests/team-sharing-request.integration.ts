import assert from "node:assert/strict";
import test from "node:test";

test("publication boundary validates origin, session and expected account", async (t) => {
  let identity: { id: string } | null = null;
  let opened = 0;
  let isolation = "read committed";
  t.mock.module("../src/server/auth.ts", {
    namedExports: {
      authConfig: { origin: "https://edenforge.test" },
      verifiedAccount: async () => identity,
    },
  });
  t.mock.module("../src/server/db/collection.ts", {
    namedExports: {
      withCollectionSession: async (
        getSession: () => Promise<{ user: { id: string } }>,
        work: (tx: object, id: string) => unknown,
      ) => {
        opened++;
        return work(
          {
            execute: async () => ({ rows: [{ isolation }] }),
          },
          (await getSession()).user.id,
        );
      },
    },
  });
  const { withTeamShareRequest } =
    await import("../src/server/team-sharing/service.ts");
  const request = (origin: string, url = "https://edenforge.test/private") =>
    new Request(url, { headers: { origin } });
  const work = async (_tx: object, id: string) => id;
  await assert.rejects(
    withTeamShareRequest(request("https://evil.test"), "synthetic-a", work),
    /forbidden/,
  );
  await assert.rejects(
    withTeamShareRequest(
      request("https://edenforge.test", "https://evil.test/private"),
      "synthetic-a",
      work,
    ),
    /forbidden/,
  );
  await assert.rejects(
    withTeamShareRequest(
      request("https://edenforge.test"),
      "synthetic-a",
      work,
    ),
    /session-expired/,
  );
  identity = { id: "synthetic-b" };
  await assert.rejects(
    withTeamShareRequest(
      request("https://edenforge.test"),
      "synthetic-a",
      work,
    ),
    /account-changed/,
  );
  assert.equal(opened, 0);
  identity = { id: "synthetic-a" };
  assert.equal(
    await withTeamShareRequest(
      request("https://edenforge.test"),
      "synthetic-a",
      work,
    ),
    "synthetic-a",
  );
  assert.equal(opened, 1);
  isolation = "repeatable read";
  await assert.rejects(
    withTeamShareRequest(
      request("https://edenforge.test"),
      "synthetic-a",
      work,
    ),
    /unsupported-isolation/,
  );
});
