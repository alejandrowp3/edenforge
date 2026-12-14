// The application boundary of A1-R, through the real route: `next build`, `next start`, the real Managed Auth SDK
// (answered by a stand-in provider) and a disposable PostgreSQL. Synthetic identities only.
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { sql, type SQL } from "drizzle-orm";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import {
  grantAdministrator,
  revokeAdministrator,
} from "../src/server/admin/grants.ts";
import { seedCatalog } from "../src/server/db/catalog.ts";
import { openDatabase } from "../src/server/db/connection.ts";

const provider = "https://auth.local-test.neon.tech";
const database = "edenforge_admin_test";
/** Words that only the administration view uses. */
const content = [
  "Administration",
  "Registered users",
  "Database size",
  "Strategy Requests",
  "Provider quotas",
];
const tokenCookie = "__Secure-neon-auth.session_token";

type Session = {
  id: string;
  expired?: boolean;
  down?: boolean;
  refresh?: boolean;
};

test(
  "A1-R application boundary on the real /admin route",
  { timeout: 900_000 },
  async (t) => {
    assert.equal(
      process.env.EDENFORGE_TEST_TARGET,
      "disposable-postgres",
      "Local or CI PostgreSQL only.",
    );

    // ------------------------------------------------ database
    const urls = Object.fromEntries(
      (
        [
          ["owner", "EDENFORGE_TEST_MIGRATION_DATABASE_URL"],
          ["runtime", "EDENFORGE_TEST_DATABASE_URL"],
          ["admin", "EDENFORGE_TEST_ADMIN_DATABASE_URL"],
        ] as const
      ).map(([kind, variable]) => {
        const url = new URL(process.env[variable] ?? "about:blank");
        url.pathname = "/" + database;
        process.env[variable] = url.href;
        return [kind, url.href];
      }),
    ) as Record<"owner" | "runtime" | "admin", string>;
    const handle = openDatabase("EDENFORGE_TEST_MIGRATION_DATABASE_URL", 4);
    const owner = handle.db;
    await migrate(owner, {
      migrationsFolder: "drizzle",
      migrationsSchema: "edenforge_migrations",
    });
    await seedCatalog(owner);
    /** A write by the migration owner, which the recovery guard only accepts from the maintenance tools. */
    const maintain = (...statements: SQL[]) =>
      owner.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('edenforge.maintenance_capability', 'strategy-requests-v4', true)`,
        );
        for (const statement of statements) await tx.execute(statement);
      });
    const asProvider = (statements: SQL[]) =>
      owner.transaction(async (tx) => {
        await tx.execute(sql`set local role neon_auth_standin`);
        for (const statement of statements) await tx.execute(statement);
      });
    const readable = (allowed: boolean) =>
      asProvider([
        allowed
          ? sql`grant select on neon_auth."user" to neondb_owner`
          : sql`revoke select on neon_auth."user" from neondb_owner`,
      ]);
    const setState = (state: string) =>
      maintain(
        sql`update edenforge.cloud_team_control_backing set state=${state} where singleton`,
      );
    await setState("ready");

    // ------------------------------------------------ stand-in provider
    const sessions = new Map<string, Session>();
    const asked: string[] = [];
    const auth = createServer((request, response) => {
      asked.push(request.url ?? "");
      const token = new RegExp(`${tokenCookie}=([^;]+)`).exec(
        request.headers.cookie ?? "",
      )?.[1];
      const session = token ? sessions.get(token) : undefined;
      if (session?.down) return void response.writeHead(500).end("{}");
      const now = Date.now();
      const body = session && {
        session: {
          id: "session-" + session.id,
          userId: session.id,
          token,
          createdAt: new Date(now - 90_000_000).toISOString(),
          updatedAt: new Date(now).toISOString(),
          expiresAt: new Date(
            now + (session.expired ? -60_000 : 3_600_000),
          ).toISOString(),
        },
        user: {
          id: session.id,
          name: "Synthetic Person",
          email: `${session.id}@synthetic.invalid`,
          emailVerified: true,
          createdAt: new Date(now).toISOString(),
          updatedAt: new Date(now).toISOString(),
        },
      };
      response.writeHead(200, {
        "content-type": "application/json",
        ...(session?.refresh && {
          "set-cookie": `${tokenCookie}=${token}; Path=/; HttpOnly; Secure; Max-Age=3600`,
        }),
      });
      response.end(JSON.stringify(body ?? null));
    });
    await new Promise<void>((done) => auth.listen(0, "127.0.0.1", done));
    const authOrigin = `http://127.0.0.1:${(auth.address() as AddressInfo).port}`;

    const admin = randomUUID();
    const stranger = randomUUID();
    const signIn = (id: string, extra: Omit<Session, "id"> = {}) => {
      const token = "synthetic-token-" + randomUUID();
      sessions.set(token, { id, ...extra });
      return `${tokenCookie}=${token}`;
    };

    // ------------------------------------------------ application
    const servers: ChildProcess[] = [];
    let logs = "";
    const environment = (port: number, extra: Record<string, string> = {}) => ({
      ...process.env,
      NEON_AUTH_BASE_URL: provider,
      NEON_AUTH_APP_ORIGIN: `http://127.0.0.1:${port}`,
      EDENFORGE_ADMIN_DATABASE_URL: urls.admin,
      EDENFORGE_TEST_AUTH_ORIGIN: authOrigin,
      NEXT_TELEMETRY_DISABLED: "1",
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${new URL("./local/fake-auth.mjs", import.meta.url).href}`,
      ...extra,
    });
    const next = "node_modules/next/dist/bin/next";
    const serve = async (
      port: number,
      extra: Record<string, string> = {},
      command = "start",
    ) => {
      const server = spawn(
        process.execPath,
        [next, command, "--hostname", "127.0.0.1", "--port", String(port)],
        {
          env: environment(port, extra),
          stdio: ["ignore", "pipe", "pipe"],
          detached: process.platform !== "win32",
        },
      );
      servers.push(server);
      for (const stream of [server.stdout, server.stderr])
        stream!.on("data", (chunk) => (logs += chunk));
      const origin = `http://127.0.0.1:${port}`;
      for (let attempt = 0; ; attempt++) {
        try {
          if ((await fetch(origin + "/privacy")).ok) return origin;
        } catch {}
        assert.ok(attempt < 240, "The application did not start:\n" + logs);
        await new Promise((done) => setTimeout(done, 500));
      }
    };
    t.after(async () => {
      for (const server of servers)
        try {
          if (process.platform === "win32") server.kill();
          else process.kill(-server.pid!);
        } catch {}
      auth.closeAllConnections();
      auth.close();
      await handle.close();
    });

    const build = spawnSync(process.execPath, [next, "build"], {
      env: environment(3491),
      encoding: "utf8",
      timeout: 600_000,
    });
    assert.equal(build.status, 0, build.stdout + build.stderr);
    const origin = await serve(3491);

    const get = async (
      path: string,
      cookie?: string,
      headers: Record<string, string> = {},
      at = origin,
    ) => {
      const response = await fetch(at + path, {
        redirect: "manual",
        headers: { ...headers, ...(cookie && { cookie }) },
      });
      return {
        status: response.status,
        headers: response.headers,
        body: await response.text(),
      };
    };
    type Answer = Awaited<ReturnType<typeof get>>;
    const assertPrivate = (response: Answer) => {
      const cache = response.headers.get("cache-control") ?? "";
      assert.match(cache, /private/);
      assert.match(cache, /no-store/);
      assert.match(response.headers.get("x-robots-tag") ?? "", /noindex/);
      assert.equal(response.headers.get("set-cookie"), null);
    };
    const signedOut = await get("/admin");
    assert.equal(signedOut.status, 404);
    const standard = signedOut.body;
    /** The standard 404: what a signed-out visitor gets, and nothing from the administration view. */
    const denied = async (
      cookie: string | undefined,
      label: string,
      path = "/admin",
      headers: Record<string, string> = {},
    ) => {
      const response = await get(path, cookie, headers);
      assert.equal(response.status, 404, label);
      assertPrivate(response);
      for (const word of content)
        assert.ok(!response.body.includes(word), `${label}: ${word}`);
      assert.equal(response.body, standard, label);
    };
    const shown = async (cookie: string, label: string) => {
      const response = await get("/admin", cookie);
      assert.equal(response.status, 200, label);
      assertPrivate(response);
      assert.ok(response.body.includes("Administration"), label);
      return response.body;
    };
    /** Visible text: React separates adjacent text with comments. */
    const text = (html: string) =>
      html
        .replace(/<script[\s\S]*?<\/script>/g, " ")
        .replace(/<!-- -->/g, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ");
    const owned = signIn(admin);

    await t.test("signed out is the standard not-found page", async () => {
      await denied(undefined, "signed out");
      const unknown = await get("/no-such-page");
      assert.equal(unknown.status, 404);
      assert.match(standard, /<title>404: This page could not be found/);
      // The same document as for an address that does not exist, apart from the address itself.
      assert.equal(
        standard.replaceAll("not-here", "?"),
        unknown.body.replaceAll("no-such-page", "?"),
      );
    });

    await t.test(
      "signed in without authority is the identical page",
      async () => {
        await denied(signIn(stranger), "not an administrator");
        await denied(owned, "not yet granted");
      },
    );

    await grantAdministrator(owner, admin);

    await t.test("an administrator of an empty installation", async () => {
      const body = text(await shown(owned, "empty"));
      assert.match(body, /No registrations yet/);
      assert.match(body, /Registered users 0 /);
      assert.match(body, /Nobody had registered by then/);
    });

    await t.test("a failed identity verification is refused", async () => {
      await denied(signIn(admin, { expired: true }), "expired session");
      await denied(signIn(admin, { down: true }), "provider error");
      await denied(`${tokenCookie}=unknown-token`, "unknown token");
    });

    // ------------------------------------------------ synthetic installation
    const day = (ago: number) =>
      sql`((date_trunc('day', now() at time zone 'utc') - make_interval(days => ${ago}::int)) at time zone 'utc')`;
    const register = (ago: number, count: number) =>
      sql`insert into neon_auth."user" (id, "createdAt", email, name)
        select gen_random_uuid(), ${day(ago)}, 'sentinel-email@synthetic.invalid', 'Sentinel Name'
        from generate_series(1, ${count}::int)`;
    await asProvider([register(0, 3), register(1, 5), register(2, 4)]);

    await t.test(
      "a young installation shows only the days it has",
      async () => {
        const body = text(await shown(owned, "young"));
        assert.match(body, /Registered users 12 /);
        assert.match(body, /Today, so far 3 /);
        assert.match(body, /Yesterday 5 /);
      },
    );

    const spread = [31, 29, 36, 34, 38, 27, 17, 22, 40, 33, 26, 18];
    await asProvider(
      Array.from({ length: 30 }, (_, ago) =>
        register(ago + 3, spread[ago % spread.length]),
      ),
    );
    const digest = (base: number) =>
      sql`lpad((${base}::int + n)::text, 64, '0')`;
    const teamId = sql`'01900000-0000-7000-8000-' || lpad(n::text, 12, '0')`;
    await maintain(
      sql`insert into edenforge.collection_revisions (user_id, revision)
        select 'synthetic-' || n, 1 from generate_series(1, 866) n`,
      sql`insert into edenforge.teams (user_id, team_id, revision, team)
        select 'synthetic-' || (n % 41), (${teamId})::uuid, 1,
          jsonb_build_object('version', 1, 'id', ${teamId}, 'slots', '[0,0,0,0,0,0]'::jsonb, 'sidekicks', '{}'::jsonb)
        from generate_series(1, 214) n`,
      sql`insert into edenforge.collection_shares
          (user_id, token_digest, snapshot, privacy, revision, created_at, expires_at, revoked_at)
        select 'synthetic-' || n, ${digest(1000)}, '{}', '{}', 1, now() - interval '2 days',
          case when n % 7 = 0 then now() - interval '1 day' end,
          case when n % 9 = 0 then now() end
        from generate_series(1, 126) n`,
      sql`insert into edenforge.team_shares (user_id, token_digest, projection, created_at)
        select 'synthetic-' || n, ${digest(5000)},
          '{"version":1,"name":"n","slots":[0,0,0,0,0,0],"sidekicks":{}}', now()
        from generate_series(1, 58) n`,
    );

    await t.test(
      "an administrator sees the figures, and nothing about any account",
      async () => {
        const loaded = await shown(owned, "loaded");
        const body = text(loaded);
        assert.match(body, /Accounts using Cloud collections 866 /);
        assert.match(body, /Cloud teams 214 /);
        assert.match(body, /Accounts with at least one team 41 /);
        assert.match(body, /Today, so far 3 /);
        for (const secret of [
          admin,
          stranger,
          "Synthetic Person",
          "synthetic.invalid",
          "Sentinel Name",
          "sentinel-email",
          "synthetic-",
          "local-only",
          "postgresql:",
        ])
          assert.ok(!loaded.includes(secret), secret);
        assert.ok(asked.length > 0);
        assert.ok(
          asked.every((url) => url === "/get-session?disableCookieCache=true"),
          `every check asks the provider, never a cached session: ${[...new Set(asked)]}`,
        );
      },
    );

    await t.test(
      "a provider that refreshes the session does not break the check",
      async () => {
        await shown(signIn(admin, { refresh: true }), "refreshed session");
      },
    );

    await t.test("no browser input names the administrator", async () => {
      const cookie = signIn(stranger);
      // A validly signed session cache naming the administrator, as the SDK itself would mint it.
      const part = (value: object) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");
      const unsigned = `${part({ alg: "HS256" })}.${part({
        user: { id: admin, name: "x", email: "x@synthetic.invalid" },
        session: { expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
        sub: admin,
        exp: Math.floor(Date.now() / 1000) + 3600,
      })}`;
      const signature = createHmac(
        "sha256",
        process.env.NEON_AUTH_COOKIE_SECRET!,
      )
        .update(unsigned)
        .digest("base64url");
      const cached = `__Secure-neon-auth.local.session_data=${unsigned}.${signature}`;
      await denied(cached, "a signed session cache without a session");
      await denied(
        `${cookie}; ${cached}; admin=${admin}; edenforge.admin_actor=${admin}`,
        "cookies",
      );
      await denied(cookie, "headers", "/admin", {
        "x-account-id": admin,
        "x-admin-actor": admin,
        "x-neon-auth-user-id": admin,
        authorization: "Bearer " + admin,
      });
      await denied(
        cookie,
        "query",
        `/admin?account=${admin}&actor=${admin}&userId=${admin}`,
      );
    });

    await t.test("neither does a flight or prefetch request", async () => {
      const flights: Record<string, string>[] = [
        { rsc: "1" },
        { rsc: "1", "next-router-prefetch": "1" },
      ];
      for (const headers of flights)
        for (const cookie of [undefined, signIn(stranger)]) {
          let response = await get("/admin", cookie, headers);
          // Next may first redirect to add its cache-busting parameter; follow it as a browser would.
          const target = response.headers.get("location");
          if (target)
            response = await get(
              new URL(target, origin).href.slice(origin.length),
              cookie,
              headers,
            );
          for (const word of [...content, "866"])
            assert.ok(!response.body.includes(word), word);
        }
    });

    await t.test(
      "one visitor's response is never served to another",
      async () => {
        const answers = await Promise.all(
          Array.from({ length: 12 }, (_, index) =>
            get("/admin", index % 2 ? owned : undefined),
          ),
        );
        answers.forEach((answer, index) => {
          assert.equal(answer.status, index % 2 ? 200 : 404);
          if (!(index % 2)) assert.equal(answer.body, standard);
        });
        await denied(undefined, "right after the administrator");
      },
    );

    await t.test("revocation applies to the next request", async () => {
      await revokeAdministrator(owner, admin);
      await denied(owned, "revoked");
      await grantAdministrator(owner, admin);
      await shown(owned, "granted again");
    });

    await t.test("a deleted account is refused despite its grant", async () => {
      const gone = randomUUID();
      await grantAdministrator(owner, gone);
      const cookie = signIn(gone);
      await shown(cookie, "before deletion");
      await maintain(
        sql`insert into edenforge.account_deletions (account_digest) values (${createHash("sha256").update(gone).digest("hex")})`,
      );
      await denied(cookie, "deleted");
    });

    await t.test("an installation that is not open is refused", async () => {
      await setState("disabled");
      await denied(owned, "disabled");
      await setState("ready");
      await shown(owned, "open again");
    });

    await t.test(
      "unreadable registrations are unavailable, not zero",
      async () => {
        await readable(false);
        try {
          const body = text(await shown(owned, "unavailable"));
          assert.match(body, /Registered users Unavailable/);
          assert.match(body, /This is not zero/);
          assert.match(body, /Cloud teams 214 /);
        } finally {
          await readable(true);
        }
      },
    );

    const [{ definition }] = (
      await owner.execute(
        sql`select pg_get_functiondef('edenforge.admin_overview()'::regprocedure) as definition`,
      )
    ).rows as { definition: string }[];
    const replaceOverview = (body: string) =>
      owner.execute(
        sql.raw(`create or replace function edenforge.admin_overview() returns jsonb
          language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
          begin perform edenforge.admin_actor(); ${body} end $$`),
      );
    const restoreOverview = () => owner.execute(sql.raw(definition));

    await t.test(
      "a malformed result is an error for the administrator only",
      async () => {
        await replaceOverview(
          `return '{"version":1,"leak":"sentinel-result"}'::jsonb;`,
        );
        const body = await shown(owned, "malformed");
        assert.match(text(body), /The overview could not be loaded/);
        assert.match(text(body), /Nothing was changed/);
        assert.ok(!body.includes("sentinel-result"));
        assert.ok(!/ZodError|invalid_type|[Uu]nrecognized_keys/.test(body));
        await denied(signIn(stranger), "malformed, not an administrator");
        await denied(undefined, "malformed, signed out");
      },
    );

    await t.test(
      "a failure before the database accepts the actor is the standard page",
      async () => {
        await replaceOverview(`return to_jsonb(1 / 0);`);
        await denied(owned, "query failure");
        await restoreOverview();
        await shown(owned, "restored");
      },
    );

    await t.test("every connection of the admin login is closed", async () => {
      let open = -1;
      for (let attempt = 0; attempt < 50 && open !== 0; attempt++) {
        await new Promise((done) => setTimeout(done, 100));
        const [row] = (
          await owner.execute(
            sql`select count(*)::int as open from pg_stat_activity where usename='edenforge_admin'`,
          )
        ).rows;
        open = Number(row.open);
      }
      assert.equal(open, 0);
    });

    await t.test(
      "missing or wrong configuration is the standard page",
      async () => {
        const broken: [number, Record<string, string>][] = [
          [3492, { EDENFORGE_ADMIN_DATABASE_URL: "" }],
          [3493, { EDENFORGE_ADMIN_DATABASE_URL: urls.runtime }],
          [3494, { NEON_AUTH_BASE_URL: "" }],
        ];
        for (const [port, extra] of broken) {
          const other = await serve(port, extra);
          const response = await get("/admin", owned, {}, other);
          assert.equal(response.status, 404, String(port));
          for (const word of content)
            assert.ok(!response.body.includes(word), word);
        }
      },
    );

    await t.test("server logs name no account, session or URL", () => {
      for (const secret of [
        admin,
        stranger,
        "synthetic-",
        "synthetic.invalid",
        "local-only",
        "postgresql:",
        "sentinel",
      ])
        assert.ok(!logs.includes(secret), secret);
      assert.match(logs, /failed after authorization: ZodError/);
    });

    await t.test("a production build serves no fixture page", async () => {
      for (const state of ["", "?state=loaded", "?state=loading"]) {
        const response = await get("/admin-preview" + state, owned);
        assert.equal(response.status, 404, state);
        for (const word of content)
          assert.ok(!response.body.includes(word), word);
      }
    });

    await t.test(
      "browser: layouts, themes, keyboard, contrast and states",
      { skip: !process.env.EDENFORGE_BROWSER_MODULES && "no browser here" },
      async () => {
        const { checkDashboard } = await import("./local/admin-browser.mjs");
        type Capture = () => Promise<void>;
        await checkDashboard({
          origin,
          cookie: owned,
          // Run in this order: the last two delete synthetic registrations.
          states: {
            unavailable: async (capture: Capture) => {
              await readable(false);
              await capture();
              await readable(true);
            },
            error: async (capture: Capture) => {
              await replaceOverview(`return '{}'::jsonb;`);
              await capture();
              await restoreOverview();
            },
            young: async (capture: Capture) => {
              await asProvider([
                sql`delete from neon_auth."user" where "createdAt" < ${day(2)}`,
              ]);
              await capture();
            },
            empty: async (capture: Capture) => {
              await asProvider([sql`delete from neon_auth."user"`]);
              await capture();
            },
          },
        });
      },
    );

    // Last: the development server shares the build directory.
    await t.test("development renders the fixture states", async () => {
      const dev = await serve(3495, {}, "dev");
      const states: [string, RegExp][] = [
        ["loaded", /Registered users/],
        ["young", /Registered users/],
        ["empty", /No registrations yet/],
        ["unavailable", /This is not zero/],
        ["error", /could not be loaded/],
        ["loading", /data-skeleton/],
      ];
      for (const [state, expected] of states) {
        const response = await get(
          "/admin-preview?state=" + state,
          undefined,
          {},
          dev,
        );
        assert.equal(response.status, 200, state);
        assert.match(response.body, expected, state);
      }
    });
  },
);
